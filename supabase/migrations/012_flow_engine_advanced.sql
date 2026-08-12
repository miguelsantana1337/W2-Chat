begin;

alter table contact_identities add column messaging_window_expires_at timestamptz;
alter table flow_executions add column parent_execution_id uuid;
alter table flow_executions add column parent_node_id text;
alter table flow_executions add column subflow_depth integer not null default 0 check (subflow_depth between 0 and 8);
alter table flow_executions add constraint flow_executions_parent_workspace_fk
  foreign key (workspace_id, parent_execution_id)
  references flow_executions(workspace_id, id) on delete restrict;

create table integration_credentials (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 80),
  encrypted_headers text not null,
  encryption_version integer not null default 1,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16,64}$'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, name)
);

create table human_handoff_cases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  execution_id uuid not null,
  contact_id uuid not null,
  queue text not null,
  reason text not null,
  status text not null default 'open' check (status in ('open','resumed','completed','cancelled')),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_command_id text,
  unique (workspace_id, id),
  unique (execution_id, opened_at),
  foreign key (workspace_id, execution_id)
    references flow_executions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict
);

create type flow_execution_job_status as enum ('pending','processing','completed','failed','dead_letter','cancelled');
create type flow_execution_job_type as enum ('delay_wake','resume_delivery','resume_subflow');
create table flow_execution_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  execution_id uuid not null,
  job_type flow_execution_job_type not null,
  dedupe_key text not null,
  source_command_id uuid,
  available_at timestamptz not null,
  status flow_execution_job_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  locked_at timestamptz,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, dedupe_key),
  foreign key (workspace_id, execution_id)
    references flow_executions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, source_command_id)
    references outbound_commands(workspace_id, id) on delete restrict
);
create index flow_execution_jobs_due_idx
  on flow_execution_jobs (status, available_at, created_at);
create trigger flow_execution_jobs_set_updated_at before update on flow_execution_jobs
for each row execute function set_updated_at();
create unique index human_handoff_one_open_per_execution
  on human_handoff_cases (execution_id) where status = 'open';

create or replace function record_contact_inbound_window(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_source text,
  p_occurred_at timestamptz default now()
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_source not in ('message','story_reply','mention_reply') then return; end if;
  update contact_identities set
    messaging_window_expires_at = greatest(
      coalesce(messaging_window_expires_at, '-infinity'::timestamptz),
      p_occurred_at + interval '24 hours'
    ),
    last_interaction_at = greatest(last_interaction_at, p_occurred_at)
  where workspace_id = p_workspace_id and contact_id = p_contact_id;
  if not found then raise exception 'CONTACT_IDENTITY_NOT_FOUND' using errcode = 'P0002'; end if;
end;
$$;

create or replace function evaluate_instagram_outbound_policy(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_ig_account_id text,
  p_command_type outbound_command_type,
  p_comment_id text default null
)
returns table(decision text, reason text, rule_version text)
language plpgsql security definer set search_path = public as $$
declare v_channel channel_accounts; v_window timestamptz;
begin
  select * into v_channel from channel_accounts
  where workspace_id = p_workspace_id and provider = 'instagram'
    and external_account_id = p_ig_account_id;
  if not found or v_channel.connection_status not in ('active','degraded') then
    return query select 'requires_reauth', 'channel_not_healthy', 'instagram-v1'; return;
  end if;
  if p_contact_id is not null then perform assert_contact_can_receive(p_workspace_id, p_contact_id); end if;
  if p_command_type = 'private_reply' then
    if p_comment_id is null then
      return query select 'blocked', 'private_reply_comment_required', 'instagram-v1'; return;
    end if;
    if exists (
      select 1 from outbound_commands command
      where command.workspace_id = p_workspace_id and command.command_type = 'private_reply'
        and command.comment_id = p_comment_id and command.status = 'accepted'
    ) then
      return query select 'blocked', 'private_reply_already_used', 'instagram-v1'; return;
    end if;
    return query select 'allowed', 'private_reply_available', 'instagram-v1'; return;
  end if;
  select max(messaging_window_expires_at) into v_window from contact_identities
  where workspace_id = p_workspace_id and contact_id = p_contact_id
    and channel_account_id = v_channel.id;
  if v_window is null or v_window <= now() then
    return query select 'human_only', 'messaging_window_closed', 'instagram-v1'; return;
  end if;
  return query select 'allowed', 'messaging_window_open', 'instagram-v1';
end;
$$;

create or replace function enforce_outbound_channel_policy()
returns trigger language plpgsql set search_path = public as $$
declare v_decision text; v_reason text;
begin
  if new.contact_id is null then return new; end if;
  select decision, reason into v_decision, v_reason
  from evaluate_instagram_outbound_policy(
    new.workspace_id, new.contact_id, new.ig_account_id, new.command_type, new.comment_id
  );
  if v_decision <> 'allowed' then
    raise exception 'CHANNEL_POLICY_BLOCKED:%:%', v_decision, v_reason using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger outbound_commands_validate_channel_policy
before insert on outbound_commands for each row execute function enforce_outbound_channel_policy();

create or replace function apply_flow_action_transition(
  p_workspace_id uuid, p_execution_id uuid, p_expected_lock_version bigint,
  p_idempotency_key text, p_event_type text, p_node_id text,
  p_next_node_id text, p_state jsonb, p_input_summary jsonb,
  p_output_summary jsonb, p_operations jsonb
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_execution flow_executions;
  v_operation jsonb;
  v_definition custom_field_definitions;
  v_tag tags;
begin
  if jsonb_typeof(p_operations) <> 'array' then
    raise exception 'FLOW_ACTIONS_INVALID' using errcode = '22023';
  end if;
  select * into v_execution from flow_executions
  where workspace_id = p_workspace_id and id = p_execution_id for update;
  if not found then raise exception 'FLOW_EXECUTION_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (select 1 from execution_events where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key) then
    return jsonb_build_object('execution', to_jsonb(v_execution), 'applied', false);
  end if;

  for v_operation in select value from jsonb_array_elements(p_operations) loop
    if v_operation->>'type' in ('set_field','unset_field') then
      select * into v_definition from custom_field_definitions
      where workspace_id = p_workspace_id and key = v_operation->>'fieldKey' and not is_archived;
      if not found then raise exception 'ACTION_FIELD_NOT_FOUND' using errcode = 'P0002'; end if;
      if v_operation->>'type' = 'set_field'
        and not validate_custom_field_value(v_definition.type, v_operation->'value', v_definition.validation) then
        raise exception 'CUSTOM_FIELD_VALUE_INVALID' using errcode = '22023';
      end if;
    elsif v_operation->>'type' in ('add_tag','remove_tag') then
      select * into v_tag from tags
      where workspace_id = p_workspace_id and id = (v_operation->>'tagId')::uuid and archived_at is null;
      if not found then raise exception 'ACTION_TAG_NOT_FOUND' using errcode = 'P0002'; end if;
    else
      raise exception 'FLOW_ACTION_UNKNOWN' using errcode = '22023';
    end if;
  end loop;

  for v_operation in select value from jsonb_array_elements(p_operations) loop
    if v_operation->>'type' = 'set_field' then
      select * into v_definition from custom_field_definitions
      where workspace_id = p_workspace_id and key = v_operation->>'fieldKey';
      insert into contact_field_values (
        workspace_id, contact_id, field_definition_id, value,
        source_type, source_execution_id, source_reference
      ) values (
        p_workspace_id, v_execution.contact_id, v_definition.id, v_operation->'value',
        'execution', p_execution_id, 'flow_node:' || p_node_id
      ) on conflict (contact_id, field_definition_id) do update set
        value = excluded.value, source_type = 'execution', source_actor_id = null,
        source_execution_id = p_execution_id, source_reference = excluded.source_reference;
    elsif v_operation->>'type' = 'unset_field' then
      delete from contact_field_values value_row using custom_field_definitions definition
      where value_row.workspace_id = p_workspace_id and value_row.contact_id = v_execution.contact_id
        and definition.id = value_row.field_definition_id and definition.workspace_id = p_workspace_id
        and definition.key = v_operation->>'fieldKey';
    elsif v_operation->>'type' = 'add_tag' then
      insert into contact_tags (workspace_id, contact_id, tag_id, applied_by_type, applied_by_id)
      values (p_workspace_id, v_execution.contact_id, (v_operation->>'tagId')::uuid, 'execution', p_execution_id)
      on conflict (contact_id, tag_id) do nothing;
    elsif v_operation->>'type' = 'remove_tag' then
      delete from contact_tags where workspace_id = p_workspace_id
        and contact_id = v_execution.contact_id and tag_id = (v_operation->>'tagId')::uuid;
    end if;
  end loop;

  return apply_flow_execution_transition(
    p_workspace_id => p_workspace_id, p_execution_id => p_execution_id,
    p_expected_lock_version => p_expected_lock_version,
    p_idempotency_key => p_idempotency_key, p_event_type => p_event_type,
    p_node_id => p_node_id, p_next_node_id => p_next_node_id,
    p_next_status => 'running', p_state => p_state,
    p_input_summary => p_input_summary, p_output_summary => p_output_summary
  );
end;
$$;

create or replace function schedule_flow_execution_wake(
  p_workspace_id uuid, p_execution_id uuid, p_expected_lock_version bigint,
  p_idempotency_key text, p_node_id text, p_next_node_id text,
  p_state jsonb, p_output_summary jsonb, p_wake_at timestamptz,
  p_wait_reason text, p_dedupe_key text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_result jsonb;
begin
  if p_wake_at <= now() - interval '1 minute' then
    raise exception 'FLOW_WAKE_IN_PAST' using errcode = '22023';
  end if;
  v_result := apply_flow_execution_transition(
    p_workspace_id => p_workspace_id, p_execution_id => p_execution_id,
    p_expected_lock_version => p_expected_lock_version,
    p_idempotency_key => p_idempotency_key, p_event_type => 'delay_scheduled',
    p_node_id => p_node_id, p_next_node_id => p_next_node_id,
    p_next_status => 'waiting_time', p_state => p_state,
    p_output_summary => p_output_summary, p_wait_reason => p_wait_reason,
    p_wake_at => p_wake_at
  );
  if coalesce((v_result->>'applied')::boolean, false) then
    insert into flow_execution_jobs (
      workspace_id, execution_id, job_type, dedupe_key, available_at
    ) values (
      p_workspace_id, p_execution_id, 'delay_wake', p_dedupe_key, p_wake_at
    ) on conflict (workspace_id, dedupe_key) do nothing;
  end if;
  return v_result;
end;
$$;

create or replace function request_flow_handoff(
  p_workspace_id uuid, p_execution_id uuid, p_expected_lock_version bigint,
  p_idempotency_key text, p_node_id text, p_next_node_id text,
  p_state jsonb, p_output_summary jsonb, p_reason text, p_queue text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_execution flow_executions; v_result jsonb;
begin
  select * into v_execution from flow_executions
  where workspace_id = p_workspace_id and id = p_execution_id;
  if not found then raise exception 'FLOW_EXECUTION_NOT_FOUND' using errcode = 'P0002'; end if;
  v_result := apply_flow_execution_transition(
    p_workspace_id => p_workspace_id, p_execution_id => p_execution_id,
    p_expected_lock_version => p_expected_lock_version,
    p_idempotency_key => p_idempotency_key, p_event_type => 'human_handoff_requested',
    p_node_id => p_node_id, p_next_node_id => p_next_node_id,
    p_next_status => 'human_handoff', p_state => p_state,
    p_output_summary => p_output_summary, p_wait_reason => 'human_handoff'
  );
  if coalesce((v_result->>'applied')::boolean, false) then
    insert into human_handoff_cases (workspace_id, execution_id, contact_id, queue, reason)
    values (p_workspace_id, p_execution_id, v_execution.contact_id, p_queue, p_reason);
  end if;
  return v_result;
end;
$$;

create or replace function resolve_flow_handoff(
  p_workspace_id uuid, p_execution_id uuid, p_expected_lock_version bigint,
  p_idempotency_key text, p_event_type text, p_node_id text,
  p_next_node_id text, p_next_status execution_status, p_state jsonb,
  p_output_summary jsonb, p_actor_user_id uuid, p_command_id text,
  p_resolution text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_result jsonb;
begin
  if p_resolution not in ('resumed','completed') then
    raise exception 'HANDOFF_RESOLUTION_INVALID' using errcode = '22023';
  end if;
  v_result := apply_flow_execution_transition(
    p_workspace_id => p_workspace_id, p_execution_id => p_execution_id,
    p_expected_lock_version => p_expected_lock_version,
    p_idempotency_key => p_idempotency_key, p_event_type => p_event_type,
    p_node_id => p_node_id, p_next_node_id => p_next_node_id,
    p_next_status => p_next_status, p_state => p_state,
    p_input_summary => jsonb_build_object('actorUserId', p_actor_user_id)
  );
  if coalesce((v_result->>'applied')::boolean, false) then
    update human_handoff_cases set status = p_resolution, resolved_at = now(),
      resolved_by = p_actor_user_id, resolution_command_id = p_command_id
    where workspace_id = p_workspace_id and execution_id = p_execution_id and status = 'open';
  end if;
  return v_result;
end;
$$;

create or replace function start_flow_subflow(
  p_workspace_id uuid, p_parent_execution_id uuid, p_expected_lock_version bigint,
  p_idempotency_key text, p_node_id text, p_next_node_id text,
  p_flow_version_id uuid, p_initial_state jsonb, p_output_summary jsonb
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_parent flow_executions; v_child flow_executions; v_parent_result jsonb;
begin
  select * into v_parent from flow_executions
  where workspace_id = p_workspace_id and id = p_parent_execution_id for update;
  if not found then raise exception 'FLOW_EXECUTION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_parent.subflow_depth >= 8 then raise exception 'SUBFLOW_DEPTH_EXCEEDED' using errcode = '54001'; end if;
  if exists (
    with recursive ancestors as (
      select id, parent_execution_id, flow_version_id from flow_executions where id = v_parent.id
      union all
      select parent.id, parent.parent_execution_id, parent.flow_version_id
      from flow_executions parent join ancestors child on parent.id = child.parent_execution_id
    ) select 1 from ancestors where flow_version_id = p_flow_version_id
  ) then raise exception 'SUBFLOW_RECURSION' using errcode = '23514'; end if;

  select * into v_child from start_flow_execution(
    p_workspace_id, p_flow_version_id, v_parent.contact_id,
    v_parent.channel_account_id, 'subflow:' || v_parent.id::text || ':' || p_node_id,
    null, v_parent.campaign_id, v_parent.enrollment_id, null,
    v_parent.is_test, p_initial_state
  );
  update flow_executions set parent_execution_id = v_parent.id,
    parent_node_id = p_node_id, subflow_depth = v_parent.subflow_depth + 1
  where id = v_child.id returning * into v_child;

  v_parent_result := apply_flow_execution_transition(
    p_workspace_id => p_workspace_id, p_execution_id => v_parent.id,
    p_expected_lock_version => p_expected_lock_version,
    p_idempotency_key => p_idempotency_key, p_event_type => 'subflow_started',
    p_node_id => p_node_id, p_next_node_id => p_next_node_id,
    p_next_status => 'running', p_state => v_parent.state,
    p_output_summary => p_output_summary || jsonb_build_object('childExecutionId', v_child.id)
  );
  return jsonb_build_object(
    'parent', v_parent_result->'execution', 'child', to_jsonb(v_child),
    'applied', coalesce((v_parent_result->>'applied')::boolean, false)
  );
end;
$$;

create or replace function enqueue_parent_after_subflow()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.parent_execution_id is not null and new.status in ('completed','failed','cancelled')
    and old.status is distinct from new.status then
    insert into flow_execution_jobs (
      workspace_id, execution_id, job_type, dedupe_key, available_at
    ) values (
      new.workspace_id, new.parent_execution_id, 'resume_subflow',
      'subflow:' || new.id::text || ':' || new.status::text, now()
    ) on conflict (workspace_id, dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger flow_executions_resume_parent after update of status on flow_executions
for each row execute function enqueue_parent_after_subflow();

create or replace function enqueue_resume_after_delivery()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'accepted' and old.status is distinct from new.status
    and new.flow_execution_id is not null then
    insert into flow_execution_jobs (
      workspace_id, execution_id, job_type, dedupe_key, source_command_id, available_at
    ) values (
      new.workspace_id, new.flow_execution_id, 'resume_delivery',
      'delivery:' || new.id::text, new.id, now()
    ) on conflict (workspace_id, dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger outbound_commands_enqueue_flow_resume
after update of status on outbound_commands for each row execute function enqueue_resume_after_delivery();

create or replace function cancel_flow_pending_effects()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from new.status then
    update flow_execution_jobs set status = 'cancelled', completed_at = now(), locked_at = null
    where execution_id = new.id and status in ('pending','failed');
    update outbound_commands set status = 'dead_letter', last_error = 'execution_cancelled', locked_at = null
    where flow_execution_id = new.id and status in ('pending','failed');
    update human_handoff_cases set status = 'cancelled', resolved_at = now()
    where execution_id = new.id and status = 'open';
    update flow_executions set status = 'cancelled', completed_at = now(),
      completion_reason = 'parent_cancelled', lock_version = lock_version + 1
    where parent_execution_id = new.id and status not in ('completed','failed','cancelled');
  end if;
  return new;
end;
$$;
create trigger flow_executions_cancel_effects after update of status on flow_executions
for each row execute function cancel_flow_pending_effects();

create or replace function claim_flow_execution_jobs(p_limit integer default 20)
returns setof flow_execution_jobs language plpgsql security definer set search_path = public as $$
begin
  return query
  with candidates as (
    select id from flow_execution_jobs
    where status in ('pending','failed') and available_at <= now()
      and (locked_at is null or locked_at < now() - interval '5 minutes')
    order by available_at, created_at for update skip locked limit greatest(1, least(p_limit, 100))
  )
  update flow_execution_jobs job set status = 'processing', locked_at = now(), attempts = attempts + 1
  from candidates where job.id = candidates.id returning job.*;
end;
$$;

create or replace function complete_flow_execution_job(p_job_id uuid)
returns void language sql security definer set search_path = public as $$
  update flow_execution_jobs set status = 'completed', completed_at = now(), locked_at = null, last_error = null
  where id = p_job_id and status = 'processing';
$$;

create or replace function fail_flow_execution_job(p_job_id uuid, p_error text, p_max_attempts integer default 8)
returns void language plpgsql security definer set search_path = public as $$
declare v_attempts integer;
begin
  select attempts into v_attempts from flow_execution_jobs where id = p_job_id for update;
  if not found then raise exception 'FLOW_JOB_NOT_FOUND' using errcode = 'P0002'; end if;
  update flow_execution_jobs set
    status = case when v_attempts >= p_max_attempts then 'dead_letter' else 'failed' end,
    available_at = now() + make_interval(secs => least(300, power(2, least(v_attempts, 8))::integer)),
    locked_at = null, last_error = left(p_error, 2000)
  where id = p_job_id;
end;
$$;

create or replace function build_legacy_giveaway_graph_v2(p_workspace_id uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare v_settings app_settings;
begin
  select * into v_settings from app_settings where workspace_id = p_workspace_id;
  return jsonb_build_object(
    'schemaVersion', 1,
    'entryNodeId', 'start',
    'nodes', jsonb_build_array(
      jsonb_build_object('id','start','type','start','name','Início','position',jsonb_build_object('x',0,'y',0),'config','{}'::jsonb),
      jsonb_build_object('id','welcome','type','message','name','Boas-vindas','position',jsonb_build_object('x',220,'y',0),'config',jsonb_build_object('text',coalesce(v_settings.welcome_message,'Olá! Vamos começar.'),'onMissingVariable','fail')),
      jsonb_build_object('id','name','type','question','name','Nome','position',jsonb_build_object('x',440,'y',0),'config',jsonb_build_object('message','Qual é o seu nome completo?','answerType','text','saveTo','contact.name','invalidReply','Envie seu nome em texto.','onMissingVariable','fail')),
      jsonb_build_object('id','phone','type','question','name','WhatsApp','position',jsonb_build_object('x',660,'y',0),'config',jsonb_build_object('message',coalesce(v_settings.ask_whatsapp_message,'Qual é o seu WhatsApp com DDD?'),'answerType','phone','saveTo','contact.phone','invalidReply','Envie no formato +5511999999999.','onMissingVariable','fail')),
      jsonb_build_object('id','city','type','question','name','Cidade','position',jsonb_build_object('x',880,'y',0),'config',jsonb_build_object('message',coalesce(v_settings.ask_city_message,'Em qual cidade você mora?'),'answerType','text','saveTo','contact.city','invalidReply','Envie sua cidade em texto.','onMissingVariable','fail')),
      jsonb_build_object('id','neighborhood','type','question','name','Bairro','position',jsonb_build_object('x',1100,'y',0),'config',jsonb_build_object('message',coalesce(v_settings.ask_neighborhood_message,'Qual é o seu bairro?'),'answerType','text','saveTo','contact.neighborhood','invalidReply','Envie seu bairro em texto.','onMissingVariable','fail')),
      jsonb_build_object('id','gift_recipient','type','question','name','Presenteado','position',jsonb_build_object('x',1320,'y',0),'config',jsonb_build_object('message',coalesce(v_settings.ask_gift_recipient_message,'Quem você quer presentear?'),'answerType','text','saveTo','contact.gift_recipient','invalidReply','Envie a resposta em texto.','onMissingVariable','fail')),
      jsonb_build_object('id','instructions','type','message','name','Instruções','position',jsonb_build_object('x',1540,'y',0),'config',jsonb_build_object('text',coalesce(v_settings.final_instructions,'Siga os perfis e envie o print.'),'onMissingVariable','fail')),
      jsonb_build_object('id','proof','type','question','name','Comprovante','position',jsonb_build_object('x',1760,'y',0),'config',jsonb_build_object('message',coalesce(v_settings.proof_reminder_message,'Envie uma imagem.'),'answerType','image','saveTo','execution.proof_media','invalidReply','Envie uma imagem válida.','onMissingVariable','fail')),
      jsonb_build_object('id','confirmation','type','message','name','Confirmação','position',jsonb_build_object('x',1980,'y',0),'config',jsonb_build_object('text',coalesce(v_settings.proof_received_message,'Print recebido!'),'onMissingVariable','fail')),
      jsonb_build_object('id','end','type','end','name','Fim','position',jsonb_build_object('x',2200,'y',0),'config',jsonb_build_object('reason','legacy_giveaway_completed'))
    ),
    'edges', jsonb_build_array(
      jsonb_build_object('id','e_start','source','start','sourcePort','next','target','welcome'),
      jsonb_build_object('id','e_welcome','source','welcome','sourcePort','next','target','name'),
      jsonb_build_object('id','e_name','source','name','sourcePort','next','target','phone'),
      jsonb_build_object('id','e_phone','source','phone','sourcePort','next','target','city'),
      jsonb_build_object('id','e_city','source','city','sourcePort','next','target','neighborhood'),
      jsonb_build_object('id','e_neighborhood','source','neighborhood','sourcePort','next','target','gift_recipient'),
      jsonb_build_object('id','e_gift','source','gift_recipient','sourcePort','next','target','instructions'),
      jsonb_build_object('id','e_instructions','source','instructions','sourcePort','next','target','proof'),
      jsonb_build_object('id','e_proof','source','proof','sourcePort','next','target','confirmation'),
      jsonb_build_object('id','e_confirmation','source','confirmation','sourcePort','next','target','end')
    ),
    'settings', jsonb_build_object('maxInternalTransitionsPerRun',50,'onUnhandledMessage','keep_waiting')
  );
end;
$$;

update flows set draft_graph = build_legacy_giveaway_graph_v2(workspace_id),
  draft_revision = draft_revision + 1
where system_key = 'legacy_giveaway';

insert into flow_versions (
  workspace_id, flow_id, version_number, schema_version, graph, content_hash
)
select flow.workspace_id, flow.id,
  (select coalesce(max(version_number),0) + 1 from flow_versions where flow_id = flow.id),
  1, flow.draft_graph, encode(extensions.digest(flow.draft_graph::text, 'sha256'), 'hex')
from flows flow where flow.system_key = 'legacy_giveaway'
on conflict (flow_id, content_hash) do nothing;

update flows flow set published_version_id = (
  select item.id from flow_versions item where item.flow_id = flow.id
  order by item.version_number desc limit 1
), status = 'published'
where flow.system_key = 'legacy_giveaway';

update triggers trigger_row set published_flow_version_id = flow.published_version_id
from flows flow where trigger_row.flow_id = flow.id and flow.system_key = 'legacy_giveaway';

alter table integration_credentials enable row level security;
alter table human_handoff_cases enable row level security;
alter table flow_execution_jobs enable row level security;
create policy human_handoff_cases_member_select on human_handoff_cases for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy flow_execution_jobs_member_select on flow_execution_jobs for select to authenticated
using (is_active_workspace_member(workspace_id));
grant select on table human_handoff_cases, flow_execution_jobs to authenticated;
revoke all on table integration_credentials from public, anon, authenticated;
grant all on table integration_credentials, human_handoff_cases, flow_execution_jobs to service_role;

revoke all on function record_contact_inbound_window(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function evaluate_instagram_outbound_policy(uuid, uuid, text, outbound_command_type, text) from public, anon, authenticated;
revoke all on function apply_flow_action_transition(uuid, uuid, bigint, text, text, text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function schedule_flow_execution_wake(uuid, uuid, bigint, text, text, text, jsonb, jsonb, timestamptz, text, text) from public, anon, authenticated;
revoke all on function request_flow_handoff(uuid, uuid, bigint, text, text, text, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function resolve_flow_handoff(uuid, uuid, bigint, text, text, text, text, execution_status, jsonb, jsonb, uuid, text, text) from public, anon, authenticated;
revoke all on function start_flow_subflow(uuid, uuid, bigint, text, text, text, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function claim_flow_execution_jobs(integer) from public, anon, authenticated;
revoke all on function complete_flow_execution_job(uuid) from public, anon, authenticated;
revoke all on function fail_flow_execution_job(uuid, text, integer) from public, anon, authenticated;
grant execute on function record_contact_inbound_window(uuid, uuid, text, timestamptz) to service_role;
grant execute on function evaluate_instagram_outbound_policy(uuid, uuid, text, outbound_command_type, text) to service_role;
grant execute on function apply_flow_action_transition(uuid, uuid, bigint, text, text, text, text, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function schedule_flow_execution_wake(uuid, uuid, bigint, text, text, text, jsonb, jsonb, timestamptz, text, text) to service_role;
grant execute on function request_flow_handoff(uuid, uuid, bigint, text, text, text, jsonb, jsonb, text, text) to service_role;
grant execute on function resolve_flow_handoff(uuid, uuid, bigint, text, text, text, text, execution_status, jsonb, jsonb, uuid, text, text) to service_role;
grant execute on function start_flow_subflow(uuid, uuid, bigint, text, text, text, uuid, jsonb, jsonb) to service_role;
grant execute on function claim_flow_execution_jobs(integer) to service_role;
grant execute on function complete_flow_execution_job(uuid) to service_role;
grant execute on function fail_flow_execution_job(uuid, text, integer) to service_role;

commit;
