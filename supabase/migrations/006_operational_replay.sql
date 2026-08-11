begin;

create table operation_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  action text not null,
  resource_kind text not null,
  resource_id uuid not null,
  reason text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index operation_audit_log_resource_idx
  on operation_audit_log (resource_kind, resource_id, created_at desc);

alter table operation_audit_log enable row level security;

create or replace function replay_operational_failure(
  p_kind text,
  p_id uuid,
  p_reason text,
  p_actor text,
  p_force_unknown_delivery boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_event_id uuid;
  v_media_id uuid;
begin
  if length(trim(p_reason)) < 10 then
    raise exception 'REPLAY_REASON_TOO_SHORT' using errcode = 'P0001';
  end if;

  if p_kind = 'webhook' then
    select status::text, event_id into v_status, v_event_id
    from webhook_event_jobs where id = p_id for update;
    if not found or v_status <> 'dead_letter' then
      raise exception 'FAILURE_NOT_REPLAYABLE' using errcode = 'P0001';
    end if;
    update webhook_event_jobs
    set status = 'pending', attempts = 0, available_at = now(), locked_at = null, last_error = null
    where id = p_id;
    update webhook_events
    set status = 'pending', attempts = 0, available_at = now(), locked_at = null, last_error = null
    where id = v_event_id;

  elsif p_kind = 'outbox' then
    select status::text into v_status
    from outbound_commands where id = p_id for update;
    if not found or v_status not in ('dead_letter', 'unknown_delivery') then
      raise exception 'FAILURE_NOT_REPLAYABLE' using errcode = 'P0001';
    end if;
    if v_status = 'unknown_delivery' and not p_force_unknown_delivery then
      raise exception 'UNKNOWN_DELIVERY_REQUIRES_FORCE' using errcode = 'P0001';
    end if;
    update outbound_commands
    set status = 'pending', attempts = 0, available_at = now(), locked_at = null, last_error = null
    where id = p_id;

  elsif p_kind = 'media' then
    select status::text, lead_media_id into v_status, v_media_id
    from media_capture_jobs where id = p_id for update;
    if not found or v_status <> 'dead_letter' then
      raise exception 'FAILURE_NOT_REPLAYABLE' using errcode = 'P0001';
    end if;
    update media_capture_jobs
    set status = 'pending', attempts = 0, available_at = now(), locked_at = null, last_error = null
    where id = p_id;
    update lead_media
    set capture_status = 'pending', capture_error = null
    where id = v_media_id;
  else
    raise exception 'UNKNOWN_FAILURE_KIND' using errcode = 'P0001';
  end if;

  insert into operation_audit_log (
    actor,
    action,
    resource_kind,
    resource_id,
    reason,
    metadata
  )
  values (
    p_actor,
    case when v_status = 'unknown_delivery' then 'forced_replay' else 'replay' end,
    p_kind,
    p_id,
    trim(p_reason),
    jsonb_build_object('previous_status', v_status)
  );
end;
$$;

revoke all on table operation_audit_log from public, anon, authenticated;
grant all on table operation_audit_log to service_role;
revoke all on function replay_operational_failure(text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function replay_operational_failure(text, uuid, text, text, boolean) to service_role;

commit;
