import "dotenv/config";
import { z } from "zod";

const optionalSecret = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(8).optional(),
);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  PUBLIC_BASE_URL: z.url().optional(),
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(20),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  META_VERIFY_TOKEN: optionalSecret,
  META_APP_ID: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  META_APP_SECRET: optionalSecret,
  META_OAUTH_REDIRECT_URI: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.url().optional(),
  ),
  META_OAUTH_SCOPES: z.string().default(
    "pages_show_list,instagram_basic,pages_read_engagement,instagram_manage_comments,instagram_manage_messages",
  ),
  META_ACCESS_TOKEN: optionalSecret,
  META_IG_ACCOUNT_ID: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  META_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v24.0"),
  META_GRAPH_BASE_URL: z
    .enum(["https://graph.instagram.com", "https://graph.facebook.com"])
    .default("https://graph.instagram.com"),
  GIVEAWAY_KEYWORD: z.string().trim().min(1).default("SORTEIO"),
  REQUIRED_INSTAGRAM_PROFILES: z.string().default(""),
  FINAL_INSTRUCTIONS: z
    .string()
    .trim()
    .min(1)
    .default("Agora siga os perfis indicados e envie aqui um print mostrando que concluiu essa etapa."),
  SETTINGS_ENCRYPTION_KEY: z
    .string()
    .regex(/^[a-f\d]{64}$/i, "Use 32 bytes em hexadecimal (64 caracteres)"),
  OAUTH_STATE_SIGNING_KEY: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().regex(/^[a-f\d]{64}$/i).optional(),
  ),
  ADMIN_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  CRON_SECRET: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(16).optional(),
  ),
  WEBHOOK_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(3_000),
  WEBHOOK_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(30).default(8),
  WEBHOOK_CONVERSATION_LOCK_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(300)
    .default(90),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(3_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(30).default(8),
  MEDIA_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(3_000),
  MEDIA_BATCH_SIZE: z.coerce.number().int().min(1).max(50).default(5),
  MEDIA_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  MEDIA_MAX_BYTES: z.coerce.number().int().min(1_024).max(25 * 1024 * 1024).default(10 * 1024 * 1024),
  MEDIA_DOWNLOAD_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
  MEDIA_ALLOWED_HOST_SUFFIXES: z
    .string()
    .default(".fbcdn.net,.fbsbx.com,.cdninstagram.com,lookaside.instagram.com"),
  FEATURE_FLAGS_JSON: z.string().default("{}"),
  BILLING_PROVIDER: z.enum(["disabled", "sandbox"]).default("disabled"),
  BILLING_WEBHOOK_SECRET: optionalSecret,
  TRANSACTIONAL_EMAIL_ENDPOINT: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value), z.url().optional(),
  ),
  TRANSACTIONAL_EMAIL_API_KEY: optionalSecret,
  TRANSACTIONAL_EMAIL_WEBHOOK_SECRET: optionalSecret,
  TRANSACTIONAL_EMAIL_FROM: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value), z.email().optional(),
  ),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("\n");
  throw new Error(`Variaveis de ambiente invalidas:\n${issues}`);
}

export const env = {
  ...parsed.data,
  requiredInstagramProfiles: parsed.data.REQUIRED_INSTAGRAM_PROFILES.split(",")
    .map((profile) => profile.trim())
    .filter(Boolean),
  mediaAllowedHostSuffixes: parsed.data.MEDIA_ALLOWED_HOST_SUFFIXES.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
  metaOAuthScopes: parsed.data.META_OAUTH_SCOPES.split(",")
    .map((scope) => scope.trim())
    .filter(Boolean),
  oauthStateSigningKey:
    parsed.data.OAUTH_STATE_SIGNING_KEY ?? parsed.data.SETTINGS_ENCRYPTION_KEY,
};

export type AppEnv = typeof env;
