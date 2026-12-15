import type { Request } from "express";
import { z } from "zod";

export const uuid = z.string().uuid();
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export function paged<T>(items: T[], total: number, page: number, pageSize: number) {
  return { data: items, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}
export const param = (req: Request, name: string) => uuid.parse(req.params[name]);
