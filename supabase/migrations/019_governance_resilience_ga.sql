begin;

create table governance_decisions (
  decision_key text primary key check (decision_key ~ '^DEC-[0-9]{3}$'),
  title text not null,
  status text not null check (status in ('proposed','approved','rejected','superseded')),
  parameters jsonb not null default '{}'::jsonb check (jsonb_typeof(parameters)='object'),
  rationale text not null,
  owner_user_id uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status='approved')=(approved_by is not null and approved_at is not null))
);

insert into governance_decisions(decision_key,title,status,rationale) values
  ('DEC-006','Retenção e tratamento de dados','proposed','Aguardando aprovação jurídica e de produto.'),
  ('DEC-007','SLO, RPO e RTO','proposed','Aguardando exercício mensurado e aprovação.'),
  ('DEC-008','Capabilities Meta vendidas','proposed','Aguardando App Review e modo live por capability.'),
  ('DEC-009','Suporte e incidentes','proposed','Aguardando owner, canal, horário e severidades aprovados.'),
  ('DEC-010','Região, subprocessadores e termos','proposed','Aguardando revisão jurídica e técnica.');

create table retention_policy_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces(id) on delete restrict,
  category text not null check (category in ('messages','media','events','audit','exports','technical_logs','backups')),
  version integer not null check (version>0),
  retention_days integer not null check (retention_days between 1 and 3650),
  action text not null check (action in ('anonymize','delete','external_delete')),
  status text not null check (status in ('draft','approved','retired')),
  legal_basis text not null,
  proposal_note text not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  effective_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status='approved')=(approved_by is not null and approved_at is not null and effective_at is not null)),
  check ((category='messages' and action in ('anonymize','delete')) or (category='media' and action='delete') or
    (category='events' and action='anonymize') or (category in ('audit','exports') and action='delete') or
    (category in ('technical_logs','backups') and action='external_delete'))
);
create unique index retention_global_version_key on retention_policy_versions(category,version) where workspace_id is null;
create unique index retention_workspace_version_key on retention_policy_versions(workspace_id,category,version) where workspace_id is not null;

create table legal_holds (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  category text not null check (category in ('all','messages','media','events','audit','exports','technical_logs','backups','subject')),
  contact_id uuid,
  reason text not null,
  legal_basis text not null,
  status text not null default 'active' check (status in ('active','released','expired')),
  expires_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid not null references auth.users(id) on delete restrict,
  released_by uuid references auth.users(id) on delete set null,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id,contact_id) references contacts(workspace_id,id) on delete restrict
);

create table retention_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  policy_id uuid not null references retention_policy_versions(id) on delete restrict,
  category text not null,
  request_key text not null,
  cutoff_at timestamptz not null,
  eligible_count bigint not null default 0,
  external_required boolean not null default false,
  erase_all boolean not null default false,
  status text not null check (status in ('preview_ready','approved','processing','completed','blocked','failed','dead_letter')),
  requested_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  attempts integer not null default 0,
  locked_at timestamptz,
  available_at timestamptz not null default now(),
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workspace_id,request_key)
);

create table retention_evidence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  retention_job_id uuid not null references retention_jobs(id) on delete restrict,
  category text not null,
  selected_count bigint not null,
  database_affected_count bigint not null,
  storage_deleted_count bigint not null default 0,
  derived_affected_count bigint not null default 0,
  temporary_links_invalidated boolean not null default false,
  result text not null check (result in ('completed','blocked','external_required','failed')),
  evidence_checksum text not null check (evidence_checksum ~ '^[0-9a-f]{64}$'),
  external_reference text,
  recorded_at timestamptz not null default now(),
  unique(retention_job_id)
);

create table data_subject_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  request_type text not null check (request_type in ('export','delete','anonymize')),
  scope text[] not null check (cardinality(scope)>0),
  legal_basis text not null,
  verification_method text not null,
  identity_verified_at timestamptz not null,
  identity_verified_by uuid not null references auth.users(id) on delete restrict,
  due_at timestamptz not null,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft','preview_ready','conflict','approved','processing','completed','failed','rejected','expired')),
  preview jsonb not null default '{}'::jsonb check (jsonb_typeof(preview)='object'),
  requested_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  output_storage_path text,
  output_expires_at timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique(workspace_id,id),
  foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete restrict,
  check (due_at>created_at)
);

create table data_subject_request_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  request_id uuid not null,
  event_type text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary)='object' and pg_column_size(summary)<=8192),
  occurred_at timestamptz not null default now(),
  foreign key(workspace_id,request_id) references data_subject_requests(workspace_id,id) on delete restrict
);

create table workspace_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  requested_by uuid not null references auth.users(id) on delete restrict,
  reauthenticated_at timestamptz not null,
  reason text not null,
  status text not null default 'cooling_off' check (status in ('cooling_off','cancelled','processing','completed','blocked')),
  execute_after timestamptz not null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  last_error text,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index workspace_deletion_one_active_idx on workspace_deletion_requests(workspace_id)
  where status in ('cooling_off','processing','blocked');
alter table retention_jobs add column workspace_deletion_request_id uuid references workspace_deletion_requests(id) on delete restrict;

create table release_evidence (
  id uuid primary key default gen_random_uuid(),
  evidence_key text not null,
  release_key text not null,
  environment text not null check (environment in ('local','ci','staging','production','isolated_restore')),
  result text not null check (result in ('pending','pass','fail','accepted_risk')),
  executor text not null,
  executed_at timestamptz not null,
  dataset_kind text not null,
  artifact_reference text,
  finding_reference text,
  approved_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata)='object'),
  recorded_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(release_key,evidence_key,environment,executed_at),
  check (result<>'pass' or artifact_reference is not null),
  check (result<>'accepted_risk' or (approved_by is not null and finding_reference is not null and expires_at is not null))
);

create table security_findings (
  id uuid primary key default gen_random_uuid(),
  finding_key text not null unique,
  severity text not null check (severity in ('low','medium','high','critical')),
  title text not null,
  status text not null check (status in ('open','fixed','accepted_risk','false_positive')),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  due_at timestamptz,
  acceptance_rationale text,
  accepted_by uuid references auth.users(id) on delete set null,
  fixed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status<>'accepted_risk' or (accepted_by is not null and acceptance_rationale is not null and due_at is not null))
);

create table resilience_exercises (
  id uuid primary key default gen_random_uuid(),
  exercise_key text not null unique,
  kind text not null check (kind in ('restore','load','rollback','secret_rotation','tenant_isolation')),
  environment text not null,
  status text not null check (status in ('planned','running','passed','failed')),
  started_at timestamptz,
  completed_at timestamptz,
  rpo_minutes integer,
  rto_minutes integer,
  peak_requests integer,
  p95_ms integer,
  lost_events integer,
  duplicate_events integer,
  cross_tenant_violations integer,
  artifact_reference text,
  executed_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  check (status<>'passed' or (completed_at is not null and artifact_reference is not null and approved_by is not null)),
  check (approved_by is null or approved_by<>executed_by)
);

create table app_review_capabilities (
  capability_key text primary key,
  commercial_feature text not null,
  required_permissions text[] not null,
  endpoint_inventory text[] not null,
  feature_flag text not null,
  review_status text not null check (review_status in ('not_submitted','submitted','approved','rejected','expired')),
  live_test_status text not null check (live_test_status in ('not_run','passed','failed')),
  evidence_reference text,
  reviewed_at timestamptz,
  next_review_at timestamptz,
  owner_user_id uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (review_status<>'approved' or (evidence_reference is not null and reviewed_at is not null and next_review_at>reviewed_at and owner_user_id is not null)),
  check (live_test_status<>'passed' or evidence_reference is not null)
);

create table ga_releases (
  id uuid primary key default gen_random_uuid(),
  release_key text not null unique,
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{7,64}$'),
  status text not null check (status in ('draft','ready','rolling_out','paused','rolled_back','completed')),
  current_percentage integer not null default 0 check (current_percentage between 0 and 100),
  change_record text not null,
  rollback_plan text not null,
  abort_criteria jsonb not null check (jsonb_typeof(abort_criteria)='array'),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  abort_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table ga_rollout_cohorts (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references ga_releases(id) on delete restrict,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  cohort_key text not null,
  status text not null check (status in ('planned','enabled','disabled','aborted','completed')),
  enabled_at timestamptz,
  disabled_at timestamptz,
  health_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(health_snapshot)='object'),
  unique(release_id,workspace_id),
  check (status<>'enabled' or (enabled_at is not null and health_snapshot<>'{}'::jsonb))
);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('subject-exports','subject-exports',false,52428800,array['application/json'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create index retention_jobs_queue_idx on retention_jobs(status,available_at,created_at);
create index legal_holds_scope_idx on legal_holds(workspace_id,status,category,contact_id);
create index subject_requests_queue_idx on data_subject_requests(status,created_at);
create index release_evidence_gate_idx on release_evidence(release_key,evidence_key,result,executed_at desc);
create trigger governance_decisions_updated_at before update on governance_decisions for each row execute function set_updated_at();
create trigger security_findings_updated_at before update on security_findings for each row execute function set_updated_at();
create trigger app_review_capabilities_updated_at before update on app_review_capabilities for each row execute function set_updated_at();
create trigger ga_releases_updated_at before update on ga_releases for each row execute function set_updated_at();
create or replace function protect_approved_retention_policy()
returns trigger language plpgsql as $$
begin
  if old.status='approved' then raise exception 'APPROVED_RETENTION_POLICY_IMMUTABLE' using errcode='42501'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;$$;
create trigger retention_policies_immutable before update or delete on retention_policy_versions for each row execute function protect_approved_retention_policy();
create trigger retention_evidence_immutable before update or delete on retention_evidence for each row execute function reject_immutable_domain_row();
create trigger subject_events_immutable before update or delete on data_subject_request_events for each row execute function reject_immutable_domain_row();
alter table conversation_notes add column governance_redacted_at timestamptz;
drop trigger conversation_notes_immutable on conversation_notes;
create or replace function protect_conversation_note_or_allow_redaction()
returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.governance_redacted_at is null and new.governance_redacted_at is not null and new.body='[redacted]' and
    old.id=new.id and old.workspace_id=new.workspace_id and old.conversation_id=new.conversation_id and old.created_by=new.created_by and old.created_at=new.created_at then return new; end if;
  raise exception 'IMMUTABLE_DOMAIN_ROW' using errcode='42501';
end;$$;
create trigger conversation_notes_immutable before update or delete on conversation_notes for each row execute function protect_conversation_note_or_allow_redaction();

create or replace function create_subject_request(
  p_workspace_id uuid,p_contact_id uuid,p_request_type text,p_scope text[],p_legal_basis text,
  p_verification_method text,p_due_at timestamptz,p_actor_user_id uuid,p_owner_user_id uuid
)
returns data_subject_requests language plpgsql security definer set search_path=public as $$
declare v_request data_subject_requests;
begin
  if not exists(select 1 from contacts where workspace_id=p_workspace_id and id=p_contact_id) then
    raise exception 'SUBJECT_NOT_FOUND' using errcode='P0002';
  end if;
  insert into data_subject_requests(workspace_id,contact_id,request_type,scope,legal_basis,verification_method,
    identity_verified_at,identity_verified_by,due_at,owner_user_id,requested_by)
  values(p_workspace_id,p_contact_id,p_request_type,p_scope,p_legal_basis,p_verification_method,now(),p_actor_user_id,p_due_at,p_owner_user_id,p_actor_user_id)
  returning * into v_request;
  insert into data_subject_request_events(workspace_id,request_id,event_type,actor_user_id,summary)
  values(p_workspace_id,v_request.id,'request_created',p_actor_user_id,jsonb_build_object('identityVerified',true,'scopeCount',cardinality(p_scope)));
  return v_request;
end;$$;

create or replace function complete_subject_export(p_request_id uuid,p_storage_path text,p_expires_at timestamptz)
returns data_subject_requests language plpgsql security definer set search_path=public as $$
declare v_request data_subject_requests;
begin
  select * into v_request from data_subject_requests where id=p_request_id for update;
  if not found then raise exception 'SUBJECT_REQUEST_NOT_FOUND' using errcode='P0002'; end if;
  if v_request.status='completed' then return v_request; end if;
  if v_request.status<>'processing' or v_request.request_type<>'export' or p_expires_at<=now() then
    raise exception 'SUBJECT_EXPORT_NOT_EXECUTABLE' using errcode='55000';
  end if;
  update data_subject_requests set status='completed',output_storage_path=p_storage_path,output_expires_at=p_expires_at,
    completed_at=now(),locked_at=null,last_error=null where id=v_request.id returning * into v_request;
  insert into data_subject_request_events(workspace_id,request_id,event_type,summary)
  values(v_request.workspace_id,v_request.id,'export_completed',jsonb_build_object('private',true,'expiresInHours',24));
  return v_request;
end;$$;

create or replace function create_retention_preview(p_workspace_id uuid,p_category text,p_actor_user_id uuid,p_request_key text)
returns retention_jobs language plpgsql security definer set search_path=public as $$
declare v_policy retention_policy_versions; v_job retention_jobs; v_cutoff timestamptz; v_count bigint:=0;
begin
  select * into v_job from retention_jobs where workspace_id=p_workspace_id and request_key=p_request_key;
  if found then return v_job; end if;
  select * into v_policy from retention_policy_versions where category=p_category and status='approved'
    and effective_at<=now() and (workspace_id is null or workspace_id=p_workspace_id)
    order by (workspace_id is not null) desc,version desc limit 1;
  if not found then raise exception 'RETENTION_POLICY_NOT_APPROVED' using errcode='55000'; end if;
  v_cutoff:=now()-make_interval(days=>v_policy.retention_days);
  case p_category
    when 'messages' then select count(*) into v_count from messages where workspace_id=p_workspace_id and created_at<v_cutoff
      and (v_policy.action='delete' or content->>'redacted' is distinct from 'true');
    when 'media' then select count(*) into v_count from lead_media where workspace_id=p_workspace_id and received_at<v_cutoff and (storage_path is not null or source_url is not null or media_url is not null);
    when 'events' then select count(*) into v_count from webhook_events where workspace_id=p_workspace_id and received_at<v_cutoff and payload<>'{"retained":true}'::jsonb;
    when 'audit' then select count(*) into v_count from audit_logs where workspace_id=p_workspace_id and created_at<v_cutoff;
    when 'exports' then select
      (select count(*) from contact_export_jobs where workspace_id=p_workspace_id and created_at<v_cutoff and object_path is not null)+
      (select count(*) from data_subject_requests where workspace_id=p_workspace_id and created_at<v_cutoff and output_storage_path is not null)
      into v_count;
    else v_count:=0;
  end case;
  insert into retention_jobs(workspace_id,policy_id,category,request_key,cutoff_at,eligible_count,external_required,status,requested_by)
  values(p_workspace_id,v_policy.id,p_category,p_request_key,v_cutoff,v_count,p_category in ('technical_logs','backups'),'preview_ready',p_actor_user_id)
  returning * into v_job;
  return v_job;
end;$$;

create or replace function approve_retention_job(p_workspace_id uuid,p_job_id uuid,p_actor_user_id uuid)
returns retention_jobs language plpgsql security definer set search_path=public as $$
declare v_job retention_jobs;
begin
  select * into v_job from retention_jobs where workspace_id=p_workspace_id and id=p_job_id for update;
  if not found then raise exception 'RETENTION_JOB_NOT_FOUND' using errcode='P0002'; end if;
  if v_job.status='approved' then return v_job; end if;
  if v_job.requested_by=p_actor_user_id then raise exception 'RETENTION_ADDITIONAL_APPROVAL_REQUIRED' using errcode='42501'; end if;
  if v_job.status='blocked' and v_job.last_error='LEGAL_HOLD_ACTIVE' then
    if exists(select 1 from legal_holds where workspace_id=p_workspace_id and status='active'
      and (expires_at is null or expires_at>now()) and category in ('all',v_job.category)) then return v_job; end if;
    update retention_jobs set status=case when external_required then 'blocked' else 'approved' end,
      approved_by=p_actor_user_id,approved_at=now(),available_at=now(),
      last_error=case when external_required then 'EXTERNAL_EXECUTOR_REQUIRED' else null end
      where id=v_job.id returning * into v_job; return v_job;
  end if;
  if v_job.status<>'preview_ready' then raise exception 'RETENTION_PREVIEW_REQUIRED' using errcode='55000'; end if;
  if exists(select 1 from legal_holds where workspace_id=p_workspace_id and status='active'
    and (expires_at is null or expires_at>now()) and category in ('all',v_job.category)) then
    update retention_jobs set status='blocked',last_error='LEGAL_HOLD_ACTIVE' where id=v_job.id returning * into v_job; return v_job;
  end if;
  if v_job.external_required then
    update retention_jobs set status='blocked',approved_by=p_actor_user_id,approved_at=now(),last_error='EXTERNAL_EXECUTOR_REQUIRED'
      where id=v_job.id returning * into v_job; return v_job;
  end if;
  update retention_jobs set status='approved',approved_by=p_actor_user_id,approved_at=now(),available_at=now()
    where id=v_job.id returning * into v_job; return v_job;
end;$$;

create or replace function claim_retention_jobs(p_limit integer default 5)
returns setof retention_jobs language sql security definer set search_path=public as $$
  with claimed as(select id from retention_jobs where
    (status in ('approved','failed') and available_at<=now() or status='processing' and locked_at<now()-interval '15 minutes') and attempts<5
    order by created_at for update skip locked limit greatest(1,least(p_limit,20)))
  update retention_jobs job set status='processing',attempts=attempts+1,locked_at=now()
  from claimed where job.id=claimed.id returning job.*;
$$;

create or replace function complete_retention_job(p_job_id uuid,p_storage_deleted_count bigint default 0)
returns retention_jobs language plpgsql security definer set search_path=public as $$
declare v_job retention_jobs; v_policy retention_policy_versions; v_affected bigint:=0; v_secondary bigint:=0; v_checksum text;
begin
  select * into v_job from retention_jobs where id=p_job_id for update;
  if not found then raise exception 'RETENTION_JOB_NOT_FOUND' using errcode='P0002'; end if;
  if v_job.status='completed' then return v_job; end if;
  if v_job.status<>'processing' then raise exception 'RETENTION_JOB_NOT_PROCESSING' using errcode='55000'; end if;
  if exists(select 1 from legal_holds where workspace_id=v_job.workspace_id and status='active'
    and (expires_at is null or expires_at>now()) and category in ('all',v_job.category)) then
    update retention_jobs set status='blocked',locked_at=null,last_error='LEGAL_HOLD_ACTIVE' where id=v_job.id returning * into v_job; return v_job;
  end if;
  select * into v_policy from retention_policy_versions where id=v_job.policy_id;
  case v_job.category
    when 'messages' then
      if v_policy.action='delete' then delete from messages where workspace_id=v_job.workspace_id and created_at<v_job.cutoff_at;
      else update messages set content='{"type":"retained","redacted":true}'::jsonb
        where workspace_id=v_job.workspace_id and created_at<v_job.cutoff_at and content->>'redacted' is distinct from 'true'; end if;
    when 'media' then update lead_media set storage_path=null,source_url=null,media_url=null,mime_type=null,size_bytes=null,capture_error='RETENTION_APPLIED'
      where workspace_id=v_job.workspace_id and received_at<v_job.cutoff_at and (storage_path is not null or source_url is not null or media_url is not null);
    when 'events' then update webhook_events set payload='{"retained":true}'::jsonb
      where workspace_id=v_job.workspace_id and received_at<v_job.cutoff_at and payload<>'{"retained":true}'::jsonb;
    when 'audit' then delete from audit_logs where workspace_id=v_job.workspace_id and created_at<v_job.cutoff_at;
    when 'exports' then
      update contact_export_jobs set status='cancelled',object_path=null,expires_at=null
        where workspace_id=v_job.workspace_id and created_at<v_job.cutoff_at and object_path is not null;
      get diagnostics v_affected=row_count;
      update data_subject_requests set output_storage_path=null,output_expires_at=null
        where workspace_id=v_job.workspace_id and created_at<v_job.cutoff_at and output_storage_path is not null;
      get diagnostics v_secondary=row_count; v_affected:=v_affected+v_secondary;
    else raise exception 'RETENTION_EXTERNAL_EXECUTOR_REQUIRED' using errcode='55000';
  end case;
  if v_job.category<>'exports' then get diagnostics v_affected=row_count; end if;
  v_checksum:=encode(extensions.digest(concat(v_job.id,':',v_job.category,':',v_job.eligible_count,':',v_affected,':',p_storage_deleted_count),'sha256'),'hex');
  insert into retention_evidence(workspace_id,retention_job_id,category,selected_count,database_affected_count,storage_deleted_count,
    derived_affected_count,temporary_links_invalidated,result,evidence_checksum)
  values(v_job.workspace_id,v_job.id,v_job.category,v_job.eligible_count,v_affected,p_storage_deleted_count,0,
    v_job.category in ('media','exports'),'completed',v_checksum) on conflict(retention_job_id) do nothing;
  update retention_jobs set status='completed',completed_at=now(),locked_at=null,last_error=null where id=v_job.id returning * into v_job;
  return v_job;
end;$$;

create or replace function preview_subject_request(p_workspace_id uuid,p_request_id uuid,p_actor_user_id uuid)
returns data_subject_requests language plpgsql security definer set search_path=public as $$
declare v_request data_subject_requests; v_hold_count bigint; v_conversations bigint; v_messages bigint; v_identities bigint; v_fields bigint;
begin
  select * into v_request from data_subject_requests where workspace_id=p_workspace_id and id=p_request_id for update;
  if not found then raise exception 'SUBJECT_REQUEST_NOT_FOUND' using errcode='P0002'; end if;
  select count(*) into v_hold_count from legal_holds where workspace_id=p_workspace_id and status='active' and (expires_at is null or expires_at>now())
    and (category in ('all','subject') or contact_id=v_request.contact_id);
  select count(*) into v_conversations from conversations where workspace_id=p_workspace_id and contact_id=v_request.contact_id;
  select count(*) into v_messages from messages where workspace_id=p_workspace_id and conversation_id in
    (select id from conversations where workspace_id=p_workspace_id and contact_id=v_request.contact_id);
  select count(*) into v_identities from contact_identities where workspace_id=p_workspace_id and contact_id=v_request.contact_id;
  select count(*) into v_fields from contact_field_values where workspace_id=p_workspace_id and contact_id=v_request.contact_id;
  update data_subject_requests set preview=jsonb_build_object('contacts',1,'identities',v_identities,'fields',v_fields,
    'conversations',v_conversations,'messages',v_messages,'legalHoldConflicts',v_hold_count),
    status=case when v_hold_count>0 and v_request.request_type in ('delete','anonymize') then 'conflict' else 'preview_ready' end
    where id=v_request.id returning * into v_request;
  insert into data_subject_request_events(workspace_id,request_id,event_type,actor_user_id,summary)
    values(p_workspace_id,v_request.id,'preview_generated',p_actor_user_id,jsonb_build_object('countsOnly',true,'conflicts',v_hold_count));
  return v_request;
end;$$;

create or replace function approve_subject_request(p_workspace_id uuid,p_request_id uuid,p_actor_user_id uuid)
returns data_subject_requests language plpgsql security definer set search_path=public as $$
declare v_request data_subject_requests;
begin
  select * into v_request from data_subject_requests where workspace_id=p_workspace_id and id=p_request_id for update;
  if not found then raise exception 'SUBJECT_REQUEST_NOT_FOUND' using errcode='P0002'; end if;
  if v_request.status='approved' then return v_request; end if;
  if v_request.status<>'preview_ready' then raise exception 'SUBJECT_PREVIEW_OR_CONFLICT_RESOLUTION_REQUIRED' using errcode='55000'; end if;
  if v_request.requested_by=p_actor_user_id then raise exception 'SUBJECT_ADDITIONAL_APPROVAL_REQUIRED' using errcode='42501'; end if;
  update data_subject_requests set status='approved',approved_by=p_actor_user_id,approved_at=now() where id=v_request.id returning * into v_request;
  insert into data_subject_request_events(workspace_id,request_id,event_type,actor_user_id,summary)
    values(p_workspace_id,v_request.id,'approved',p_actor_user_id,jsonb_build_object('irreversible',v_request.request_type in ('delete','anonymize')));
  return v_request;
end;$$;

create or replace function claim_subject_requests(p_limit integer default 5)
returns setof data_subject_requests language sql security definer set search_path=public as $$
  with claimed as(select id from data_subject_requests where
    (status in ('approved','failed') and available_at<=now() or status='processing' and locked_at<now()-interval '15 minutes') and attempts<5
    order by created_at for update skip locked limit greatest(1,least(p_limit,20)))
  update data_subject_requests request set status='processing',attempts=attempts+1,locked_at=now()
    from claimed where request.id=claimed.id returning request.*;
$$;

create or replace function anonymize_subject_request(p_request_id uuid)
returns data_subject_requests language plpgsql security definer set search_path=public as $$
declare v_request data_subject_requests;
begin
  select * into v_request from data_subject_requests where id=p_request_id for update;
  if not found then raise exception 'SUBJECT_REQUEST_NOT_FOUND' using errcode='P0002'; end if;
  if v_request.status='completed' then return v_request; end if;
  if v_request.status<>'processing' or v_request.request_type not in ('delete','anonymize') then raise exception 'SUBJECT_REQUEST_NOT_EXECUTABLE' using errcode='55000'; end if;
  if exists(select 1 from legal_holds where workspace_id=v_request.workspace_id and status='active' and (expires_at is null or expires_at>now())
    and (category in ('all','subject') or contact_id=v_request.contact_id)) then raise exception 'SUBJECT_LEGAL_HOLD_ACTIVE' using errcode='55000'; end if;
  update flow_executions set state='{}'::jsonb,status=case when status in ('completed','failed','cancelled') then status else 'cancelled'::execution_status end,
    wake_at=case when status in ('completed','failed','cancelled') then wake_at else null end,
    completed_at=case when status in ('completed','failed','cancelled') then completed_at else now() end,completion_reason='subject_request'
    where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  update campaign_enrollments set status='cancelled' where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id and status='active';
  update conversations set status='closed',automation_status='none',automation_pause_reason='subject_request'
    where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  update messages set content='{"type":"subject_request","redacted":true}'::jsonb where workspace_id=v_request.workspace_id and conversation_id in
    (select id from conversations where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id);
  update conversation_notes set body='[redacted]',governance_redacted_at=now() where workspace_id=v_request.workspace_id and governance_redacted_at is null and conversation_id in
    (select id from conversations where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id);
  update outbound_commands set body='[redacted]',recipient_id=case when recipient_id is null then null else 'anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) end,
    provider_recipient_id=case when provider_recipient_id is null then null else 'anon:'||left(encode(extensions.digest(('provider-recipient:'||id)::text,'sha256'),'hex'),48) end
    where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  delete from contact_field_values where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  delete from contact_tags where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  update contact_identities set external_contact_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),username=null,profile_snapshot='{}'::jsonb
    where workspace_id=v_request.workspace_id and contact_id=v_request.contact_id;
  update instagram_users legacy set instagram_scoped_user_id='anon:'||left(encode(extensions.digest(legacy.id::text,'sha256'),'hex'),48),username=null
    from legacy_contact_migration_map map where map.workspace_id=v_request.workspace_id and map.contact_id=v_request.contact_id and legacy.id=map.legacy_instagram_user_id;
  delete from lead_answers answer using legacy_lead_domain_map map where map.workspace_id=v_request.workspace_id and map.contact_id=v_request.contact_id and answer.lead_id=map.legacy_lead_id;
  update inbound_messages inbound set message_text=null,response_text=null,sender_igsid='anon:'||left(encode(extensions.digest(inbound.id::text,'sha256'),'hex'),48)
    from legacy_lead_domain_map map where map.workspace_id=v_request.workspace_id and map.contact_id=v_request.contact_id and inbound.lead_id=map.legacy_lead_id;
  update lead_media media set storage_path=null,source_url=null,media_url=null,mime_type=null,size_bytes=null,capture_error='SUBJECT_REQUEST'
    from legacy_lead_domain_map map where map.workspace_id=v_request.workspace_id and map.contact_id=v_request.contact_id and media.lead_id=map.legacy_lead_id;
  update leads lead set full_name=null,whatsapp=null,city=null,neighborhood=null,gift_recipient=null
    from legacy_lead_domain_map map where map.workspace_id=v_request.workspace_id and map.contact_id=v_request.contact_id and lead.id=map.legacy_lead_id;
  update contacts set display_name=null,email_normalized=null,phone_e164=null,status='anonymized' where workspace_id=v_request.workspace_id and id=v_request.contact_id;
  update data_subject_requests set status='completed',completed_at=now(),locked_at=null,last_error=null where id=v_request.id returning * into v_request;
  insert into data_subject_request_events(workspace_id,request_id,event_type,summary)
    values(v_request.workspace_id,v_request.id,'anonymization_completed',jsonb_build_object('identifiersBroken',true,'contentRedacted',true));
  return v_request;
end;$$;

create or replace function approve_workspace_deletion(p_request_id uuid,p_actor_user_id uuid)
returns workspace_deletion_requests language plpgsql security definer set search_path=public as $$
declare v_request workspace_deletion_requests; v_decision governance_decisions; v_policy retention_policy_versions; v_category text; v_count bigint;
begin
  select * into v_request from workspace_deletion_requests where id=p_request_id for update;
  if not found then raise exception 'WORKSPACE_DELETION_NOT_FOUND' using errcode='P0002'; end if;
  if v_request.status='processing' then return v_request; end if;
  if v_request.status not in ('cooling_off','blocked') or v_request.execute_after>now() then raise exception 'WORKSPACE_DELETION_COOLING_OFF_ACTIVE' using errcode='55000'; end if;
  if v_request.requested_by=p_actor_user_id then raise exception 'WORKSPACE_DELETION_ADDITIONAL_APPROVAL_REQUIRED' using errcode='42501'; end if;
  select * into v_decision from governance_decisions where decision_key='DEC-006' and status='approved';
  if not found then raise exception 'WORKSPACE_DELETION_POLICY_REQUIRED' using errcode='55000'; end if;
  if exists(select 1 from legal_holds where workspace_id=v_request.workspace_id and status='active' and (expires_at is null or expires_at>now())) then
    update workspace_deletion_requests set status='blocked',last_error='LEGAL_HOLD_ACTIVE' where id=v_request.id returning * into v_request; return v_request;
  end if;
  if exists(select 1 from billing_subscriptions where workspace_id=v_request.workspace_id and status in ('trialing','active','past_due','paused')) then
    raise exception 'WORKSPACE_DELETION_BILLING_CANCELLATION_REQUIRED' using errcode='55000';
  end if;
  foreach v_category in array array['messages','media','events','audit','exports','technical_logs','backups'] loop
    select * into v_policy from retention_policy_versions where category=v_category and status='approved' and effective_at<=now()
      and (workspace_id is null or workspace_id=v_request.workspace_id) order by (workspace_id is not null) desc,version desc limit 1;
    if not found then raise exception 'WORKSPACE_DELETION_POLICY_MISSING:%',v_category using errcode='55000'; end if;
    case v_category
      when 'messages' then select count(*) into v_count from messages where workspace_id=v_request.workspace_id;
      when 'media' then select count(*) into v_count from lead_media where workspace_id=v_request.workspace_id and (storage_path is not null or source_url is not null or media_url is not null);
      when 'events' then select count(*) into v_count from webhook_events where workspace_id=v_request.workspace_id;
      when 'audit' then select count(*) into v_count from audit_logs where workspace_id=v_request.workspace_id;
      when 'exports' then select count(*) into v_count from contact_export_jobs where workspace_id=v_request.workspace_id and object_path is not null;
      else v_count:=0;
    end case;
    insert into retention_jobs(workspace_id,policy_id,category,request_key,cutoff_at,eligible_count,external_required,erase_all,status,requested_by,approved_by,approved_at,workspace_deletion_request_id,last_error)
      values(v_request.workspace_id,v_policy.id,v_category,'workspace-deletion:'||v_request.id||':'||v_category,now()+interval '1 day',v_count,
        v_category in ('technical_logs','backups'),true,case when v_category in ('technical_logs','backups') then 'blocked' else 'approved' end,
        v_request.requested_by,p_actor_user_id,now(),v_request.id,case when v_category in ('technical_logs','backups') then 'EXTERNAL_EXECUTOR_REQUIRED' else null end)
      on conflict(workspace_id,request_key) do nothing;
  end loop;
  update workspaces set status='pending_deletion' where id=v_request.workspace_id;
  update channel_accounts set connection_status='disconnected',permissions='{}',subscription_state='{}'::jsonb,
    token_expires_at=null,health_error_code='WORKSPACE_DELETION',disconnected_at=now()
    where workspace_id=v_request.workspace_id and connection_status<>'disconnected';
  update channel_credentials credential set encrypted_access_token=null,revoked_at=now()
    from channel_accounts account where credential.channel_account_id=account.id and account.workspace_id=v_request.workspace_id;
  update app_settings set meta_ig_account_id=null,meta_access_token_encrypted=null,meta_app_secret_encrypted=null,meta_verify_token_encrypted=null
    where workspace_id=v_request.workspace_id;
  update flow_execution_jobs set status='cancelled',completed_at=now(),locked_at=null,last_error='WORKSPACE_DELETION'
    where workspace_id=v_request.workspace_id and status in ('pending','processing','failed');
  update flow_executions set status='cancelled',wake_at=null,completed_at=now(),completion_reason='workspace_deletion'
    where workspace_id=v_request.workspace_id and status not in ('completed','failed','cancelled');
  update campaign_enrollments set status='cancelled' where workspace_id=v_request.workspace_id and status='active';
  update campaigns set status='archived' where workspace_id=v_request.workspace_id and status<>'archived';
  update triggers set is_active=false where workspace_id=v_request.workspace_id and is_active;
  update outbound_commands set status='dead_letter',locked_at=null,last_error='WORKSPACE_DELETION'
    where workspace_id=v_request.workspace_id and status in ('pending','processing','failed');
  update webhook_event_jobs job set status='dead_letter',locked_at=null,last_error='WORKSPACE_DELETION'
    from webhook_events event where job.event_id=event.id and event.workspace_id=v_request.workspace_id and job.status in ('pending','processing','failed');
  update contact_import_jobs set status='cancelled',last_error='WORKSPACE_DELETION' where workspace_id=v_request.workspace_id and status in ('pending','processing');
  update contact_export_jobs set status='cancelled',object_path=null,expires_at=null,last_error='WORKSPACE_DELETION' where workspace_id=v_request.workspace_id and status in ('pending','processing');
  update workspace_deletion_requests set status='processing',approved_by=p_actor_user_id,approved_at=now(),last_error=null where id=v_request.id returning * into v_request;
  return v_request;
end;$$;

create or replace function complete_external_retention_job(p_job_id uuid,p_actor_user_id uuid,p_external_reference text)
returns retention_jobs language plpgsql security definer set search_path=public as $$
declare v_job retention_jobs; v_checksum text;
begin
  select * into v_job from retention_jobs where id=p_job_id for update;
  if not found then raise exception 'RETENTION_JOB_NOT_FOUND' using errcode='P0002'; end if;
  if not v_job.external_required or v_job.status<>'blocked' or v_job.last_error<>'EXTERNAL_EXECUTOR_REQUIRED' or length(trim(p_external_reference))<10 then raise exception 'EXTERNAL_RETENTION_EVIDENCE_REQUIRED' using errcode='55000'; end if;
  if exists(select 1 from legal_holds where workspace_id=v_job.workspace_id and status='active'
    and (expires_at is null or expires_at>now()) and category in ('all',v_job.category)) then raise exception 'LEGAL_HOLD_ACTIVE' using errcode='55000'; end if;
  v_checksum:=encode(extensions.digest(concat(v_job.id,':external:',p_external_reference),'sha256'),'hex');
  insert into retention_evidence(workspace_id,retention_job_id,category,selected_count,database_affected_count,storage_deleted_count,
    derived_affected_count,temporary_links_invalidated,result,evidence_checksum,external_reference)
  values(v_job.workspace_id,v_job.id,v_job.category,v_job.eligible_count,0,0,0,false,'completed',v_checksum,p_external_reference)
  on conflict(retention_job_id) do nothing;
  insert into audit_logs(workspace_id,actor_user_id,actor_type,action,resource_kind,resource_id,metadata)
    values(v_job.workspace_id,p_actor_user_id,'platform_admin','retention.external_completed','retention_job',v_job.id::text,jsonb_build_object('category',v_job.category,'evidenceChecksum',v_checksum));
  update retention_jobs set status='completed',completed_at=now(),last_error=null where id=v_job.id returning * into v_job; return v_job;
end;$$;

create or replace function finalize_workspace_deletions()
returns setof workspace_deletion_requests language plpgsql security definer set search_path=public as $$
declare v_request workspace_deletion_requests;
begin
  for v_request in select * from workspace_deletion_requests request where request.status='processing'
    and not exists(select 1 from retention_jobs job where job.workspace_deletion_request_id=request.id and job.status<>'completed') for update skip locked loop
    if exists(select 1 from legal_holds where workspace_id=v_request.workspace_id and status='active' and (expires_at is null or expires_at>now())) then
      update workspace_deletion_requests set status='blocked',last_error='LEGAL_HOLD_ACTIVE' where id=v_request.id; continue;
    end if;
    update conversation_notes set body='[redacted]',governance_redacted_at=now() where workspace_id=v_request.workspace_id and governance_redacted_at is null;
    update oauth_authorization_sessions set encrypted_code_verifier='[redacted]',encrypted_candidates=null,status=case when status in ('pending','exchanging','accounts_ready') then 'cancelled' else status end
      where workspace_id=v_request.workspace_id;
    update integration_credentials set encrypted_headers='[redacted]' where workspace_id=v_request.workspace_id;
    update channel_accounts set external_account_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),page_id=null,username=null,display_name=null,
      permissions='{}',subscription_state='{}'::jsonb,token_expires_at=null where workspace_id=v_request.workspace_id;
    update inbound_messages set message_text=null,response_text=null,sender_igsid='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),
      provider_message_id='anon:'||left(encode(extensions.digest(('inbound:'||id)::text,'sha256'),'hex'),48) where workspace_id=v_request.workspace_id;
    update comment_triggers set username=null,comment_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) where workspace_id=v_request.workspace_id;
    update outbound_commands set body='[redacted]',recipient_id=case when recipient_id is null then null else 'anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) end,
      provider_recipient_id=case when provider_recipient_id is null then null else 'anon:'||left(encode(extensions.digest(('provider-recipient:'||id)::text,'sha256'),'hex'),48) end,
      provider_message_id=case when provider_message_id is null then null else 'anon:'||left(encode(extensions.digest(('provider-message:'||id)::text,'sha256'),'hex'),48) end,
      comment_id=case when comment_id is null then null else 'anon:'||left(encode(extensions.digest(('comment:'||id)::text,'sha256'),'hex'),48) end
      where workspace_id=v_request.workspace_id;
    update messages set provider_message_id=case when provider_message_id is null then null else 'anon:'||left(encode(extensions.digest(('message:'||id)::text,'sha256'),'hex'),48) end,
      logical_message_key=case when logical_message_key is null then null else 'anon:'||left(encode(extensions.digest(('logical:'||id)::text,'sha256'),'hex'),48) end
      where workspace_id=v_request.workspace_id;
    update webhook_events set provider_event_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),conversation_key='anon:'||left(encode(extensions.digest(('conversation:'||id)::text,'sha256'),'hex'),48)
      where workspace_id=v_request.workspace_id;
    update lead_media set provider_message_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),source_url=null,media_url=null,storage_path=null,mime_type=null,size_bytes=null
      where workspace_id=v_request.workspace_id;
    update flow_executions set state='{}'::jsonb where workspace_id=v_request.workspace_id;
    delete from contact_field_values where workspace_id=v_request.workspace_id;
    delete from contact_tags where workspace_id=v_request.workspace_id;
    update contact_identities set external_contact_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),username=null,profile_snapshot='{}'::jsonb where workspace_id=v_request.workspace_id;
    update instagram_users set instagram_scoped_user_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),username=null where workspace_id=v_request.workspace_id;
    delete from lead_answers answer using leads lead where lead.workspace_id=v_request.workspace_id and answer.lead_id=lead.id;
    update leads set full_name=null,whatsapp=null,city=null,neighborhood=null,gift_recipient=null where workspace_id=v_request.workspace_id;
    update contacts set display_name=null,email_normalized=null,phone_e164=null,status='anonymized' where workspace_id=v_request.workspace_id;
    update billing_checkout_sessions set status='expired',external_session_id=case when external_session_id is null then null else 'anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) end,
      checkout_url=null,return_url='[redacted]',expires_at=now() where workspace_id=v_request.workspace_id;
    update billing_customers set external_customer_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) where workspace_id=v_request.workspace_id;
    update billing_subscriptions set external_subscription_id='anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48),status='cancelled',cancel_at_period_end=false where workspace_id=v_request.workspace_id;
    update billing_webhook_events set external_customer_id=case when external_customer_id is null then null else 'anon:'||left(encode(extensions.digest(('customer:'||id)::text,'sha256'),'hex'),48) end,
      external_subscription_id=case when external_subscription_id is null then null else 'anon:'||left(encode(extensions.digest(('subscription:'||id)::text,'sha256'),'hex'),48) end,payload_summary='{}'::jsonb
      where workspace_id=v_request.workspace_id;
    update transactional_notification_outbox set encrypted_recipient='[redacted]',variables='{}'::jsonb,trusted_action_origin=null,
      provider_message_id=case when provider_message_id is null then null else 'anon:'||left(encode(extensions.digest(id::text,'sha256'),'hex'),48) end
      where workspace_id=v_request.workspace_id;
    update lead_status_history history set note=null,changed_by='governance' from leads lead where lead.workspace_id=v_request.workspace_id and history.lead_id=lead.id;
    insert into audit_logs(workspace_id,actor_user_id,action,resource_kind,resource_id,metadata)
      values(v_request.workspace_id,v_request.approved_by,'workspace.deletion_completed','workspace',v_request.workspace_id::text,jsonb_build_object('requestId',v_request.id,'dataAnonymized',true));
    update workspace_memberships set status='disabled' where workspace_id=v_request.workspace_id;
    update workspaces set status='deleted',settings='{}'::jsonb where id=v_request.workspace_id;
    update workspace_deletion_requests set status='completed',completed_at=now(),last_error=null where id=v_request.id returning * into v_request;
    return next v_request;
  end loop;
end;$$;

alter table governance_decisions enable row level security;
alter table retention_policy_versions enable row level security;
alter table legal_holds enable row level security;
alter table retention_jobs enable row level security;
alter table retention_evidence enable row level security;
alter table data_subject_requests enable row level security;
alter table data_subject_request_events enable row level security;
alter table workspace_deletion_requests enable row level security;
alter table release_evidence enable row level security;
alter table security_findings enable row level security;
alter table resilience_exercises enable row level security;
alter table app_review_capabilities enable row level security;
alter table ga_releases enable row level security;
alter table ga_rollout_cohorts enable row level security;
create policy governance_decisions_member_read on governance_decisions for select to authenticated using(true);
create policy retention_policy_member_read on retention_policy_versions for select to authenticated using(status='approved' and (workspace_id is null or is_active_workspace_member(workspace_id)));
create policy legal_hold_member_read on legal_holds for select to authenticated using(is_active_workspace_member(workspace_id));
create policy retention_jobs_member_read on retention_jobs for select to authenticated using(is_active_workspace_member(workspace_id));
create policy retention_evidence_member_read on retention_evidence for select to authenticated using(is_active_workspace_member(workspace_id));
create policy subject_requests_member_read on data_subject_requests for select to authenticated using(is_active_workspace_member(workspace_id));
create policy subject_events_member_read on data_subject_request_events for select to authenticated using(is_active_workspace_member(workspace_id));
create policy workspace_deletion_member_read on workspace_deletion_requests for select to authenticated using(is_active_workspace_member(workspace_id));
create policy rollout_cohort_member_read on ga_rollout_cohorts for select to authenticated using(is_active_workspace_member(workspace_id));
grant select on governance_decisions,retention_policy_versions,legal_holds,retention_jobs,retention_evidence,data_subject_requests,data_subject_request_events,workspace_deletion_requests,ga_rollout_cohorts to authenticated;
grant all on governance_decisions,retention_policy_versions,legal_holds,retention_jobs,retention_evidence,data_subject_requests,data_subject_request_events,workspace_deletion_requests,release_evidence,security_findings,resilience_exercises,app_review_capabilities,ga_releases,ga_rollout_cohorts to service_role;
revoke all on function create_subject_request(uuid,uuid,text,text[],text,text,timestamptz,uuid,uuid),complete_subject_export(uuid,text,timestamptz),create_retention_preview(uuid,text,uuid,text),approve_retention_job(uuid,uuid,uuid),claim_retention_jobs(integer),complete_retention_job(uuid,bigint),preview_subject_request(uuid,uuid,uuid),approve_subject_request(uuid,uuid,uuid),claim_subject_requests(integer),anonymize_subject_request(uuid),approve_workspace_deletion(uuid,uuid),complete_external_retention_job(uuid,uuid,text),finalize_workspace_deletions() from public,anon,authenticated;
grant execute on function create_subject_request(uuid,uuid,text,text[],text,text,timestamptz,uuid,uuid),complete_subject_export(uuid,text,timestamptz),create_retention_preview(uuid,text,uuid,text),approve_retention_job(uuid,uuid,uuid),claim_retention_jobs(integer),complete_retention_job(uuid,bigint),preview_subject_request(uuid,uuid,uuid),approve_subject_request(uuid,uuid,uuid),claim_subject_requests(integer),anonymize_subject_request(uuid),approve_workspace_deletion(uuid,uuid),complete_external_retention_job(uuid,uuid,text),finalize_workspace_deletions() to service_role;

commit;
