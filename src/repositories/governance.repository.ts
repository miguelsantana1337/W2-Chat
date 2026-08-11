import type { SupabaseClient } from "@supabase/supabase-js";

import { evaluateGaReadiness } from "../governance/ga-readiness.js";
import { AppError } from "../lib/app-error.js";

export type RetentionCategory = "messages" | "media" | "events" | "audit" | "exports" | "technical_logs" | "backups";

export class GovernanceRepository {
  constructor(private readonly db: SupabaseClient) {}

  async overview(workspaceId: string) {
    const [decisions, policies, holds, jobs, evidence, requests, deletion] = await Promise.all([
      this.db.from("governance_decisions").select("decision_key,title,status,parameters,approved_at").order("decision_key"),
      this.db.from("retention_policy_versions").select("id,workspace_id,category,version,retention_days,action,status,legal_basis,effective_at")
        .eq("status", "approved").or(`workspace_id.is.null,workspace_id.eq.${workspaceId}`).order("category").order("version", { ascending: false }),
      this.db.from("legal_holds").select("id,category,contact_id,reason,legal_basis,status,expires_at,created_at")
        .eq("workspace_id", workspaceId).eq("status", "active").order("created_at", { ascending: false }),
      this.db.from("retention_jobs").select("*,retention_policy_versions(version,retention_days,action)")
        .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(50),
      this.db.from("retention_evidence").select("*").eq("workspace_id", workspaceId).order("recorded_at", { ascending: false }).limit(50),
      this.db.from("data_subject_requests").select("id,contact_id,request_type,scope,legal_basis,verification_method,due_at,owner_user_id,requested_by,status,preview,approved_at,output_expires_at,completed_at,created_at")
        .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(50),
      this.db.from("workspace_deletion_requests").select("id,status,execute_after,created_at,completed_at")
        .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const failed = [decisions,policies,holds,jobs,evidence,requests,deletion].find((item) => item.error);
    if (failed?.error) throw new AppError("Falha ao carregar governança", 500, "GOVERNANCE_OVERVIEW_ERROR", failed.error);
    return { decisions: decisions.data ?? [], policies: policies.data ?? [], holds: holds.data ?? [], jobs: jobs.data ?? [],
      evidence: evidence.data ?? [], subjectRequests: requests.data ?? [], workspaceDeletion: deletion.data ?? null };
  }

  async retentionPreview(input: { workspaceId: string; category: RetentionCategory; actorUserId: string; requestKey: string }) {
    const { data, error } = await this.db.rpc("create_retention_preview", { p_workspace_id: input.workspaceId,
      p_category: input.category, p_actor_user_id: input.actorUserId, p_request_key: input.requestKey });
    if (error) throw new AppError("Política aprovada necessária para o dry-run.", 409, "RETENTION_POLICY_REQUIRED", error);
    return data;
  }

  async approveRetention(workspaceId: string, jobId: string, actorUserId: string) {
    const { data, error } = await this.db.rpc("approve_retention_job", { p_workspace_id: workspaceId, p_job_id: jobId, p_actor_user_id: actorUserId });
    if (error) throw new AppError("Aprovação adicional ou resolução do hold é necessária.", 409, "RETENTION_APPROVAL_FAILED", error);
    return data;
  }

  async createSubjectRequest(input: { workspaceId: string; contactId: string; requestType: "export" | "delete" | "anonymize";
    scope: string[]; legalBasis: string; verificationMethod: string; dueAt: string; actorUserId: string; ownerUserId: string }) {
    const { data, error } = await this.db.rpc("create_subject_request", { p_workspace_id: input.workspaceId,
      p_contact_id: input.contactId, p_request_type: input.requestType, p_scope: input.scope, p_legal_basis: input.legalBasis,
      p_verification_method: input.verificationMethod, p_due_at: input.dueAt, p_actor_user_id: input.actorUserId, p_owner_user_id: input.ownerUserId });
    if (error) throw new AppError("Falha ao registrar solicitação", error.code === "P0002" ? 404 : 409, "SUBJECT_REQUEST_CREATE_ERROR", error);
    return data;
  }

  async previewSubject(workspaceId: string, requestId: string, actorUserId: string) {
    const { data, error } = await this.db.rpc("preview_subject_request", { p_workspace_id: workspaceId, p_request_id: requestId, p_actor_user_id: actorUserId });
    if (error) throw new AppError("Falha ao gerar preview da solicitação", 409, "SUBJECT_PREVIEW_ERROR", error); return data;
  }
  async approveSubject(workspaceId: string, requestId: string, actorUserId: string) {
    const { data, error } = await this.db.rpc("approve_subject_request", { p_workspace_id: workspaceId, p_request_id: requestId, p_actor_user_id: actorUserId });
    if (error) throw new AppError("Aprovação adicional ou resolução do conflito é necessária.", 409, "SUBJECT_APPROVAL_ERROR", error); return data;
  }

  async subjectExportAccess(workspaceId: string, requestId: string) {
    const request = await this.db.from("data_subject_requests").select("output_storage_path,output_expires_at,status")
      .eq("workspace_id", workspaceId).eq("id", requestId).maybeSingle();
    if (request.error || !request.data || request.data.status !== "completed" || !request.data.output_storage_path
      || !request.data.output_expires_at || new Date(request.data.output_expires_at) <= new Date()) {
      throw new AppError("Exportação ausente ou expirada.", 410, "SUBJECT_EXPORT_EXPIRED", request.error);
    }
    const signed = await this.db.storage.from("subject-exports").createSignedUrl(request.data.output_storage_path, 60);
    if (signed.error) throw new AppError("Falha ao autorizar exportação", 500, "SUBJECT_EXPORT_ACCESS_ERROR", signed.error);
    return { url: signed.data.signedUrl, expiresInSeconds: 60 };
  }

  async createWorkspaceDeletion(input: { workspaceId: string; actorUserId: string; reason: string }) {
    const decision = await this.db.from("governance_decisions").select("status,parameters").eq("decision_key", "DEC-006").maybeSingle();
    const days = Number((decision.data?.parameters as { workspaceDeletionCoolingDays?: number } | null)?.workspaceDeletionCoolingDays);
    if (decision.error || decision.data?.status !== "approved" || !Number.isInteger(days) || days < 1 || days > 90) {
      throw new AppError("Política de exclusão ainda não foi aprovada.", 409, "WORKSPACE_DELETION_POLICY_REQUIRED", decision.error);
    }
    const { data, error } = await this.db.from("workspace_deletion_requests").insert({ workspace_id: input.workspaceId,
      requested_by: input.actorUserId, reauthenticated_at: new Date().toISOString(), reason: input.reason,
      execute_after: new Date(Date.now() + days * 86_400_000).toISOString() }).select("*").single();
    if (error) throw new AppError("Já existe solicitação de exclusão ativa.", 409, "WORKSPACE_DELETION_ACTIVE", error); return data;
  }

  async cancelWorkspaceDeletion(workspaceId: string, actorUserId: string) {
    const { data, error } = await this.db.from("workspace_deletion_requests").update({ status: "cancelled",
      cancelled_by: actorUserId, cancelled_at: new Date().toISOString() }).eq("workspace_id", workspaceId).eq("status", "cooling_off").select("*").maybeSingle();
    if (error || !data) throw new AppError("Solicitação não pode ser cancelada.", 409, "WORKSPACE_DELETION_CANCEL_ERROR", error); return data;
  }

  async approveWorkspaceDeletion(requestId:string,actorUserId:string){const{data,error}=await this.db.rpc("approve_workspace_deletion",{p_request_id:requestId,p_actor_user_id:actorUserId});
    if(error)throw new AppError("Exclusão aguarda cooling-off, políticas completas e ausência de legal hold.",409,"WORKSPACE_DELETION_APPROVAL_ERROR",error);return data;}
  async completeExternalRetention(jobId:string,actorUserId:string,externalReference:string){const{data,error}=await this.db.rpc("complete_external_retention_job",{p_job_id:jobId,p_actor_user_id:actorUserId,p_external_reference:externalReference});
    if(error)throw new AppError("Evidência externa inválida.",409,"EXTERNAL_RETENTION_EVIDENCE_ERROR",error);return data;}

  async retentionStorageTargets(job: { workspace_id: string; category: string; cutoff_at: string }) {
    if (job.category === "media") {
      const result = await this.db.from("lead_media").select("storage_path").eq("workspace_id", job.workspace_id)
        .lt("received_at", job.cutoff_at).not("storage_path", "is", null); if (result.error) throw result.error;
      return [{ bucket: "lead-media", paths: (result.data ?? []).map((item) => item.storage_path as string) }];
    }
    if (job.category === "exports") {
      const [crm, subjects] = await Promise.all([
        this.db.from("contact_export_jobs").select("object_path").eq("workspace_id", job.workspace_id)
          .lt("created_at", job.cutoff_at).not("object_path", "is", null),
        this.db.from("data_subject_requests").select("output_storage_path").eq("workspace_id", job.workspace_id)
          .lt("created_at", job.cutoff_at).not("output_storage_path", "is", null),
      ]);
      if (crm.error || subjects.error) throw crm.error ?? subjects.error;
      return [
        { bucket: "crm-exports", paths: (crm.data ?? []).map((item) => item.object_path as string) },
        { bucket: "subject-exports", paths: (subjects.data ?? []).map((item) => item.output_storage_path as string) },
      ];
    }
    return [];
  }

  async hasLegalHold(workspaceId: string, category: string, contactId?: string) {
    let query = this.db.from("legal_holds").select("id,expires_at").eq("workspace_id", workspaceId).eq("status", "active");
    query = contactId ? query.or(`category.in.(all,subject),contact_id.eq.${contactId}`) : query.in("category", ["all", category]);
    const { data, error } = await query; if (error) throw error;
    const now = Date.now(); return (data ?? []).some((hold) => !hold.expires_at || new Date(hold.expires_at).getTime() > now);
  }

  async subjectExportPayload(request: { workspace_id: string; contact_id: string }) {
    const conversations = await this.db.from("conversations").select("id,status,created_at,last_message_at")
      .eq("workspace_id", request.workspace_id).eq("contact_id", request.contact_id);
    if (conversations.error) throw conversations.error; const conversationIds=(conversations.data??[]).map((item)=>item.id);
    const [contact,identities,fields,tags,messages,executions] = await Promise.all([
      this.db.from("contacts").select("id,display_name,email_normalized,phone_e164,status,first_seen_at,last_seen_at,created_at").eq("workspace_id",request.workspace_id).eq("id",request.contact_id).single(),
      this.db.from("contact_identities").select("provider,external_contact_id,username,profile_snapshot,last_interaction_at").eq("workspace_id",request.workspace_id).eq("contact_id",request.contact_id),
      this.db.from("contact_field_values").select("value,updated_at,custom_field_definitions!inner(key,label,type)").eq("workspace_id",request.workspace_id).eq("contact_id",request.contact_id),
      this.db.from("contact_tags").select("applied_at,tags!inner(name)").eq("workspace_id",request.workspace_id).eq("contact_id",request.contact_id),
      conversationIds.length ? this.db.from("messages").select("conversation_id,direction,sender_type,content,status,provider_occurred_at,created_at").eq("workspace_id",request.workspace_id).in("conversation_id",conversationIds).order("created_at") : Promise.resolve({data:[],error:null}),
      this.db.from("flow_executions").select("id,status,flow_version_id,campaign_id,started_at,completed_at,completion_reason").eq("workspace_id",request.workspace_id).eq("contact_id",request.contact_id),
    ]);
    const failed=[contact,identities,fields,tags,messages,executions].find((item)=>item.error);if(failed?.error)throw failed.error;
    return { schemaVersion: 1, generatedAt: new Date().toISOString(), contact: contact.data, identities: identities.data ?? [],
      fields: fields.data ?? [], tags: tags.data ?? [], conversations: conversations.data ?? [], messages: messages.data ?? [], executions: executions.data ?? [] };
  }

  async subjectStoragePaths(request:{workspace_id:string;contact_id:string}){
    const mappings=await this.db.from("legacy_lead_domain_map").select("legacy_lead_id").eq("workspace_id",request.workspace_id).eq("contact_id",request.contact_id);
    if(mappings.error)throw mappings.error;const leadIds=(mappings.data??[]).map((item)=>item.legacy_lead_id);if(!leadIds.length)return[];
    const media=await this.db.from("lead_media").select("storage_path").eq("workspace_id",request.workspace_id).in("lead_id",leadIds).not("storage_path","is",null);
    if(media.error)throw media.error;return(media.data??[]).map((item)=>item.storage_path as string);
  }

  async completeSubjectExport(request: { id: string; workspace_id: string }, path: string) {
    const expiresAt=new Date(Date.now()+24*60*60_000).toISOString();
    const { error }=await this.db.rpc("complete_subject_export",{p_request_id:request.id,p_storage_path:path,p_expires_at:expiresAt});
    if(error)throw error;
  }

  async gaReadiness(releaseKey: string) {
    const [evidence,decisions,findings,capabilities,exercises] = await Promise.all([
      this.db.from("release_evidence").select("evidence_key,result,approved_by,expires_at").eq("release_key",releaseKey).order("executed_at",{ascending:false}),
      this.db.from("governance_decisions").select("decision_key,status"),this.db.from("security_findings").select("finding_key,severity,status,accepted_by,due_at"),
      this.db.from("app_review_capabilities").select("capability_key,review_status,live_test_status,evidence_reference,owner_user_id,next_review_at"),
      this.db.from("resilience_exercises").select("kind,status,approved_by,completed_at,artifact_reference,rpo_minutes,rto_minutes,peak_requests,p95_ms,lost_events,duplicate_events,cross_tenant_violations").order("completed_at",{ascending:false}),
    ]);const failed=[evidence,decisions,findings,capabilities,exercises].find((item)=>item.error);if(failed?.error)throw new AppError("Falha ao avaliar GATE-GA",500,"GA_GATE_ERROR",failed.error);
    const latest=new Map<string,Record<string,unknown>>();for(const row of evidence.data??[])if(!latest.has(row.evidence_key))latest.set(row.evidence_key,row);
    return evaluateGaReadiness({now:new Date(),evidence:[...latest.values()] as never,decisions:decisions.data??[],findings:findings.data??[],capabilities:capabilities.data??[],exercises:exercises.data??[]});
  }

  async configureDecision(input: { decisionKey: string; title: string; status: "proposed" | "approved" | "rejected" | "superseded";
    parameters: Record<string, unknown>; rationale: string; actorUserId: string; ownerUserId: string }) {
    const approved=input.status==="approved";const {data,error}=await this.db.from("governance_decisions").upsert({decision_key:input.decisionKey,title:input.title,status:input.status,
      parameters:input.parameters,rationale:input.rationale,owner_user_id:input.ownerUserId,approved_by:approved?input.actorUserId:null,approved_at:approved?new Date().toISOString():null},{onConflict:"decision_key"}).select("*").single();
    if(error)throw new AppError("Falha ao registrar decisão",500,"GOVERNANCE_DECISION_ERROR",error);return data;
  }

  async configureRetentionPolicy(input: { workspaceId?: string; category: RetentionCategory; retentionDays: number; action: "anonymize" | "delete" | "external_delete";
    status: "draft" | "approved"; legalBasis: string; proposalNote: string; actorUserId: string }) {
    if(input.status==="approved"){const decision=await this.db.from("governance_decisions").select("status").eq("decision_key","DEC-006").single();
      if(decision.error||decision.data.status!=="approved")throw new AppError("DEC-006 precisa estar aprovada.",409,"RETENTION_DECISION_REQUIRED",decision.error);}
    let versionQuery=this.db.from("retention_policy_versions").select("version").eq("category",input.category);
    versionQuery=input.workspaceId?versionQuery.eq("workspace_id",input.workspaceId):versionQuery.is("workspace_id",null);
    const versions=await versionQuery.order("version",{ascending:false}).limit(1).maybeSingle();if(versions.error)throw versions.error;
    const approved=input.status==="approved";const {data,error}=await this.db.from("retention_policy_versions").insert({workspace_id:input.workspaceId??null,
      category:input.category,version:Number(versions.data?.version??0)+1,retention_days:input.retentionDays,action:input.action,status:input.status,
      legal_basis:input.legalBasis,proposal_note:input.proposalNote,created_by:input.actorUserId,approved_by:approved?input.actorUserId:null,
      approved_at:approved?new Date().toISOString():null,effective_at:approved?new Date().toISOString():null}).select("*").single();
    if(error)throw new AppError("Falha ao versionar política",500,"RETENTION_POLICY_ERROR",error);return data;
  }

  async createLegalHold(input:{workspaceId:string;category:string;contactId?:string;reason:string;legalBasis:string;expiresAt?:string;actorUserId:string;approverUserId:string}){
    if(input.actorUserId===input.approverUserId)throw new AppError("Legal hold exige aprovação adicional.",409,"LEGAL_HOLD_APPROVAL_REQUIRED");
    let processingQuery=this.db.from("retention_jobs").select("id",{count:"exact",head:true}).eq("workspace_id",input.workspaceId).eq("status","processing");
    if(input.category!=="all"&&input.category!=="subject")processingQuery=processingQuery.eq("category",input.category);
    const processing=await processingQuery;
    if(processing.error||processing.count)throw new AppError("Há descarte em processamento neste escopo.",409,"LEGAL_HOLD_RETENTION_RACE",processing.error);
    if(input.category==="all"||input.category==="subject"||input.contactId){let subjectQuery=this.db.from("data_subject_requests").select("id",{count:"exact",head:true}).eq("workspace_id",input.workspaceId).eq("status","processing");
      if(input.contactId)subjectQuery=subjectQuery.eq("contact_id",input.contactId);const subject=await subjectQuery;if(subject.error||subject.count)throw new AppError("Há solicitação de titular em processamento neste escopo.",409,"LEGAL_HOLD_SUBJECT_RACE",subject.error);}
    const {data,error}=await this.db.from("legal_holds").insert({workspace_id:input.workspaceId,category:input.category,contact_id:input.contactId??null,
      reason:input.reason,legal_basis:input.legalBasis,expires_at:input.expiresAt??null,created_by:input.actorUserId,approved_by:input.approverUserId}).select("*").single();
    if(error)throw new AppError("Falha ao criar legal hold",500,"LEGAL_HOLD_ERROR",error);return data;
  }

  async recordEvidence(input:{releaseKey:string;evidenceKey:string;environment:string;result:string;executor:string;executedAt:string;datasetKind:string;
    artifactReference?:string;findingReference?:string;expiresAt?:string;metadata:Record<string,unknown>;actorUserId:string;approvedBy?:string}){
    const {data,error}=await this.db.from("release_evidence").insert({release_key:input.releaseKey,evidence_key:input.evidenceKey,environment:input.environment,
      result:input.result,executor:input.executor,executed_at:input.executedAt,dataset_kind:input.datasetKind,artifact_reference:input.artifactReference??null,
      finding_reference:input.findingReference??null,expires_at:input.expiresAt??null,metadata:input.metadata,recorded_by:input.actorUserId,approved_by:input.approvedBy??null}).select("*").single();
    if(error)throw new AppError("Falha ao registrar evidência",500,"RELEASE_EVIDENCE_ERROR",error);return data;
  }

  async recordExercise(input:{exerciseKey:string;kind:string;environment:string;status:string;actorUserId:string;startedAt?:string;completedAt?:string;
    rpoMinutes?:number;rtoMinutes?:number;peakRequests?:number;p95Ms?:number;lostEvents?:number;duplicateEvents?:number;crossTenantViolations?:number;
    artifactReference?:string;approvedBy?:string;notes:string}){
    const {data,error}=await this.db.from("resilience_exercises").upsert({exercise_key:input.exerciseKey,executed_by:input.actorUserId,kind:input.kind,
      environment:input.environment,status:input.status,started_at:input.startedAt??null,completed_at:input.completedAt??null,rpo_minutes:input.rpoMinutes??null,
      rto_minutes:input.rtoMinutes??null,peak_requests:input.peakRequests??null,p95_ms:input.p95Ms??null,lost_events:input.lostEvents??null,
      duplicate_events:input.duplicateEvents??null,cross_tenant_violations:input.crossTenantViolations??null,artifact_reference:input.artifactReference??null,
      approved_by:input.approvedBy??null,notes:input.notes},{onConflict:"exercise_key"}).select("*").single();
    if(error)throw new AppError("Falha ao registrar exercício",500,"RESILIENCE_EXERCISE_ERROR",error);return data;
  }

  async configureCapability(input:{capabilityKey:string;commercialFeature:string;requiredPermissions:string[];endpointInventory:string[];featureFlag:string;
    reviewStatus:string;liveTestStatus:string;evidenceReference?:string;reviewedAt?:string;nextReviewAt?:string;ownerUserId:string}){
    const {data,error}=await this.db.from("app_review_capabilities").upsert({capability_key:input.capabilityKey,commercial_feature:input.commercialFeature,
      required_permissions:input.requiredPermissions,endpoint_inventory:input.endpointInventory,feature_flag:input.featureFlag,review_status:input.reviewStatus,
      live_test_status:input.liveTestStatus,evidence_reference:input.evidenceReference??null,reviewed_at:input.reviewedAt??null,next_review_at:input.nextReviewAt??null,
      owner_user_id:input.ownerUserId},{onConflict:"capability_key"}).select("*").single();if(error)throw new AppError("Falha ao registrar capability",500,"APP_REVIEW_CAPABILITY_ERROR",error);return data;
  }

  async recordSecurityFinding(input:{findingKey:string;severity:"low"|"medium"|"high"|"critical";title:string;status:"open"|"fixed"|"accepted_risk"|"false_positive";
    ownerUserId:string;dueAt?:string;acceptanceRationale?:string;actorUserId:string}){
    const accepted=input.status==="accepted_risk";const {data,error}=await this.db.from("security_findings").upsert({finding_key:input.findingKey,severity:input.severity,
      title:input.title,status:input.status,owner_user_id:input.ownerUserId,due_at:input.dueAt??null,acceptance_rationale:accepted?input.acceptanceRationale??null:null,
      accepted_by:accepted?input.actorUserId:null,fixed_at:input.status==="fixed"?new Date().toISOString():null},{onConflict:"finding_key"}).select("*").single();
    if(error)throw new AppError("Falha ao registrar achado",500,"SECURITY_FINDING_ERROR",error);return data;
  }

  async createRelease(input:{releaseKey:string;commitSha:string;changeRecord:string;rollbackPlan:string;abortCriteria:string[];ownerUserId:string}){
    const {data,error}=await this.db.from("ga_releases").insert({release_key:input.releaseKey,commit_sha:input.commitSha,status:"draft",change_record:input.changeRecord,
      rollback_plan:input.rollbackPlan,abort_criteria:input.abortCriteria,owner_user_id:input.ownerUserId}).select("*").single();if(error)throw new AppError("Falha ao criar release GA",500,"GA_RELEASE_ERROR",error);return data;
  }

  async transitionRelease(input:{releaseKey:string;target:"ready"|"rolling_out"|"paused"|"rolled_back"|"completed";percentage?:number;reason?:string;actorUserId:string}){
    const current=await this.db.from("ga_releases").select("status,current_percentage").eq("release_key",input.releaseKey).maybeSingle();
    if(current.error||!current.data)throw new AppError("Release não encontrada",404,"GA_RELEASE_NOT_FOUND",current.error);
    const allowed:Record<string,string[]>={draft:["ready"],ready:["rolling_out","rolled_back"],rolling_out:["rolling_out","paused","rolled_back","completed"],paused:["rolling_out","rolled_back"],rolled_back:[],completed:[]};
    if(!allowed[current.data.status]?.includes(input.target))throw new AppError("Transição de release inválida.",409,"GA_RELEASE_TRANSITION_INVALID");
    if(input.target==="rolling_out"&&input.percentage!==undefined&&input.percentage<Number(current.data.current_percentage))throw new AppError("Percentual não pode regredir sem rollback.",409,"GA_RELEASE_PERCENTAGE_REGRESSION");
    if(["ready","rolling_out","completed"].includes(input.target)){const gate=await this.gaReadiness(input.releaseKey);if(!gate.ready)throw new AppError("GATE-GA ainda possui bloqueios.",409,"GA_GATE_BLOCKED",gate.blockers);}
    const patch:Record<string,unknown>={status:input.target,...(input.percentage!==undefined?{current_percentage:input.percentage}:{}),
      ...(["paused","rolled_back"].includes(input.target)?{abort_reason:input.reason??"Critério de aborto acionado."}:{})};
    if(input.target==="ready")Object.assign(patch,{approved_by:input.actorUserId,approved_at:new Date().toISOString()});
    const {data,error}=await this.db.from("ga_releases").update(patch).eq("release_key",input.releaseKey).select("*").maybeSingle();if(error||!data)throw new AppError("Falha ao transicionar release",500,"GA_RELEASE_ERROR",error);return data;
  }

  async configureCohort(input:{releaseKey:string;workspaceId:string;cohortKey:string;status:"planned"|"enabled"|"disabled"|"aborted"|"completed";healthSnapshot:Record<string,unknown>}){
    const release=await this.db.from("ga_releases").select("id,status").eq("release_key",input.releaseKey).maybeSingle();if(release.error||!release.data)throw new AppError("Release não encontrada",404,"GA_RELEASE_NOT_FOUND",release.error);
    if(input.status==="enabled"&&release.data.status!=="rolling_out")throw new AppError("Release não está em rollout.",409,"GA_RELEASE_NOT_ROLLING");
    const now=new Date().toISOString();const {data,error}=await this.db.from("ga_rollout_cohorts").upsert({release_id:release.data.id,workspace_id:input.workspaceId,
      cohort_key:input.cohortKey,status:input.status,health_snapshot:input.healthSnapshot,...(input.status==="enabled"?{enabled_at:now,disabled_at:null}:{}),
      ...(["disabled","aborted"].includes(input.status)?{disabled_at:now}:{})},{onConflict:"release_id,workspace_id"}).select("*").single();if(error)throw new AppError("Falha ao configurar coorte",500,"GA_COHORT_ERROR",error);return data;
  }

  database() { return this.db; }
}
