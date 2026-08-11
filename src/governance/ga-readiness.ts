export const REQUIRED_GA_EVIDENCE = [
  "billing.sandbox_reconciliation",
  "billing.canary_reconciliation",
  "governance.legal_approval",
  "governance.subject_request",
  "security.review",
  "security.tenant_isolation",
  "recovery.restore",
  "recovery.load",
  "ops.slo_owners",
  "meta.live",
  "commercial.policy",
  "release.change_record",
  "release.rollback_drill",
  "support.first_week",
] as const;

export const REQUIRED_GOVERNANCE_DECISIONS = ["DEC-006", "DEC-007", "DEC-008", "DEC-009", "DEC-010"] as const;
export const REQUIRED_RESILIENCE_EXERCISES = ["restore", "load", "rollback", "secret_rotation", "tenant_isolation"] as const;
export const REQUIRED_META_CAPABILITIES = ["instagram.comment_automation", "instagram.messaging_automation"] as const;

interface Evidence { evidence_key: string; result: string; approved_by?: string | null; expires_at?: string | null; }
interface Decision { decision_key: string; status: string; }
interface Finding { finding_key: string; severity: string; status: string; accepted_by?: string | null; due_at?: string | null; }
interface Capability { capability_key: string; review_status: string; live_test_status: string; evidence_reference?: string | null;
  owner_user_id?: string | null; next_review_at?: string | null; }
interface Exercise { kind: string; status: string; approved_by?: string | null; completed_at?: string | null; artifact_reference?: string | null;
  rpo_minutes?: number | null; rto_minutes?: number | null; peak_requests?: number | null; p95_ms?: number | null;
  lost_events?: number | null; duplicate_events?: number | null; cross_tenant_violations?: number | null; }

export interface GateBlocker { code: string; message: string; reference?: string; }

export function evaluateGaReadiness(input: { now: Date; evidence: Evidence[]; decisions: Decision[]; findings: Finding[];
  capabilities: Capability[]; exercises: Exercise[] }) {
  const blockers: GateBlocker[] = [];
  for (const key of REQUIRED_GA_EVIDENCE) {
    const row = input.evidence.find((item) => item.evidence_key === key);
    const validResult = row?.result === "pass" || row?.result === "accepted_risk" && Boolean(row.approved_by);
    if (!row || !validResult || row.expires_at && new Date(row.expires_at) <= input.now) {
      blockers.push({ code: "EVIDENCE_MISSING", message: `Evidência válida ausente: ${key}.`, reference: key });
    }
  }
  for (const key of REQUIRED_GOVERNANCE_DECISIONS) {
    if (!input.decisions.some((item) => item.decision_key === key && item.status === "approved")) {
      blockers.push({ code: "DECISION_PENDING", message: `Decisão bloqueante não aprovada: ${key}.`, reference: key });
    }
  }
  for (const finding of input.findings) {
    if (!["high", "critical"].includes(finding.severity) || ["fixed", "false_positive"].includes(finding.status)) continue;
    const accepted = finding.status === "accepted_risk" && finding.accepted_by && finding.due_at && new Date(finding.due_at) > input.now;
    if (!accepted) blockers.push({ code: "SECURITY_FINDING_OPEN", message: `Achado ${finding.severity} aberto: ${finding.finding_key}.`, reference: finding.finding_key });
  }
  if (!input.capabilities.length) blockers.push({ code: "META_CAPABILITY_INVENTORY_EMPTY", message: "Inventário de capabilities Meta não registrado." });
  for (const key of REQUIRED_META_CAPABILITIES) {
    const capability = input.capabilities.find((item) => item.capability_key === key);
    if (!capability || capability.review_status !== "approved" || capability.live_test_status !== "passed"
      || !capability.evidence_reference || !capability.owner_user_id || !capability.next_review_at
      || new Date(capability.next_review_at) <= input.now) {
      blockers.push({ code: "META_CAPABILITY_NOT_LIVE", message: `Capability não comprovada ou sem renovação futura: ${key}.`, reference: key });
    }
  }
  for (const kind of REQUIRED_RESILIENCE_EXERCISES) {
    const exercise = input.exercises.find((item) => item.kind === kind && item.status === "passed" && item.approved_by
      && item.completed_at && item.artifact_reference);
    const restoreMeasured = kind !== "restore" || exercise?.rpo_minutes != null && exercise.rto_minutes != null && exercise.lost_events === 0;
    const loadMeasured = kind !== "load" || Number(exercise?.peak_requests) > 0 && Number(exercise?.p95_ms) > 0
      && exercise?.lost_events === 0 && exercise.duplicate_events === 0 && exercise.cross_tenant_violations === 0;
    const tenantMeasured = kind !== "tenant_isolation" || exercise?.cross_tenant_violations === 0;
    if (!exercise || !restoreMeasured || !loadMeasured || !tenantMeasured) {
      blockers.push({ code: "RESILIENCE_EXERCISE_MISSING", message: `Exercício aprovado ausente: ${kind}.`, reference: kind });
    }
  }
  return { gate: "GATE-GA", ready: blockers.length === 0, blockers };
}
