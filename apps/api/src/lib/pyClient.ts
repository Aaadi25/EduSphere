import { config } from "../config";
import { logger } from "./logger";
import { pool } from "../db";

/** Calls the Python service with timeout + bounded retries (only for idempotent calls). */
export async function pyCall<T>(path: string, body: unknown, opts: { requestId?: string; retries?: number; timeoutMs?: number; context?: unknown } = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  let last: any;
  for (let i = 0; i <= retries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10000);
    try {
      const r = await fetch(`${config.PY_SERVICE_URL}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-token": config.INTERNAL_TOKEN, "x-request-id": opts.requestId ?? "", ...(opts.context ? { "x-user-context": Buffer.from(JSON.stringify(opts.context)).toString("base64") } : {}) },
        body: JSON.stringify(body),
        signal: ctl.signal
      });
      if (r.status >= 500 && i < retries) { last = new Error(`py ${r.status}`); continue; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j?.detail?.message ?? j?.detail ?? `py ${r.status}`), { status: r.status, body: j });
      return j as T;
    } catch (e: any) {
      last = e;
      if (e.status && e.status < 500) throw e;
      if (i < retries) await new Promise((r) => setTimeout(r, 200 * 2 ** i));
    } finally {
      clearTimeout(t);
    }
  }
  throw last;
}

/** Re-index lesson content for retrieval when it changes. Best effort: AI must never block authoring. */
export async function onLessonChanged(lessonId: string, requestId?: string) {
  if (!config.AI_ENABLED || config.NODE_ENV === "test") return;
  try {
    const { rows: [l] } = await pool.query(`SELECT l.id, l.title, l.content, l.course_id, c.tenant_id FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = $1`, [lessonId]);
    if (!l) return;
    await pyCall("/ai/ingest", { documents: [{ tenant_id: l.tenant_id, course_id: l.course_id, source_type: "lesson", source_id: l.id, title: l.title, content: l.content, access_scope: "enrolled" }] }, { requestId, retries: 1 });
  } catch (e: any) {
    logger.warn({ lessonId, err: e.message }, "reindex failed (AI degraded, core unaffected)");
  }
}
