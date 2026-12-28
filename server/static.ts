import express, { type Express } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";

/** Only the scripts shipped with the build may run, so text saved in the database can never become code. */
export function contentPolicy(html: string) {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(([, code]) => `'sha256-${crypto.createHash("sha256").update(code.replace(/\r\n/g, "\n")).digest("base64")}'`);
  return [
    "default-src 'self'", ["script-src 'self'", ...inline].join(" "), "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: http: https:", "font-src 'self' data:", "connect-src 'self' blob: data:", "media-src 'self' data: blob:",
    "worker-src 'self' blob:", "frame-src 'self' blob: data:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
}

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  const policy = contentPolicy(fs.readFileSync(path.resolve(distPath, "index.html"), "utf8"));

  // Revalidate the shell after updates. Never return HTML for a retired JS chunk.
  app.use(express.static(distPath,{setHeaders(res,file){
    if(file.endsWith(".html")){res.setHeader("Cache-Control","no-cache");res.setHeader("Content-Security-Policy",policy);}
  }}));
  app.use("/assets",(_req,res)=>res.sendStatus(404));

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.setHeader("Cache-Control","no-cache");
    res.setHeader("Content-Security-Policy",policy);
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
