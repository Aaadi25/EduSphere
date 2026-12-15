import { Client } from "pg";
import { migrate } from "../src/scripts/migrate";

export default async function () {
  const url = process.env.DATABASE_URL || "postgres://postgres@localhost:5432/edusphere_test";
  process.env.DATABASE_URL = url;
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await migrate(url);
}
