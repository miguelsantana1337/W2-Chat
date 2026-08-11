import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { BillingService } from "../services/billing.service.js";

export function billingRouter(billing: BillingService) {
  const router=Router();
  router.get("/catalog",requireWorkspacePermission("settings.read"),async(_req,res,next)=>{try{res.json({data:await billing.catalog()});}catch(error){next(error);}});
  router.get("/status",requireWorkspacePermission("settings.read"),async(_req,res,next)=>{try{const context=getAuthContext(res);res.json({data:await billing.status(context.membership.workspace.id)});}catch(error){next(error);}});
  router.post("/checkout",requireWorkspacePermission("workspace.manage"),async(req,res,next)=>{try{const input=z.object({priceId:z.uuid(),returnPath:z.string().min(1).max(300),idempotencyKey:z.string().min(8).max(100).optional()}).parse(req.body);const context=getAuthContext(res);res.status(201).json({data:await billing.checkout({...input,workspaceId:context.membership.workspace.id,actorUserId:context.userId,role:context.membership.role})});}catch(error){next(error);}});
  router.post("/portal",requireWorkspacePermission("workspace.manage"),async(req,res,next)=>{try{const {returnPath}=z.object({returnPath:z.string().min(1).max(300)}).parse(req.body);const context=getAuthContext(res);res.json({data:await billing.portal({workspaceId:context.membership.workspace.id,role:context.membership.role,returnPath})});}catch(error){next(error);}});
  router.post("/sandbox/sessions/:id/complete",requireWorkspacePermission("workspace.manage"),async(req,res,next)=>{try{const context=getAuthContext(res);res.status(202).json({data:await billing.completeSandbox({workspaceId:context.membership.workspace.id,actorUserId:context.userId,role:context.membership.role,checkoutId:z.uuid().parse(req.params.id)})});}catch(error){next(error);}});
  router.get("/onboarding",requireWorkspacePermission("workspace.read"),async(_req,res,next)=>{try{const context=getAuthContext(res);res.json({data:await billing.onboarding(context.membership.workspace.id)});}catch(error){next(error);}});
  router.post("/onboarding/visibility",requireWorkspacePermission("workspace.read"),async(req,res,next)=>{try{const {dismissed}=z.object({dismissed:z.boolean()}).parse(req.body);const context=getAuthContext(res);await billing.setOnboardingVisibility(context.membership.workspace.id,context.userId,dismissed);res.status(204).send();}catch(error){next(error);}});
  return router;
}
