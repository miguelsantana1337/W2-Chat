import { AppError } from "../lib/app-error.js";
import type { GenericDomainRepository } from "../repositories/generic-domain.repository.js";
import type { CommunicationStatus, CustomFieldType } from "../types/generic-domain.js";
import { validateFlowGraph } from "../flow/graph-schema.js";
import { resolvePublicEndpoint } from "../flow/safe-webhook.js";
import { duplicateFlowGraph } from "../flow/graph-copy.js";
import { FLOW_TEMPLATES, getFlowTemplate } from "../flow/templates.js";
import { simulateFlow } from "../flow/simulator.js";
import type { FlowGraphV1 } from "../flow/graph-schema.js";

export function validateDomainFieldValue(
  type: CustomFieldType,
  value: unknown,
  validation: Record<string, unknown> = {},
) {
  if (type === "number") {
    return typeof value === "number" && Number.isFinite(value)
      && (typeof validation.min !== "number" || value >= validation.min)
      && (typeof validation.max !== "number" || value <= validation.max);
  }
  if (type === "boolean") return typeof value === "boolean";
  if (typeof value !== "string") return false;
  if (type === "text") {
    return (typeof validation.minLength !== "number" || value.length >= validation.minLength)
      && (typeof validation.maxLength !== "number" || value.length <= validation.maxLength);
  }
  if (type === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  if (type === "datetime") return !Number.isNaN(new Date(value).getTime());
  if (type === "phone") {
    return /^\+[1-9]\d{7,14}$/.test(value)
      || (validation.allowLegacy === true && value.trim().length > 0);
  }
  if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (type === "url") {
    try {
      return ["http:", "https:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }
  return false;
}

export class GenericDomainService {
  constructor(private readonly repository: GenericDomainRepository) {}

  async resolveInboundIdentity(input: {
    workspaceId: string;
    externalAccountId: string;
    externalContactId: string;
    username?: string;
    source: "comment" | "message" | "private_reply";
    occurredAt?: string;
  }) {
    const contact = await this.repository.resolveIdentity({
      ...input,
      profileSnapshot: input.username ? { username: input.username } : {},
    });
    await this.repository.recordInboundWindow(input.workspaceId, contact.id, input.source, input.occurredAt);
    return contact;
  }

  async ensureCanSend(workspaceId: string, contactId?: string | null) {
    if (!contactId) return;
    const decision = await this.repository.communicationDecision(workspaceId, contactId);
    if (!decision.allowed) {
      throw new AppError(
        "Envio bloqueado pela preferência do contato.",
        409,
        "COMMUNICATION_BLOCKED",
        { decisionCode: decision.code },
      );
    }
  }

  async setContactField(input: {
    workspaceId: string;
    contactId: string;
    definitionId: string;
    value: unknown;
    actorUserId: string;
  }) {
    const definition = await this.repository.getFieldDefinition(input.workspaceId, input.definitionId);
    if (!validateDomainFieldValue(definition.type, input.value, definition.validation)) {
      throw new AppError("Valor incompatível com o tipo do campo.", 400, "FIELD_VALUE_INVALID");
    }
    return this.repository.setContactField({
      ...input,
      sourceType: "manual",
    });
  }

  createFieldDefinition(input: {
    workspaceId: string;
    key: string;
    label: string;
    type: CustomFieldType;
    validation: Record<string, unknown>;
    isSensitive: boolean;
    actorUserId: string;
  }) {
    return this.repository.createFieldDefinition(input);
  }

  updateFieldDefinition(input: {
    workspaceId: string;
    definitionId: string;
    label?: string;
    isArchived?: boolean;
  }) {
    return this.repository.updateFieldDefinition(input);
  }

  linkLegacyLead(workspaceId: string, leadId: string, contactId: string) {
    return this.repository.linkLegacyLead(workspaceId, leadId, contactId);
  }

  summary(workspaceId: string) {
    return this.repository.summary(workspaceId);
  }

  listContacts(workspaceId: string, limit?: number) {
    return this.repository.listContacts(workspaceId, limit);
  }

  listFlows(workspaceId: string) {
    return this.repository.listFlows(workspaceId);
  }

  getFlow(workspaceId: string, flowId: string) {
    return this.repository.getFlow(workspaceId, flowId);
  }

  async listFlowHistory(workspaceId: string, flowId: string) {
    await this.repository.getFlow(workspaceId, flowId);
    const versions = await this.repository.listFlowVersions(workspaceId, flowId);
    return versions.map(({ graph: _graph, ...version }) => version);
  }

  listTemplates() {
    return FLOW_TEMPLATES.map(({ graph: _graph, ...template }) => template);
  }

  async installTemplate(input: {
    workspaceId: string; key: string; version?: number; name?: string; actorUserId: string;
  }) {
    const template = getFlowTemplate(input.key, input.version);
    if (!template) throw new AppError("Template não encontrado.", 404, "FLOW_TEMPLATE_NOT_FOUND");
    const validation = validateFlowGraph(template.graph);
    if (!validation.valid || !validation.graph) {
      throw new AppError("Template interno inválido.", 500, "FLOW_TEMPLATE_INVALID", { errors: validation.errors });
    }
    return this.repository.createFlow({
      workspaceId: input.workspaceId,
      name: input.name?.trim() || template.name,
      description: template.description,
      graph: duplicateFlowGraph(validation.graph),
      actorUserId: input.actorUserId,
    });
  }

  async duplicateFlow(input: { workspaceId: string; flowId: string; name?: string; actorUserId: string }) {
    const source = await this.repository.getFlow(input.workspaceId, input.flowId);
    const validation = validateFlowGraph(source.draft_graph);
    if (!validation.valid || !validation.graph) {
      throw new AppError("O fluxo de origem é inválido.", 422, "FLOW_SOURCE_INVALID", { errors: validation.errors });
    }
    return this.repository.createFlow({
      workspaceId: input.workspaceId,
      name: input.name?.trim() || `${source.name} — cópia`,
      description: source.description ?? undefined,
      graph: duplicateFlowGraph(validation.graph),
      actorUserId: input.actorUserId,
    });
  }

  rollbackFlow(input: Parameters<GenericDomainRepository["rollbackFlow"]>[0]) {
    return this.repository.rollbackFlow(input);
  }

  archiveFlow(input: Parameters<GenericDomainRepository["archiveFlow"]>[0]) {
    return this.repository.archiveFlow(input);
  }

  async simulate(workspaceId: string, flowId: string, input: {
    values?: Record<string, unknown>; inputs?: unknown[]; startedAt?: string;
  }) {
    const [flow, fields] = await Promise.all([
      this.repository.getFlow(workspaceId, flowId),
      this.repository.listFieldDefinitions(workspaceId),
    ]);
    return simulateFlow({
      graph: flow.draft_graph as FlowGraphV1,
      ...input,
      variableDefinitions: fields.filter((field) => !field.is_archived).map((field) => ({
        path: `contact.${field.key}`, type: field.type, sensitive: field.is_sensitive,
      })),
    });
  }

  async builderCatalog(workspaceId: string) {
    const [fields, tags, versions] = await Promise.all([
      this.repository.listFieldDefinitions(workspaceId),
      this.repository.listTags(workspaceId),
      this.repository.listFlowVersions(workspaceId),
    ]);
    return {
      variables: [
        { scope: "system", key: "timestamp", type: "datetime", label: "Data e hora" },
        { scope: "system", key: "channel", type: "text", label: "Canal" },
        { scope: "campaign", key: "id", type: "text", label: "Campanha" },
        ...fields.map((field) => ({
          scope: "contact", key: field.key, type: field.type, label: field.label,
          sensitive: field.is_sensitive, archived: field.is_archived,
        })),
      ],
      fields,
      tags,
      subflowVersions: versions.map((version) => ({
        id: version.id, flowId: version.flow_id, versionNumber: version.version_number,
      })),
    };
  }

  createTag(input: {
    workspaceId: string;
    name: string;
    color: string;
    actorUserId: string;
  }) {
    return this.repository.createTag(input);
  }

  applyTag(input: {
    workspaceId: string;
    contactId: string;
    tagId: string;
    actorId: string;
  }) {
    return this.repository.getTag(input.workspaceId, input.tagId).then((tag) => {
      if (tag.archived_at) throw new AppError("Tag arquivada não pode ser aplicada.", 409, "TAG_ARCHIVED");
      return this.repository.applyTag({ ...input, actorType: "user" });
    });
  }

  removeTag(workspaceId: string, contactId: string, tagId: string) {
    return this.repository.removeTag(workspaceId, contactId, tagId);
  }

  archiveTag(workspaceId: string, tagId: string) {
    return this.repository.archiveTag(workspaceId, tagId);
  }

  createFlow(input: Parameters<GenericDomainRepository["createFlow"]>[0]) {
    return this.repository.createFlow(input);
  }

  updateFlow(input: Parameters<GenericDomainRepository["updateFlow"]>[0]) {
    return this.repository.updateFlow(input);
  }

  async validateFlow(workspaceId: string, flowId: string) {
    const [flow, fields, versions, credentialIds] = await Promise.all([
      this.repository.getFlow(workspaceId, flowId),
      this.repository.listFieldDefinitions(workspaceId),
      this.repository.listFlowVersions(workspaceId),
      this.repository.listIntegrationCredentialIds(workspaceId),
    ]);
    const validation = validateFlowGraph(flow.draft_graph, fields.filter((field) => !field.is_archived).map((field) => ({
      path: `contact.${field.key}`,
      type: field.type,
      sensitive: field.is_sensitive,
    })), {
      currentFlowId: flowId,
      subflowVersions: versions.map((version) => ({
        id: version.id,
        flowId: version.flow_id,
        graph: version.graph,
      })),
      maxSubflowDepth: 8,
    });
    if (validation.graph) {
      for (const node of validation.graph.nodes) {
        if (node.type !== "webhook") continue;
        if (node.config.credentialId && !credentialIds.includes(node.config.credentialId)) {
          validation.errors.push({
            severity: "error", code: "WEBHOOK_CREDENTIAL_MISSING",
            message: "Credencial referenciada não existe.", nodeId: node.id,
          });
        }
        try { await resolvePublicEndpoint(node.config.url); }
        catch {
          validation.errors.push({
            severity: "error", code: "WEBHOOK_URL_BLOCKED",
            message: "Endpoint não passou pela validação de rede pública.", nodeId: node.id,
          });
        }
      }
    }
    validation.valid = validation.errors.length === 0;
    if (!validation.valid) validation.graph = undefined;
    return validation;
  }

  async publishFlow(input: Parameters<GenericDomainRepository["publishFlow"]>[0]) {
    const validation = await this.validateFlow(input.workspaceId, input.flowId);
    if (!validation.valid) {
      throw new AppError("O fluxo possui erros que impedem a publicação.", 422, "FLOW_VALIDATION_FAILED", {
        errors: validation.errors,
        warnings: validation.warnings,
      });
    }
    return this.repository.publishFlow(input);
  }

  setCommunicationStatus(input: {
    workspaceId: string;
    contactId: string;
    status: CommunicationStatus;
    source: string;
    reason?: string;
    actorUserId: string;
    evidenceRef?: string;
  }) {
    return this.repository.setCommunicationStatus(input);
  }

  createCampaign(input: Parameters<GenericDomainRepository["createCampaign"]>[0]) {
    return this.repository.createCampaign(input);
  }

  updateCampaignStatus(workspaceId: string, campaignId: string, status: string) {
    return this.repository.updateCampaignStatus(workspaceId, campaignId, status);
  }

  createTrigger(input: Parameters<GenericDomainRepository["createTrigger"]>[0]) {
    return this.repository.createTrigger(input);
  }

  enrollContact(workspaceId: string, campaignId: string, contactId: string, sourceEventId?: string) {
    return this.repository.enrollContact(workspaceId, campaignId, contactId, sourceEventId);
  }
}
