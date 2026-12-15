import express from "express";
import helmet from "helmet";
import cors from "cors";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { corsOrigins } from "./config";
import { pool } from "./db";
import { logger } from "./lib/logger";
import { errorHandler, notFound } from "./lib/errors";
import { inc, observe, render } from "./lib/metrics";
import { originCheck } from "./middleware/auth";
import { authRouter } from "./modules/auth";
import { coursesRouter, lessonsRouter } from "./modules/courses";
import { enrollRouter } from "./modules/enrollments";
import { assessmentsRouter } from "./modules/assessments";
import { assignmentsRouter } from "./modules/assignments";
import { certificatesRouter } from "./modules/certificates";
import { integrationsRouter } from "./modules/integrations";
import { adminRouter, notificationsRouter } from "./modules/admin";
import { aiRouter, internalRouter } from "./modules/ai";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const incoming = req.headers["x-request-id"];
    req.id = typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader("x-request-id", req.id);
    const start = performance.now();
    res.on("finish", () => {
      const route = (req.route?.path as string | undefined) ?? "unmatched";
      inc("http_requests_total", { method: req.method, status: res.statusCode });
      observe("http_request_duration_ms", performance.now() - start, { route: `${req.baseUrl}${route}` });
    });
    next();
  });
  app.use(pinoHttp({ logger, genReqId: (req) => (req as any).id, autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: corsOrigins, credentials: false, exposedHeaders: ["x-request-id"] }));

  app.get("/health", (_req, res) => res.json({ status: "ok", service: "edusphere-api", time: new Date().toISOString() }));
  app.get("/ready", async (_req, res) => {
    try { await pool.query("SELECT 1"); res.json({ status: "ready", db: "ok" }); }
    catch { res.status(503).json({ status: "not_ready", db: "down" }); }
  });
  app.get("/metrics", (_req, res) => res.type("text/plain").send(render()));

  const spec = path.join(__dirname, "..", "openapi.yaml");
  if (fs.existsSync(spec)) {
    const doc = YAML.parse(fs.readFileSync(spec, "utf8"));
    app.get("/openapi.json", (_req, res) => res.json(doc));
    app.use("/docs", swaggerUi.serve, swaggerUi.setup(doc));
  }

  const v1 = express.Router();
  v1.use(originCheck);
  v1.use(enrollRouter); // contains raw-body webhook route, must precede json parser
  v1.use(integrationsRouter);
  v1.use(express.json({ limit: "200kb" }));
  v1.use("/auth", authRouter);
  v1.use("/internal", internalRouter);
  v1.use(certificatesRouter); // has a public verify route: mount before routers that apply requireAuth globally
  v1.use("/courses", coursesRouter);
  v1.use("/lessons", lessonsRouter);
  v1.use(assessmentsRouter);
  v1.use(assignmentsRouter);
  v1.use(notificationsRouter);
  v1.use("/admin", adminRouter);
  v1.use("/ai", aiRouter);
  app.use("/v1", v1);

  app.use((_req, _res, next) => next(notFound("Route")));
  app.use(errorHandler);
  return app;
}
