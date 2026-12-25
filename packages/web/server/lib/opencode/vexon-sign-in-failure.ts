import { z } from 'zod';

export interface VexonSignInFailure {
  message: string;
  statusCode: number;
  code: string;
  retryAfterSeconds?: number;
}

const failureSchema = z.object({
  message: z.string(),
  statusCode: z.number(),
  code: z.string(),
  retryAfterSeconds: z.number().optional(),
});

export const vexonSignInFailure = (fields: VexonSignInFailure) => Object.assign(new Error(fields.message), fields);

export const readVexonSignInFailure = (error: Error | string) => failureSchema.safeParse(error).data ?? {
  message: error instanceof Error ? error.message : error,
  statusCode: 500,
  code: 'login_failed',
};

const success = z.object({ error: z.never().optional() });

export const gatewayCheckEmailSchema = success.extend({ valid: z.literal(true), exists: z.boolean() });

// Older gateways acknowledge login with ok and omit status on registration.
export const gatewayLoginSchema = success.extend({
  pending: z.literal(true).optional(),
  ok: z.literal(true).optional(),
}).refine((reply) => reply.pending || reply.ok);

export const gatewayRegisterSchema = success.extend({
  ok: z.literal(true), created: z.literal(true), status: z.literal('code-sent').optional(),
});

export const gatewayKeysSchema = success.extend({
  keys: z.record(z.string().trim().min(1), z.string().trim().min(1)).refine((keys) => Object.keys(keys).length > 0),
});

export const retryAfterSecondsOf = (response: Response) => {
  const raw = response.headers.get('retry-after')?.trim();
  const seconds = Number(raw);
  return raw && /^\d+$/.test(raw) && Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
};
