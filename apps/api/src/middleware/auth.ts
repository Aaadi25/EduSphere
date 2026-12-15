import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { config, corsOrigins } from "../config";
import { AppError, forbidden } from "../lib/errors";

export type Role = "learner" | "instructor" | "author" | "assessor" | "admin";
export type AuthUser = { id: string; tenantId: string; role: Role; email: string };
declare module "express-serve-static-core" {
  interface Request { user?: AuthUser }
}

export function signAccess(u: AuthUser) {
  return jwt.sign({ tid: u.tenantId, role: u.role, email: u.email }, config.JWT_SECRET, { subject: u.id, expiresIn: config.ACCESS_TTL_SEC, issuer: "edusphere-api" });
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) return next(new AppError(401, "UNAUTHENTICATED", "Missing bearer token"));
  try {
    const p = jwt.verify(h.slice(7), config.JWT_SECRET, { issuer: "edusphere-api", algorithms: ["HS256"] }) as jwt.JwtPayload;
    req.user = { id: p.sub!, tenantId: p.tid, role: p.role, email: p.email };
    next();
  } catch {
    next(new AppError(401, "TOKEN_INVALID", "Token invalid or expired"));
  }
};

export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) =>
  req.user && roles.includes(req.user.role) ? next() : next(forbidden("ROLE_REQUIRED", `Requires role: ${roles.join(", ")}`));

/** CSRF defence for state-changing requests: if a browser sends Origin it must be allow-listed
 *  or same-origin (compared against x-forwarded-host because Render terminates TLS at a proxy). */
export const originCheck: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // non-browser clients (curl, Postman, server-to-server)
  let host: string;
  try { host = new URL(origin).host; } catch { return next(forbidden("CSRF_ORIGIN", "Bad origin")); }
  const fwd = (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0].trim();
  const self = fwd ?? req.headers.host;
  if (host === self || corsOrigins.includes(origin)) return next();
  next(forbidden("CSRF_ORIGIN", "Cross-site request blocked"));
};

export const requireInternal: RequestHandler = (req, _res, next) =>
  req.headers["x-internal-token"] === config.INTERNAL_TOKEN ? next() : next(forbidden("INTERNAL_ONLY", "Internal endpoint"));
