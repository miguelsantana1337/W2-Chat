import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import { logger } from "../lib/logger.js";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const appError = error instanceof AppError
    ? error
    : error instanceof ZodError
      ? new AppError("Dados inválidos", 400, "VALIDATION_ERROR", error.issues)
      : new AppError("Erro interno do servidor", 500, "INTERNAL_ERROR");

  logger.error(
    {
      err: error,
      requestId: res.getHeader("x-request-id"),
      method: req.method,
      path: req.path,
    },
    "Requisição encerrada com erro",
  );

  res.status(appError.statusCode).json({
    error: appError.code,
    message: appError.message,
    requestId: req.id,
    ...((env.NODE_ENV === "development" || appError.exposeDetails) && appError.details
      ? { details: appError.details }
      : {}),
  });
};
