import { parseContactCsv, type ContactDedupeRule, type ContactImportMapping } from "../crm/csv.js";
import { AppError } from "../lib/app-error.js";
import type { CrmRepository, ContactSearchFilters } from "../repositories/crm.repository.js";
import type { GenericDomainRepository } from "../repositories/generic-domain.repository.js";
import type { GenericDomainService } from "./generic-domain.service.js";

const filterKeys = new Set(["search", "status", "tagId", "campaignId", "fieldKey", "fieldValue", "from", "to"]);

function validateExpression(expression: Record<string, unknown>) {
  const unknown = Object.keys(expression).filter((key) => !filterKeys.has(key));
  if (unknown.length > 0) throw new AppError(`Filtros não suportados: ${unknown.join(", ")}`, 400, "CRM_SEGMENT_EXPRESSION_INVALID");
  return expression as ContactSearchFilters;
}

export class CrmService {
  constructor(
    private readonly repository: CrmRepository,
    private readonly domain: GenericDomainService,
    private readonly domainRepository: GenericDomainRepository,
  ) {}

  search(workspaceId: string, filters: ContactSearchFilters, canViewSensitive: boolean) {
    return this.repository.searchContacts(workspaceId, filters).then((result) => ({
      ...result,
      items: result.items.map((contact: Record<string, unknown>) => canViewSensitive ? contact : {
        ...contact, email_normalized: contact.email_normalized ? "[REDACTED]" : null,
        phone_e164: contact.phone_e164 ? "[REDACTED]" : null,
      }),
    }));
  }

  async detail(workspaceId: string, contactId: string, canViewSensitive: boolean) {
    const detail = await this.repository.getContact(workspaceId, contactId);
    if (canViewSensitive) return detail;
    return {
      ...detail, email_normalized: detail.email_normalized ? "[REDACTED]" : null,
      phone_e164: detail.phone_e164 ? "[REDACTED]" : null,
      fields: detail.fields.map((field: Record<string, unknown>) => {
        const definition = field.custom_field_definitions as unknown as { is_sensitive?: boolean } | null;
        return definition?.is_sensitive ? { ...field, value: "[REDACTED]" } : field;
      }),
    };
  }

  timeline(workspaceId: string, contactId: string, cursorAt?: string, cursorId?: string, limit?: number) {
    return this.repository.timeline(workspaceId, contactId, cursorAt, cursorId, limit);
  }

  async setField(input: { workspaceId: string; contactId: string; definitionId: string; value: unknown; actorUserId: string }) {
    return this.domain.setContactField(input);
  }

  applyTag(input: { workspaceId: string; contactId: string; tagId: string; actorId: string }) {
    return this.domain.applyTag(input);
  }

  removeTag(workspaceId: string, contactId: string, tagId: string) {
    return this.domain.removeTag(workspaceId, contactId, tagId);
  }

  async segments(workspaceId: string) {
    const [segments, fields, tags] = await Promise.all([
      this.repository.listSegments(workspaceId), this.domainRepository.listFieldDefinitions(workspaceId), this.domainRepository.listTags(workspaceId),
    ]);
    return Promise.all(segments.map(async (segment) => {
      const expression = validateExpression(segment.expression as Record<string, unknown>);
      const field = expression.fieldKey ? fields.find((item) => item.key === expression.fieldKey) : undefined;
      const tag = expression.tagId ? tags.find((item) => item.id === expression.tagId) : undefined;
      const degradedReasons = [
        ...(expression.fieldKey && (!field || field.is_archived) ? ["field_unavailable"] : []),
        ...(expression.tagId && (!tag || tag.archived_at) ? ["tag_unavailable"] : []),
      ];
      if (degradedReasons.length > 0) return { ...segment, degraded: true, degradedReasons, count: null, calculatedAt: new Date().toISOString() };
      const count = (await this.repository.searchContacts(workspaceId, { ...expression, limit: 100 })).items.length;
      return { ...segment, degraded: false, degradedReasons: [], count, countCapped: count === 100, calculatedAt: new Date().toISOString() };
    }));
  }

  createSegment(input: { workspaceId: string; name: string; expression: Record<string, unknown>; actorUserId: string }) {
    return this.repository.createSegment({ ...input, expression: validateExpression(input.expression) as Record<string, unknown> });
  }

  async duplicateSegment(input: { workspaceId: string; segmentId: string; name: string; actorUserId: string }) {
    const segment = (await this.repository.listSegments(input.workspaceId)).find((item) => item.id === input.segmentId);
    if (!segment) throw new AppError("Segmento não encontrado", 404, "CRM_SEGMENT_NOT_FOUND");
    return this.createSegment({ ...input, expression: segment.expression as Record<string, unknown> });
  }

  archiveSegment(workspaceId: string, segmentId: string) { return this.repository.archiveSegment(workspaceId, segmentId); }

  async previewImport(input: { workspaceId: string; csv: string; mapping: ContactImportMapping; dedupeRule: ContactDedupeRule }) {
    const parsed = parseContactCsv(input);
    const validValues = parsed.rows.filter((row) => row.errors.length === 0)
      .map((row) => row.data[input.dedupeRule]!).filter(Boolean);
    const existing = await this.repository.existingDedupeValues(input.workspaceId, input.dedupeRule, validValues);
    const classified = parsed.rows.map((row) => ({ ...row, classification: row.errors.length > 0 ? "invalid"
      : existing.has(row.data[input.dedupeRule]!.toLocaleLowerCase("pt-BR")) ? "update" : "new" }));
    return { ...parsed, rows: classified.slice(0, 50), previewLimited: parsed.rows.length > 50,
      summary: { ...parsed.summary, new: classified.filter((row) => row.classification === "new").length,
        updates: classified.filter((row) => row.classification === "update").length } };
  }

  confirmImport(input: {
    workspaceId: string; actorUserId: string; idempotencyKey: string;
    csv: string; mapping: ContactImportMapping; dedupeRule: ContactDedupeRule;
  }) {
    const parsed = parseContactCsv(input);
    return this.repository.createImport({ ...input, sourceHash: parsed.sourceHash, rows: parsed.rows });
  }

  imports(workspaceId: string) { return this.repository.listImportJobs(workspaceId); }
  requestExport(input: { workspaceId: string; actorUserId: string; idempotencyKey: string; filters: ContactSearchFilters }) {
    return this.repository.createExport({ ...input, filters: validateExpression(input.filters as Record<string, unknown>) });
  }
  exports(workspaceId: string) { return this.repository.listExportJobs(workspaceId); }
  exportDownload(workspaceId: string, exportId: string) { return this.repository.exportDownload(workspaceId, exportId); }
}
