begin;

create extension if not exists pgcrypto;

create type lead_status as enum (
  'collecting',
  'awaiting_proof',
  'awaiting_validation',
  'validated',
  'rejected',
  'disqualified'
);

create type conversation_step as enum (
  'name',
  'whatsapp',
  'city',
  'neighborhood',
  'gift_recipient',
  'proof',
  'complete'
);

create type question_key as enum (
  'name',
  'whatsapp',
  'city',
  'neighborhood',
  'gift_recipient'
);

create type webhook_event_status as enum (
  'pending',
  'processing',
  'processed',
  'failed',
  'dead_letter'
);

create type comment_trigger_status as enum ('processing', 'sent', 'ignored', 'failed');
create type message_kind as enum ('private_reply', 'question', 'instructions', 'acknowledgement');
create type inbound_message_type as enum ('text', 'image', 'other');

create table instagram_users (
  id uuid primary key default gen_random_uuid(),
  ig_account_id text not null,
  instagram_scoped_user_id text not null,
  username text,
  last_interaction_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ig_account_id, instagram_scoped_user_id)
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  instagram_user_id uuid not null unique references instagram_users(id) on delete cascade,
  source_comment_id text unique,
  source_media_id text,
  keyword text not null default 'SORTEIO',
  status lead_status not null default 'collecting',
  current_step conversation_step not null default 'name',
  full_name text,
  whatsapp text,
  city text,
  neighborhood text,
  gift_recipient text,
  proof_received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table lead_answers (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  question_key question_key not null,
  answer text not null,
  provider_message_id text not null,
  answered_at timestamptz not null default now(),
  unique (lead_id, question_key),
  unique (provider_message_id)
);

create table lead_media (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  provider_message_id text not null,
  attachment_index integer not null default 0,
  media_type text not null,
  media_url text,
  received_at timestamptz not null default now(),
  unique (provider_message_id, attachment_index)
);

create table inbound_messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  provider_message_id text not null unique,
  sender_igsid text not null,
  message_text text,
  message_type inbound_message_type not null,
  response_text text,
  response_kind message_kind,
  response_message_id text,
  responded_at timestamptz,
  received_at timestamptz not null default now()
);

create table comment_triggers (
  id uuid primary key default gen_random_uuid(),
  comment_id text not null unique,
  ig_account_id text not null,
  media_id text,
  username text,
  keyword text not null,
  status comment_trigger_status not null default 'processing',
  recipient_igsid text,
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table outbound_messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references leads(id) on delete set null,
  kind message_kind not null,
  recipient_igsid text not null,
  provider_message_id text not null unique,
  body text not null,
  created_at timestamptz not null default now()
);

create table lead_status_history (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  previous_status lead_status not null,
  new_status lead_status not null,
  note text,
  changed_by text not null default 'internal_api',
  changed_at timestamptz not null default now()
);

create table webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null,
  ig_account_id text,
  payload jsonb not null,
  status webhook_event_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index leads_status_created_at_idx on leads (status, created_at desc);
create index leads_whatsapp_idx on leads (whatsapp);
create index webhook_events_queue_idx on webhook_events (status, available_at, received_at);
create index lead_answers_lead_idx on lead_answers (lead_id, answered_at);
create index lead_media_lead_idx on lead_media (lead_id, received_at);
create index lead_status_history_lead_idx on lead_status_history (lead_id, changed_at desc);

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger instagram_users_set_updated_at
before update on instagram_users
for each row execute function set_updated_at();

create trigger leads_set_updated_at
before update on leads
for each row execute function set_updated_at();

create trigger comment_triggers_set_updated_at
before update on comment_triggers
for each row execute function set_updated_at();

create trigger webhook_events_set_updated_at
before update on webhook_events
for each row execute function set_updated_at();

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
    order by event.received_at asc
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

create or replace function record_lead_answer(
  p_lead_id uuid,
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
begin
  perform 1 from leads where id = p_lead_id for update;
  if not found then
    raise exception 'Lead não encontrado';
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
  where id = p_lead_id;

  return query select * from leads where id = p_lead_id;
end;
$$;

create or replace function record_lead_proof(
  p_lead_id uuid,
  p_provider_message_id text,
  p_attachments jsonb,
  p_response_text text
)
returns setof leads
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from leads where id = p_lead_id for update;
  if not found then
    raise exception 'Lead não encontrado';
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
  where id = p_lead_id;

  return query select * from leads where id = p_lead_id;
end;
$$;

alter table instagram_users enable row level security;
alter table leads enable row level security;
alter table lead_answers enable row level security;
alter table lead_media enable row level security;
alter table inbound_messages enable row level security;
alter table comment_triggers enable row level security;
alter table outbound_messages enable row level security;
alter table lead_status_history enable row level security;
alter table webhook_events enable row level security;

revoke all on function claim_webhook_events(integer) from public, anon, authenticated;
revoke all on function record_lead_answer(uuid, question_key, text, text, text, message_kind) from public, anon, authenticated;
revoke all on function record_lead_proof(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function claim_webhook_events(integer) to service_role;
grant execute on function record_lead_answer(uuid, question_key, text, text, text, message_kind) to service_role;
grant execute on function record_lead_proof(uuid, text, jsonb, text) to service_role;

grant all on table
  instagram_users,
  leads,
  lead_answers,
  lead_media,
  inbound_messages,
  comment_triggers,
  outbound_messages,
  lead_status_history,
  webhook_events
to service_role;

commit;
