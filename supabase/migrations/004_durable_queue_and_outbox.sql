begin;

create table webhook_event_jobs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references webhook_events(id) on delete cascade,
  status webhook_event_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into webhook_event_jobs (
  event_id,
  status,
  attempts,
  available_at,
  locked_at,
  last_error,
  created_at,
  updated_at
)
select
  id,
  case when status = 'processing' then 'failed'::webhook_event_status else status end,
  attempts,
  case when status = 'processing' then now() else available_at end,
  null,
  last_error,
  received_at,
  updated_at
from webhook_events
on conflict (event_id) do nothing;

create index webhook_event_jobs_queue_idx
  on webhook_event_jobs (status, available_at, created_at);

create trigger webhook_event_jobs_set_updated_at
before update on webhook_event_jobs
for each row execute function set_updated_at();

alter table webhook_event_jobs enable row level security;

create or replace function enqueue_webhook_events(p_events jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_event_id uuid;
  v_inserted integer := 0;
begin
  if jsonb_typeof(p_events) <> 'array' then
    raise exception 'p_events deve ser array';
  end if;

  for v_item in select value from jsonb_array_elements(p_events)
  loop
    v_event_id := null;
    insert into webhook_events (
      provider_event_id,
      event_type,
      ig_account_id,
      conversation_key,
      occurred_at,
      received_at,
      payload_version,
      payload
    )
    values (
      v_item->>'provider_event_id',
      v_item->>'event_type',
      nullif(v_item->>'ig_account_id', ''),
      v_item->>'conversation_key',
      (v_item->>'occurred_at')::timestamptz,
      (v_item->>'received_at')::timestamptz,
      (v_item->>'payload_version')::integer,
      v_item->'payload'
    )
    on conflict (provider_event_id) do nothing
    returning id into v_event_id;

    if v_event_id is null then
      select id into v_event_id
      from webhook_events
      where provider_event_id = v_item->>'provider_event_id';
    else
      v_inserted := v_inserted + 1;
    end if;

    insert into webhook_event_jobs (event_id)
    values (v_event_id)
    on conflict (event_id) do nothing;
  end loop;

  return v_inserted;
end;
$$;

drop function if exists claim_webhook_events(integer);

create or replace function claim_webhook_jobs(p_limit integer default 10)
returns table (
  id uuid,
  provider_event_id text,
  event_type text,
  ig_account_id text,
  conversation_key text,
  occurred_at timestamptz,
  received_at timestamptz,
  payload_version integer,
  payload jsonb,
  attempts integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select job.id
    from webhook_event_jobs job
    join webhook_events event on event.id = job.event_id
    where (
      (job.status in ('pending', 'failed') and job.available_at <= now())
      or (job.status = 'processing' and job.locked_at < now() - interval '5 minutes')
    )
    and not exists (
      select 1
      from webhook_event_jobs earlier_job
      join webhook_events earlier on earlier.id = earlier_job.event_id
      where earlier.conversation_key = event.conversation_key
        and earlier_job.status in ('pending', 'failed', 'processing')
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
    for update of job skip locked
    limit greatest(1, least(p_limit, 100))
  ), claimed as (
    update webhook_event_jobs job
    set
      status = 'processing',
      attempts = job.attempts + 1,
      locked_at = now()
    from candidates
    where job.id = candidates.id
    returning job.event_id, job.attempts
  ), marked as (
    update webhook_events event
    set status = 'processing', locked_at = now()
    from claimed
    where event.id = claimed.event_id
    returning event.*
  )
  select
    marked.id,
    marked.provider_event_id,
    marked.event_type,
    marked.ig_account_id,
    marked.conversation_key,
    marked.occurred_at,
    marked.received_at,
    marked.payload_version,
    marked.payload,
    claimed.attempts
  from marked
  join claimed on claimed.event_id = marked.id;
end;
$$;

create or replace function complete_webhook_job(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update webhook_event_jobs
  set status = 'processed', locked_at = null, last_error = null
  where event_id = p_event_id and status = 'processing';

  if not found then
    raise exception 'WEBHOOK_JOB_NOT_PROCESSING' using errcode = 'P0001';
  end if;

  update webhook_events
  set
    status = 'processed',
    processed_at = now(),
    locked_at = null,
    last_error = null
  where id = p_event_id;
end;
$$;

create or replace function fail_webhook_job(
  p_event_id uuid,
  p_error text,
  p_max_attempts integer,
  p_dependency_not_ready boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts integer;
  v_status webhook_event_status;
  v_available_at timestamptz;
  v_error text;
begin
  select attempts into v_attempts
  from webhook_event_jobs
  where event_id = p_event_id
  for update;

  if not found then
    raise exception 'WEBHOOK_JOB_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_status := case
    when v_attempts >= greatest(1, p_max_attempts) then 'dead_letter'::webhook_event_status
    else 'failed'::webhook_event_status
  end;
  v_available_at := now() + make_interval(
    secs => case
      when p_dependency_not_ready then least(15, power(2, least(v_attempts, 4))::integer)
      else least(300, power(2, least(v_attempts, 8))::integer)
    end
  );
  v_error := case
    when p_dependency_not_ready and v_status = 'dead_letter' then 'dependency_not_ready_exhausted'
    when p_dependency_not_ready then 'dependency_not_ready'
    else left(p_error, 2000)
  end;

  update webhook_event_jobs
  set
    status = v_status,
    available_at = v_available_at,
    locked_at = null,
    last_error = v_error
  where event_id = p_event_id;

  update webhook_events
  set
    status = v_status,
    available_at = v_available_at,
    locked_at = null,
    last_error = v_error
  where id = p_event_id;
end;
$$;

create or replace function defer_webhook_for_conversation_lock(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update webhook_event_jobs
  set
    status = 'pending',
    attempts = greatest(0, attempts - 1),
    available_at = now() + interval '1 second',
    locked_at = null,
    last_error = 'conversation_locked'
  where event_id = p_event_id and status = 'processing';

  update webhook_events
  set
    status = 'pending',
    attempts = greatest(0, attempts - 1),
    available_at = now() + interval '1 second',
    locked_at = null,
    last_error = 'conversation_locked'
  where id = p_event_id and status = 'processing';
end;
$$;

create type outbound_command_status as enum (
  'pending',
  'processing',
  'accepted',
  'failed',
  'dead_letter',
  'unknown_delivery'
);

create type outbound_command_type as enum ('private_reply', 'text');

create table outbound_commands (
  id uuid primary key default gen_random_uuid(),
  logical_message_key text not null unique,
  command_type outbound_command_type not null,
  lead_id uuid references leads(id) on delete set null,
  comment_trigger_id uuid references comment_triggers(id) on delete set null,
  inbound_message_id uuid references inbound_messages(id) on delete set null,
  ig_account_id text not null,
  recipient_id text,
  comment_id text,
  kind message_kind not null,
  body text not null,
  status outbound_command_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  provider_recipient_id text,
  provider_message_id text unique,
  last_error text,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (command_type = 'private_reply' and comment_id is not null)
    or (command_type = 'text' and recipient_id is not null)
  )
);

create index outbound_commands_queue_idx
  on outbound_commands (status, available_at, created_at);
create index outbound_commands_lead_idx
  on outbound_commands (lead_id, created_at desc);

create trigger outbound_commands_set_updated_at
before update on outbound_commands
for each row execute function set_updated_at();

alter table outbound_commands enable row level security;

create or replace function queue_private_reply(
  p_trigger_id uuid,
  p_lead_id uuid,
  p_ig_account_id text,
  p_comment_id text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_command_id uuid;
begin
  perform 1 from comment_triggers
  where id = p_trigger_id and comment_id = p_comment_id and ig_account_id = p_ig_account_id
  for update;
  if not found then
    raise exception 'COMMENT_TRIGGER_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into outbound_commands (
    logical_message_key,
    command_type,
    lead_id,
    comment_trigger_id,
    ig_account_id,
    comment_id,
    kind,
    body
  )
  values (
    'private_reply:' || p_comment_id,
    'private_reply',
    p_lead_id,
    p_trigger_id,
    p_ig_account_id,
    p_comment_id,
    'private_reply',
    p_body
  )
  on conflict (logical_message_key) do update
  set body = outbound_commands.body
  returning id into v_command_id;

  return v_command_id;
end;
$$;

create or replace function ensure_inbound_response_outbox(p_provider_message_id text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_message inbound_messages;
  v_account_id text;
  v_command_id uuid;
begin
  select * into v_message
  from inbound_messages
  where provider_message_id = p_provider_message_id
  for update;

  if not found then
    raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_message.responded_at is not null then
    return null;
  end if;
  if v_message.response_text is null or v_message.response_kind is null then
    raise exception 'INBOUND_RESPONSE_NOT_PREPARED' using errcode = 'P0001';
  end if;

  select instagram_users.ig_account_id into v_account_id
  from leads
  join instagram_users on instagram_users.id = leads.instagram_user_id
  where leads.id = v_message.lead_id;

  insert into outbound_commands (
    logical_message_key,
    command_type,
    lead_id,
    inbound_message_id,
    ig_account_id,
    recipient_id,
    kind,
    body
  )
  values (
    'inbound_response:' || p_provider_message_id,
    'text',
    v_message.lead_id,
    v_message.id,
    v_account_id,
    v_message.sender_igsid,
    v_message.response_kind,
    v_message.response_text
  )
  on conflict (logical_message_key) do update
  set body = outbound_commands.body
  returning id into v_command_id;

  return v_command_id;
end;
$$;

create or replace function prepare_inbound_response_with_outbox(
  p_provider_message_id text,
  p_response_text text,
  p_response_kind message_kind
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  update inbound_messages
  set response_text = p_response_text, response_kind = p_response_kind
  where provider_message_id = p_provider_message_id;
  if not found then
    raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  return ensure_inbound_response_outbox(p_provider_message_id);
end;
$$;

create or replace function claim_outbound_commands(p_limit integer default 10)
returns setof outbound_commands
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select command.id
    from outbound_commands command
    where (
      (command.status in ('pending', 'failed') and command.available_at <= now())
      or (command.status = 'processing' and command.locked_at < now() - interval '5 minutes')
    )
    order by command.created_at, command.id
    for update skip locked
    limit greatest(1, least(p_limit, 100))
  )
  update outbound_commands command
  set
    status = 'processing',
    attempts = command.attempts + 1,
    locked_at = now()
  from candidates
  where command.id = candidates.id
  returning command.*;
end;
$$;

create or replace function complete_outbound_command(
  p_command_id uuid,
  p_provider_recipient_id text,
  p_provider_message_id text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_command outbound_commands;
  v_trigger comment_triggers;
  v_instagram_user_id uuid;
  v_lead_id uuid;
begin
  select * into v_command
  from outbound_commands
  where id = p_command_id
  for update;

  if not found then
    raise exception 'OUTBOX_COMMAND_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_command.status = 'accepted' then
    return;
  end if;
  if v_command.status <> 'processing' then
    raise exception 'OUTBOX_COMMAND_NOT_PROCESSING' using errcode = 'P0001';
  end if;

  v_lead_id := v_command.lead_id;

  if v_command.command_type = 'private_reply' then
    select * into v_trigger
    from comment_triggers
    where id = v_command.comment_trigger_id
    for update;
    if not found then
      raise exception 'COMMENT_TRIGGER_NOT_FOUND' using errcode = 'P0002';
    end if;

    insert into instagram_users (
      ig_account_id,
      instagram_scoped_user_id,
      username,
      last_interaction_at
    )
    values (
      v_command.ig_account_id,
      p_provider_recipient_id,
      v_trigger.username,
      now()
    )
    on conflict (ig_account_id, instagram_scoped_user_id) do update
    set
      username = coalesce(excluded.username, instagram_users.username),
      last_interaction_at = now()
    returning id into v_instagram_user_id;

    insert into leads (
      instagram_user_id,
      source_comment_id,
      source_media_id,
      keyword
    )
    values (
      v_instagram_user_id,
      v_trigger.comment_id,
      v_trigger.media_id,
      v_trigger.keyword
    )
    on conflict (instagram_user_id) do update
    set instagram_user_id = excluded.instagram_user_id
    returning id into v_lead_id;

    update comment_triggers
    set
      status = 'sent',
      recipient_igsid = p_provider_recipient_id,
      provider_message_id = p_provider_message_id,
      sent_at = now(),
      last_error = null
    where id = v_trigger.id;
  end if;

  if v_command.inbound_message_id is not null then
    update inbound_messages
    set response_message_id = p_provider_message_id, responded_at = now()
    where id = v_command.inbound_message_id;
  end if;

  insert into outbound_messages (
    lead_id,
    kind,
    recipient_igsid,
    provider_message_id,
    body
  )
  values (
    v_lead_id,
    v_command.kind,
    p_provider_recipient_id,
    p_provider_message_id,
    v_command.body
  )
  on conflict (provider_message_id) do nothing;

  update outbound_commands
  set
    lead_id = v_lead_id,
    status = 'accepted',
    provider_recipient_id = p_provider_recipient_id,
    provider_message_id = p_provider_message_id,
    accepted_at = now(),
    locked_at = null,
    last_error = null
  where id = p_command_id;
end;
$$;

create or replace function fail_outbound_command(
  p_command_id uuid,
  p_failure_kind text,
  p_error text,
  p_max_attempts integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_command outbound_commands;
  v_status outbound_command_status;
begin
  select * into v_command
  from outbound_commands
  where id = p_command_id
  for update;
  if not found then
    raise exception 'OUTBOX_COMMAND_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_status := case
    when p_failure_kind = 'unknown_delivery' then 'unknown_delivery'::outbound_command_status
    when p_failure_kind = 'terminal' then 'dead_letter'::outbound_command_status
    when v_command.attempts >= greatest(1, p_max_attempts) then 'dead_letter'::outbound_command_status
    else 'failed'::outbound_command_status
  end;

  update outbound_commands
  set
    status = v_status,
    available_at = now() + make_interval(secs => least(300, power(2, least(attempts, 8))::integer)),
    locked_at = null,
    last_error = left(p_error, 2000)
  where id = p_command_id;
end;
$$;

drop function if exists record_lead_answer(
  uuid,
  conversation_step,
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
  select current_step into v_current_step
  from leads where id = p_lead_id for update;
  if not found then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_current_step <> p_expected_step or v_current_step::text <> p_question_key::text then
    raise exception 'STEP_CONFLICT'
      using errcode = 'P0001', detail = format('expected=%s,current=%s,question=%s', p_expected_step, v_current_step, p_question_key);
  end if;

  insert into lead_answers (lead_id, question_key, answer, provider_message_id)
  values (p_lead_id, p_question_key, p_answer, p_provider_message_id)
  on conflict (lead_id, question_key) do update
  set answer = excluded.answer, provider_message_id = excluded.provider_message_id, answered_at = now();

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
    status = case when p_question_key = 'gift_recipient' then 'awaiting_proof'::lead_status else 'collecting'::lead_status end
  where id = p_lead_id and current_step = p_expected_step;
  if not found then
    raise exception 'STEP_CONFLICT' using errcode = 'P0001';
  end if;

  perform ensure_inbound_response_outbox(p_provider_message_id);
  return query select * from leads where id = p_lead_id;
end;
$$;

drop function if exists record_lead_proof(uuid, conversation_step, text, jsonb, text);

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
  select current_step into v_current_step
  from leads where id = p_lead_id for update;
  if not found then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_current_step <> p_expected_step or p_expected_step <> 'proof'::conversation_step then
    raise exception 'STEP_CONFLICT'
      using errcode = 'P0001', detail = format('expected=%s,current=%s', p_expected_step, v_current_step);
  end if;

  insert into lead_media (lead_id, provider_message_id, attachment_index, media_type, media_url)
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
  set status = 'awaiting_validation', current_step = 'complete', proof_received_at = coalesce(proof_received_at, now())
  where id = p_lead_id and current_step = p_expected_step;
  if not found then
    raise exception 'STEP_CONFLICT' using errcode = 'P0001';
  end if;

  perform ensure_inbound_response_outbox(p_provider_message_id);
  return query select * from leads where id = p_lead_id;
end;
$$;

revoke all on table webhook_event_jobs, outbound_commands from public, anon, authenticated;
grant all on table webhook_event_jobs, outbound_commands to service_role;

revoke all on function enqueue_webhook_events(jsonb) from public, anon, authenticated;
revoke all on function claim_webhook_jobs(integer) from public, anon, authenticated;
revoke all on function complete_webhook_job(uuid) from public, anon, authenticated;
revoke all on function fail_webhook_job(uuid, text, integer, boolean) from public, anon, authenticated;
revoke all on function queue_private_reply(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function ensure_inbound_response_outbox(text) from public, anon, authenticated;
revoke all on function prepare_inbound_response_with_outbox(text, text, message_kind) from public, anon, authenticated;
revoke all on function claim_outbound_commands(integer) from public, anon, authenticated;
revoke all on function complete_outbound_command(uuid, text, text) from public, anon, authenticated;
revoke all on function fail_outbound_command(uuid, text, text, integer) from public, anon, authenticated;

grant execute on function enqueue_webhook_events(jsonb) to service_role;
grant execute on function claim_webhook_jobs(integer) to service_role;
grant execute on function complete_webhook_job(uuid) to service_role;
grant execute on function fail_webhook_job(uuid, text, integer, boolean) to service_role;
grant execute on function queue_private_reply(uuid, uuid, text, text, text) to service_role;
grant execute on function ensure_inbound_response_outbox(text) to service_role;
grant execute on function prepare_inbound_response_with_outbox(text, text, message_kind) to service_role;
grant execute on function claim_outbound_commands(integer) to service_role;
grant execute on function complete_outbound_command(uuid, text, text) to service_role;
grant execute on function fail_outbound_command(uuid, text, text, integer) to service_role;

grant execute on function record_lead_answer(uuid, conversation_step, question_key, text, text, text, message_kind) to service_role;
grant execute on function record_lead_proof(uuid, conversation_step, text, jsonb, text) to service_role;

commit;
