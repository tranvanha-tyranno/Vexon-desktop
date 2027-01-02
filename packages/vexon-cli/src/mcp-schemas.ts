import { z } from 'zod';

export type JsonValue = z.infer<typeof z.json>;
export type JsonObject = Record<string, JsonValue>;

const OptStr = z.string().trim().min(1).optional().catch(undefined);
const OptNum = z.union([
  z.number().finite(),
  z.string().trim().min(1).transform((raw) => Number(raw)).pipe(z.number().finite()),
]).optional().catch(undefined);

export const JsonRpcErrorSchema = z.object({
  code: z.number(),
  message: z.string(),
});

export const McpContentItemSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
});

export const McpToolCallResultSchema = z.object({
  content: z.array(McpContentItemSchema).optional(),
  structuredContent: z.json().optional(),
  isError: z.boolean().optional(),
});

export const JsonRpcResponseSchema = z.object({
  jsonrpc: z.string().optional(),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  result: z.json().optional(),
  error: JsonRpcErrorSchema.optional(),
});

export const RawProfileSchema = z.object({
  email: OptStr,
  displayName: OptStr,
  display_name: OptStr,
  name: OptStr,
  role: OptStr,
  plan: OptStr,
  tier: OptStr,
  balance: OptNum,
  credits: OptNum,
  currency: OptStr,
  createdAt: OptStr,
  created_at: OptStr,
  updatedAt: OptStr,
  updated_at: OptStr,
});

export const RawProfileEnvelopeSchema = z.object({
  profile: RawProfileSchema.optional(),
  user: RawProfileSchema.optional(),
  data: RawProfileSchema.optional(),
});

export const RawKeyItemSchema = z.object({
  id: z.union([z.string().trim().min(1), z.number().transform((n) => String(n))]).optional().catch(undefined),
  keyId: OptStr,
  key_id: OptStr,
  name: OptStr,
  label: OptStr,
  title: OptStr,
  plan: OptStr,
  packageName: OptStr,
  package_name: OptStr,
  productName: OptStr,
  product_name: OptStr,
  group: OptStr,
  provider: OptStr,
  status: OptStr,
  active: z.boolean().optional().catch(undefined),
  key: OptStr,
  apiKey: OptStr,
  api_key: OptStr,
  secret: OptStr,
  maskedKey: OptStr,
  masked_key: OptStr,
  keyPreview: OptStr,
  key_preview: OptStr,
  createdAt: OptStr,
  created_at: OptStr,
  purchasedAt: OptStr,
  purchased_at: OptStr,
  expiresAt: OptStr,
  expires_at: OptStr,
  expiredAt: OptStr,
  expired_at: OptStr,
  lastUsedAt: OptStr,
  last_used_at: OptStr,
  remainingSeconds: OptNum,
  remaining_seconds: OptNum,
  remainingDays: OptNum,
  remaining_days: OptNum,
  balance: OptNum,
  quota: OptNum,
  used: OptNum,
  baseUrl: OptStr,
  base_url: OptStr,
  models: z.array(z.string()).optional().catch(undefined),
  notes: OptStr,
  description: OptStr,
});

export const RawKeyListEnvelopeSchema = z.union([
  z.array(RawKeyItemSchema),
  z.object({
    keys: z.array(RawKeyItemSchema),
    profile: RawProfileSchema.optional().catch(undefined),
  }),
  z.object({
    data: z.array(RawKeyItemSchema),
    profile: RawProfileSchema.optional().catch(undefined),
  }),
  z.object({
    items: z.array(RawKeyItemSchema),
    profile: RawProfileSchema.optional().catch(undefined),
  }),
]);

export const RawKeySecretSchema = z.object({
  id: z.union([z.string().trim().min(1), z.number().transform((n) => String(n))]).optional().catch(undefined),
  keyId: OptStr,
  key_id: OptStr,
  key: OptStr,
  apiKey: OptStr,
  api_key: OptStr,
  secret: OptStr,
  baseUrl: OptStr,
  base_url: OptStr,
  group: OptStr,
  name: OptStr,
  status: OptStr,
  expiresAt: OptStr,
  expires_at: OptStr,
});

export const RawDesktopReleaseSchema = z.object({
  version: OptStr,
  tagName: OptStr,
  tag_name: OptStr,
  publishedAt: OptStr,
  published_at: OptStr,
  releaseUrl: OptStr,
  release_url: OptStr,
  assetName: OptStr,
  asset_name: OptStr,
  downloadUrl: OptStr,
  download_url: OptStr,
  url: OptStr,
  sizeBytes: OptNum,
  size_bytes: OptNum,
  size: OptNum,
  sha256: OptStr,
  platform: OptStr,
  os: OptStr,
  arch: OptStr,
});
