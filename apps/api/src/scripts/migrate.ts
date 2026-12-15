import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

/** Forward-only SQL migrations, each in a transaction, guarded by an advisory lock. Uses MIGRATION_DATABASE_URL (Neon direct URL) if set. */
export async function migrate(url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || "postgres://postgres@localhost:5432/edusphere") {
  const c = new Client({ connectionString: url, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 20000 });
  await c.connect();
  const dir = path.join(__dirname, "..", "..", "migrations");
  try {
    await c.query("SELECT pg_advisory_lock(727001)");
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await c.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await c.query("BEGIN");
      try {
        await c.query(fs.readFileSync(path.join(dir, f), "utf8"));
        await c.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [f]);
        await c.query("COMMIT");
        console.log(`applied ${f}`);
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock(727001)").catch(() => undefined);
    await c.end();
  }
}
if (require.main === module) migrate().then(() => console.log("migrations complete")).catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
