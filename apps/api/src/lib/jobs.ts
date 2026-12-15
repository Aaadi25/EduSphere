import { Queue } from "bullmq";
import IORedis from "ioredis";
import { pool } from "../db";
import { config } from "../config";
import { logger } from "./logger";
import { inc } from "./metrics";

export type NotifyJob = { userId: string; type: string; title: string; body: string; dedupeKey: string; email?: boolean };
type Handler = (p: any) => Promise<void>;

/** Idempotent handlers: dedupe_key UNIQUE makes retries safe. */
export const handlers: Record<string, Handler> = {
  async notify(p: NotifyJob) {
    await pool.query(
      `INSERT INTO notifications (user_id, type, title, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING`,
      [p.userId, p.type, p.title, p.body, p.dedupeKey]
    );
    if (p.email) {
      // MOCK email provider: writes to email_outbox instead of sending
      await pool.query(
        `INSERT INTO email_outbox (to_email, subject, body, dedupe_key)
         SELECT email, $2, $3, $4 FROM users WHERE id = $1 ON CONFLICT (dedupe_key) DO NOTHING`,
        [p.userId, p.title, p.body, `email:${p.dedupeKey}`]
      );
    }
  }
};

let queue: Queue | null = null;
export function getQueue() {
  if (!config.REDIS_URL) return null;
  if (!queue) queue = new Queue("edusphere", { connection: new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null }) });
  return queue;
}

export async function runWithRetry(name: string, payload: any, attempts = 3) {
  let lastErr: any;
  for (let i = 1; i <= attempts; i++) {
    try {
      await handlers[name](payload);
      inc("jobs_processed_total", { job: name });
      return;
    } catch (e) {
      lastErr = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, config.NODE_ENV === "test" ? 1 : 200 * 2 ** i));
    }
  }
  inc("jobs_failed_total", { job: name });
  await pool.query(`INSERT INTO failed_jobs (queue, job_name, payload, error, attempts) VALUES ('inline',$1,$2,$3,$4)`, [name, JSON.stringify(payload), String(lastErr?.message ?? lastErr), attempts]);
  logger.error({ job: name, err: lastErr?.message }, "job failed, recorded in failed_jobs");
}

/** Enqueue to BullMQ when REDIS_URL is set; otherwise run inline (documented fallback). Never throws to caller. */
export async function enqueue(name: string, payload: any) {
  const q = getQueue();
  try {
    if (q) {
      await q.add(name, payload, { jobId: payload.dedupeKey, attempts: 3, backoff: { type: "exponential", delay: 500 }, removeOnComplete: 1000 });
      return;
    }
  } catch (e: any) {
    logger.warn({ err: e.message }, "queue unavailable, running inline");
  }
  await runWithRetry(name, payload);
}

/** Controlled recovery path for failed jobs (admin endpoint). */
export async function retryFailedJobs(): Promise<{ retried: number }> {
  const { rows } = await pool.query(`SELECT * FROM failed_jobs WHERE resolved_at IS NULL ORDER BY id LIMIT 100`);
  let retried = 0;
  for (const r of rows) {
    try {
      await handlers[r.job_name](r.payload);
      await pool.query(`UPDATE failed_jobs SET resolved_at = now() WHERE id = $1`, [r.id]);
      retried++;
    } catch (e: any) {
      logger.warn({ id: r.id, err: e.message }, "retry failed");
    }
  }
  return { retried };
}
