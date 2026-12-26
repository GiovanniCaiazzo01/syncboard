import { z } from 'zod';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const schema = z
  .object({
    PORT: z.coerce.number().int().default(8787),
    HOST: z.string().default('127.0.0.1'),
    DATABASE_URL: z.string().min(1),
    /** Where browsers reach the app. Requests from any other origin are refused. */
    PUBLIC_ORIGIN: z.url().transform((url) => new URL(url).origin),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    /** Read the client address from X-Forwarded-For. Only behind a proxy that sets it. */
    TRUST_PROXY: flag,
    /** Guest accounts one address may create. */
    GUEST_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
    /** Built web app to serve. Unset in development, where Vite serves it. */
    WEB_DIR: z.string().optional(),
  })
  .refine((env) => Boolean(env.GITHUB_CLIENT_ID) === Boolean(env.GITHUB_CLIENT_SECRET), {
    message: 'Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither',
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // An empty variable, as Docker Compose passes for an unset one, means unset.
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = schema.safeParse(present);
  if (!result.success) throw new Error(`Invalid configuration\n${z.prettifyError(result.error)}`);
  return result.data;
}
