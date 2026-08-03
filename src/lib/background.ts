import { waitUntil } from "@vercel/functions";

import { logger } from "./logger.js";

export function scheduleBackground(task: Promise<unknown>) {
  if (process.env.VERCEL) {
    waitUntil(task);
    return;
  }

  void task.catch((error) => {
    logger.error({ err: error }, "Tarefa em segundo plano falhou");
  });
}

