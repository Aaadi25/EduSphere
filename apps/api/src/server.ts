import { createApp } from "./app";
import { config } from "./config";
import { pool, waitForDb } from "./db";
import { logger } from "./lib/logger";

async function main() {
  const app = createApp();
  const server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, "api listening"));
  // start listening first so /health answers while Neon wakes up
  waitForDb().then(() => logger.info("db connected")).catch((e) => logger.error({ err: e.message }, "db unreachable; /ready will report 503"));
  const shutdown = (sig: string) => {
    logger.info({ sig }, "shutting down");
    server.close(async () => { await pool.end().catch(() => undefined); process.exit(0); });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
main();
