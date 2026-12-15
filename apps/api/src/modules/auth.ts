import { Router } from "express";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { pool, tx } from "../db";
import { config } from "../config";
import { AppError } from "../lib/errors";
import { requireAuth, signAccess, AuthUser } from "../middleware/auth";

export const authRouter = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: config.NODE_ENV === "test" ? 1000 : 30, standardHeaders: true, legacyHeaders: false });

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

async function issueTokens(u: AuthUser, familyId: string = crypto.randomUUID(), db = pool as any) {
  const refresh = crypto.randomBytes(48).toString("base64url");
  await db.query(`INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at) VALUES ($1,$2,$3, now() + make_interval(days => $4))`, [u.id, sha(refresh), familyId, config.REFRESH_TTL_DAYS]);
  return { accessToken: signAccess(u), refreshToken: refresh, expiresIn: config.ACCESS_TTL_SEC };
}
const toAuth = (r: any): AuthUser => ({ id: r.id, tenantId: r.tenant_id, role: r.role, email: r.email });
const publicUser = (r: any) => ({ id: r.id, email: r.email, name: r.name, role: r.role, tenantId: r.tenant_id });

const registerBody = z.object({
  email: z.string().email().max(200).transform((s) => s.toLowerCase()),
  password: z.string().min(8).max(100),
  name: z.string().min(2).max(100),
  tenantSlug: z.string().min(2).max(50).default("orion")
}).strict();

// Self-registration always creates a learner; privileged roles are assigned by admins only.
authRouter.post("/register", limiter, async (req, res) => {
  const b = registerBody.parse(req.body);
  const t = await pool.query(`SELECT id FROM tenants WHERE slug = $1`, [b.tenantSlug]);
  if (!t.rowCount) throw new AppError(400, "UNKNOWN_TENANT", "Unknown organization");
  const exists = await pool.query(`SELECT 1 FROM users WHERE email = $1`, [b.email]);
  if (exists.rowCount) throw new AppError(409, "EMAIL_TAKEN", "Email already registered");
  const { rows } = await pool.query(`INSERT INTO users (tenant_id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,'learner') RETURNING *`, [t.rows[0].id, b.email, b.name, await bcrypt.hash(b.password, 10)]);
  res.status(201).json({ user: publicUser(rows[0]), ...(await issueTokens(toAuth(rows[0]))) });
});

authRouter.post("/login", limiter, async (req, res) => {
  const b = z.object({ email: z.string().email().transform((s) => s.toLowerCase()), password: z.string().min(1).max(100) }).parse(req.body);
  const { rows } = await pool.query(`SELECT * FROM users WHERE email = $1`, [b.email]);
  if (!rows[0] || !(await bcrypt.compare(b.password, rows[0].password_hash))) throw new AppError(401, "BAD_CREDENTIALS", "Invalid email or password");
  res.json({ user: publicUser(rows[0]), ...(await issueTokens(toAuth(rows[0]))) });
});

// Rotation with reuse detection: a revoked token being replayed revokes the whole family.
authRouter.post("/refresh", limiter, async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20) }).parse(req.body);
  const out = await tx(async (c) => {
    const { rows } = await c.query(`SELECT rt.*, u.tenant_id, u.role, u.email FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE token_hash = $1 FOR UPDATE OF rt`, [sha(refreshToken)]);
    const rt = rows[0];
    if (!rt) throw new AppError(401, "REFRESH_INVALID", "Refresh token invalid");
    if (rt.revoked_at) {
      await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [rt.family_id]);
      return { reuse: true } as const;
    }
    if (new Date(rt.expires_at) < new Date()) throw new AppError(401, "REFRESH_EXPIRED", "Refresh token expired");
    await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1`, [rt.id]);
    return { tokens: await issueTokens({ id: rt.user_id, tenantId: rt.tenant_id, role: rt.role, email: rt.email }, rt.family_id, c) };
  });
  if ("reuse" in out) throw new AppError(401, "REFRESH_REUSED", "Refresh token reuse detected; session revoked");
  res.json(out.tokens);
});

authRouter.post("/logout", async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20) }).parse(req.body);
  await pool.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`, [sha(refreshToken)]);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM users WHERE id = $1`, [req.user!.id]);
  res.json({ user: publicUser(rows[0]) });
});
