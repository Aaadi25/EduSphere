import { Worker } from "bullmq";
import IORedis from "ioredis";
import { config } from "./config";
import { handlers } from "./lib/jobs";
import { pool } from "./db";
import { logger } from "./lib/logger";

if (!config.REDIS_URL) {
  logger.warn("REDIS_URL not set: jobs run inline in the API; worker exiting");
  process.exit(0);
}
const worker = new Worker("edusphere", async (job) => handlers[job.name](job.data), {
  connection: new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null }),
  concurrency: 5
});
worker.on("failed", async (job, err) => {
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await pool.query(`INSERT INTO failed_jobs (queue, job_name, payload, error, attempts) VALUES ('edusphere',$1,$2,$3,$4)`, [job.name, JSON.stringify(job.data), err.message, job.attemptsMade]);
  }
});
const stop = async () => { await worker.close(); await pool.end(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
logger.info("worker started");
