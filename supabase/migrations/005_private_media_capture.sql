begin;

create type media_capture_status as enum (
  'pending',
  'processing',
  'captured',
  'failed',
  'dead_letter'
);

alter table inbound_messages
  add column response_ready boolean not null default true;

alter table lead_media
  add column source_url text,
  add column storage_path text,
  add column mime_type text,
  add column size_bytes integer check (size_bytes is null or size_bytes >= 0),
  add column capture_status media_capture_status not null default 'pending',
  add column capture_error text;

update lead_media
set source_url = media_url
where source_url is null and media_url is not null;

create table media_capture_jobs (
  id uuid primary key default gen_random_uuid(),
  lead_media_id uuid not null unique references lead_media(id) on delete cascade,
  status media_capture_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into media_capture_jobs (lead_media_id)
select id from lead_media where source_url is not null
on conflict (lead_media_id) do nothing;

create index media_capture_jobs_queue_idx
  on media_capture_jobs (status, available_at, created_at);
create index lead_media_capture_idx
  on lead_media (lead_id, capture_status, received_at);

create trigger media_capture_jobs_set_updated_at
before update on media_capture_jobs
for each row execute function set_updated_at();

alter table media_capture_jobs enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'lead-media',
  'lead-media',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function claim_media_capture_jobs(p_limit integer default 5)
returns table (
  id uuid,
  lead_media_id uuid,
  lead_id uuid,
  source_url text,
  attachment_index integer,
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
    from media_capture_jobs job
    where (
      (job.status in ('pending', 'failed') and job.available_at <= now())
      or (job.status = 'processing' and job.locked_at < now() - interval '5 minutes')
    )
    order by job.created_at, job.id
    for update skip locked
    limit greatest(1, least(p_limit, 50))
  ), claimed as (
    update media_capture_jobs job
    set status = 'processing', attempts = job.attempts + 1, locked_at = now()
    from candidates
    where job.id = candidates.id
    returning job.*
  ), marked as (
    update lead_media media
    set capture_status = 'processing', capture_error = null
    from claimed
    where media.id = claimed.lead_media_id
    returning media.*
  )
  select
    claimed.id,
    marked.id,
    marked.lead_id,
    marked.source_url,
    marked.attachment_index,
    claimed.attempts
  from claimed
  join marked on marked.id = claimed.lead_media_id;
end;
$$;

create or replace function complete_media_capture(
  p_job_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job media_capture_jobs;
  v_media lead_media;
  v_provider_message_id text;
begin
  select * into v_job
  from media_capture_jobs
  where id = p_job_id
  for update;
  if not found then
    raise exception 'MEDIA_JOB_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_media
  from lead_media
  where id = v_job.lead_media_id
  for update;

  update lead_media
  set
    storage_path = p_storage_path,
    media_url = null,
    mime_type = p_mime_type,
    size_bytes = p_size_bytes,
    capture_status = 'captured',
    capture_error = null
  where id = v_media.id;

  update media_capture_jobs
  set status = 'captured', locked_at = null, last_error = null
  where id = p_job_id;

  v_provider_message_id := v_media.provider_message_id;
  if not exists (
    select 1
    from lead_media sibling
    where sibling.lead_id = v_media.lead_id
      and sibling.provider_message_id = v_provider_message_id
      and sibling.capture_status <> 'captured'
  ) then
    update leads
    set
      status = 'awaiting_validation',
      current_step = 'complete',
      proof_received_at = coalesce(proof_received_at, now())
    where id = v_media.lead_id and current_step = 'proof';

    update inbound_messages
    set response_ready = true
    where provider_message_id = v_provider_message_id and lead_id = v_media.lead_id;

    perform ensure_inbound_response_outbox(v_provider_message_id);
  end if;
end;
$$;

create or replace function fail_media_capture(
  p_job_id uuid,
  p_error text,
  p_retryable boolean,
  p_max_attempts integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job media_capture_jobs;
  v_status media_capture_status;
begin
  select * into v_job
  from media_capture_jobs
  where id = p_job_id
  for update;
  if not found then
    raise exception 'MEDIA_JOB_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_status := case
    when not p_retryable or v_job.attempts >= greatest(1, p_max_attempts)
      then 'dead_letter'::media_capture_status
    else 'failed'::media_capture_status
  end;

  update media_capture_jobs
  set
    status = v_status,
    available_at = now() + make_interval(secs => least(300, power(2, least(attempts, 8))::integer)),
    locked_at = null,
    last_error = left(p_error, 2000)
  where id = p_job_id;

  update lead_media
  set capture_status = v_status, capture_error = left(p_error, 2000)
  where id = v_job.lead_media_id;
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
  if v_message.responded_at is not null or not v_message.response_ready then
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
  set
    response_text = p_response_text,
    response_kind = p_response_kind,
    response_ready = true
  where provider_message_id = p_provider_message_id;
  if not found then
    raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  return ensure_inbound_response_outbox(p_provider_message_id);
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
  if not found then raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_current_step <> p_expected_step or v_current_step::text <> p_question_key::text then
    raise exception 'STEP_CONFLICT'
      using errcode = 'P0001', detail = format('expected=%s,current=%s,question=%s', p_expected_step, v_current_step, p_question_key);
  end if;

  insert into lead_answers (lead_id, question_key, answer, provider_message_id)
  values (p_lead_id, p_question_key, p_answer, p_provider_message_id)
  on conflict (lead_id, question_key) do update
  set answer = excluded.answer, provider_message_id = excluded.provider_message_id, answered_at = now();

  update inbound_messages
  set response_text = p_response_text, response_kind = p_response_kind, response_ready = true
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
  if not found then raise exception 'STEP_CONFLICT' using errcode = 'P0001'; end if;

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
  if not found then raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_current_step <> p_expected_step or p_expected_step <> 'proof'::conversation_step then
    raise exception 'STEP_CONFLICT'
      using errcode = 'P0001', detail = format('expected=%s,current=%s', p_expected_step, v_current_step);
  end if;

  insert into lead_media (
    lead_id,
    provider_message_id,
    attachment_index,
    media_type,
    source_url,
    media_url,
    capture_status
  )
  select
    p_lead_id,
    p_provider_message_id,
    (attachment.ordinality - 1)::integer,
    coalesce(attachment.value->>'type', 'image'),
    attachment.value->>'url',
    null,
    'pending'::media_capture_status
  from jsonb_array_elements(p_attachments) with ordinality as attachment(value, ordinality)
  where nullif(attachment.value->>'url', '') is not null
  on conflict (provider_message_id, attachment_index) do nothing;

  if not exists (
    select 1 from lead_media
    where lead_id = p_lead_id and provider_message_id = p_provider_message_id and source_url is not null
  ) then
    raise exception 'MEDIA_SOURCE_MISSING' using errcode = 'P0001';
  end if;

  insert into media_capture_jobs (lead_media_id)
  select id from lead_media
  where lead_id = p_lead_id and provider_message_id = p_provider_message_id
  on conflict (lead_media_id) do nothing;

  update inbound_messages
  set
    response_text = p_response_text,
    response_kind = 'acknowledgement',
    response_ready = false
  where provider_message_id = p_provider_message_id and lead_id = p_lead_id;

  return query select * from leads where id = p_lead_id;
end;
$$;

revoke all on table media_capture_jobs from public, anon, authenticated;
grant all on table media_capture_jobs to service_role;

revoke all on function claim_media_capture_jobs(integer) from public, anon, authenticated;
revoke all on function complete_media_capture(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function fail_media_capture(uuid, text, boolean, integer) from public, anon, authenticated;
grant execute on function claim_media_capture_jobs(integer) to service_role;
grant execute on function complete_media_capture(uuid, text, text, integer) to service_role;
grant execute on function fail_media_capture(uuid, text, boolean, integer) to service_role;

grant execute on function ensure_inbound_response_outbox(text) to service_role;
grant execute on function prepare_inbound_response_with_outbox(text, text, message_kind) to service_role;
grant execute on function record_lead_answer(uuid, conversation_step, question_key, text, text, text, message_kind) to service_role;
grant execute on function record_lead_proof(uuid, conversation_step, text, jsonb, text) to service_role;

commit;
