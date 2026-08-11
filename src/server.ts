import { createServer } from "node:http";

import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { supabase } from "./lib/supabase.js";
import { LeadRepository } from "./repositories/lead.repository.js";
import { WebhookRepository } from "./repositories/webhook.repository.js";
import { OutboxRepository } from "./repositories/outbox.repository.js";
import { MediaCaptureRepository } from "./repositories/media-capture.repository.js";
import { OperationsRepository } from "./repositories/operations.repository.js";
import { IdentityRepository } from "./repositories/identity.repository.js";
import { SettingsRepository } from "./repositories/settings.repository.js";
import { ConversationService } from "./services/conversation.service.js";
import { MetaClient } from "./services/meta-client.js";
import { WebhookWorker } from "./services/webhook-worker.js";
import { SettingsService } from "./services/settings.service.js";
import { OutboundDispatcher } from "./services/outbound-dispatcher.js";
import { MediaCaptureWorker } from "./services/media-capture-worker.js";
import { AuthService } from "./services/auth.service.js";
import { PlatformRepository } from "./repositories/platform.repository.js";
import { ChannelRepository } from "./repositories/channel.repository.js";
import { MetaChannelService } from "./services/meta-channel.service.js";
import { GenericDomainRepository } from "./repositories/generic-domain.repository.js";
import { GenericDomainService } from "./services/generic-domain.service.js";
import { FlowRuntimeRepository } from "./repositories/flow-runtime.repository.js";
import { FlowEngineService } from "./services/flow-engine.service.js";
import { ChannelPolicyService } from "./services/channel-policy.service.js";
import { FlowJobWorker } from "./services/flow-job-worker.js";
import { IntegrationCredentialRepository } from "./repositories/integration-credential.repository.js";
import { ProtectedWebhookService } from "./services/protected-webhook.service.js";
import { CrmRepository } from "./repositories/crm.repository.js";
import { CrmService } from "./services/crm.service.js";
import { ContactDataJobWorker } from "./services/contact-data-job-worker.js";
import { InboxRepository } from "./repositories/inbox.repository.js";
import { InboxService } from "./services/inbox.service.js";
import { AutomationRepository } from "./repositories/automation.repository.js";
import { AutomationService } from "./services/automation.service.js";
import { AnalyticsRepository } from "./repositories/analytics.repository.js";
import { AnalyticsService } from "./services/analytics.service.js";
import { AnalyticsWorker } from "./services/analytics-worker.js";
import { BillingRepository } from "./repositories/billing.repository.js";
import { BillingService } from "./services/billing.service.js";
import { BillingWorker } from "./services/billing-worker.js";
import { NotificationRepository } from "./repositories/notification.repository.js";
import { NotificationWorker } from "./services/notification-worker.js";
import { createBillingAdapter } from "./billing/adapter.js";
import { GovernanceRepository } from "./repositories/governance.repository.js";
import { GovernanceWorker } from "./services/governance-worker.js";

const leads = new LeadRepository(supabase);
const events = new WebhookRepository(supabase);
const outboxRepository = new OutboxRepository(supabase);
const media = new MediaCaptureRepository(supabase);
const operations = new OperationsRepository(supabase);
const identities = new IdentityRepository(supabase);
const auth = new AuthService(identities, supabase);
const platform = new PlatformRepository(supabase);
const channels = new ChannelRepository(supabase);
const genericDomainRepository = new GenericDomainRepository(supabase);
const domain = new GenericDomainService(genericDomainRepository);
const crmRepository = new CrmRepository(supabase);
const crm = new CrmService(crmRepository, domain, genericDomainRepository);
const contactDataJobs = new ContactDataJobWorker(crmRepository);
const flowRuntimeRepository = new FlowRuntimeRepository(supabase);
const integrationCredentials = new IntegrationCredentialRepository(supabase);
const protectedWebhooks = new ProtectedWebhookService(integrationCredentials);
const flowEngine = new FlowEngineService(flowRuntimeRepository, protectedWebhooks);
const automationRepository = new AutomationRepository(supabase);
const automation = new AutomationService(automationRepository, domain, genericDomainRepository, flowEngine);
const analyticsRepository = new AnalyticsRepository(supabase);
const analytics = new AnalyticsService(analyticsRepository);
const analyticsWorker = new AnalyticsWorker(analyticsRepository);
const billingRepository = new BillingRepository(supabase);
const notificationRepository = new NotificationRepository(supabase);
const billing = new BillingService(billingRepository, createBillingAdapter());
const billingWorker = new BillingWorker(billingRepository, notificationRepository);
const notificationWorker = new NotificationWorker(notificationRepository);
const governance = new GovernanceRepository(supabase);
const governanceWorker = new GovernanceWorker(governance);
const inboxRepository = new InboxRepository(supabase);
const inbox = new InboxService(inboxRepository, flowEngine);
const flowJobs = new FlowJobWorker(flowRuntimeRepository, flowEngine);
const channelPolicy = new ChannelPolicyService(flowRuntimeRepository);
const settingsRepository = new SettingsRepository(supabase);
const settings = new SettingsService(settingsRepository);
const metaChannels = new MetaChannelService(channels, identities);
const meta = new MetaClient(metaChannels);
const conversations = new ConversationService(leads, settings, domain, automation);
const worker = new WebhookWorker(events, conversations);
const outbox = new OutboundDispatcher(outboxRepository, meta, domain, channelPolicy);
const mediaWorker = new MediaCaptureWorker(media);
const app = createApp({
  leads,
  events,
  worker,
  outbox,
  mediaWorker,
  media,
  operations,
  identities,
  auth,
  platform,
  settings,
  metaChannels,
  domain,
  flowEngine,
  flowJobs,
  integrationCredentials,
  crm,
  contactDataJobs,
  inbox,
  automation,
  analytics,
  analyticsWorker,
  billing,
  billingWorker,
  notifications: notificationRepository,
  notificationWorker,
  database: supabase,
  governance,
  governanceWorker,
  meta,
});

if (!process.env.VERCEL) {
  const server = createServer(app);

  server.listen(env.PORT, () => {
    worker.start();
    outbox.start();
    mediaWorker.start();
    flowJobs.start();
    contactDataJobs.start();
    analyticsWorker.start();
    billingWorker.start();
    notificationWorker.start();
    governanceWorker.start();
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        webhookPath: "/webhooks/meta",
      },
      "Servidor iniciado",
    );
  });

  function shutdown(signal: string) {
    logger.info({ signal }, "Encerrando servidor");
    worker.stop();
    outbox.stop();
    mediaWorker.stop();
    flowJobs.stop();
    contactDataJobs.stop();
    analyticsWorker.stop();
    billingWorker.stop();
    notificationWorker.stop();
    governanceWorker.stop();
    server.close((error) => {
      if (error) {
        logger.error({ err: error }, "Erro ao encerrar servidor");
        process.exitCode = 1;
      }
    });
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

export default app;
