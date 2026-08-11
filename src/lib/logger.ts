import pino from "pino";

import { env } from "../config/env.js";
import { LOGGER_REDACTION_CENSOR, LOGGER_REDACT_PATHS } from "./logger-redaction.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [...LOGGER_REDACT_PATHS],
    censor: LOGGER_REDACTION_CENSOR,
  },
});
