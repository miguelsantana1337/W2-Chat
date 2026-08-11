import type {
  AdminSettings,
  DashboardStats,
  LeadsResponse,
  LeadStatus,
  SettingsPayload,
  OperationFailure,
  OperationFailureKind,
  OperationHealth,
  AuthSession,
  WorkspaceMembership,
  WorkspaceMember,
  WorkspaceInvitation,
  WorkspaceRole,
  PlatformIdentity,
  PlatformWorkspace,
  WorkspaceDiagnostics,
  MetaChannelConnection,
  MetaAccountCandidate,
  ChannelAccount,
  GenericDomainSummary,
  BuilderCatalog,
  FlowDraft,
  FlowGraph,
  FlowListItem,
  FlowValidation,
  FlowVersionSummary,
  FlowTemplateSummary,
  FlowSimulationResult,
  FlowTestRecipient,
  ContactListItem,
  ContactDetail,
  ContactTimelineEvent,
  SavedSegment,
  CrmJob,
  InboxConversation,
  InboxTranscriptItem,
  QuickReply,
  AutomationTrigger,
  AutomationCapabilityAccount,
  AutomationCampaign,
  ExecutionDetail,
  AnalyticsDashboard,
  UsageSummary,
  OperationalAlert,
  BillingPrice,
  BillingStatus,
  OnboardingState,
  GovernanceOverview,
  GaReadiness,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    data?: T;
    error?: string;
    details?: unknown;
    requestId?: string;
  };
  if (!response.ok) {
    throw new ApiError(
      body.message ?? "Não foi possível concluir a operação.",
      response.status,
      body.error,
      body.details,
      body.requestId,
    );
  }
  return body as T;
}

export const api = {
  async session() {
    return request<AuthSession>("/auth/session");
  },
  async login(email: string, password: string) {
    return request<AuthSession>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },
  async signup(displayName: string, email: string, password: string) {
    return request<AuthSession>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ displayName, email, password }),
    });
  },
  async requestRecovery(email: string) {
    return request<{ accepted: boolean }>("/auth/recovery", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  async confirmRecovery(accessToken: string, refreshToken: string, password: string) {
    return request<AuthSession>("/auth/recovery/confirm", {
      method: "POST",
      body: JSON.stringify({ accessToken, refreshToken, password }),
    });
  },
  async logout() {
    return request<void>("/auth/session", { method: "DELETE" });
  },
  async createWorkspace(name: string, slug: string) {
    const response = await request<{ data: WorkspaceMembership }>("/auth/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, slug }),
    });
    return response.data;
  },
  async selectWorkspace(workspaceId: string) {
    const response = await request<{ data: WorkspaceMembership }>("/auth/workspaces/select", {
      method: "POST",
      body: JSON.stringify({ workspaceId }),
    });
    return response.data;
  },
  async acceptInvitation(token: string) {
    return request<{ accepted: boolean; workspaceId: string }>("/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  },
  async members() {
    const response = await request<{
      data: { members: WorkspaceMember[]; invitations: WorkspaceInvitation[] };
    }>("/auth/members");
    return response.data;
  },
  async inviteMember(email: string, role: Exclude<WorkspaceRole, "owner">) {
    const response = await request<{
      data: { id: string; delivery: "manual" | "queued"; inviteUrl: string };
    }>("/auth/invitations", {
      method: "POST",
      body: JSON.stringify({ email, role }),
    });
    return response.data;
  },
  async changeMemberRole(userId: string, role: WorkspaceRole) {
    return request<void>(`/auth/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
  },
  async removeMember(userId: string) {
    return request<void>(`/auth/members/${userId}`, { method: "DELETE" });
  },
  async stats() {
    const response = await request<{ data: DashboardStats }>("/internal/stats");
    return response.data;
  },
  async leads(params: { status?: LeadStatus | ""; search?: string; page?: number; limit?: number }) {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.search) query.set("search", params.search);
    query.set("page", String(params.page ?? 1));
    query.set("limit", String(params.limit ?? 25));
    return request<LeadsResponse>(`/internal/leads?${query}`);
  },
  async changeStatus(leadId: string, status: LeadStatus, note?: string) {
    return request<{ data: unknown }>(`/internal/leads/${leadId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, note, changedBy: "painel" }),
    });
  },
  async mediaAccess(mediaId: string) {
    const response = await request<{ data: { url: string; expiresInSeconds: number } }>(
      `/internal/media/${mediaId}/access`,
    );
    return response.data;
  },
  async operationFailures(kind: OperationFailureKind | "all" = "all") {
    const response = await request<{ data: OperationFailure[] }>(
      `/internal/operations/dead-letters?kind=${encodeURIComponent(kind)}`,
    );
    return response.data;
  },
  async operationHealth() {
    const response = await request<{ data: OperationHealth }>("/internal/operations/health");
    return response.data;
  },
  async replayOperation(
    failure: Pick<OperationFailure, "id" | "kind">,
    reason: string,
    forceUnknownDelivery: boolean,
  ) {
    return request<{ replayScheduled: boolean }>(
      `/internal/operations/dead-letters/${failure.kind}/${failure.id}/replay`,
      {
        method: "POST",
        body: JSON.stringify({ reason, confirm: true, forceUnknownDelivery }),
      },
    );
  },
  async settings() {
    const response = await request<{ data: AdminSettings }>("/internal/settings");
    return response.data;
  },
  async saveSettings(payload: SettingsPayload) {
    const response = await request<{ data: AdminSettings }>("/internal/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return response.data;
  },
  async testMeta() {
    const response = await request<{ data: { id?: string; username?: string; name?: string } }>(
      "/internal/settings/test-meta",
      { method: "POST" },
    );
    return response.data;
  },
  async metaConnection() {
    const response = await request<{ data: MetaChannelConnection }>(
      "/channels/instagram/connection",
    );
    return response.data;
  },
  async startMetaOAuth() {
    const response = await request<{
      data: { authorizationUrl: string; expiresAt: string };
    }>("/channels/instagram/oauth/start", { method: "POST" });
    return response.data;
  },
  async metaOAuthCandidates(sessionId: string) {
    const response = await request<{ data: MetaAccountCandidate[] }>(
      `/channels/instagram/oauth/sessions/${encodeURIComponent(sessionId)}/accounts`,
    );
    return response.data;
  },
  async connectMetaAccount(sessionId: string, candidateId: string) {
    const response = await request<{ data: ChannelAccount }>(
      `/channels/instagram/oauth/sessions/${encodeURIComponent(sessionId)}/connect`,
      { method: "POST", body: JSON.stringify({ candidateId }) },
    );
    return response.data;
  },
  async checkMetaHealth() {
    const response = await request<{ data: ChannelAccount }>(
      "/channels/instagram/health",
      { method: "POST" },
    );
    return response.data;
  },
  async disconnectMeta() {
    return request<void>("/channels/instagram/connection", { method: "DELETE" });
  },
  async domainSummary() {
    const response = await request<{ data: GenericDomainSummary }>("/domain/summary");
    return response.data;
  },
  async flows() {
    const response = await request<{ data: FlowListItem[] }>("/domain/flows");
    return response.data;
  },
  async flow(flowId: string) {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/${flowId}`);
    return response.data;
  },
  async builderCatalog() {
    const response = await request<{ data: BuilderCatalog }>("/domain/flows/catalog");
    return response.data;
  },
  async createFlow(name: string, description: string | undefined, graph: FlowGraph) {
    const response = await request<{ data: FlowDraft }>("/domain/flows", {
      method: "POST",
      body: JSON.stringify({ name, description, graph }),
    });
    return response.data;
  },
  async saveFlowDraft(flowId: string, expectedRevision: number, graph: FlowGraph) {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/${flowId}/draft`, {
      method: "PUT",
      body: JSON.stringify({ expectedRevision, graph }),
    });
    return response.data;
  },
  async validateFlow(flowId: string) {
    const response = await request<{ data: FlowValidation }>(`/domain/flows/${flowId}/validate`, { method: "POST" });
    return response.data;
  },
  async publishFlow(flowId: string, expectedRevision: number) {
    const response = await request<{ data: FlowVersionSummary }>(`/domain/flows/${flowId}/publish`, {
      method: "POST", body: JSON.stringify({ expectedRevision }),
    });
    return response.data;
  },
  async flowHistory(flowId: string) {
    const response = await request<{ data: FlowVersionSummary[] }>(`/domain/flows/${flowId}/versions`);
    return response.data;
  },
  async rollbackFlow(flowId: string, sourceVersionId: string, expectedRevision: number) {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/${flowId}/rollback`, {
      method: "POST", body: JSON.stringify({ sourceVersionId, expectedRevision }),
    });
    return response.data;
  },
  async duplicateFlow(flowId: string, name?: string) {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/${flowId}/duplicate`, {
      method: "POST", body: JSON.stringify({ name }),
    });
    return response.data;
  },
  async archiveFlow(flowId: string, expectedRevision: number, activeExecutionPolicy: "continue" | "cancel") {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/${flowId}/archive`, {
      method: "POST", body: JSON.stringify({ expectedRevision, activeExecutionPolicy }),
    });
    return response.data;
  },
  async flowTemplates() {
    const response = await request<{ data: FlowTemplateSummary[] }>("/domain/flows/templates");
    return response.data;
  },
  async installFlowTemplate(key: string, version: number) {
    const response = await request<{ data: FlowDraft }>(`/domain/flows/templates/${encodeURIComponent(key)}/install`, {
      method: "POST", body: JSON.stringify({ version }),
    });
    return response.data;
  },
  async simulateFlow(flowId: string, values: Record<string, unknown>, inputs: unknown[]) {
    const response = await request<{ data: FlowSimulationResult }>(`/domain/flows/${flowId}/simulations`, {
      method: "POST", body: JSON.stringify({ values, inputs, startedAt: "2026-01-01T00:00:00.000Z" }),
    });
    return response.data;
  },
  async flowTestRecipients() {
    const response = await request<{ data: FlowTestRecipient[] }>("/domain/executions/test-recipients");
    return response.data;
  },
  async authorizeFlowTestRecipient(contactIdentityId: string) {
    const response = await request<{ data: FlowTestRecipient }>("/domain/executions/test-recipients", {
      method: "POST", body: JSON.stringify({ contactIdentityId }),
    });
    return response.data;
  },
  async revokeFlowTestRecipient(recipientId: string) {
    return request<{ data: FlowTestRecipient }>(`/domain/executions/test-recipients/${recipientId}`, { method: "DELETE" });
  },
  async startControlledFlowTest(flowId: string, recipientId: string) {
    const response = await request<{ data: { id: string; is_test: boolean; status: string } }>("/domain/executions/test", {
      method: "POST",
      body: JSON.stringify({ flowId, recipientId, idempotencyKey: crypto.randomUUID(), initialState: {} }),
    });
    return response.data;
  },
  async contacts(filters: Record<string, string | undefined> = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const response = await request<{ data: { items: ContactListItem[]; nextCursor: { at: string; id: string } | null } }>(`/crm/contacts?${query}`);
    return response.data;
  },
  async contact(contactId: string) {
    const response = await request<{ data: ContactDetail }>(`/crm/contacts/${contactId}`);
    return response.data;
  },
  async contactTimeline(contactId: string, cursor?: { at: string; id: string }) {
    const query = cursor ? `?cursorAt=${encodeURIComponent(cursor.at)}&cursorId=${encodeURIComponent(cursor.id)}` : "";
    const response = await request<{ data: { items: ContactTimelineEvent[]; nextCursor: { at: string; id: string } | null } }>(`/crm/contacts/${contactId}/timeline${query}`);
    return response.data;
  },
  async setContactField(contactId: string, fieldId: string, value: unknown) {
    return request<{ data: unknown }>(`/crm/contacts/${contactId}/fields/${fieldId}`, { method: "PUT", body: JSON.stringify({ value }) });
  },
  async addContactTag(contactId: string, tagId: string) {
    return request<{ data: unknown }>(`/crm/contacts/${contactId}/tags/${tagId}`, { method: "POST" });
  },
  async removeContactTag(contactId: string, tagId: string) {
    return request<{ data: unknown }>(`/crm/contacts/${contactId}/tags/${tagId}`, { method: "DELETE" });
  },
  async segments() {
    const response = await request<{ data: SavedSegment[] }>("/crm/segments"); return response.data;
  },
  async createSegment(name: string, expression: Record<string, unknown>) {
    const response = await request<{ data: SavedSegment }>("/crm/segments", { method: "POST", body: JSON.stringify({ name, expression }) }); return response.data;
  },
  async previewContactImport(csv: string, mapping: Record<string, string>, dedupeRule: "email" | "phone" | "external_id") {
    const response = await request<{ data: { headers: string[]; rows: Array<{ rowNumber: number; data: Record<string, string>; errors: string[] }>; summary: { total: number; valid: number; invalid: number } } }>("/crm/imports/preview", { method: "POST", body: JSON.stringify({ csv, mapping, dedupeRule }) }); return response.data;
  },
  async confirmContactImport(csv: string, mapping: Record<string, string>, dedupeRule: "email" | "phone" | "external_id", idempotencyKey: string) {
    const response = await request<{ data: CrmJob }>("/crm/imports", { method: "POST", body: JSON.stringify({ csv, mapping, dedupeRule, idempotencyKey }) }); return response.data;
  },
  async importJobs() { const response = await request<{ data: CrmJob[] }>("/crm/imports"); return response.data; },
  async requestContactExport(filters: Record<string, unknown>, idempotencyKey: string) {
    const response = await request<{ data: CrmJob }>("/crm/exports", { method: "POST", body: JSON.stringify({ filters, idempotencyKey }) }); return response.data;
  },
  async exportJobs() { const response = await request<{ data: CrmJob[] }>("/crm/exports"); return response.data; },
  async contactExportDownload(exportId: string) { const response = await request<{ data: { url: string } }>(`/crm/exports/${exportId}/download`); return response.data; },
  async inboxConversations(filters: Record<string, string | undefined> = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const response = await request<{ data: { items: InboxConversation[]; nextCursor: { at: string; id: string } | null } }>(`/inbox/conversations?${query}`); return response.data;
  },
  async inboxConversation(conversationId: string) {
    const response = await request<{ data: InboxConversation & Record<string, unknown> }>(`/inbox/conversations/${conversationId}`); return response.data;
  },
  async inboxTranscript(conversationId: string, cursor?: { at: string; id: string }) {
    const query = cursor ? `?cursorAt=${encodeURIComponent(cursor.at)}&cursorId=${encodeURIComponent(cursor.id)}` : "";
    const response = await request<{ data: { items: InboxTranscriptItem[]; nextCursor: { at: string; id: string } | null } }>(`/inbox/conversations/${conversationId}/transcript${query}`); return response.data;
  },
  async markInboxRead(conversationId: string) { return request<void>(`/inbox/conversations/${conversationId}/read`, { method: "POST" }); },
  async updateInboxConversation(conversationId: string, input: { expectedRevision: number; commandId: string; status?: string; assignedTo?: string | null }) {
    const response = await request<{ data: InboxConversation }>(`/inbox/conversations/${conversationId}`, { method: "PATCH", body: JSON.stringify(input) }); return response.data;
  },
  async takeInboxConversation(conversationId: string, expectedRevision: number) {
    const response = await request<{ data: InboxConversation }>(`/inbox/conversations/${conversationId}/take`, { method: "POST", body: JSON.stringify({ expectedRevision, commandId: crypto.randomUUID() }) }); return response.data;
  },
  async addInboxNote(conversationId: string, body: string) { return request<{ data: unknown }>(`/inbox/conversations/${conversationId}/notes`, { method: "POST", body: JSON.stringify({ body }) }); },
  async inboxPolicy(conversationId: string) { const response = await request<{ data: { decision: string; reason: string } }>(`/inbox/conversations/${conversationId}/policy`); return response.data; },
  async sendInboxReply(conversationId: string, body: string, commandId: string) { return request<{ data: { commandId: string } }>(`/inbox/conversations/${conversationId}/replies`, { method: "POST", body: JSON.stringify({ body, commandId }) }); },
  async resumeInboxAutomation(conversationId: string, input: { expectedRevision: number; action: "continue" | "end" | "start_flow"; executionId?: string; flowId?: string }) {
    const response = await request<{ data: InboxConversation }>(`/inbox/conversations/${conversationId}/automation/resume`, { method: "POST", body: JSON.stringify({ ...input, commandId: crypto.randomUUID() }) }); return response.data;
  },
  async quickReplies() { const response = await request<{ data: QuickReply[] }>("/inbox/quick-replies"); return response.data; },
  async createQuickReply(input: { name: string; shortcut: string; body: string; sortOrder: number }) { const response = await request<{ data: QuickReply }>("/inbox/quick-replies", { method: "POST", body: JSON.stringify(input) }); return response.data; },
  async updateQuickReply(replyId: string, input: Partial<{ name: string; shortcut: string; body: string; sortOrder: number; archived: boolean }>) { const response = await request<{ data: QuickReply }>(`/inbox/quick-replies/${replyId}`, { method: "PATCH", body: JSON.stringify(input) }); return response.data; },
  async automationOverview() { const response = await request<{ data: { campaigns: AutomationCampaign[]; triggers: AutomationTrigger[]; beta: Record<string, unknown> } }>("/automation/overview"); return response.data; },
  async automationCapabilities() { const response = await request<{ data: AutomationCapabilityAccount[] }>("/automation/capabilities"); return response.data; },
  async previewTrigger(type: AutomationTrigger["type"], config: Record<string, unknown>, examples: string[]) { const response = await request<{ data: Array<{ example: string; matched: boolean; keyword?: string | null }> }>("/automation/triggers/preview", { method: "POST", body: JSON.stringify({ type, config, examples }) }); return response.data; },
  async createAutomationTrigger(input: { campaignId?: string; flowId: string; channelAccountId: string; type: AutomationTrigger["type"]; config: Record<string, unknown>; priority: number }) { const response = await request<{ data: AutomationTrigger }>("/automation/triggers", { method: "POST", body: JSON.stringify(input) }); return response.data; },
  async publishAutomationTrigger(triggerId: string) { const response = await request<{ data: Record<string, unknown> }>(`/automation/triggers/${triggerId}/publish`, { method: "POST" }); return response.data; },
  async createAutomationCampaign(input: { name: string; startsAt?: string; endsAt?: string; reentryPolicy: Record<string, unknown> }) { const response = await request<{ data: AutomationCampaign }>("/automation/campaigns", { method: "POST", body: JSON.stringify(input) }); return response.data; },
  async activateAutomationCampaign(campaignId: string) { const response = await request<{ data: Record<string, unknown> }>(`/automation/campaigns/${campaignId}/activate`, { method: "POST" }); return response.data; },
  async transitionAutomationCampaign(campaignId: string, target: "active" | "paused" | "completed" | "archived") { const response = await request<{ data: AutomationCampaign }>(`/automation/campaigns/${campaignId}/transition`, { method: "POST", body: JSON.stringify({ target }) }); return response.data; },
  async executionDetail(executionId: string) { const response = await request<{ data: ExecutionDetail }>(`/automation/executions/${executionId}`); return response.data; },
  async reportBetaFeedback(input: { kind: "feedback" | "incident"; severity: "low" | "medium" | "high" | "critical"; title: string; description: string; productVersion: string }) { return request<{ data: unknown }>("/automation/beta/feedback", { method: "POST", body: JSON.stringify(input) }); },
  async analyticsFunnel(filters: { from: string; to: string; campaignId?: string; flowId?: string; flowVersionId?: string }) { const search = new URLSearchParams(Object.entries(filters).filter(([, value]) => value).map(([key, value]) => [key, String(value)])); const response = await request<{ data: AnalyticsDashboard }>(`/analytics/funnel?${search}`); return response.data; },
  async analyticsUsage(from: string, to: string) { const response = await request<{ data: UsageSummary[] }>(`/analytics/usage?from=${from}&to=${to}`); return response.data; },
  async operationalAlerts() { const response = await request<{ data: OperationalAlert[] }>("/analytics/alerts"); return response.data; },
  async refreshAnalytics(input: { from: string; to: string; reason: string; requestKey: string }) { const response = await request<{ data: unknown }>("/analytics/refresh", { method: "POST", body: JSON.stringify({ ...input, confirm: true }) }); return response.data; },
  async transitionOperationalAlert(alertId: string, action: "acknowledge" | "resolve", reason: string) { const response = await request<{ data: OperationalAlert }>(`/analytics/alerts/${alertId}/transition`, { method: "POST", body: JSON.stringify({ action, reason, confirm: true }) }); return response.data; },
  async billingCatalog() { const response = await request<{ data: { configured: boolean; provider: string; environment: string; prices: BillingPrice[] } }>("/billing/catalog"); return response.data; },
  async billingStatus() { const response = await request<{ data: BillingStatus }>("/billing/status"); return response.data; },
  async createCheckout(priceId: string, idempotencyKey: string) { const response = await request<{ data: { id: string; checkout_url: string; status: string; environment: string } }>("/billing/checkout", { method: "POST", body: JSON.stringify({ priceId, idempotencyKey, returnPath: "/#billing" }) }); return response.data; },
  async completeSandboxCheckout(sessionId: string) { const response = await request<{ data: unknown }>(`/billing/sandbox/sessions/${sessionId}/complete`, { method: "POST" }); return response.data; },
  async billingPortal() { const response = await request<{ data: { url: string } }>("/billing/portal", { method: "POST", body: JSON.stringify({ returnPath: "/#billing" }) }); return response.data; },
  async onboarding() { const response = await request<{ data: OnboardingState }>("/billing/onboarding"); return response.data; },
  async setOnboardingVisibility(dismissed: boolean) { await request("/billing/onboarding/visibility", { method: "POST", body: JSON.stringify({ dismissed }) }); },
  async governanceOverview() { const response=await request<{data:GovernanceOverview}>("/governance/overview");return response.data; },
  async createRetentionPreview(category:string,requestKey:string){const response=await request<{data:GovernanceOverview["jobs"][number]}>("/governance/retention/previews",{method:"POST",body:JSON.stringify({category,requestKey})});return response.data;},
  async approveRetentionJob(id:string){const response=await request<{data:GovernanceOverview["jobs"][number]}>(`/governance/retention/jobs/${id}/approve`,{method:"POST",body:JSON.stringify({confirm:true})});return response.data;},
  async createSubjectRequest(input:{contactId:string;requestType:"export"|"delete"|"anonymize";scope:string[];legalBasis:string;verificationMethod:string;dueAt:string;ownerUserId:string}){const response=await request<{data:{id:string}}>("/governance/subject-requests",{method:"POST",body:JSON.stringify(input)});return response.data;},
  async previewSubjectRequest(id:string){const response=await request<{data:unknown}>(`/governance/subject-requests/${id}/preview`,{method:"POST"});return response.data;},
  async approveSubjectRequest(id:string){const response=await request<{data:unknown}>(`/governance/subject-requests/${id}/approve`,{method:"POST",body:JSON.stringify({confirm:true})});return response.data;},
  async accessSubjectExport(id:string,password:string){const response=await request<{data:{url:string;expiresInSeconds:number}}>(`/governance/subject-requests/${id}/access`,{method:"POST",body:JSON.stringify({password})});return response.data;},
  async requestWorkspaceDeletion(password:string,reason:string){const response=await request<{data:unknown}>("/governance/workspace-deletion",{method:"POST",body:JSON.stringify({password,reason,confirm:"EXCLUIR WORKSPACE"})});return response.data;},
  async cancelWorkspaceDeletion(){const response=await request<{data:unknown}>("/governance/workspace-deletion",{method:"DELETE"});return response.data;},
  async platformSession() {
    const response = await request<{ data: PlatformIdentity }>("/platform/session");
    return response.data;
  },
  async platformWorkspaces() {
    const response = await request<{ data: PlatformWorkspace[] }>("/platform/workspaces");
    return response.data;
  },
  async grantPlatformSupportAccess(workspaceId: string, reason: string) {
    const response = await request<{ data: { id: string; expires_at: string } }>(
      `/platform/workspaces/${workspaceId}/support-access`,
      { method: "POST", body: JSON.stringify({ reason, durationMinutes: 60 }) },
    );
    return response.data;
  },
  async platformDiagnostics(workspaceId: string, grantId: string) {
    const response = await request<{ data: WorkspaceDiagnostics }>(
      `/platform/workspaces/${workspaceId}/diagnostics?grantId=${encodeURIComponent(grantId)}`,
    );
    return response.data;
  },
  async gaReadiness(releaseKey:string){const response=await request<{data:GaReadiness}>(`/platform/ga/releases/${encodeURIComponent(releaseKey)}/readiness`);return response.data;},
};
