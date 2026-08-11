import { encodeCsv } from "../crm/csv.js";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { CrmRepository, ContactSearchFilters } from "../repositories/crm.repository.js";

interface ImportJob {
  id: string; workspace_id: string; requested_by: string; dedupe_rule: "email" | "phone" | "external_id";
}
interface ExportJob {
  id: string; workspace_id: string; requested_by: string; filters: ContactSearchFilters;
}

export class ContactDataJobWorker {
  private timer?: NodeJS.Timeout;
  private active?: Promise<number>;

  constructor(private readonly repository: CrmRepository) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runUntilIdle(), env.WEBHOOK_POLL_INTERVAL_MS);
    this.timer.unref();
    void this.runUntilIdle();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  runUntilIdle(maxBatches = 5) {
    if (this.active) return this.active;
    this.active = this.drain(maxBatches).finally(() => { this.active = undefined; });
    return this.active;
  }

  private async drain(maxBatches: number) {
    let processed = 0;
    const db = this.repository.database();
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const [imports, exports] = await Promise.all([
        db.rpc("claim_contact_import_jobs", { p_limit: 3 }),
        db.rpc("claim_contact_export_jobs", { p_limit: 3 }),
      ]);
      if (imports.error) throw imports.error;
      if (exports.error) throw exports.error;
      const jobs = [...(imports.data ?? []).map((job: unknown) => ({ kind: "import" as const, job: job as ImportJob })),
        ...(exports.data ?? []).map((job: unknown) => ({ kind: "export" as const, job: job as ExportJob }))];
      if (jobs.length === 0) break;
      for (const item of jobs) {
        try {
          if (item.kind === "import") await this.processImport(item.job);
          else await this.processExport(item.job);
          processed += 1;
        } catch (error) {
          const table = item.kind === "import" ? "contact_import_jobs" : "contact_export_jobs";
          await db.from(table).update({ status: "failed", completed_at: new Date().toISOString(), last_error: (error instanceof Error ? error.message : "Falha").slice(0, 2_000) }).eq("id", item.job.id);
          logger.error({ err: error, jobId: item.job.id, kind: item.kind }, "Falha em job de dados do CRM");
        }
      }
    }
    return processed;
  }

  private async processImport(job: ImportJob) {
    const db = this.repository.database();
    const rowsResult = await db.from("contact_import_rows").select("*")
      .eq("workspace_id", job.workspace_id).eq("import_job_id", job.id).is("processed_at", null).order("row_number");
    if (rowsResult.error) throw rowsResult.error;
    let created = 0, updated = 0, invalid = 0, processed = 0;
    for (const row of rowsResult.data ?? []) {
      const errors = row.validation_errors as string[];
      if (errors.length > 0) {
        await db.from("contact_import_rows").update({ outcome: "invalid", processed_at: new Date().toISOString() }).eq("id", row.id);
        invalid += 1; processed += 1; continue;
      }
      const data = row.normalized_data as Record<string, string>;
      let contactId: string | undefined;
      let outcome: "created" | "updated" = "created";
      if (job.dedupe_rule === "email") {
        const found = await db.from("contacts").select("id").eq("workspace_id", job.workspace_id).eq("email_normalized", data.email!.toLowerCase()).maybeSingle();
        if (found.error) throw found.error; contactId = found.data?.id;
      } else if (job.dedupe_rule === "phone") {
        const found = await db.from("contacts").select("id").eq("workspace_id", job.workspace_id).eq("phone_e164", data.phone).maybeSingle();
        if (found.error) throw found.error; contactId = found.data?.id;
      } else {
        const found = await db.from("contact_identities").select("contact_id").eq("workspace_id", job.workspace_id).eq("external_contact_id", data.external_id).maybeSingle();
        if (found.error) throw found.error; contactId = found.data?.contact_id;
      }
      if (contactId) {
        const result = await db.from("contacts").update({
          ...(data.display_name ? { display_name: data.display_name, display_name_source: "import" } : {}),
          ...(data.email ? { email_normalized: data.email.toLowerCase() } : {}),
          ...(data.phone ? { phone_e164: data.phone } : {}),
        }).eq("workspace_id", job.workspace_id).eq("id", contactId);
        if (result.error) throw result.error;
        updated += 1;
        outcome = "updated";
      } else if (job.dedupe_rule === "external_id") {
        await db.from("contact_import_rows").update({ outcome: "invalid", validation_errors: ["external_identity_not_found"], processed_at: new Date().toISOString() }).eq("id", row.id);
        invalid += 1; processed += 1; continue;
      } else {
        const result = await db.from("contacts").insert({
          workspace_id: job.workspace_id, display_name: data.display_name || null, display_name_source: "import",
          email_normalized: data.email?.toLowerCase() || null, phone_e164: data.phone || null,
          created_source: "csv_import",
        }).select("id").single();
        if (result.error) throw result.error; contactId = result.data.id; created += 1;
      }
      await db.from("contact_import_rows").update({ outcome, contact_id: contactId, processed_at: new Date().toISOString() }).eq("id", row.id);
      await db.from("contact_timeline_events").insert({ workspace_id: job.workspace_id, contact_id: contactId,
        event_type: "contact_imported", actor_type: "import", actor_id: job.requested_by,
        source_type: "csv_import", source_id: job.id, summary: { rowNumber: row.row_number } });
      processed += 1;
    }
    await db.from("contact_import_jobs").update({
      status: "completed", processed_rows: processed, invalid_rows: invalid,
      created_rows: created, updated_rows: updated, report: { created, updated, invalid }, completed_at: new Date().toISOString(),
    }).eq("id", job.id);
    await db.from("audit_logs").insert({ workspace_id: job.workspace_id, actor_user_id: job.requested_by,
      action: "crm.import.completed", resource_kind: "contact_import", resource_id: job.id,
      metadata: { created, updated, invalid } });
  }

  private async processExport(job: ExportJob) {
    const db = this.repository.database();
    const rows: Record<string, unknown>[] = [];
    let cursor: { at: string; id: string } | null = null;
    do {
      const page = await this.repository.searchContacts(job.workspace_id, { ...job.filters, limit: 100, cursorAt: cursor?.at, cursorId: cursor?.id });
      rows.push(...page.items); cursor = page.nextCursor;
    } while (cursor && rows.length < 50_000);
    const csv = encodeCsv([
      ["id", "nome", "email", "telefone", "status", "origem", "primeiro_contato", "ultimo_contato"],
      ...rows.map((row) => [row.id, row.display_name, row.email_normalized, row.phone_e164, row.status, row.created_source, row.first_seen_at, row.last_seen_at]),
    ]);
    const path = `${job.workspace_id}/${job.id}.csv`;
    const upload = await db.storage.from("crm-exports").upload(path, Buffer.from(csv), { contentType: "text/csv; charset=utf-8", upsert: false });
    if (upload.error) throw upload.error;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();
    await db.from("contact_export_jobs").update({ status: "completed", processed_rows: rows.length,
      object_path: path, expires_at: expiresAt, completed_at: new Date().toISOString() }).eq("id", job.id);
    await db.from("audit_logs").insert({ workspace_id: job.workspace_id, actor_user_id: job.requested_by,
      action: "crm.export.completed", resource_kind: "contact_export", resource_id: job.id,
      metadata: { rows: rows.length, expiresAt } });
  }
}
