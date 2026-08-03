import pino from "pino";

import { env } from "../config/env.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.x-hub-signature-256",
      "access_token",
      "token",
    ],
    censor: "[REDACTED]",
  },
});

