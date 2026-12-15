import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const forbidden = (code = "FORBIDDEN", msg = "You do not have permission for this action") => new AppError(403, code, msg);
export const conflict = (code: string, msg: string) => new AppError(409, code, msg);
export const badRequest = (code: string, msg: string) => new AppError(400, code, msg);

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = (req as any).id;
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid input", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })), requestId } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "MALFORMED_JSON", message: "Malformed JSON body", requestId } });
  }
  if (err?.code === "23505") {
    return res.status(409).json({ error: { code: "DUPLICATE", message: "Duplicate request or resource", requestId } });
  }
  if (err?.code === "22P02") {
    return res.status(400).json({ error: { code: "INVALID_ID", message: "Invalid identifier", requestId } });
  }
  logger.error({ err: err?.message, stack: err?.stack, requestId }, "unhandled error");
  return res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong", requestId } });
};
