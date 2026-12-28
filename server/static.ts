import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Revalidate the shell after updates. Never return HTML for a retired JS chunk.
  app.use(express.static(distPath,{setHeaders(res,file){
    if(file.endsWith(".html"))res.setHeader("Cache-Control","no-cache");
  }}));
  app.use("/assets",(_req,res)=>res.sendStatus(404));

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.setHeader("Cache-Control","no-cache");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
