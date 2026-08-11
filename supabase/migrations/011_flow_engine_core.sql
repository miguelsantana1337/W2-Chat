begin;

create type execution_status as enum (
  'pending', 'running', 'waiting_input', 'waiting_time', 'human_handoff',
  'completed', 'failed', 'cancelled'
);

create table flow_executions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  flow_version_id uuid not null,
  contact_id uuid not null,
  campaign_id uuid,
  enrollment_id uuid,
  trigger_id uuid,
  channel_account_id uuid not null,
  start_idempotency_key text not null,
  status execution_status not null default 'pending',
  current_node_id text not null,
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  wait_reason text,
  wake_at timestamptz,
  started_at timestamptz not null default now(),
  last_transition_at timestamptz not null default now(),
  completed_at timestamptz,
  is_test boolean not null default false,
  cancelled_by uuid references auth.users(id) on delete set null,
  failure_code text,
  completion_reason text,
  lock_version bigint not null default 1 check (lock_version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, start_idempotency_key),
  foreign key (workspace_id, flow_version_id)
    references flow_versions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, campaign_id)
    references campaigns(workspace_id, id) on delete restrict,
  foreign key (workspace_id, enrollment_id)
    references campaign_enrollments(workspace_id, id) on delete restrict,
  foreign key (workspace_id, trigger_id)
    references triggers(workspace_id, id) on delete restrict,
  foreign key (workspace_id, channel_account_id)
    references channel_accounts(workspace_id, id) on delete restrict,
  check ((status = 'waiting_time') = (wake_at is not null)),
  check ((status in ('completed','failed','cancelled')) = (completed_at is not null))
);

create table execution_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  execution_id uuid not null,
  sequence bigint not null check (sequence > 0),
  event_type text not null,
  node_id text,
  source_event_id uuid,
  idempotency_key text not null,
  input_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(input_summary) = 'object'),
  output_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(output_summary) = 'object'),
  error_code text,
  attempt integer not null default 1 check (attempt > 0),
  occurred_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (execution_id, sequence),
  unique (workspace_id, idempotency_key),
  foreign key (workspace_id, execution_id)
    references flow_executions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, source_event_id)
    references webhook_events(workspace_id, id) on delete restrict,
  check (pg_column_size(input_summary) <= 16384),
  check (pg_column_size(output_summary) <= 16384)
);

alter table outbound_commands add column flow_execution_id uuid;
alter table outbound_commands add column flow_node_id text;
alter table outbound_commands add constraint outbound_commands_execution_workspace_fk
  foreign key (workspace_id, flow_execution_id)
  references flow_executions(workspace_id, id) on delete restrict;

alter table contact_field_values add constraint contact_field_values_execution_workspace_fk
  foreign key (workspace_id, source_execution_id)
  references flow_executions(workspace_id, id) on delete restrict;

create index flow_executions_runnable_idx
  on flow_executions (workspace_id, status, wake_at, last_transition_at);
create index flow_executions_contact_idx
  on flow_executions (workspace_id, contact_id, started_at desc);
create index execution_events_timeline_idx
  on execution_events (workspace_id, execution_id, sequence);
create index outbound_commands_execution_idx
  on outbound_commands (workspace_id, flow_execution_id, created_at);

create trigger flow_executions_set_updated_at before update on flow_executions
for each row execute function set_updated_at();
create trigger execution_events_append_only before update or delete on execution_events
for each row execute function reject_immutable_domain_row();

create or replace function assert_execution_transition(
  p_old execution_status,
  p_new execution_status
)
returns void language plpgsql immutable set search_path = public as $$
begin
  if p_old = p_new then return; end if;
  if (p_old = 'pending' and p_new in ('running','failed','cancelled'))
    or (p_old = 'running' and p_new in ('waiting_input','waiting_time','human_handoff','completed','failed','cancelled'))
    or (p_old = 'waiting_input' and p_new in ('running','failed','cancelled','human_handoff'))
    or (p_old = 'waiting_time' and p_new in ('running','failed','cancelled','human_handoff'))
    or (p_old = 'human_handoff' and p_new in ('running','completed','cancelled')) then
    return;
  end if;
  raise exception 'EXECUTION_STATUS_TRANSITION_INVALID:%->%', p_old, p_new
    using errcode = '23514';
end;
$$;

create or replace function start_flow_execution(
  p_workspace_id uuid,
  p_flow_version_id uuid,
  p_contact_id uuid,
  p_channel_account_id uuid,
  p_start_idempotency_key text,
  p_trigger_id uuid default null,
  p_campaign_id uuid default null,
  p_enrollment_id uuid default null,
  p_source_event_id uuid default null,
  p_is_test boolean default false,
  p_initial_state jsonb default '{}'::jsonb
)
returns flow_executions
language plpgsql security definer set search_path = public as $$
declare
  v_version flow_versions;
  v_execution flow_executions;
begin
  select * into v_version from flow_versions
  where workspace_id = p_workspace_id and id = p_flow_version_id;
  if not found then raise exception 'FLOW_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if jsonb_typeof(v_version.graph) <> 'object'
    or coalesce(v_version.graph->>'entryNodeId','') = '' then
    raise exception 'FLOW_VERSION_GRAPH_INVALID' using errcode = '23514';
  end if;
  if jsonb_typeof(p_initial_state) <> 'object' or pg_column_size(p_initial_state) > 65536 then
    raise exception 'EXECUTION_STATE_INVALID' using errcode = '22023';
  end if;
  if p_trigger_id is not null and not exists (
    select 1 from triggers trigger_row
    where trigger_row.workspace_id = p_workspace_id and trigger_row.id = p_trigger_id
      and trigger_row.is_active and trigger_row.published_flow_version_id = p_flow_version_id
      and trigger_row.channel_account_id = p_channel_account_id
  ) then
    raise exception 'EXECUTION_TRIGGER_CONTEXT_INVALID' using errcode = '23514';
  end if;
  if p_enrollment_id is not null and not exists (
    select 1 from campaign_enrollments enrollment
    where enrollment.workspace_id = p_workspace_id and enrollment.id = p_enrollment_id
      and enrollment.contact_id = p_contact_id
      and enrollment.campaign_id = p_campaign_id
  ) then
    raise exception 'EXECUTION_ENROLLMENT_CONTEXT_INVALID' using errcode = '23514';
  end if;

  insert into flow_executions (
    workspace_id, flow_version_id, contact_id, campaign_id, enrollment_id,
    trigger_id, channel_account_id, start_idempotency_key, status,
    current_node_id, state, is_test
  ) values (
    p_workspace_id, p_flow_version_id, p_contact_id, p_campaign_id, p_enrollment_id,
    p_trigger_id, p_channel_account_id, p_start_idempotency_key, 'running',
    v_version.graph->>'entryNodeId', p_initial_state, p_is_test
  ) on conflict (workspace_id, start_idempotency_key) do update
    set start_idempotency_key = flow_executions.start_idempotency_key
  returning * into v_execution;

  insert into execution_events (
    workspace_id, execution_id, sequence, event_type, node_id,
    source_event_id, idempotency_key, output_summary
  ) values (
    p_workspace_id, v_execution.id, 1, 'execution_started',
    v_execution.current_node_id, p_source_event_id,
    p_workspace_id::text || ':' || p_start_idempotency_key || ':started',
    jsonb_build_object('isTest', p_is_test, 'flowVersionId', p_flow_version_id)
  ) on conflict (workspace_id, idempotency_key) do nothing;
  return v_execution;
end;
$$;

create or replace function apply_flow_execution_transition(
  p_workspace_id uuid,
  p_execution_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key text,
  p_event_type text,
  p_node_id text,
  p_next_node_id text,
  p_next_status execution_status,
  p_state jsonb,
  p_source_event_id uuid default null,
  p_input_summary jsonb default '{}'::jsonb,
  p_output_summary jsonb default '{}'::jsonb,
  p_error_code text default null,
  p_message_body text default null,
  p_message_kind message_kind default null,
  p_logical_message_key text default null,
  p_field_key text default null,
  p_field_value jsonb default null,
  p_wait_reason text default null,
  p_wake_at timestamptz default null,
  p_completion_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_execution flow_executions;
  v_sequence bigint;
  v_channel channel_accounts;
  v_identity contact_identities;
  v_field custom_field_definitions;
begin
  select * into v_execution from flow_executions
  where workspace_id = p_workspace_id and id = p_execution_id for update;
  if not found then raise exception 'FLOW_EXECUTION_NOT_FOUND' using errcode = 'P0002'; end if;

  if exists (
    select 1 from execution_events
    where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key
  ) then
    return jsonb_build_object('execution', to_jsonb(v_execution), 'applied', false);
  end if;
  if v_execution.lock_version <> p_expected_lock_version then
    raise exception 'FLOW_EXECUTION_REVISION_CONFLICT' using errcode = '40001';
  end if;
  perform assert_execution_transition(v_execution.status, p_next_status);
  if jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 65536 then
    raise exception 'EXECUTION_STATE_INVALID' using errcode = '22023';
  end if;
  if p_next_status = 'waiting_time' and p_wake_at is null then
    raise exception 'EXECUTION_WAKE_REQUIRED' using errcode = '23514';
  end if;

  if p_field_key is not null then
    select * into v_field from custom_field_definitions
    where workspace_id = p_workspace_id and key = p_field_key and not is_archived;
    if not found then raise exception 'FIELD_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
    insert into contact_field_values (
      workspace_id, contact_id, field_definition_id, value,
      source_type, source_execution_id, source_reference
    ) values (
      p_workspace_id, v_execution.contact_id, v_field.id, p_field_value,
      'execution', v_execution.id, 'flow_node:' || p_node_id
    ) on conflict (contact_id, field_definition_id) do update set
      value = excluded.value,
      source_type = excluded.source_type,
      source_actor_id = null,
      source_execution_id = excluded.source_execution_id,
      source_reference = excluded.source_reference;
  end if;

  if p_message_body is not null then
    if p_logical_message_key is null or p_message_kind is null then
      raise exception 'FLOW_OUTBOX_CONFIG_INVALID' using errcode = '23514';
    end if;
    perform assert_contact_can_receive(p_workspace_id, v_execution.contact_id);
    select * into v_channel from channel_accounts
    where workspace_id = p_workspace_id and id = v_execution.channel_account_id;
    select * into v_identity from contact_identities
    where workspace_id = p_workspace_id and contact_id = v_execution.contact_id
      and channel_account_id = v_execution.channel_account_id;
    if not found then raise exception 'CONTACT_CHANNEL_IDENTITY_NOT_FOUND' using errcode = 'P0002'; end if;
    insert into outbound_commands (
      workspace_id, contact_id, flow_execution_id, flow_node_id,
      logical_message_key, command_type, ig_account_id, recipient_id, kind, body
    ) values (
      p_workspace_id, v_execution.contact_id, v_execution.id, p_node_id,
      p_logical_message_key, 'text', v_channel.external_account_id,
      v_identity.external_contact_id, p_message_kind, p_message_body
    ) on conflict (logical_message_key) do nothing;
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence
  from execution_events where execution_id = v_execution.id;
  insert into execution_events (
    workspace_id, execution_id, sequence, event_type, node_id, source_event_id,
    idempotency_key, input_summary, output_summary, error_code
  ) values (
    p_workspace_id, v_execution.id, v_sequence, p_event_type, p_node_id,
    p_source_event_id, p_idempotency_key, p_input_summary, p_output_summary, p_error_code
  );

  update flow_executions set
    status = p_next_status,
    current_node_id = p_next_node_id,
    state = p_state,
    wait_reason = p_wait_reason,
    wake_at = case when p_next_status = 'waiting_time' then p_wake_at else null end,
    completion_reason = p_completion_reason,
    completed_at = case when p_next_status in ('completed','failed','cancelled') then now() else null end,
    failure_code = case when p_next_status = 'failed' then p_error_code else failure_code end,
    last_transition_at = now(),
    lock_version = lock_version + 1
  where id = v_execution.id
  returning * into v_execution;

  return jsonb_build_object('execution', to_jsonb(v_execution), 'applied', true);
end;
$$;

alter table flow_executions enable row level security;
alter table execution_events enable row level security;
create policy flow_executions_member_select on flow_executions for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy execution_events_member_select on execution_events for select to authenticated
using (is_active_workspace_member(workspace_id));

grant select on table flow_executions, execution_events to authenticated;
grant all on table flow_executions, execution_events to service_role;
revoke all on function start_flow_execution(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, boolean, jsonb)
  from public, anon, authenticated;
revoke all on function apply_flow_execution_transition(uuid, uuid, bigint, text, text, text, text, execution_status, jsonb, uuid, jsonb, jsonb, text, text, message_kind, text, text, jsonb, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function start_flow_execution(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, boolean, jsonb)
  to service_role;
grant execute on function apply_flow_execution_transition(uuid, uuid, bigint, text, text, text, text, execution_status, jsonb, uuid, jsonb, jsonb, text, text, message_kind, text, text, jsonb, text, timestamptz, text)
  to service_role;

commit;
