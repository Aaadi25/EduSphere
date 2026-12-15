import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1).default("postgres://postgres@localhost:5432/edusphere"),
  JWT_SECRET: z.string().min(16).default("dev-only-secret-change-me-please"),
  ACCESS_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().default(7),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  APP_URL: z.string().default("http://localhost:3000"),
  API_PUBLIC_URL: z.string().default("http://localhost:4000"),
  REDIS_URL: z.string().optional(),
  PY_SERVICE_URL: z.string().trim().default("http://localhost:8000").transform((v) => v.replace(/\/+$/, "")),
  INTERNAL_TOKEN: z.string().min(16).default("dev-internal-token-change-me"),
  PAYMENT_WEBHOOK_SECRET: z.string().min(8).default("whsec_dev_mock"),
  MEDIA_SIGNING_SECRET: z.string().min(8).default("media_dev_mock"),
  MOCK_VIDEO_SOURCE_URL: z.string().default("https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"),
  AI_ENABLED: z.string().default("true").transform((v) => v === "true"),
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().default(15000)
});

export const config = schema.parse(process.env);
export const corsOrigins = config.CORS_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean);
