import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { evaluateGaReadiness, REQUIRED_GA_EVIDENCE, REQUIRED_GOVERNANCE_DECISIONS, REQUIRED_META_CAPABILITIES, REQUIRED_RESILIENCE_EXERCISES } from "../src/governance/ga-readiness.js";

const read=(path:string)=>readFileSync(resolve(process.cwd(),path),"utf8");
const migration=read("supabase/migrations/019_governance_resilience_ga.sql");
const worker=read("src/services/governance-worker.ts");
const routes=read("src/routes/governance.routes.ts");
const platformRoutes=read("src/routes/platform.routes.ts");
const auth=read("src/services/auth.service.ts");
const ui=read("web/src/components/GovernancePage.tsx");
const ci=read(".github/workflows/ci.yml");
const securityScan=read("scripts/security-scan.mjs");
const loadSmoke=read("scripts/load-smoke.mjs");
const automationService=read("src/services/automation.service.ts");
const automationPage=read("web/src/components/AutomationPage.tsx");

function validGate(){return{now:new Date("2026-08-11T12:00:00Z"),
  evidence:REQUIRED_GA_EVIDENCE.map(evidence_key=>({evidence_key,result:"pass",approved_by:"approver",expires_at:"2026-09-11T12:00:00Z"})),
  decisions:REQUIRED_GOVERNANCE_DECISIONS.map(decision_key=>({decision_key,status:"approved"})),
  findings:[],capabilities:REQUIRED_META_CAPABILITIES.map(capability_key=>({capability_key,review_status:"approved",live_test_status:"passed",evidence_reference:"META-EV-003",owner_user_id:"owner",next_review_at:"2026-09-11T12:00:00Z"})),
  exercises:REQUIRED_RESILIENCE_EXERCISES.map(kind=>({kind,status:"passed",approved_by:"approver",completed_at:"2026-08-11T11:00:00Z",artifact_reference:`artifact:${kind}`,
    rpo_minutes:10,rto_minutes:20,peak_requests:100,p95_ms:200,lost_events:0,duplicate_events:0,cross_tenant_violations:0}))};}

describe("GATE-GA fail-closed",()=>{
  it("começa bloqueado sem copiar aprovação inexistente",()=>{const result=evaluateGaReadiness({now:new Date(),evidence:[],decisions:[],findings:[],capabilities:[],exercises:[]});expect(result.ready).toBe(false);expect(result.blockers.length).toBeGreaterThan(20);expect(result.blockers.some(item=>item.code==="META_CAPABILITY_INVENTORY_EMPTY")).toBe(true);});
  it("fica verde apenas com decisões, evidências, capabilities e exercícios válidos",()=>{expect(evaluateGaReadiness(validGate()).ready).toBe(true);});
  it("bloqueia evidência expirada e achado crítico sem aceite formal válido",()=>{const input=validGate();input.evidence[0]!.expires_at="2026-08-10T12:00:00Z";input.findings.push({finding_key:"SEC-001",severity:"critical",status:"open"} as never);const result=evaluateGaReadiness(input);expect(result.ready).toBe(false);expect(result.blockers.map(item=>item.code)).toContain("EVIDENCE_MISSING");expect(result.blockers.map(item=>item.code)).toContain("SECURITY_FINDING_OPEN");});
  it("exige capabilities vendidas exatas, owner/renovação e métricas dos exercícios",()=>{const input=validGate();input.capabilities[0]!.next_review_at="2026-08-10T12:00:00Z";input.exercises.find(item=>item.kind==="load")!.lost_events=1;const result=evaluateGaReadiness(input);expect(result.ready).toBe(false);expect(result.blockers.map(item=>item.code)).toContain("META_CAPABILITY_NOT_LIVE");expect(result.blockers.map(item=>item.code)).toContain("RESILIENCE_EXERCISE_MISSING");});
});

describe("retenção e titular",()=>{
  it("fixa política/cutoff, exige dry-run e aprovação distinta e revalida legal hold",()=>{expect(migration).toContain("create_retention_preview");expect(migration).toContain("eligible_count");expect(migration).toContain("RETENTION_ADDITIONAL_APPROVAL_REQUIRED");expect(migration).toContain("LEGAL_HOLD_ACTIVE");expect(migration).toContain("for update skip locked");expect(migration).toContain("status in ('approved','failed')");expect(worker).toContain("hasLegalHold");expect(worker).toContain("storage.from(storage.bucket).remove");});
  it("gera evidência mínima e trata executor externo sem fingir exclusão",()=>{expect(migration).toContain("retention_evidence");expect(migration).toContain("evidence_checksum");expect(migration).toContain("EXTERNAL_EXECUTOR_REQUIRED");expect(migration).toContain("complete_external_retention_job");expect(migration).not.toMatch(/retention_evidence[^;]+payload/is);});
  it("protege solicitação com verificação, preview, conflito, aprovação, export privado e anonimização",()=>{for(const text of ["identity_verified_at","preview_subject_request","SUBJECT_ADDITIONAL_APPROVAL_REQUIRED","subject-exports","anonymize_subject_request","identifiersBroken"])expect(migration).toContain(text);expect(routes).toContain("reauthenticate");expect(auth).toContain("data.user?.id === userId");expect(worker).toContain("subjectExportPayload");expect(worker).toContain("upsert:true");});
  it("exclusão de workspace usa reautenticação, cooling-off, aprovação externa, congelamento e descarte integral",()=>{for(const text of ["workspaceDeletionCoolingDays","approve_workspace_deletion","WORKSPACE_DELETION_ADDITIONAL_APPROVAL_REQUIRED","WORKSPACE_DELETION_BILLING_CANCELLATION_REQUIRED","workspace_deletion_request_id","finalize_workspace_deletions","status='pending_deletion'","encrypted_access_token=null"])expect(migration+read("src/repositories/governance.repository.ts")).toContain(text);expect(routes).toContain('confirm:z.literal("EXCLUIR WORKSPACE")');expect(platformRoutes).toContain("workspace-deletions/:id/approve");});
});

describe("hardening, recuperação e rollout",()=>{
  it("executa secret scan, SAST, dependency scan e testes isolados no CI",()=>{expect(ci).toContain("pnpm security:scan");expect(ci).toContain("pnpm audit --prod --audit-level high");expect(ci).toContain("supabase test db");for(const rule of ["private-key","dynamic-eval","unsafe-html","shell-exec"])expect(securityScan).toContain(rule);});
  it("load smoke exige alvo sintético explícito e não escolhe produção",()=>{expect(loadSmoke).toContain('LOAD_TEST_CONFIRM!=="synthetic-staging"');expect(loadSmoke).toContain("https:");expect(loadSmoke).toContain("p95Ms");});
  it("rollout exige gate e flag, preserva coortes e tem pause/rollback",()=>{expect(platformRoutes).toContain('featureFlags.isEnabled("gaRollout"');expect(platformRoutes).toContain("/ga/releases/:key/readiness");expect(migration).toContain("ga_rollout_cohorts");expect(migration).toContain("rolled_back");expect(read("src/repositories/governance.repository.ts")).toContain("GA_GATE_BLOCKED");});
  it("App Review bloqueia criação, publicação e runtime e oculta opções no rollout GA",()=>{for(const text of ["APP_REVIEW_CAPABILITY_BLOCKED","app_review_capability_missing",'featureFlags.isEnabled("gaRollout"',"instagram.comment_automation","instagram.messaging_automation","next_review_at"])expect(automationService).toContain(text);expect(automationPage).toContain("availableTriggerTypes");expect(automationPage).toContain("Nenhuma capability comercial aprovada");});
  it("painel torna políticas, conflitos, aprovação e reautorização visíveis",()=>{for(const text of ["GATE-GA não é presumido","Gerar dry-run","Solicitações de titular","Senha para reautorizar downloads","Exclusão do workspace"])expect(ui).toContain(text);});
});
