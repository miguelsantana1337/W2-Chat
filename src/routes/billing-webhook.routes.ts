import { Router } from "express";

import { scheduleBackground } from "../lib/background.js";
import type { RawBodyRequest } from "./meta-webhook.routes.js";
import type { BillingService } from "../services/billing.service.js";
import type { BillingWorker } from "../services/billing-worker.js";
import type { NotificationWorker } from "../services/notification-worker.js";

export function billingWebhookRouter(billing:BillingService,worker:BillingWorker,notifications:NotificationWorker){const router=Router();
  router.post("/",async(req:RawBodyRequest,res,next)=>{try{if(!req.rawBody)throw new Error("BILLING_RAW_BODY_REQUIRED");const result=await billing.receive(req.rawBody,req.header("x-w2-billing-signature"));scheduleBackground(worker.runUntilIdle().then(()=>notifications.runUntilIdle()));res.status(200).json({received:true,duplicate:result.duplicate});}catch(error){next(error);}});return router;}
