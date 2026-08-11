begin;

alter table webhook_events
  add column occurred_at timestamptz,
  add column payload_version integer not null default 1 check (payload_version > 0),
  add column conversation_key text;

update webhook_events
set
  occurred_at = received_at,
  conversation_key = coalesce(ig_account_id, 'unknown-account') || ':legacy:' || id::text
where occurred_at is null or conversation_key is null;

alter table webhook_events
  alter column occurred_at set default now(),
  alter column occurred_at set not null,
  alter column conversation_key set not null;

drop index if exists webhook_events_queue_idx;
create index webhook_events_queue_idx
  on webhook_events (status, available_at, occurred_at, received_at, provider_event_id);
create index webhook_events_conversation_order_idx
  on webhook_events (conversation_key, occurred_at, received_at, provider_event_id);

create table webhook_conversation_locks (
  conversation_key text primary key,
  owner_id uuid not null,
  locked_until timestamptz not null,
  updated_at timestamptz not null default now()
);

create index webhook_conversation_locks_expiry_idx
  on webhook_conversation_locks (locked_until);

alter table webhook_conversation_locks enable row level security;

create or replace function try_acquire_conversation_lock(
  p_conversation_key text,
  p_owner_id uuid,
  p_ttl_seconds integer default 90
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acquired boolean := false;
begin
  if length(trim(p_conversation_key)) = 0 then
    raise exception 'conversation_key vazio';
  end if;

  insert into webhook_conversation_locks (
    conversation_key,
    owner_id,
    locked_until,
    updated_at
  )
  values (
    p_conversation_key,
    p_owner_id,
    now() + make_interval(secs => greatest(30, least(p_ttl_seconds, 300))),
    now()
  )
  on conflict (conversation_key) do update
  set
    owner_id = excluded.owner_id,
    locked_until = excluded.locked_until,
    updated_at = now()
  where
    webhook_conversation_locks.locked_until <= now()
    or webhook_conversation_locks.owner_id = excluded.owner_id
  returning true into v_acquired;

  return coalesce(v_acquired, false);
end;
$$;

create or replace function release_conversation_lock(
  p_conversation_key text,
  p_owner_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from webhook_conversation_locks
  where conversation_key = p_conversation_key and owner_id = p_owner_id;
$$;

create or replace function defer_webhook_for_conversation_lock(p_event_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update webhook_events
  set
    status = 'pending',
    attempts = greatest(0, attempts - 1),
    available_at = now() + interval '1 second',
    locked_at = null,
    last_error = 'conversation_locked'
  where id = p_event_id and status = 'processing';
$$;

create or replace function claim_webhook_events(p_limit integer default 10)
returns setof webhook_events
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select event.id
    from webhook_events event
    where (
      (event.status in ('pending', 'failed') and event.available_at <= now())
      or (event.status = 'processing' and event.locked_at < now() - interval '5 minutes')
    )
    and not exists (
      select 1
      from webhook_events earlier
      where earlier.conversation_key = event.conversation_key
        and earlier.status in ('pending', 'failed', 'processing')
        and (
          earlier.occurred_at,
          earlier.received_at,
          earlier.provider_event_id
        ) < (
          event.occurred_at,
          event.received_at,
          event.provider_event_id
        )
    )
    order by event.occurred_at, event.received_at, event.provider_event_id
    for update skip locked
    limit greatest(1, least(p_limit, 100))
  )
  update webhook_events event
  set
    status = 'processing',
    attempts = event.attempts + 1,
    locked_at = now()
  from candidates
  where event.id = candidates.id
  returning event.*;
end;
$$;

drop function if exists record_lead_answer(
  uuid,
  question_key,
  text,
  text,
  text,
  message_kind
);

create or replace function record_lead_answer(
  p_lead_id uuid,
  p_expected_step conversation_step,
  p_question_key question_key,
  p_answer text,
  p_provider_message_id text,
  p_response_text text,
  p_response_kind message_kind
)
returns setof leads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_step conversation_step;
begin
  select current_step
  into v_current_step
  from leads
  where id = p_lead_id
  for update;

  if not found then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_current_step <> p_expected_step or v_current_step::text <> p_question_key::text then
    raise exception 'STEP_CONFLICT'
      using
        errcode = 'P0001',
        detail = format('expected=%s,current=%s,question=%s', p_expected_step, v_current_step, p_question_key);
  end if;

  insert into lead_answers (lead_id, question_key, answer, provider_message_id)
  values (p_lead_id, p_question_key, p_answer, p_provider_message_id)
  on conflict (lead_id, question_key) do update
  set
    answer = excluded.answer,
    provider_message_id = excluded.provider_message_id,
    answered_at = now();

  update inbound_messages
  set response_text = p_response_text, response_kind = p_response_kind
  where provider_message_id = p_provider_message_id and lead_id = p_lead_id;

  update leads
  set
    full_name = case when p_question_key = 'name' then p_answer else full_name end,
    whatsapp = case when p_question_key = 'whatsapp' then p_answer else whatsapp end,
    city = case when p_question_key = 'city' then p_answer else city end,
    neighborhood = case when p_question_key = 'neighborhood' then p_answer else neighborhood end,
    gift_recipient = case when p_question_key = 'gift_recipient' then p_answer else gift_recipient end,
    current_step = case p_question_key
      when 'name' then 'whatsapp'::conversation_step
      when 'whatsapp' then 'city'::conversation_step
      when 'city' then 'neighborhood'::conversation_step
      when 'neighborhood' then 'gift_recipient'::conversation_step
      when 'gift_recipient' then 'proof'::conversation_step
    end,
    status = case
      when p_question_key = 'gift_recipient' then 'awaiting_proof'::lead_status
      else 'collecting'::lead_status
    end
  where id = p_lead_id and current_step = p_expected_step;

  if not found then
    raise exception 'STEP_CONFLICT' using errcode = 'P0001';
  end if;

  return query select * from leads where id = p_lead_id;
end;
$$;

drop function if exists record_lead_proof(uuid, text, jsonb, text);

create or replace function record_lead_proof(
  p_lead_id uuid,
  p_expected_step conversation_step,
  p_provider_message_id text,
  p_attachments jsonb,
  p_response_text text
)
returns setof leads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_step conversation_step;
begin
  select current_step
  into v_current_step
  from leads
  where id = p_lead_id
  for update;

  if not found then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_current_step <> p_expected_step or p_expected_step <> 'proof'::conversation_step then
    raise exception 'STEP_CONFLICT'
      using errcode = 'P0001', detail = format('expected=%s,current=%s', p_expected_step, v_current_step);
  end if;

  insert into lead_media (
    lead_id,
    provider_message_id,
    attachment_index,
    media_type,
    media_url
  )
  select
    p_lead_id,
    p_provider_message_id,
    (attachment.ordinality - 1)::integer,
    coalesce(attachment.value->>'type', 'image'),
    attachment.value->>'url'
  from jsonb_array_elements(p_attachments) with ordinality as attachment(value, ordinality)
  on conflict (provider_message_id, attachment_index) do nothing;

  update inbound_messages
  set response_text = p_response_text, response_kind = 'acknowledgement'
  where provider_message_id = p_provider_message_id and lead_id = p_lead_id;

  update leads
  set
    status = 'awaiting_validation',
    current_step = 'complete',
    proof_received_at = coalesce(proof_received_at, now())
  where id = p_lead_id and current_step = p_expected_step;

  if not found then
    raise exception 'STEP_CONFLICT' using errcode = 'P0001';
  end if;

  return query select * from leads where id = p_lead_id;
end;
$$;

revoke all on table webhook_conversation_locks from public, anon, authenticated;
grant all on table webhook_conversation_locks to service_role;

revoke all on function try_acquire_conversation_lock(text, uuid, integer) from public, anon, authenticated;
revoke all on function release_conversation_lock(text, uuid) from public, anon, authenticated;
revoke all on function defer_webhook_for_conversation_lock(uuid) from public, anon, authenticated;
revoke all on function record_lead_answer(uuid, conversation_step, question_key, text, text, text, message_kind) from public, anon, authenticated;
revoke all on function record_lead_proof(uuid, conversation_step, text, jsonb, text) from public, anon, authenticated;

grant execute on function try_acquire_conversation_lock(text, uuid, integer) to service_role;
grant execute on function release_conversation_lock(text, uuid) to service_role;
grant execute on function defer_webhook_for_conversation_lock(uuid) to service_role;
grant execute on function record_lead_answer(uuid, conversation_step, question_key, text, text, text, message_kind) to service_role;
grant execute on function record_lead_proof(uuid, conversation_step, text, jsonb, text) to service_role;

commit;
