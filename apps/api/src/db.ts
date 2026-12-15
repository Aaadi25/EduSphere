import { Pool, PoolClient } from "pg";
import { config } from "./config";
import { logger } from "./lib/logger";

function sslFor(url: string) {
  return /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined;
}

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  ssl: sslFor(config.DATABASE_URL),
  max: 10,
  connectionTimeoutMillis: config.DB_CONNECT_TIMEOUT_MS,
  idleTimeoutMillis: 30000
});
pool.on("error", (err) => logger.error({ err: err.message }, "pg pool error"));

export type Db = Pool | PoolClient;

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Neon scales to zero: retry the first connection with backoff. */
export async function waitForDb(retries = 8): Promise<void> {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (e: any) {
      logger.warn({ attempt: i, err: e.message }, "db not ready, retrying");
      if (i === retries) throw e;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** i, 10000)));
    }
  }
}
