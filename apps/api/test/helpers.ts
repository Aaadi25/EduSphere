import request from "supertest";
import { Client } from "pg";
import { createApp } from "../src/app";
import { seed, DEMO_PASSWORD } from "../src/scripts/seed";

export const app = createApp();
export const api = () => request(app);
const url = () => process.env.DATABASE_URL!;

export async function resetAndSeed() {
  clearTokens();
  await seed(url(), true);
}
export async function sql(text: string, params: unknown[] = []) {
  const c = new Client({ connectionString: url() });
  await c.connect();
  try { return (await c.query(text, params)).rows; } finally { await c.end(); }
}
const tokens = new Map<string, string>();
export async function login(email: string, password = DEMO_PASSWORD) {
  if (tokens.has(email)) return tokens.get(email)!;
  const r = await api().post("/v1/auth/login").send({ email, password });
  if (r.status !== 200) throw new Error(`login failed ${email}: ${r.status}`);
  tokens.set(email, r.body.accessToken);
  return r.body.accessToken as string;
}
export function clearTokens() { tokens.clear(); }
export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
export async function courseId(title: string) {
  return (await sql(`SELECT id FROM courses WHERE title = $1`, [title]))[0].id as string;
}
export async function lessonsOf(cid: string) {
  return (await sql(`SELECT l.id FROM lessons l JOIN topics t ON t.id = l.topic_id WHERE l.course_id = $1 ORDER BY t.position, l.position`, [cid])).map((r) => r.id as string);
}
export async function newLearner(email: string) {
  const r = await api().post("/v1/auth/register").send({ email, password: "Passw0rd!x", name: "Test Learner", tenantSlug: "orion" });
  return r.body.accessToken as string;
}
