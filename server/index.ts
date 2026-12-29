import "dotenv/config";
import {pool} from "./db";
import { productionIssues, uploadsAccessible } from "./services/deployment";
import "./async-routes";
import compression from "compression";
import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";


const app = express();
app.disable("x-powered-by");
// Errors outside a request (timers, idle connections) are logged, never fatal during a sale.
process.on("unhandledRejection", reason => console.error("Unhandled rejection", reason instanceof Error ? reason.message : "unknown"));
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Lists such as the sales history are large and repetitive: compressed they are about ten times smaller.
app.use(compression());
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000");
  if (req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});

type RateBucket = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucket>();

function limitSensitiveRoutes(req: Request, res: Response, next: NextFunction) {
  const isSensitive =
    req.path.startsWith("/api/auth") ||
    req.path.startsWith("/api/guest/") ||
    req.path === "/api/objects/product-image" ||
    req.path.includes("/receipt/share") ||
    /^\/api\/(?:orders|sales)\/\d+\/(?:receipt\/)?(pdf|image)$/.test(req.path) ||
    req.path.includes("/share/whatsapp") ||
    req.path.includes("/share/email") ||
    req.path.includes("/share/sms");

  if (!isSensitive) return next();

  const windowMs = Number(process.env.SENSITIVE_ROUTE_RATE_WINDOW_MS || 60_000);
  const maxHits = Number(process.env.SENSITIVE_ROUTE_RATE_MAX || 60);
  for (const [key, value] of rateBuckets) {
    if (value.resetAt <= Date.now()) rateBuckets.delete(key);
  }
  // Customer catalogue traffic and opening a shared link must not lock out a cashier.
  const group = req.path.startsWith("/api/auth") ? "auth"
    : req.path.startsWith("/api/guest/") ? "guest"
    : req.path.startsWith("/receipt/share/") ? "public-receipt"
    : (req.path.endsWith("/pdf") || req.path.endsWith("/image")) ? "receipt-pdf"
    : req.path === "/api/objects/product-image" ? "upload" : "staff-share";
  const key = `${req.ip || "unknown"}:${group}`;
  if (!rateBuckets.has(key) && rateBuckets.size >= 10000) return res.status(503).json({message: "Please retry later"});
  const now = Date.now();
  const bucket = rateBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return next();
  }

  bucket.count += 1;
  if (bucket.count > maxHits) {
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({ message: "Too many requests. Please wait and try again." });
  }

  return next();
}

app.use(limitSensitiveRoutes);
// Browser-initiated cross-site writes must not carry authenticated sessions.
app.use((req,res,next)=>{
  if (['POST','PUT','PATCH','DELETE'].includes(req.method) && req.path.startsWith('/api/') && req.get('Sec-Fetch-Site') === 'cross-site') {
    return res.status(403).json({message:'Cross-site request denied'});
  }
  next();
});

app.use(
  express.json({
    limit: process.env.JSON_BODY_LIMIT || "2mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false, limit: process.env.FORM_BODY_LIMIT || "2mb" }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

// Log request metadata only. Never retain the JSON response or share tokens.
app.use((req, res, next) => {
  if(req.path.startsWith("/api/")){
    const start=Date.now(), path=req.path.replace(/(\/api\/guest\/orders\/)[^/]+/,"$1[private]");
    res.once("finish",()=>log(`${req.method} ${path} ${res.statusCode} in ${Date.now()-start}ms`));
  }
  next();
});

(async () => {
  if (process.env.NODE_ENV === "production") {
    const issues=productionIssues(process.env);
    if(issues.length) {
      for (const issue of issues) console.error("Production setup:",issue);
      process.exit(1);
    }
  }
  if (process.env.ENABLE_SEED_DATA === "true") {
    throw new Error("Demo seeding disabled for this client edition");
  }
  app.get("/healthz", (_req, res) => res.json({status: "ok", release: "1.0.0-rc.16"}));
  // Keep liveness cheap. Only the readiness endpoint touches the database.
  app.get("/readyz", async (_req,res)=>{
    res.set("Cache-Control","no-store");
    try {
      const probe = {
        text:"select s.checkout_request_id, s.cancelled_at, o.sale_id, c.locked_period, a.action_key, p.barcode from sales s, orders o, cash_settlements c, action_permissions a, products p limit 0",
        query_timeout:3000,
      };
      await pool.query(probe);
      if (process.env.NODE_ENV==="production") await pool.query("select sid,sess,expire from public.session limit 0");
      if (!uploadsAccessible()) throw Error("Storage unavailable");
      res.json({status:"ready"});
    } catch {res.status(503).json({status:"unavailable"});}
  });
  await registerRoutes(httpServer, app);
  app.use("/api", (_req, res) => res.status(404).json({message: "Not found"}));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = status >= 500 ? "Internal Server Error" : (err.message || "Request failed");

    console.error("Request failed",status,err.code || err.name || "error");
    if (!res.headersSent) {
      res.status(status).json({ message });
    }
  });

  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  const port = parseInt(process.env.PORT || "5020", 10);
  const host =
    process.env.HOST ||
    "127.0.0.1";

  // Windows may resolve localhost to ::1 before 127.0.0.1. Keep both
  // listeners local and serve the same sessions, routes and Vite upgrades.
  if (host === "127.0.0.1" && process.env.NODE_ENV !== "production") {
    const ipv6=createServer(app);
    ipv6.on("upgrade",(req,socket,head)=>{
      if(!httpServer.emit("upgrade",req,socket,head))socket.destroy();
    });
    ipv6.on("error",(error:NodeJS.ErrnoException)=>{
      console.warn("IPv6 loopback unavailable ("+error.code+"). Use http://127.0.0.1:"+port+"/staff");
    });
    httpServer.once("listening",()=>{
      ipv6.listen({host:"::1",port,ipv6Only:true},()=>log("Local staff login http://localhost:"+port+"/staff"));
    });
    httpServer.once("close",()=>{if(ipv6.listening)ipv6.close();});
  }

  httpServer.listen(
    {
      port,
      host,
      ...(process.platform === "win32" ? {} : { reusePort: true }),
    },
    () => {
      log(`serving on http://${host}:${port}`);
    },
  );
})();
