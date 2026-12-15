import { describe, it, expect, beforeAll } from "vitest";
import { api, auth, resetAndSeed, login } from "./helpers";

beforeAll(resetAndSeed);

describe("auth, refresh rotation and RBAC", () => {
  it("rejects bad credentials with a safe error", async () => {
    const r = await api().post("/v1/auth/login").send({ email: "learner@edusphere.dev", password: "wrong" });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatchObject({ code: "BAD_CREDENTIALS" });
    expect(r.body.error.requestId).toBeTruthy();
  });
  it("validates registration and blocks role escalation", async () => {
    expect((await api().post("/v1/auth/register").send({ email: "x", password: "1" })).body.error.code).toBe("VALIDATION_ERROR");
    const r = await api().post("/v1/auth/register").send({ email: "evil@edusphere.dev", password: "Passw0rd!x", name: "Evil", role: "admin" });
    expect(r.status).toBe(400);
  });
  it("registers as learner and rejects duplicate email", async () => {
    const r = await api().post("/v1/auth/register").send({ email: "New@Edusphere.dev", password: "Passw0rd!x", name: "New" });
    expect(r.status).toBe(201);
    expect(r.body.user.role).toBe("learner");
    expect((await api().post("/v1/auth/register").send({ email: "new@edusphere.dev", password: "Passw0rd!x", name: "New" })).status).toBe(409);
  });
  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const l = await api().post("/v1/auth/login").send({ email: "learner@edusphere.dev", password: "Demo@1234" });
    const r1 = await api().post("/v1/auth/refresh").send({ refreshToken: l.body.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await api().post("/v1/auth/refresh").send({ refreshToken: l.body.refreshToken });
    expect(reuse.body.error.code).toBe("REFRESH_REUSED");
    const r2 = await api().post("/v1/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(401);
  });
  it("logout revokes refresh token", async () => {
    const l = await api().post("/v1/auth/login").send({ email: "learner2@edusphere.dev", password: "Demo@1234" });
    expect((await api().post("/v1/auth/logout").send({ refreshToken: l.body.refreshToken })).status).toBe(204);
    expect((await api().post("/v1/auth/refresh").send({ refreshToken: l.body.refreshToken })).status).toBe(401);
  });
  it("rejects missing, tampered and forged tokens", async () => {
    expect((await api().get("/v1/auth/me")).status).toBe(401);
    const t = await login("learner@edusphere.dev");
    const [h, p, s] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), role: "admin" })).toString("base64url");
    expect((await api().get("/v1/admin/report").set(auth(`${h}.${forged}.${s}`))).body.error.code).toBe("TOKEN_INVALID");
  });
  it("admin-only endpoints enforce role", async () => {
    expect((await api().get("/v1/admin/report").set(auth(await login("learner@edusphere.dev")))).status).toBe(403);
    const r = await api().get("/v1/admin/report").set(auth(await login("admin@edusphere.dev")));
    expect(r.status).toBe(200);
    expect(r.body.data.courses.length).toBeGreaterThan(0);
  });
  it("blocks cross-site state-changing requests (CSRF origin check, x-forwarded-host aware)", async () => {
    const t = await login("learner@edusphere.dev");
    const bad = await api().post("/v1/notifications/00000000-0000-0000-0000-000000000000/read").set(auth(t)).set("Origin", "https://evil.example");
    expect(bad.body.error.code).toBe("CSRF_ORIGIN");
    const same = await api().post("/v1/notifications/00000000-0000-0000-0000-000000000000/read").set(auth(t)).set("Origin", "https://edusphere-web.onrender.com").set("x-forwarded-host", "edusphere-web.onrender.com");
    expect(same.status).toBe(404);
    const allowed = await api().post("/v1/notifications/00000000-0000-0000-0000-000000000000/read").set(auth(t)).set("Origin", "http://localhost:3000");
    expect(allowed.status).toBe(404);
  });
});

describe("platform basics", () => {
  it("health, readiness, metrics, request id", async () => {
    const h = await api().get("/health");
    expect(h.body.status).toBe("ok");
    expect(h.headers["x-request-id"]).toBeTruthy();
    expect((await api().get("/ready")).body.db).toBe("ok");
    expect((await api().get("/metrics")).text).toContain("http_requests_total");
  });
  it("consistent error format for unknown route, bad id and malformed json", async () => {
    const t = await login("learner@edusphere.dev");
    expect((await api().get("/v1/nope").set(auth(t))).body.error.code).toBe("NOT_FOUND");
    expect((await api().get("/v1/courses/not-a-uuid").set(auth(t))).body.error.code).toBe("VALIDATION_ERROR");
    const m = await api().post("/v1/auth/login").set("content-type", "application/json").send("{bad");
    expect(m.body.error.code).toBe("MALFORMED_JSON");
    expect(JSON.stringify(m.body)).not.toMatch(/at .*\.ts/);
  });
  it("catalog paginates, filters and hides drafts from learners", async () => {
    const t = await login("learner@edusphere.dev");
    const r = await api().get("/v1/courses?page=1&pageSize=1").set(auth(t));
    expect(r.body.meta).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    const f = await api().get("/v1/courses?q=python").set(auth(t));
    expect(f.body.data.map((c: any) => c.title)).toEqual(["Python Foundations"]);
    expect((await api().get("/v1/courses?pageSize=1000").set(auth(t))).status).toBe(400);
  });
});
