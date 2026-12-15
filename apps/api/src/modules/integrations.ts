import { Router, raw, json } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { pool } from "../db";
import { config } from "../config";
import { requireAuth } from "../middleware/auth";
import { getVisibleCourse, isStaff } from "../lib/access";
import { loadCourseState } from "../lib/courseState";
import { AppError, forbidden, notFound } from "../lib/errors";
import { param } from "../lib/http";
import { inc } from "../lib/metrics";

export const integrationsRouter = Router();
const sign = (s: string) => crypto.createHmac("sha256", config.MEDIA_SIGNING_SECRET).update(s).digest("hex");
const verify = (s: string, sig: string) => sig.length === 64 && crypto.timingSafeEqual(Buffer.from(sign(s)), Buffer.from(sig));

const ALLOWED_TYPES = ["application/pdf", "text/plain", "image/png", "image/jpeg", "application/zip"];

// ---------- MOCK object storage (presigned PUT, bytes in Postgres) ----------
integrationsRouter.post("/uploads", json({ limit: "10kb" }), requireAuth, async (req, res) => {
  const b = z.object({ filename: z.string().min(1).max(200), contentType: z.enum(ALLOWED_TYPES as [string, ...string[]]), sizeBytes: z.number().int().min(1).max(2_097_152) }).strict().parse(req.body);
  const key = `u/${req.user!.id}/${crypto.randomUUID()}-${b.filename.replace(/[^\w.-]/g, "_")}`;
  await pool.query(`INSERT INTO stored_objects (key, tenant_id, owner_id, content_type, size_bytes) VALUES ($1,$2,$3,$4,0)`, [key, req.user!.tenantId, req.user!.id, b.contentType]);
  const exp = Math.floor(Date.now() / 1000) + 600;
  res.status(201).json({ data: { key, provider: "mock-storage (MOCK)", uploadUrl: `${config.API_PUBLIC_URL}/v1/storage/${encodeURIComponent(key)}?exp=${exp}&sig=${sign(`PUT:${key}:${exp}`)}`, expiresAt: new Date(exp * 1000) } });
});

integrationsRouter.put("/storage/:key", raw({ type: "*/*", limit: "2mb" }), async (req, res) => {
  const key = String(req.params.key);
  const exp = Number(req.query.exp), sig = String(req.query.sig ?? "");
  if (!exp || exp < Date.now() / 1000 || !verify(`PUT:${key}:${exp}`, sig)) throw new AppError(403, "BAD_SIGNATURE", "Upload URL invalid or expired");
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const r = await pool.query(`UPDATE stored_objects SET content = $2, size_bytes = $3 WHERE key = $1 RETURNING key`, [key, body, body.length]);
  if (!r.rowCount) throw notFound("Object");
  res.json({ data: { key, sizeBytes: body.length } });
});

// ---------- MOCK video provider: short-lived signed playback URLs, issued only for unlocked lessons ----------
integrationsRouter.get("/lessons/:id/playback", requireAuth, async (req, res) => {
  const { rows: [l] } = await pool.query(`SELECT * FROM lessons WHERE id = $1`, [param(req, "id")]);
  if (!l) throw notFound("Lesson");
  if (!l.video_asset_id) throw notFound("Video");
  const c = await getVisibleCourse(pool, l.course_id, req.user!);
  if (!(await isStaff(pool, c, req.user!))) {
    const st = await loadCourseState(pool, c, req.user!.id);
    if (st.lessons.find((x) => x.id === l.id)?.state === "locked") throw forbidden("LESSON_LOCKED", "Lesson is locked");
  }
  const exp = Math.floor(Date.now() / 1000) + 600;
  res.json({ data: { provider: "mock-video (MOCK)", url: `${config.API_PUBLIC_URL}/v1/media/${l.video_asset_id}?exp=${exp}&sig=${sign(`GET:${l.video_asset_id}:${exp}`)}`, expiresAt: new Date(exp * 1000) } });
});

integrationsRouter.get("/media/:assetId", async (req, res) => {
  const id = param(req, "assetId");
  const exp = Number(req.query.exp), sig = String(req.query.sig ?? "");
  if (!exp || exp < Date.now() / 1000) { inc("media_denied_total", { reason: "expired" }); throw new AppError(403, "URL_EXPIRED", "Playback URL expired; reload the lesson"); }
  if (!verify(`GET:${id}:${exp}`, sig)) { inc("media_denied_total", { reason: "signature" }); throw new AppError(403, "BAD_SIGNATURE", "Invalid playback signature"); }
  res.redirect(302, config.MOCK_VIDEO_SOURCE_URL);
});
