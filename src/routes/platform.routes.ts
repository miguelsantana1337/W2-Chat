import { Router } from "express";
import { z } from "zod";

import { getPlatformIdentity, requirePlatformRoles } from "../middleware/platform-auth.js";
import type { PlatformRepository } from "../repositories/platform.repository.js";
import type { GovernanceRepository } from "../repositories/governance.repository.js";
import { featureFlags } from "../config/runtime-feature-flags.js";
import { AppError } from "../lib/app-error.js";

const uuidSchema = z.uuid();
const grantSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  durationMinutes: z.number().int().min(5).max(480).default(60),
});
const betaSchema = z.object({
  status: z.enum(["enabled", "revoked", "graduated"]), operationalOwnerUserId: z.uuid(),
  allowedData: z.array(z.string().trim().min(1).max(80)).max(30), supportChannel: z.string().trim().min(3).max(300),
  onboardingChecklist: z.record(z.string(), z.boolean()),
});
const billingPlanSchema=z.object({planKey:z.string().regex(/^[a-z][a-z0-9_]{1,49}$/),name:z.string().trim().min(1).max(100),description:z.string().trim().max(500),
  trialDays:z.number().int().min(0).max(365),graceDays:z.number().int().min(0).max(90),provider:z.string().trim().min(1).max(50),environment:z.enum(["sandbox","production"]),
  externalPriceId:z.string().trim().min(1).max(200),currency:z.string().regex(/^[A-Z]{3}$/),amountMinor:z.number().int().nonnegative(),interval:z.enum(["month","year"]),entitlements:z.array(z.object({
    featureKey:z.string().trim().min(1).max(100),meterKey:z.string().trim().min(1).max(100).optional(),meterVersion:z.number().int().positive().optional(),allowance:z.number().int().nonnegative().nullable().optional(),
    enforcement:z.enum(["warn","degrade","block"]),explanation:z.string().trim().min(1).max(500)})).max(100)});
const statusIncidentSchema = z.object({
  title: z.string().trim().min(3).max(160),
  publicSummary: z.string().trim().min(10).max(1_000),
  status: z.enum(["investigating", "identified", "monitoring", "resolved"]),
  severity: z.enum(["minor", "major", "critical"]),
  startedAt: z.iso.datetime({ offset: true }),
});
const decisionSchema=z.object({title:z.string().trim().min(3).max(200),status:z.enum(["proposed","approved","rejected","superseded"]),parameters:z.record(z.string(),z.unknown()),rationale:z.string().trim().min(10).max(2000),ownerUserId:z.uuid()});
const retentionPolicySchema=z.object({workspaceId:z.uuid().optional(),category:z.enum(["messages","media","events","audit","exports","technical_logs","backups"]),retentionDays:z.number().int().min(1).max(3650),action:z.enum(["anonymize","delete","external_delete"]),status:z.enum(["draft","approved"]),legalBasis:z.string().trim().min(10).max(1000),proposalNote:z.string().trim().min(10).max(1000)});
const evidenceSchema=z.object({releaseKey:z.string().trim().min(3).max(100),evidenceKey:z.string().trim().min(3).max(120),environment:z.enum(["local","ci","staging","production","isolated_restore"]),result:z.enum(["pending","pass","fail","accepted_risk"]),executor:z.string().trim().min(2).max(200),executedAt:z.iso.datetime({offset:true}),datasetKind:z.string().trim().min(2).max(100),artifactReference:z.string().trim().max(1000).optional(),findingReference:z.string().trim().max(500).optional(),expiresAt:z.iso.datetime({offset:true}).optional(),metadata:z.record(z.string(),z.unknown()).default({}),approvedBy:z.uuid().optional()});
const capabilitySchema=z.object({commercialFeature:z.string().trim().min(3).max(200),requiredPermissions:z.array(z.string().min(1).max(100)).max(30),endpointInventory:z.array(z.string().min(1).max(300)).max(50),featureFlag:z.string().min(1).max(100),reviewStatus:z.enum(["not_submitted","submitted","approved","rejected","expired"]),liveTestStatus:z.enum(["not_run","passed","failed"]),evidenceReference:z.string().max(1000).optional(),reviewedAt:z.iso.datetime({offset:true}).optional(),nextReviewAt:z.iso.datetime({offset:true}).optional(),ownerUserId:z.uuid()});
const exerciseSchema=z.object({kind:z.enum(["restore","load","rollback","secret_rotation","tenant_isolation"]),environment:z.string().min(2).max(100),status:z.enum(["planned","running","passed","failed"]),startedAt:z.iso.datetime({offset:true}).optional(),completedAt:z.iso.datetime({offset:true}).optional(),rpoMinutes:z.number().int().nonnegative().optional(),rtoMinutes:z.number().int().nonnegative().optional(),peakRequests:z.number().int().nonnegative().optional(),p95Ms:z.number().int().nonnegative().optional(),lostEvents:z.number().int().nonnegative().optional(),duplicateEvents:z.number().int().nonnegative().optional(),crossTenantViolations:z.number().int().nonnegative().optional(),artifactReference:z.string().max(1000).optional(),approvedBy:z.uuid().optional(),notes:z.string().max(2000).default("")});
const releaseSchema=z.object({releaseKey:z.string().regex(/^[a-z0-9][a-z0-9._-]{2,99}$/),commitSha:z.string().regex(/^[0-9a-f]{7,64}$/),changeRecord:z.string().min(20).max(4000),rollbackPlan:z.string().min(20).max(4000),abortCriteria:z.array(z.string().min(5).max(500)).min(4).max(30),ownerUserId:z.uuid()});

export function platformRouter(platform: PlatformRepository, governance: GovernanceRepository) {
  const router = Router();

  router.get("/session", (_req, res) => {
    res.json({ data: getPlatformIdentity(res) });
  });

  router.get("/workspaces", async (_req, res, next) => {
    try {
      res.json({ data: await platform.listWorkspaces() });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/workspaces/:id/support-access",
    requirePlatformRoles("super_admin", "support"),
    async (req, res, next) => {
      try {
        const workspaceId = uuidSchema.parse(req.params.id);
        const input = grantSchema.parse(req.body);
        const identity = getPlatformIdentity(res);
        const grant = await platform.grantSupportAccess({
          actorUserId: identity.userId,
          workspaceId,
          reason: input.reason,
          expiresAt: new Date(Date.now() + input.durationMinutes * 60_000).toISOString(),
          requestId: String(req.id),
        });
        res.status(201).json({ data: grant });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/workspaces/:id/diagnostics",
    requirePlatformRoles("super_admin", "support"),
    async (req, res, next) => {
    try {
      const workspaceId = uuidSchema.parse(req.params.id);
      const grantId = uuidSchema.parse(req.query.grantId);
      const identity = getPlatformIdentity(res);
      const data = await platform.getWorkspaceDiagnostics({
        actorUserId: identity.userId,
        workspaceId,
        grantId,
        requestId: String(req.id),
      });
      res.json({ data });
    } catch (error) {
      next(error);
    }
    },
  );

  router.put("/workspaces/:id/beta", requirePlatformRoles("super_admin"), async (req, res, next) => {
    try { const input = betaSchema.parse(req.body); const identity = getPlatformIdentity(res); res.json({ data: await platform.configureBeta({
      ...input, workspaceId: uuidSchema.parse(req.params.id), actorUserId: identity.userId,
    }) }); } catch (error) { next(error); }
  });

  router.get("/workspaces/:id/executions/:executionId", requirePlatformRoles("super_admin", "support"), async (req, res, next) => {
    try { const identity = getPlatformIdentity(res); res.json({ data: await platform.findExecutionByCorrelation({
      actorUserId: identity.userId, workspaceId: uuidSchema.parse(req.params.id),
      executionId: uuidSchema.parse(req.params.executionId), grantId: uuidSchema.parse(req.query.grantId),
    }) }); } catch (error) { next(error); }
  });

  router.put("/billing/plans/:key",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const input=billingPlanSchema.parse({...req.body,planKey:req.params.key});res.json({data:await platform.configureBillingPlan({...input,actorUserId:identity.userId})});}catch(error){next(error);}});

  router.put("/status/incidents/:key", requirePlatformRoles("super_admin"), async (req, res, next) => {
    try {
      const incidentKey = z.string().regex(/^[a-z0-9][a-z0-9_-]{2,79}$/).parse(req.params.key);
      const input = statusIncidentSchema.parse(req.body);
      const identity = getPlatformIdentity(res);
      res.json({ data: await platform.configureStatusIncident({ ...input, incidentKey, actorUserId: identity.userId }) });
    } catch (error) { next(error); }
  });

  router.put("/governance/decisions/:key",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const input=decisionSchema.parse(req.body);res.json({data:await governance.configureDecision({...input,decisionKey:z.string().regex(/^DEC-[0-9]{3}$/).parse(req.params.key),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.post("/governance/retention-policies",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);res.status(201).json({data:await governance.configureRetentionPolicy({...retentionPolicySchema.parse(req.body),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.post("/governance/legal-holds",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const input=z.object({workspaceId:z.uuid(),category:z.enum(["all","messages","media","events","audit","exports","technical_logs","backups","subject"]),contactId:z.uuid().optional(),reason:z.string().min(10).max(1000),legalBasis:z.string().min(10).max(1000),expiresAt:z.iso.datetime({offset:true}).optional(),approverUserId:z.uuid()}).parse(req.body);res.status(201).json({data:await governance.createLegalHold({...input,actorUserId:identity.userId})});}catch(error){next(error);}});
  router.post("/governance/workspace-deletions/:id/approve",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);res.json({data:await governance.approveWorkspaceDeletion(uuidSchema.parse(req.params.id),identity.userId)});}catch(error){next(error);}});
  router.post("/governance/retention-jobs/:id/external-completion",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const{externalReference}=z.object({externalReference:z.string().trim().min(10).max(1000)}).parse(req.body);res.json({data:await governance.completeExternalRetention(uuidSchema.parse(req.params.id),identity.userId,externalReference)});}catch(error){next(error);}});
  router.post("/ga/evidence",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);res.status(201).json({data:await governance.recordEvidence({...evidenceSchema.parse(req.body),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.put("/meta/capabilities/:key",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{res.json({data:await governance.configureCapability({...capabilitySchema.parse(req.body),capabilityKey:z.string().regex(/^[a-z0-9][a-z0-9._-]{2,99}$/).parse(req.params.key)})});}catch(error){next(error);}});
  router.put("/security/findings/:key",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const input=z.object({severity:z.enum(["low","medium","high","critical"]),title:z.string().trim().min(3).max(300),status:z.enum(["open","fixed","accepted_risk","false_positive"]),ownerUserId:z.uuid(),dueAt:z.iso.datetime({offset:true}).optional(),acceptanceRationale:z.string().trim().min(20).max(2000).optional()}).parse(req.body);res.json({data:await governance.recordSecurityFinding({...input,findingKey:z.string().regex(/^[A-Z0-9][A-Z0-9._-]{2,99}$/).parse(req.params.key),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.put("/ga/exercises/:key",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);res.json({data:await governance.recordExercise({...exerciseSchema.parse(req.body),exerciseKey:z.string().regex(/^[a-z0-9][a-z0-9._-]{2,99}$/).parse(req.params.key),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.get("/ga/releases/:key/readiness",requirePlatformRoles("super_admin","viewer"),async(req,res,next)=>{try{res.json({data:await governance.gaReadiness(z.string().min(3).max(100).parse(req.params.key))});}catch(error){next(error);}});
  router.post("/ga/releases",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{res.status(201).json({data:await governance.createRelease(releaseSchema.parse(req.body))});}catch(error){next(error);}});
  router.post("/ga/releases/:key/transition",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const identity=getPlatformIdentity(res);const input=z.object({target:z.enum(["ready","rolling_out","paused","rolled_back","completed"]),percentage:z.number().int().min(0).max(100).optional(),reason:z.string().min(10).max(1000).optional()}).parse(req.body);res.json({data:await governance.transitionRelease({...input,releaseKey:z.string().min(3).max(100).parse(req.params.key),actorUserId:identity.userId})});}catch(error){next(error);}});
  router.put("/ga/releases/:key/cohorts/:workspaceId",requirePlatformRoles("super_admin"),async(req,res,next)=>{try{const workspaceId=uuidSchema.parse(req.params.workspaceId);const input=z.object({cohortKey:z.string().min(2).max(100),status:z.enum(["planned","enabled","disabled","aborted","completed"]),healthSnapshot:z.record(z.string(),z.unknown()).default({})}).parse(req.body);if(input.status==="enabled"&&!featureFlags.isEnabled("gaRollout",workspaceId))throw new AppError("Flag gaRollout não habilitada para o workspace.",409,"GA_ROLLOUT_FLAG_REQUIRED");res.json({data:await governance.configureCohort({...input,releaseKey:z.string().min(3).max(100).parse(req.params.key),workspaceId})});}catch(error){next(error);}});

  return router;
}
