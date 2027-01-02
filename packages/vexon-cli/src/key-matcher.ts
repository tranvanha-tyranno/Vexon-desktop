export interface MatchableKeyRecord {
  id: string;
  name: string;
  label?: string;
  plan?: string;
  group?: string;
  provider?: string;
  status: string;
  maskedKey: string;
  createdAt?: string;
  purchasedAt?: string;
  expiresAt?: string;
  lastUsedAt?: string;
  remainingSeconds?: number;
  remainingDays?: number;
  balance?: number;
  quota?: number;
  used?: number;
  baseUrl?: string;
  models?: string[];
  notes?: string;
  source: 'mcp' | 'local';
}

function foldVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const QUERY_STOPWORDS = new Set([
  'key',
  'api',
  'apikey',
  'setup',
  'cai',
  'dat',
  'giup',
  'toi',
  'minh',
  'cho',
  'cua',
  'voi',
  'bang',
  'dung',
  'vua',
  'moi',
  'mua',
  'tao',
  'nhat',
  'latest',
  'newest',
  'recent',
  'just',
  'bought',
  'purchased',
  'new',
  'my',
  'the',
  'with',
  'using',
  'for',
  'and',
  'va',
]);

const RECENCY_PHRASES = [
  'vua mua',
  'moi mua',
  'vua tao',
  'moi tao',
  'moi nhat',
  'gan nhat',
  'just bought',
  'recently bought',
  'latest',
  'newest',
  'recent',
];

const CLIENT_GROUP_HINTS = new Map<string, readonly string[]>([
  ['codex', ['codex', 'openai', 'gpt']],
  ['claude', ['anthropic', 'claude']],
  ['gemini', ['gemini', 'google']],
  ['opencode', ['codex', 'anthropic', 'deepseek', 'gemini']],
  ['aider', ['codex', 'anthropic', 'deepseek']],
  ['vexon', ['codex', 'anthropic', 'default']],
]);

function parseTimestampMs(raw?: string): number {
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

export interface KeyMatchCandidate<TKey extends MatchableKeyRecord = MatchableKeyRecord> {
  key: TKey;
  score: number;
  matchedTokens: string[];
}

export interface KeyMatchResult<TKey extends MatchableKeyRecord = MatchableKeyRecord> {
  best?: TKey;
  candidates: KeyMatchCandidate<TKey>[];
  queryTokens: string[];
  prefersRecent: boolean;
}

export function matchVexonKeys<TKey extends MatchableKeyRecord>(params: {
  keys: readonly TKey[];
  keyId?: string;
  query?: string;
  clientHint?: string;
}): KeyMatchResult<TKey> {
  if (params.keys.length === 0) {
    return { candidates: [], queryTokens: [], prefersRecent: false };
  }

  if (params.keyId?.trim()) {
    const targetId = params.keyId.trim().toLowerCase();
    const exact = params.keys.find((k) => k.id.toLowerCase() === targetId);
    if (exact) {
      return {
        best: exact,
        candidates: [{ key: exact, score: 10_000, matchedTokens: [exact.id] }],
        queryTokens: [exact.id],
        prefersRecent: false,
      };
    }
  }

  const foldedQuery = params.query ? foldVietnamese(params.query) : '';
  const prefersRecent = RECENCY_PHRASES.some((phrase) => foldedQuery.includes(phrase));
  const rawTokens = foldedQuery
    .split(/[^a-z0-9._-]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !QUERY_STOPWORDS.has(t));

  const clientKey = params.clientHint?.trim().toLowerCase() ?? '';
  const groupHints = CLIENT_GROUP_HINTS.get(clientKey) ?? [];
  const queryTokens = rawTokens.filter((token) => !groupHints.includes(token) || rawTokens.length === 1);

  const timestamps = params.keys.map((k) => parseTimestampMs(k.purchasedAt ?? k.createdAt));
  const maxTs = Math.max(0, ...timestamps);
  const minTs = Math.min(...timestamps.filter((t) => t > 0), maxTs);

  const scored: KeyMatchCandidate<TKey>[] = params.keys.map((key) => {
    const haystack = foldVietnamese([
      key.id,
      key.name,
      key.label ?? '',
      key.plan ?? '',
      key.group ?? '',
      key.provider ?? '',
      key.notes ?? '',
      ...(key.models ?? []),
    ].join(' '));

    let score = 0;
    const matchedTokens: string[] = [];

    if (foldedQuery && foldVietnamese(key.name) === foldedQuery) {
      score += 500;
    }
    if (foldedQuery && key.plan && foldVietnamese(key.plan) === foldedQuery) {
      score += 500;
    }

    for (const token of queryTokens) {
      if (haystack.includes(token)) {
        matchedTokens.push(token);
        score += 120;
      }
    }

    if (queryTokens.length > 0) {
      if (matchedTokens.length === queryTokens.length) {
        score += 300;
      } else if (matchedTokens.length === 0) {
        score -= 400;
      }
    }

    const groupHaystack = foldVietnamese(`${key.group ?? ''} ${key.provider ?? ''} ${key.name} ${key.plan ?? ''}`);
    if (groupHints.length > 0 && groupHints.some((hint) => groupHaystack.includes(hint))) {
      score += 80;
    }

    if (key.status === 'active') {
      score += 80;
    } else if (key.status === 'expired' || key.status === 'revoked' || key.status === 'disabled') {
      score -= 250;
    }

    const ts = parseTimestampMs(key.purchasedAt ?? key.createdAt);
    if (ts > 0 && maxTs > minTs) {
      const recencyRatio = (ts - minTs) / (maxTs - minTs);
      score += Math.round(recencyRatio * (prefersRecent ? 120 : 25));
    } else if (ts > 0 && prefersRecent) {
      score += 60;
    }

    return { key, score, matchedTokens };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return parseTimestampMs(b.key.purchasedAt ?? b.key.createdAt)
      - parseTimestampMs(a.key.purchasedAt ?? a.key.createdAt);
  });

  const top = scored[0];
  if (!top) {
    return { candidates: [], queryTokens, prefersRecent };
  }
  if (queryTokens.length > 0 && top.matchedTokens.length === 0) {
    return { best: undefined, candidates: scored, queryTokens, prefersRecent };
  }
  return { best: top.key, candidates: scored, queryTokens, prefersRecent };
}
