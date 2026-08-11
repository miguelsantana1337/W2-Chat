import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import type { NotificationRepository } from "../repositories/notification.repository.js";
import type { RawBodyRequest } from "./meta-webhook.routes.js";

export function emailWebhookRouter(notifications:NotificationRepository){const router=Router();router.post("/",async(req:RawBodyRequest,res,next)=>{try{
  if(!env.TRANSACTIONAL_EMAIL_WEBHOOK_SECRET||!req.rawBody)throw new AppError("Webhook de e-mail não configurado.",503,"EMAIL_WEBHOOK_NOT_CONFIGURED");
  const received=req.header("x-w2-email-signature");const actual=received?.startsWith("sha256=")?Buffer.from(received.slice(7),"hex"):Buffer.alloc(0);
  const expected=Buffer.from(createHmac("sha256",env.TRANSACTIONAL_EMAIL_WEBHOOK_SECRET).update(req.rawBody).digest("hex"),"hex");
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new AppError("Assinatura de e-mail inválida.",401,"EMAIL_SIGNATURE_INVALID");
  const input=z.object({providerMessageId:z.string().min(1).max(300),status:z.enum(["accepted","bounced"])}).strict().parse(req.body);
  await notifications.recordProviderStatus(input.providerMessageId,input.status);res.json({received:true});
}catch(error){next(error);}});return router;}
