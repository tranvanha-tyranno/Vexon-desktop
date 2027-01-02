import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import {
  fetchUserAccountViaMcp,
  matchVexonKeys,
  resolveKeySecretForSetup,
  VexonMcpClient,
  type VexonKeyRecord,
} from './mcp-client.js';

const RpcReqSchema = z.object({
  id: z.number().optional(),
  method: z.string().optional(),
  params: z.object({
    name: z.string().optional(),
    arguments: z.object({
      keyId: z.string().optional(),
    }).optional(),
  }).optional(),
});

type RpcReq = z.infer<typeof RpcReqSchema>;

function parseRpcBody(init?: RequestInit): RpcReq {
  const raw = z.string().safeParse(init?.body);
  if (!raw.success) return {};
  const parsed = RpcReqSchema.safeParse(JSON.parse(raw.data));
  return parsed.success ? parsed.data : {};
}

function createMockMcpFetch(options?: {
  useSse?: boolean;
  failPrimary?: boolean;
  includeSecretInList?: boolean;
}) {
  const calls: Array<{ url: string; method: string; headers: Headers; body: RpcReq }> = [];
  const fetchImpl: FetchFn = async (url, init) => {
    const headers = new Headers(init?.headers);
    const body = parseRpcBody(init);
    calls.push({ url, method: init?.method ?? 'GET', headers, body });

    if (options?.failPrimary && url.includes('api.vexon.ai.vn')) {
      return new Response('down', { status: 503 });
    }

    const rpcMethod = body.method;
    const id = body.id;

    if (rpcMethod === 'notifications/initialized') {
      return new Response(null, { status: 202 });
    }

    const makeRpcResponse = (result: z.infer<typeof z.json>, sessionId?: string) => {
      const payload = JSON.stringify({ jsonrpc: '2.0', id, result });
      const respHeaders: Record<string, string> = {};
      if (sessionId) respHeaders['mcp-session-id'] = sessionId;
      if (options?.useSse) {
        respHeaders['content-type'] = 'text/event-stream';
        return new Response(`event: message\ndata: ${payload}\n\n`, { status: 200, headers: respHeaders });
      }
      respHeaders['content-type'] = 'application/json';
      return new Response(payload, { status: 200, headers: respHeaders });
    };

    if (rpcMethod === 'initialize') {
      return makeRpcResponse(
        {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'vexon-mcp', version: '1.0.0' },
        },
        'sess_user_123',
      );
    }

    if (rpcMethod === 'tools/call') {
      const params = body.params ?? {};
      if (params.name === 'vexon_get_profile') {
        return makeRpcResponse({
          structuredContent: {
            email: 'buyer@vexon.ai.vn',
            displayName: 'Vexon Buyer',
            role: 'user',
            plan: 'Astra 6.3',
            balance: 42.5,
            currency: 'USD',
            createdAt: '2026-01-10T00:00:00Z',
          },
        });
      }
      if (params.name === 'vexon_list_keys') {
        interface MockKeyItem {
          id: string;
          name: string;
          plan?: string;
          group: string;
          status: string;
          maskedKey: string;
          purchasedAt: string;
          expiresAt: string;
          apiKey?: string;
        }
        const oldCodex: MockKeyItem = {
          id: 'key_old_codex',
          name: 'Codex Starter',
          group: 'codex',
          status: 'active',
          maskedKey: 'sk-vexon-...0001',
          purchasedAt: '2026-10-01T00:00:00Z',
          expiresAt: '2027-01-15T00:00:00Z',
        };
        const astraKey: MockKeyItem = {
          id: 'key_astra_63',
          name: '6.3 Astra',
          plan: '6.3 Astra Codex',
          group: 'codex',
          status: 'active',
          maskedKey: 'sk-vexon-...6363',
          purchasedAt: '2026-12-31T08:00:00Z',
          expiresAt: '2027-01-30T08:00:00Z',
        };
        if (options?.includeSecretInList) {
          oldCodex.apiKey = 'sk-vexon-old-secret-0001';
          astraKey.apiKey = 'sk-vexon-astra-secret-6363';
        }
        const listPayload = {
          keys: [
            oldCodex,
            astraKey,
            {
              id: 'key_claude_max',
              name: 'Claude Max',
              group: 'anthropic',
              status: 'active',
              maskedKey: 'sk-vexon-...9999',
              purchasedAt: '2026-12-15T00:00:00Z',
              expiresAt: '2027-02-01T00:00:00Z',
            },
          ],
        };
        return makeRpcResponse({
          content: [{ type: 'text', text: JSON.stringify(listPayload) }],
        });
      }
      if (params.name === 'vexon_get_key_secret') {
        const keyId = params.arguments?.keyId;
        if (keyId === 'key_astra_63') {
          return makeRpcResponse({
            structuredContent: {
              id: 'key_astra_63',
              apiKey: 'sk-vexon-astra-secret-6363',
              baseUrl: 'https://api.vexon.ai.vn/v1',
              group: 'codex',
            },
          });
        }
        return makeRpcResponse({ isError: true, content: [{ type: 'text', text: 'Key not found for user' }] });
      }
    }

    return new Response('not found', { status: 404 });
  };

  return { fetchImpl, calls };
}

describe('VexonMcpClient and user-scoped key lookup', () => {
  test('connects over Streamable HTTP MCP with Bearer user scope, reads profile/keys/time, and fetches secret by keyId', async () => {
    const { fetchImpl, calls } = createMockMcpFetch();
    const now = new Date('2026-12-31T12:00:00Z');
    const config = {
      email: 'buyer@vexon.ai.vn',
      apiKey: 'sk-vexon-user-auth-token',
      baseUrl: 'https://api.vexon.ai.vn/v1',
    };

    const snapshot = await fetchUserAccountViaMcp({
      config,
      query: '6.3 astra tôi vừa mua',
      fetchImpl,
      now,
    });

    expect(snapshot.source).toBe('mcp');
    expect(snapshot.mcpReachable).toBe(true);
    expect(snapshot.mcpUrl).toBe('https://api.vexon.ai.vn/mcp');
    expect(snapshot.profile.email).toBe('buyer@vexon.ai.vn');
    expect(snapshot.profile.role).toBe('user');
    expect(snapshot.profile.balance).toBe(42.5);
    expect(snapshot.keys.length).toBe(3);

    const astra = snapshot.keys.find((k) => k.id === 'key_astra_63');
    expect(astra?.maskedKey).toBe('sk-vexon-...6363');
    expect(astra?.remainingDays).toBeGreaterThan(29);
    expect('apiKey' in (astra ?? {})).toBe(false);

    const initCalls = calls.filter((c) => c.body.method === 'initialize');
    expect(initCalls.length).toBe(1);
    const initCall = initCalls[0];
    expect(initCall?.headers.get('authorization')).toBe('Bearer sk-vexon-user-auth-token');
    expect(initCall?.headers.get('x-vexon-scope')).toBe('user');
    const toolCall = calls.find((c) => c.body.method === 'tools/call');
    expect(toolCall?.headers.get('mcp-session-id')).toBe('sess_user_123');

    const matched = matchVexonKeys({
      keys: snapshot.keys,
      query: '6.3 astra tôi vừa mua',
      clientHint: 'codex',
    });
    expect(matched.best?.id).toBe('key_astra_63');
    expect(matched.prefersRecent).toBe(true);

    const secret = await resolveKeySecretForSetup({
      config,
      key: matched.best!,
      secretsById: snapshot.secretsById,
      fetchImpl,
    });
    expect(secret.ok).toBe(true);
    if (secret.ok) {
      expect(secret.apiKey).toBe('sk-vexon-astra-secret-6363');
      expect(secret.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    }
  });

  test('supports SSE text/event-stream responses and falls back from custom MCP URL to api.vexon.ai.vn/mcp', async () => {
    const fetchImpl: FetchFn = async (url, init) => {
      if (url.startsWith('https://custom.example/')) {
        return new Response('down', { status: 503 });
      }
      return createMockMcpFetch({ useSse: true, includeSecretInList: true }).fetchImpl(url, init);
    };
    const client = new VexonMcpClient({
      apiKey: 'sk-vexon-user-auth-token',
      mcpUrl: 'https://custom.example/mcp',
      fetchImpl,
    });

    const listRes = await client.listKeys({ now: new Date('2026-12-31T12:00:00Z') });
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.url).toBe('https://api.vexon.ai.vn/mcp');
      expect(listRes.keys.length).toBe(3);
      expect(listRes.keys[1]?.apiKey).toBe('sk-vexon-astra-secret-6363');
    }
  });

  test('falls back cleanly to local synced keys when MCP endpoint is not yet deployed', async () => {
    const fetchImpl: FetchFn = async () => new Response('Not Found', { status: 404 });
    const snapshot = await fetchUserAccountViaMcp({
      config: {
        email: 'dev@vexon.ai.vn',
        keys: { codex: 'sk-vexon-local-codex-99', anthropic: 'sk-vexon-local-claude-88' },
        baseUrl: 'https://api.vexon.ai.vn/v1',
      },
      fetchImpl,
    });

    expect(snapshot.source).toBe('local');
    expect(snapshot.mcpReachable).toBe(false);
    expect(snapshot.mcpError).toContain('HTTP 404');
    expect(snapshot.keys.map((k) => k.group)).toEqual(['codex', 'anthropic']);
    expect(snapshot.secretsById.get('local-codex')).toBe('sk-vexon-local-codex-99');
  });

  test('matchVexonKeys rejects unmatched package queries instead of picking a random key', () => {
    const keys: VexonKeyRecord[] = [
      { id: 'k1', name: 'Codex Default', group: 'codex', status: 'active', maskedKey: 'sk-vexon-...1111', source: 'local' },
    ];
    const matched = matchVexonKeys({ keys, query: '6.3 astra tôi vừa mua', clientHint: 'codex' });
    expect(matched.best).toBeUndefined();
  });

  test('prefers email-login sessionToken and automatically falls back across synced account keys on 401', async () => {
    const seenAuth: string[] = [];
    const fetchImpl: FetchFn = async (_url, init) => {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      seenAuth.push(auth);
      const body = parseRpcBody(init);
      if (auth !== 'Bearer sk-vexon-active-second-key') {
        return new Response('Unauthorized', { status: 401 });
      }
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', capabilities: {} } });
      }
      if (body.params?.name === 'vexon_get_profile') {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: { structuredContent: { email: 'user@vexon.ai.vn', role: 'user' } },
        });
      }
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          structuredContent: {
            keys: [
              { id: 'k_live', name: '6.3 Astra', group: 'codex', status: 'active', maskedKey: 'sk-vexon-...live' },
            ],
          },
        },
      });
    };

    const snapshot = await fetchUserAccountViaMcp({
      config: {
        email: 'user@vexon.ai.vn',
        sessionToken: 'expired-session-token',
        apiKey: 'sk-vexon-expired-first-key',
        keys: {
          codex: 'sk-vexon-expired-first-key',
          anthropic: 'sk-vexon-active-second-key',
        },
      },
      fetchImpl,
    });

    expect(snapshot.source).toBe('mcp');
    expect(snapshot.mcpReachable).toBe(true);
    expect(seenAuth.slice(0, 3)).toEqual([
      'Bearer expired-session-token',
      'Bearer sk-vexon-expired-first-key',
      'Bearer sk-vexon-active-second-key',
    ]);
  });
});
