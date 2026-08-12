import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";

import { errorHandler } from "./middleware/error-handler.js";
import type { LeadRepository } from "./repositories/lead.repository.js";
import type { WebhookRepository } from "./repositories/webhook.repository.js";
import { internalRouter } from "./routes/internal.routes.js";
import { metaWebhookRouter, type RawBodyRequest } from "./routes/meta-webhook.routes.js";
import type { WebhookWorker } from "./services/webhook-worker.js";
import type { SettingsService } from "./services/settings.service.js";
import type { MetaClient } from "./services/meta-client.js";
import type { OutboundDispatcher } from "./services/outbound-dispatcher.js";
import type { MediaCaptureWorker } from "./services/media-capture-worker.js";
import type { MediaCaptureRepository } from "./repositories/media-capture.repository.js";
import type { OperationsRepository } from "./repositories/operations.repository.js";
import type { IdentityRepository } from "./repositories/identity.repository.js";
import type { AuthService } from "./services/auth.service.js";
import type { PlatformRepository } from "./repositories/platform.repository.js";
import { authRouter } from "./routes/auth.routes.js";
import { cronRouter } from "./routes/cron.routes.js";
import { requireUserSession, requireWorkspaceContext } from "./middleware/user-auth.js";
import { requireSameOrigin } from "./middleware/same-origin.js";
import { logger } from "./lib/logger.js";
import { resolveRequestId } from "./lib/request-context.js";
import { requirePlatformUser } from "./middleware/platform-auth.js";
import { platformRouter } from "./routes/platform.routes.js";
import { channelRouter } from "./routes/channel.routes.js";
import { channelOAuthCallbackRouter } from "./routes/channel-oauth-callback.routes.js";
import type { MetaChannelService } from "./services/meta-channel.service.js";
import type { GenericDomainService } from "./services/generic-domain.service.js";
import { genericDomainRouter } from "./routes/generic-domain.routes.js";
import type { FlowEngineService } from "./services/flow-engine.service.js";
import { flowRuntimeRouter } from "./routes/flow-runtime.routes.js";
import type { FlowJobWorker } from "./services/flow-job-worker.js";
import type { IntegrationCredentialRepository } from "./repositories/integration-credential.repository.js";
import { integrationCredentialRouter } from "./routes/integration-credential.routes.js";
import type { CrmService } from "./services/crm.service.js";
import { crmRouter } from "./routes/crm.routes.js";
import type { ContactDataJobWorker } from "./services/contact-data-job-worker.js";
import type { InboxService } from "./services/inbox.service.js";
import { inboxRouter } from "./routes/inbox.routes.js";
import type { AutomationService } from "./services/automation.service.js";
import { automationRouter } from "./routes/automation.routes.js";
import type { AnalyticsService } from "./services/analytics.service.js";
import type { AnalyticsWorker } from "./services/analytics-worker.js";
import { analyticsRouter } from "./routes/analytics.routes.js";
import type { BillingService } from "./services/billing.service.js";
import type { BillingWorker } from "./services/billing-worker.js";
import type { NotificationRepository } from "./repositories/notification.repository.js";
import type { NotificationWorker } from "./services/notification-worker.js";
import { billingRouter } from "./routes/billing.routes.js";
import { billingWebhookRouter } from "./routes/billing-webhook.routes.js";
import { statusRouter } from "./routes/status.routes.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emailWebhookRouter } from "./routes/email-webhook.routes.js";
import type { GovernanceRepository } from "./repositories/governance.repository.js";
import type { GovernanceWorker } from "./services/governance-worker.js";
import { governanceRouter } from "./routes/governance.routes.js";

export interface AppDependencies {
  leads: LeadRepository;
  events: WebhookRepository;
  worker: WebhookWorker;
  settings: SettingsService;
  metaChannels: MetaChannelService;
  domain: GenericDomainService;
  flowEngine: FlowEngineService;
  flowJobs: FlowJobWorker;
  integrationCredentials: IntegrationCredentialRepository;
  crm: CrmService;
  contactDataJobs: ContactDataJobWorker;
  inbox: InboxService;
  automation: AutomationService;
  analytics: AnalyticsService;
  analyticsWorker: AnalyticsWorker;
  billing: BillingService;
  billingWorker: BillingWorker;
  notifications: NotificationRepository;
  notificationWorker: NotificationWorker;
  database: SupabaseClient;
  governance: GovernanceRepository;
  governanceWorker: GovernanceWorker;
  meta: MetaClient;
  outbox: OutboundDispatcher;
  mediaWorker: MediaCaptureWorker;
  media: MediaCaptureRepository;
  operations: OperationsRepository;
  identities: IdentityRepository;
  auth: AuthService;
  platform: PlatformRepository;
}

export function createApp(dependencies: AppDependencies) {
  const app = express();
  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          imgSrc: ["'self'", "data:", "https:"],
        },
      },
    }),
  );
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const requestId = resolveRequestId(req.headers["x-request-id"]);
        res.setHeader("x-request-id", requestId);
        return requestId;
      },
      autoLogging: {
        ignore: (req) => req.url?.startsWith("/channels/instagram/oauth/callback") ?? false,
      },
    }),
  );
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buffer) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buffer);
      },
    }),
  );

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });
  app.use("/status", statusRouter(dependencies.database));
  app.use("/auth", authRouter(dependencies.auth, dependencies.identities, dependencies.notifications));
  app.use(
    "/channels",
    channelOAuthCallbackRouter(dependencies.auth, dependencies.metaChannels),
  );
  app.use(
    "/api/cron",
    cronRouter(dependencies.worker, dependencies.mediaWorker, dependencies.outbox, dependencies.flowJobs, dependencies.contactDataJobs, dependencies.analyticsWorker, dependencies.billingWorker, dependencies.notificationWorker, dependencies.governanceWorker),
  );
  app.use(
    "/governance",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    governanceRouter(dependencies.governance, dependencies.governanceWorker, dependencies.auth),
  );
  app.use(
    "/webhooks/meta",
    metaWebhookRouter(
      dependencies.events,
      dependencies.worker,
      dependencies.mediaWorker,
      dependencies.outbox,
      dependencies.settings,
      dependencies.metaChannels,
    ),
  );
  app.use("/webhooks/billing", billingWebhookRouter(dependencies.billing, dependencies.billingWorker, dependencies.notificationWorker));
  app.use("/webhooks/email", emailWebhookRouter(dependencies.notifications));
  app.use(
    "/channels",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    channelRouter(dependencies.metaChannels),
  );
  app.use(
    "/domain/credentials",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    integrationCredentialRouter(dependencies.integrationCredentials),
  );
  app.use(
    "/domain/executions",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    flowRuntimeRouter(dependencies.flowEngine),
  );
  app.use(
    "/billing",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    billingRouter(dependencies.billing),
  );
  app.use(
    "/analytics",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    analyticsRouter(dependencies.analytics),
  );
  app.use(
    "/automation",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    automationRouter(dependencies.automation),
  );
  app.use(
    "/inbox",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    inboxRouter(dependencies.inbox),
  );
  app.use(
    "/crm",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    crmRouter(dependencies.crm),
  );
  app.use(
    "/domain",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    genericDomainRouter(dependencies.domain),
  );
  app.use(
    "/platform",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requirePlatformUser(dependencies.platform),
    platformRouter(dependencies.platform, dependencies.governance),
  );
  app.use(
    "/internal",
    requireSameOrigin,
    requireUserSession(dependencies.auth),
    requireWorkspaceContext(dependencies.identities),
    internalRouter(
      dependencies.leads,
      dependencies.settings,
      dependencies.meta,
      dependencies.media,
      dependencies.operations,
    ),
  );

  const webDirectory = resolve(process.cwd(), "public");
  const webIndex = resolve(webDirectory, "index.html");
  if (existsSync(webIndex)) {
    app.use(express.static(webDirectory, { index: false, maxAge: "1h" }));
    app.get(/^(?!\/(?:health|status|webhooks|internal|auth|platform|channels|domain|billing|analytics|automation|inbox|crm|governance|api)(?:\/|$)).*/, (_req, res) => {
      res.sendFile(webIndex);
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found", message: "Rota não encontrada." });
  });
  app.use(errorHandler);

  return app;
}

/**
 * A Vercel detecta src/app.ts antes de src/server.ts como entrypoint Express.
 * O import dinâmico evita um ciclo durante o bootstrap local, onde server.ts
 * importa createApp deste módulo para montar as dependências.
 */
export default async function vercelHandler(req: express.Request, res: express.Response) {
  const { default: app } = await import("./server.js");
  return app(req, res);
}
