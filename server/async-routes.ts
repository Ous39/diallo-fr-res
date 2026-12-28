// Express 4 ignores rejected promises. A database error raised in an async
// handler or middleware would otherwise stop the whole POS process.
import Layer from "express/lib/router/layer.js";
import type { NextFunction, Request, Response } from "express";

Layer.prototype.handle_request = function handleRequest(this: { handle: Function }, req: Request, res: Response, next: NextFunction) {
  const handler = this.handle;
  if (handler.length > 3) return next(); // error handlers are called separately
  try {
    const result = handler(req, res, next);
    if (result && typeof result.catch === "function")
      result.catch((error: unknown) => next(error || new Error("Request failed")));
  } catch (error) { next(error); }
};
