import type { Db } from "../db";
export async function audit(db: Db, a: { tenantId?: string | null; actorId?: string | null; action: string; entity: string; entityId: string; before?: unknown; after?: unknown; requestId?: string }) {
  await db.query(
    `INSERT INTO audit_log (tenant_id, actor_id, action, entity, entity_id, before, after, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [a.tenantId ?? null, a.actorId ?? null, a.action, a.entity, a.entityId, a.before === undefined ? null : JSON.stringify(a.before), a.after === undefined ? null : JSON.stringify(a.after), a.requestId ?? null]
  );
}
