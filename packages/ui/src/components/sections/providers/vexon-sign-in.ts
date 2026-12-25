import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';

const VEXON_EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const VEXON_EMAIL_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const VEXON_EMAIL_TLD_RE = /^[a-z]{2,63}$/;

export const normalizeVexonEmail = (email: string): string => email.trim().toLowerCase();

export const isValidVexonEmail = (email: string): boolean => {
  const address = normalizeVexonEmail(email);
  if (!address || address.length > 254 || /\s/.test(address)) return false;
  const atIndex = address.indexOf('@');
  if (atIndex <= 0 || atIndex !== address.lastIndexOf('@')) return false;
  const local = address.slice(0, atIndex);
  const domain = address.slice(atIndex + 1);
  if (local.length > 64 || domain.length > 253) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!VEXON_EMAIL_LOCAL_RE.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!VEXON_EMAIL_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return VEXON_EMAIL_TLD_RE.test(tld);
};

const failureSchema = z.object({
  code: z.enum([
    'email_invalid', 'email_undeliverable', 'code_invalid', 'invalid_code', 'gateway_unavailable',
    'gateway_unreachable', 'code_delivery_unknown', 'register_failed', 'registration_unavailable', 'login_failed', 'enterprise_mode',
  ]).optional(),
});

const cooldownSchema = z.object({ retryAfterSeconds: z.number().int().positive() });
const success = z.object({ error: z.never().optional() });
const codeSent = success.extend({ status: z.literal('code-sent'), created: z.boolean().optional() });
const registration = codeSent.required({ created: true });
const providerID = z.string().regex(/^vexon-[a-z0-9][a-z0-9-]*$/);
const verification = success.extend({
  status: z.literal('connected'),
  providers: z.array(z.object({
    providerID,
    key: z.string().trim().min(1),
  })),
  failed: z.array(z.object({
    providerID,
    error: z.string(),
    reason: z.enum(['missing_key', 'empty_models', 'error']).optional(),
  })),
}).refine(({ providers, failed }) => providers.length + failed.length > 0);

const signInError = (name: string, cause: number | null = null) => Object.assign(new Error(name), { name, cause });

const timeout = z.union([
  z.object({ name: z.literal('TimeoutError') }),
  z.object({ code: z.enum(['ETIMEDOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) }),
]);

const transportError = (error: unknown, sending: boolean) => {
  const timedOut = timeout.safeParse(error).success || (error instanceof Error && timeout.safeParse(error.cause).success);
  return signInError(sending && timedOut ? 'code_delivery_unknown' : 'gateway_unreachable');
};

const readError = (response: Response, data: unknown) => {
  if (response.status === 429) {
    const header = response.headers.get('Retry-After')?.trim();
    const delay = header && /^\d+$/.test(header) ? Number(header) : 0;
    const fallback = Number.isSafeInteger(delay) && delay > 0 ? delay : null;
    return signInError('too_many_requests', cooldownSchema.safeParse(data).data?.retryAfterSeconds ?? fallback);
  }
  const code = failureSchema.safeParse(data).data?.code;
  return signInError(code ?? (response.status >= 500 ? 'gateway_unavailable' : 'login_failed'));
};

const postSignIn = async <Answer>(path: string, request: { email: string; code?: string }, schema: z.ZodType<Answer>) => {
  const sending = request.code === undefined;
  const response = await runtimeFetch(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  }).catch((error: unknown) => { throw transportError(error, sending); });
  const data: unknown = await response.json().catch((error: unknown) => {
    if (!response.ok || error instanceof SyntaxError) return null;
    throw transportError(error, sending);
  });
  if (sending && (response.status === 408 || response.status === 504)) throw signInError('code_delivery_unknown');
  if (!response.ok) throw readError(response, data);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw signInError('gateway_unavailable');
  return parsed.data;
};

export const requestVexonCode = (email: string) => {
  const address = normalizeVexonEmail(email);
  return postSignIn('/api/provider/presets/login', { email: address }, z.union([
    codeSent,
    success.extend({ status: z.literal('account-not-found'), email: z.literal(address) }),
  ]));
};

export const registerVexonAccount = (email: string) =>
  postSignIn('/api/provider/presets/register', { email: normalizeVexonEmail(email) }, registration);

export const verifyVexonCode = (email: string, code: string) =>
  postSignIn('/api/provider/presets/verify', { email: normalizeVexonEmail(email), code }, verification);
