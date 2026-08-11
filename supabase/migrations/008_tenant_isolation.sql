begin;

-- Sprint 4: ownership is introduced in two phases so legacy rows are reconciled
-- before NOT NULL is enforced. The bootstrap identity can be overridden by a
-- migration runner with SET app.bootstrap_workspace_id/name/slug.

create temporary table tenant_backfill_counts (
  table_name text primary key,
  before_count bigint not null
) on commit drop;

do $$
declare
  v_table text;
  v_count bigint;
begin
  foreach v_table in array array[
    'instagram_users', 'leads', 'lead_answers', 'lead_media', 'inbound_messages',
    'comment_triggers', 'outbound_messages', 'lead_status_history', 'webhook_events',
    'app_settings', 'settings_audit_log', 'webhook_conversation_locks',
    'webhook_event_jobs', 'outbound_commands', 'media_capture_jobs', 'operation_audit_log'
  ] loop
    execute format('select count(*) from %I', v_table) into v_count;
    insert into tenant_backfill_counts values (v_table, v_count);
  end loop;
end;
$$;

alter table instagram_users add column if not exists workspace_id uuid;
alter table leads add column if not exists workspace_id uuid;
alter table lead_answers add column if not exists workspace_id uuid;
alter table lead_media add column if not exists workspace_id uuid;
alter table inbound_messages add column if not exists workspace_id uuid;
alter table comment_triggers add column if not exists workspace_id uuid;
alter table outbound_messages add column if not exists workspace_id uuid;
alter table lead_status_history add column if not exists workspace_id uuid;
alter table webhook_events add column if not exists workspace_id uuid;
alter table app_settings add column if not exists workspace_id uuid;
alter table settings_audit_log add column if not exists workspace_id uuid;
alter table webhook_conversation_locks add column if not exists workspace_id uuid;
alter table webhook_event_jobs add column if not exists workspace_id uuid;
alter table outbound_commands add column if not exists workspace_id uuid;
alter table media_capture_jobs add column if not exists workspace_id uuid;
alter table operation_audit_log add column if not exists workspace_id uuid;

do $$
declare
  v_workspace_id uuid := coalesce(
    nullif(current_setting('app.bootstrap_workspace_id', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid
  );
  v_workspace_name text := coalesce(
    nullif(current_setting('app.bootstrap_workspace_name', true), ''),
    'W2 Chat - legado'
  );
  v_workspace_slug text := coalesce(
    nullif(current_setting('app.bootstrap_workspace_slug', true), ''),
    'legacy-bootstrap'
  );
  v_has_legacy boolean;
begin
  select exists (
    select 1 from instagram_users
    union all select 1 from leads
    union all select 1 from comment_triggers
    union all select 1 from webhook_events
    union all select 1 from app_settings
    union all select 1 from operation_audit_log
  ) into v_has_legacy;

  if v_has_legacy then
    insert into workspaces (id, slug, name)
    values (v_workspace_id, v_workspace_slug, v_workspace_name)
    on conflict (id) do update
    set name = workspaces.name, slug = workspaces.slug;

    update instagram_users set workspace_id = v_workspace_id where workspace_id is null;
    update comment_triggers set workspace_id = v_workspace_id where workspace_id is null;
    update webhook_events set workspace_id = v_workspace_id where workspace_id is null;
    update app_settings set workspace_id = v_workspace_id where workspace_id is null;
    update settings_audit_log set workspace_id = v_workspace_id where workspace_id is null;
    update webhook_conversation_locks set workspace_id = v_workspace_id where workspace_id is null;
    update operation_audit_log set workspace_id = v_workspace_id where workspace_id is null;
  end if;
end;
$$;

update leads child
set workspace_id = parent.workspace_id
from instagram_users parent
where child.instagram_user_id = parent.id and child.workspace_id is null;

update lead_answers child
set workspace_id = parent.workspace_id
from leads parent
where child.lead_id = parent.id and child.workspace_id is null;

update lead_media child
set workspace_id = parent.workspace_id
from leads parent
where child.lead_id = parent.id and child.workspace_id is null;

update inbound_messages child
set workspace_id = parent.workspace_id
from leads parent
where child.lead_id = parent.id and child.workspace_id is null;

update lead_status_history child
set workspace_id = parent.workspace_id
from leads parent
where child.lead_id = parent.id and child.workspace_id is null;

update outbound_messages child
set workspace_id = parent.workspace_id
from leads parent
where child.lead_id = parent.id and child.workspace_id is null;

update webhook_event_jobs child
set workspace_id = parent.workspace_id
from webhook_events parent
where child.event_id = parent.id and child.workspace_id is null;

update media_capture_jobs child
set workspace_id = parent.workspace_id
from lead_media parent
where child.lead_media_id = parent.id and child.workspace_id is null;

update outbound_commands command
set workspace_id = coalesce(lead.workspace_id, trigger.workspace_id, message.workspace_id)
from outbound_commands source
left join leads lead on lead.id = source.lead_id
left join comment_triggers trigger on trigger.id = source.comment_trigger_id
left join inbound_messages message on message.id = source.inbound_message_id
where command.id = source.id and command.workspace_id is null;

-- Any remaining row belongs to the legacy bootstrap. This applies only when
-- legacy data existed; empty fresh installs remain free of a synthetic tenant.
do $$
declare
  v_workspace_id uuid := coalesce(
    nullif(current_setting('app.bootstrap_workspace_id', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid
  );
  v_table text;
begin
  foreach v_table in array array[
    'leads', 'lead_answers', 'lead_media', 'inbound_messages', 'outbound_messages',
    'lead_status_history', 'webhook_event_jobs', 'outbound_commands', 'media_capture_jobs'
  ] loop
    execute format(
      'update %I set workspace_id = $1 where workspace_id is null and exists (select 1 from workspaces where id = $1)',
      v_table
    ) using v_workspace_id;
  end loop;
end;
$$;

create table if not exists tenant_migration_reconciliation (
  migration_key text not null,
  table_name text not null,
  before_count bigint not null,
  after_count bigint not null,
  null_ownership_count bigint not null,
  reconciled_at timestamptz not null default now(),
  primary key (migration_key, table_name)
);

do $$
declare
  v_row tenant_backfill_counts;
  v_after bigint;
  v_null bigint;
begin
  for v_row in select * from tenant_backfill_counts loop
    execute format('select count(*), count(*) filter (where workspace_id is null) from %I', v_row.table_name)
      into v_after, v_null;
    insert into tenant_migration_reconciliation (
      migration_key, table_name, before_count, after_count, null_ownership_count
    ) values ('008_tenant_isolation', v_row.table_name, v_row.before_count, v_after, v_null)
    on conflict (migration_key, table_name) do update set
      before_count = excluded.before_count,
      after_count = excluded.after_count,
      null_ownership_count = excluded.null_ownership_count,
      reconciled_at = now();

    if v_after <> v_row.before_count or v_null <> 0 then
      raise exception 'TENANT_RECONCILIATION_FAILED table=%,before=%,after=%,null=%',
        v_row.table_name, v_row.before_count, v_after, v_null;
    end if;
  end loop;
end;
$$;

alter table instagram_users alter column workspace_id set not null;
alter table leads alter column workspace_id set not null;
alter table lead_answers alter column workspace_id set not null;
alter table lead_media alter column workspace_id set not null;
alter table inbound_messages alter column workspace_id set not null;
alter table comment_triggers alter column workspace_id set not null;
alter table outbound_messages alter column workspace_id set not null;
alter table lead_status_history alter column workspace_id set not null;
alter table webhook_events alter column workspace_id set not null;
alter table app_settings alter column workspace_id set not null;
alter table settings_audit_log alter column workspace_id set not null;
alter table webhook_conversation_locks alter column workspace_id set not null;
alter table webhook_event_jobs alter column workspace_id set not null;
alter table outbound_commands alter column workspace_id set not null;
alter table media_capture_jobs alter column workspace_id set not null;
alter table operation_audit_log alter column workspace_id set not null;

alter table instagram_users add constraint instagram_users_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table leads add constraint leads_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table lead_answers add constraint lead_answers_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table lead_media add constraint lead_media_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table inbound_messages add constraint inbound_messages_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table comment_triggers add constraint comment_triggers_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table outbound_messages add constraint outbound_messages_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table lead_status_history add constraint lead_status_history_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table webhook_events add constraint webhook_events_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table app_settings add constraint app_settings_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete cascade;
alter table settings_audit_log add constraint settings_audit_log_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table webhook_conversation_locks add constraint webhook_conversation_locks_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete cascade;
alter table webhook_event_jobs add constraint webhook_event_jobs_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table outbound_commands add constraint outbound_commands_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table media_capture_jobs add constraint media_capture_jobs_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;
alter table operation_audit_log add constraint operation_audit_log_workspace_fk
  foreign key (workspace_id) references workspaces(id) on delete restrict;

alter table app_settings drop constraint app_settings_pkey;
alter table app_settings add primary key (workspace_id, singleton_key);

alter table webhook_conversation_locks drop constraint webhook_conversation_locks_pkey;
alter table webhook_conversation_locks add primary key (workspace_id, conversation_key);

create unique index app_settings_meta_account_unique
  on app_settings (meta_ig_account_id) where meta_ig_account_id is not null;
create index instagram_users_workspace_account_idx
  on instagram_users (workspace_id, ig_account_id, instagram_scoped_user_id);
create index leads_workspace_status_idx on leads (workspace_id, status, created_at desc);
create index leads_workspace_search_idx on leads (workspace_id, created_at desc);
create index lead_answers_workspace_idx on lead_answers (workspace_id, lead_id, answered_at);
create index lead_media_workspace_idx on lead_media (workspace_id, lead_id, received_at);
create index inbound_messages_workspace_idx on inbound_messages (workspace_id, lead_id, received_at);
create index comment_triggers_workspace_idx on comment_triggers (workspace_id, created_at desc);
create index outbound_messages_workspace_idx on outbound_messages (workspace_id, created_at desc);
create index lead_status_history_workspace_idx on lead_status_history (workspace_id, changed_at desc);
create index webhook_events_workspace_queue_idx
  on webhook_events (workspace_id, status, available_at, occurred_at);
create index webhook_event_jobs_workspace_queue_idx
  on webhook_event_jobs (workspace_id, status, available_at, created_at);
create index outbound_commands_workspace_queue_idx
  on outbound_commands (workspace_id, status, available_at, created_at);
create index media_capture_jobs_workspace_queue_idx
  on media_capture_jobs (workspace_id, status, available_at, created_at);
create index settings_audit_workspace_idx on settings_audit_log (workspace_id, changed_at desc);
create index operation_audit_workspace_idx on operation_audit_log (workspace_id, created_at desc);

-- Child ownership is inherited and conflicting caller input is rejected. This
-- protects both old RPCs and new scoped repository calls during the transition.
create or replace function enforce_workspace_from_parent()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_parent_workspace_id uuid;
begin
  execute format('select workspace_id from %I where id = $1', tg_argv[0])
    into v_parent_workspace_id
    using (to_jsonb(new)->>tg_argv[1])::uuid;
  if v_parent_workspace_id is null then
    raise exception 'TENANT_PARENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if new.workspace_id is not null and new.workspace_id <> v_parent_workspace_id then
    raise exception 'TENANT_OWNERSHIP_MISMATCH' using errcode = '42501';
  end if;
  new.workspace_id := v_parent_workspace_id;
  return new;
end;
$$;

create trigger leads_enforce_workspace before insert or update of instagram_user_id, workspace_id on leads
for each row execute function enforce_workspace_from_parent('instagram_users', 'instagram_user_id');
create trigger lead_answers_enforce_workspace before insert or update of lead_id, workspace_id on lead_answers
for each row execute function enforce_workspace_from_parent('leads', 'lead_id');
create trigger lead_media_enforce_workspace before insert or update of lead_id, workspace_id on lead_media
for each row execute function enforce_workspace_from_parent('leads', 'lead_id');
create trigger inbound_messages_enforce_workspace before insert or update of lead_id, workspace_id on inbound_messages
for each row execute function enforce_workspace_from_parent('leads', 'lead_id');
create trigger lead_status_history_enforce_workspace before insert or update of lead_id, workspace_id on lead_status_history
for each row execute function enforce_workspace_from_parent('leads', 'lead_id');
create trigger webhook_jobs_enforce_workspace before insert or update of event_id, workspace_id on webhook_event_jobs
for each row execute function enforce_workspace_from_parent('webhook_events', 'event_id');
create trigger media_jobs_enforce_workspace before insert or update of lead_media_id, workspace_id on media_capture_jobs
for each row execute function enforce_workspace_from_parent('lead_media', 'lead_media_id');

create or replace function enforce_outbound_command_workspace()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  if new.lead_id is not null then select workspace_id into v_workspace_id from leads where id = new.lead_id; end if;
  if v_workspace_id is null and new.comment_trigger_id is not null then
    select workspace_id into v_workspace_id from comment_triggers where id = new.comment_trigger_id;
  end if;
  if v_workspace_id is null and new.inbound_message_id is not null then
    select workspace_id into v_workspace_id from inbound_messages where id = new.inbound_message_id;
  end if;
  if v_workspace_id is null then raise exception 'TENANT_PARENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if new.workspace_id is not null and new.workspace_id <> v_workspace_id then
    raise exception 'TENANT_OWNERSHIP_MISMATCH' using errcode = '42501';
  end if;
  new.workspace_id := v_workspace_id;
  return new;
end;
$$;

create trigger outbound_commands_enforce_workspace
before insert or update of lead_id, comment_trigger_id, inbound_message_id, workspace_id on outbound_commands
for each row execute function enforce_outbound_command_workspace();

create or replace function resolve_root_workspace_from_meta_account()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from app_settings
  where meta_ig_account_id = new.ig_account_id;
  if v_workspace_id is null then raise exception 'META_ACCOUNT_NOT_ROUTED' using errcode = 'P0002'; end if;
  if new.workspace_id is not null and new.workspace_id <> v_workspace_id then
    raise exception 'META_ACCOUNT_WORKSPACE_MISMATCH' using errcode = '42501';
  end if;
  new.workspace_id := v_workspace_id;
  return new;
end;
$$;

create trigger instagram_users_resolve_workspace
before insert or update of workspace_id, ig_account_id on instagram_users
for each row execute function resolve_root_workspace_from_meta_account();
create trigger comment_triggers_resolve_workspace
before insert or update of workspace_id, ig_account_id on comment_triggers
for each row execute function resolve_root_workspace_from_meta_account();

create or replace function enforce_outbound_message_workspace()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  if new.lead_id is not null then
    select workspace_id into v_workspace_id from leads where id = new.lead_id;
  end if;
  if v_workspace_id is null then raise exception 'TENANT_PARENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if new.workspace_id is not null and new.workspace_id <> v_workspace_id then
    raise exception 'TENANT_OWNERSHIP_MISMATCH' using errcode = '42501';
  end if;
  new.workspace_id := v_workspace_id;
  return new;
end;
$$;

create trigger outbound_messages_enforce_workspace
before insert or update of lead_id, workspace_id on outbound_messages
for each row execute function enforce_outbound_message_workspace();

-- The provider account mapping is resolved server-side; workspace_id is never
-- trusted from an HTTP field without this database consistency check.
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
  v_workspace_id uuid;
begin
  if jsonb_typeof(p_events) <> 'array' then raise exception 'p_events deve ser array'; end if;
  for v_item in select value from jsonb_array_elements(p_events) loop
    v_workspace_id := nullif(v_item->>'workspace_id', '')::uuid;
    if v_workspace_id is null or not exists (
      select 1 from app_settings settings
      where settings.workspace_id = v_workspace_id
        and settings.meta_ig_account_id = nullif(v_item->>'ig_account_id', '')
    ) then
      raise exception 'META_ACCOUNT_WORKSPACE_MISMATCH' using errcode = '42501';
    end if;

    v_event_id := null;
    insert into webhook_events (
      workspace_id, provider_event_id, event_type, ig_account_id, conversation_key,
      occurred_at, received_at, payload_version, payload
    ) values (
      v_workspace_id, v_item->>'provider_event_id', v_item->>'event_type',
      nullif(v_item->>'ig_account_id', ''), v_item->>'conversation_key',
      (v_item->>'occurred_at')::timestamptz, (v_item->>'received_at')::timestamptz,
      (v_item->>'payload_version')::integer, v_item->'payload'
    ) on conflict (provider_event_id) do nothing returning id into v_event_id;

    if v_event_id is null then
      select id into v_event_id from webhook_events
      where provider_event_id = v_item->>'provider_event_id' and workspace_id = v_workspace_id;
      if v_event_id is null then raise exception 'WEBHOOK_EVENT_TENANT_COLLISION' using errcode = '42501'; end if;
    else
      v_inserted := v_inserted + 1;
    end if;
    insert into webhook_event_jobs (workspace_id, event_id)
    values (v_workspace_id, v_event_id) on conflict (event_id) do nothing;
  end loop;
  return v_inserted;
end;
$$;

drop function if exists claim_webhook_jobs(integer);
create function claim_webhook_jobs(p_limit integer default 10)
returns table (
  id uuid, workspace_id uuid, provider_event_id text, event_type text, ig_account_id text,
  conversation_key text, occurred_at timestamptz, received_at timestamptz,
  payload_version integer, payload jsonb, attempts integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select job.id
    from webhook_event_jobs job join webhook_events event on event.id = job.event_id
    where ((job.status in ('pending', 'failed') and job.available_at <= now())
      or (job.status = 'processing' and job.locked_at < now() - interval '5 minutes'))
      and not exists (
        select 1 from webhook_event_jobs earlier_job
        join webhook_events earlier on earlier.id = earlier_job.event_id
        where earlier.workspace_id = event.workspace_id
          and earlier.conversation_key = event.conversation_key
          and earlier_job.status in ('pending', 'failed', 'processing')
          and (earlier.occurred_at, earlier.received_at, earlier.provider_event_id)
            < (event.occurred_at, event.received_at, event.provider_event_id)
      )
    order by event.occurred_at, event.received_at, event.provider_event_id
    for update of job skip locked limit greatest(1, least(p_limit, 100))
  ), claimed as (
    update webhook_event_jobs job set status = 'processing', attempts = job.attempts + 1, locked_at = now()
    from candidates where job.id = candidates.id returning job.event_id, job.attempts
  ), marked as (
    update webhook_events event set status = 'processing', locked_at = now()
    from claimed where event.id = claimed.event_id returning event.*
  )
  select marked.id, marked.workspace_id, marked.provider_event_id, marked.event_type,
    marked.ig_account_id, marked.conversation_key, marked.occurred_at, marked.received_at,
    marked.payload_version, marked.payload, claimed.attempts
  from marked join claimed on claimed.event_id = marked.id;
end;
$$;

drop function if exists try_acquire_conversation_lock(text, uuid, integer);
drop function if exists release_conversation_lock(text, uuid);

create function try_acquire_conversation_lock(
  p_workspace_id uuid, p_conversation_key text, p_owner_id uuid, p_ttl_seconds integer default 90
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_acquired boolean := false;
begin
  if length(trim(p_conversation_key)) = 0 then raise exception 'conversation_key vazio'; end if;
  insert into webhook_conversation_locks (workspace_id, conversation_key, owner_id, locked_until, updated_at)
  values (p_workspace_id, p_conversation_key, p_owner_id,
    now() + make_interval(secs => greatest(30, least(p_ttl_seconds, 300))), now())
  on conflict (workspace_id, conversation_key) do update set
    owner_id = excluded.owner_id, locked_until = excluded.locked_until, updated_at = now()
  where webhook_conversation_locks.locked_until <= now()
    or webhook_conversation_locks.owner_id = excluded.owner_id
  returning true into v_acquired;
  return coalesce(v_acquired, false);
end;
$$;

create function release_conversation_lock(p_workspace_id uuid, p_conversation_key text, p_owner_id uuid)
returns void language sql security definer set search_path = public as $$
  delete from webhook_conversation_locks
  where workspace_id = p_workspace_id and conversation_key = p_conversation_key and owner_id = p_owner_id;
$$;

drop function if exists claim_media_capture_jobs(integer);
create function claim_media_capture_jobs(p_limit integer default 5)
returns table (
  id uuid, workspace_id uuid, lead_media_id uuid, lead_id uuid, source_url text,
  attachment_index integer, attempts integer
)
language plpgsql security definer set search_path = public
as $$
begin
  return query
  with candidates as (
    select job.id from media_capture_jobs job
    where ((job.status in ('pending', 'failed') and job.available_at <= now())
      or (job.status = 'processing' and job.locked_at < now() - interval '5 minutes'))
    order by job.created_at, job.id for update skip locked
    limit greatest(1, least(p_limit, 50))
  ), claimed as (
    update media_capture_jobs job set status = 'processing', attempts = job.attempts + 1, locked_at = now()
    from candidates where job.id = candidates.id returning job.*
  ), marked as (
    update lead_media media set capture_status = 'processing', capture_error = null
    from claimed where media.id = claimed.lead_media_id returning media.*
  )
  select claimed.id, claimed.workspace_id, marked.id, marked.lead_id, marked.source_url,
    marked.attachment_index, claimed.attempts
  from claimed join marked on marked.id = claimed.lead_media_id;
end;
$$;

create or replace function record_lead_answer_scoped(
  p_workspace_id uuid, p_lead_id uuid, p_expected_step conversation_step,
  p_question_key question_key, p_answer text, p_provider_message_id text,
  p_response_text text, p_response_kind message_kind
)
returns setof leads language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from leads where id = p_lead_id and workspace_id = p_workspace_id) then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;
  return query select * from record_lead_answer(
    p_lead_id, p_expected_step, p_question_key, p_answer, p_provider_message_id,
    p_response_text, p_response_kind
  );
end;
$$;

create or replace function record_lead_proof_scoped(
  p_workspace_id uuid, p_lead_id uuid, p_expected_step conversation_step,
  p_provider_message_id text, p_attachments jsonb, p_response_text text
)
returns setof leads language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from leads where id = p_lead_id and workspace_id = p_workspace_id) then
    raise exception 'LEAD_NOT_FOUND' using errcode = 'P0002';
  end if;
  return query select * from record_lead_proof(
    p_lead_id, p_expected_step, p_provider_message_id, p_attachments, p_response_text
  );
end;
$$;

create or replace function queue_private_reply_scoped(
  p_workspace_id uuid, p_trigger_id uuid, p_lead_id uuid, p_ig_account_id text,
  p_comment_id text, p_body text
)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from comment_triggers where id = p_trigger_id and workspace_id = p_workspace_id
  ) then raise exception 'COMMENT_TRIGGER_NOT_FOUND' using errcode = 'P0002'; end if;
  return queue_private_reply(p_trigger_id, p_lead_id, p_ig_account_id, p_comment_id, p_body);
end;
$$;

create or replace function ensure_inbound_response_outbox_scoped(
  p_workspace_id uuid, p_provider_message_id text
)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from inbound_messages where provider_message_id = p_provider_message_id
      and workspace_id = p_workspace_id
  ) then raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002'; end if;
  return ensure_inbound_response_outbox(p_provider_message_id);
end;
$$;

create or replace function prepare_inbound_response_with_outbox_scoped(
  p_workspace_id uuid, p_provider_message_id text, p_response_text text, p_response_kind message_kind
)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from inbound_messages where provider_message_id = p_provider_message_id
      and workspace_id = p_workspace_id
  ) then raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002'; end if;
  return prepare_inbound_response_with_outbox(p_provider_message_id, p_response_text, p_response_kind);
end;
$$;

create or replace function append_operation_workspace()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.workspace_id is not null then return new; end if;
  if new.resource_kind = 'webhook' then
    select workspace_id into new.workspace_id from webhook_event_jobs where id = new.resource_id;
  elsif new.resource_kind = 'outbox' then
    select workspace_id into new.workspace_id from outbound_commands where id = new.resource_id;
  elsif new.resource_kind = 'media' then
    select workspace_id into new.workspace_id from media_capture_jobs where id = new.resource_id;
  end if;
  if new.workspace_id is null then raise exception 'TENANT_PARENT_NOT_FOUND' using errcode = 'P0002'; end if;
  return new;
end;
$$;

create trigger operation_audit_inherit_workspace before insert on operation_audit_log
for each row execute function append_operation_workspace();

create or replace function replay_operational_failure_scoped(
  p_workspace_id uuid, p_kind text, p_id uuid, p_reason text, p_actor text,
  p_force_unknown_delivery boolean default false
)
returns void language plpgsql security definer set search_path = public as $$
declare v_matches boolean;
begin
  if p_kind = 'webhook' then
    select exists(select 1 from webhook_event_jobs where id = p_id and workspace_id = p_workspace_id) into v_matches;
  elsif p_kind = 'outbox' then
    select exists(select 1 from outbound_commands where id = p_id and workspace_id = p_workspace_id) into v_matches;
  elsif p_kind = 'media' then
    select exists(select 1 from media_capture_jobs where id = p_id and workspace_id = p_workspace_id) into v_matches;
  else
    v_matches := false;
  end if;
  if not v_matches then raise exception 'FAILURE_NOT_REPLAYABLE' using errcode = 'P0001'; end if;
  perform replay_operational_failure(p_kind, p_id, p_reason, p_actor, p_force_unknown_delivery);
end;
$$;

create type platform_role as enum ('super_admin', 'support', 'viewer');
create type platform_user_status as enum ('active', 'disabled');

create table platform_admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role platform_role not null,
  status platform_user_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table support_access_grants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  platform_user_id uuid not null references platform_admin_users(user_id) on delete restrict,
  reason text not null check (length(trim(reason)) between 10 and 500),
  request_id text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create index support_access_active_idx
  on support_access_grants (platform_user_id, workspace_id, expires_at desc)
  where revoked_at is null;

create trigger platform_admin_users_set_updated_at before update on platform_admin_users
for each row execute function set_updated_at();

create or replace function grant_platform_support_access(
  p_actor_user_id uuid, p_workspace_id uuid, p_reason text,
  p_expires_at timestamptz, p_request_id text default null
)
returns support_access_grants
language plpgsql security definer set search_path = public as $$
declare v_actor platform_admin_users; v_grant support_access_grants;
begin
  select * into v_actor from platform_admin_users
  where user_id = p_actor_user_id and status = 'active';
  if not found or v_actor.role not in ('super_admin', 'support') then
    raise exception 'PLATFORM_ACCESS_FORBIDDEN' using errcode = '42501';
  end if;
  if p_expires_at <= now() or p_expires_at > now() + interval '8 hours' then
    raise exception 'SUPPORT_ACCESS_EXPIRATION_INVALID' using errcode = 'P0001';
  end if;
  insert into support_access_grants (workspace_id, platform_user_id, reason, request_id, expires_at)
  values (p_workspace_id, p_actor_user_id, trim(p_reason), p_request_id, p_expires_at)
  returning * into v_grant;
  insert into audit_logs (
    workspace_id, actor_user_id, actor_type, action, resource_kind, resource_id,
    request_id, reason, metadata
  ) values (
    p_workspace_id, p_actor_user_id, 'platform_admin', 'support_access.granted',
    'support_access_grant', v_grant.id::text, p_request_id, trim(p_reason),
    jsonb_build_object('expires_at', p_expires_at)
  );
  return v_grant;
end;
$$;

create or replace function assign_bootstrap_workspace_owner(
  p_user_id uuid,
  p_workspace_id uuid default '00000000-0000-4000-8000-000000000001'::uuid
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from workspaces where id = p_workspace_id) then
    raise exception 'WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into workspace_memberships (workspace_id, user_id, role, status, accepted_at)
  values (p_workspace_id, p_user_id, 'owner', 'active', now())
  on conflict (workspace_id, user_id) do update
    set role = 'owner', status = 'active', accepted_at = coalesce(workspace_memberships.accepted_at, now());
  insert into audit_logs (
    workspace_id, actor_user_id, actor_type, action, resource_kind, resource_id
  ) values (
    p_workspace_id, p_user_id, 'migration', 'legacy_workspace.owner_assigned',
    'workspace', p_workspace_id::text
  );
end;
$$;

-- Audit tables are immutable after insertion, including through the service role.
create or replace function reject_audit_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'AUDIT_LOG_APPEND_ONLY' using errcode = '42501';
end;
$$;

create trigger audit_logs_append_only before update or delete on audit_logs
for each row execute function reject_audit_mutation();
create trigger settings_audit_append_only before update or delete on settings_audit_log
for each row execute function reject_audit_mutation();
create trigger operation_audit_append_only before update or delete on operation_audit_log
for each row execute function reject_audit_mutation();

-- Data API: authenticated users may read only their active workspace. Mutations
-- remain backend-only and are checked again by scoped repositories.
do $$
declare v_table text;
begin
  foreach v_table in array array[
    'instagram_users', 'leads', 'lead_answers', 'lead_media', 'inbound_messages',
    'comment_triggers', 'outbound_messages', 'lead_status_history'
  ] loop
    execute format('alter table %I enable row level security', v_table);
    execute format(
      'create policy tenant_member_select on %I for select to authenticated using (is_active_workspace_member(workspace_id))',
      v_table
    );
    execute format('grant select on table %I to authenticated', v_table);
  end loop;

  foreach v_table in array array[
    'webhook_events', 'webhook_event_jobs', 'webhook_conversation_locks',
    'outbound_commands', 'media_capture_jobs', 'operation_audit_log'
  ] loop
    execute format('alter table %I enable row level security', v_table);
    execute format(
      'create policy tenant_operator_select on %I for select to authenticated using (active_workspace_role(workspace_id) in (''owner'', ''admin'', ''operator''))',
      v_table
    );
    execute format('grant select on table %I to authenticated', v_table);
  end loop;
end;
$$;

create policy app_settings_admin_select on app_settings for select to authenticated
using (active_workspace_role(workspace_id) in ('owner', 'admin'));
create policy settings_audit_admin_select on settings_audit_log for select to authenticated
using (active_workspace_role(workspace_id) in ('owner', 'admin'));
create policy migration_reconciliation_platform_only on tenant_migration_reconciliation
for select to authenticated using (false);

alter table tenant_migration_reconciliation enable row level security;
alter table platform_admin_users enable row level security;
alter table support_access_grants enable row level security;

drop policy if exists lead_media_private_select on storage.objects;
create policy lead_media_private_select on storage.objects
for select to authenticated
using (
  bucket_id = 'lead-media'
  and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
  and is_active_workspace_member(((storage.foldername(name))[1])::uuid)
);

revoke all on table app_settings, settings_audit_log, tenant_migration_reconciliation,
  platform_admin_users, support_access_grants from public, anon, authenticated;
grant all on table tenant_migration_reconciliation, platform_admin_users, support_access_grants to service_role;

revoke all on function record_lead_answer_scoped(uuid, uuid, conversation_step, question_key, text, text, text, message_kind) from public, anon, authenticated;
revoke all on function record_lead_proof_scoped(uuid, uuid, conversation_step, text, jsonb, text) from public, anon, authenticated;
revoke all on function queue_private_reply_scoped(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function ensure_inbound_response_outbox_scoped(uuid, text) from public, anon, authenticated;
revoke all on function prepare_inbound_response_with_outbox_scoped(uuid, text, text, message_kind) from public, anon, authenticated;
revoke all on function replay_operational_failure_scoped(uuid, text, uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function grant_platform_support_access(uuid, uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function assign_bootstrap_workspace_owner(uuid, uuid) from public, anon, authenticated;

grant execute on function record_lead_answer_scoped(uuid, uuid, conversation_step, question_key, text, text, text, message_kind) to service_role;
grant execute on function record_lead_proof_scoped(uuid, uuid, conversation_step, text, jsonb, text) to service_role;
grant execute on function queue_private_reply_scoped(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function ensure_inbound_response_outbox_scoped(uuid, text) to service_role;
grant execute on function prepare_inbound_response_with_outbox_scoped(uuid, text, text, message_kind) to service_role;
grant execute on function replay_operational_failure_scoped(uuid, text, uuid, text, text, boolean) to service_role;
grant execute on function grant_platform_support_access(uuid, uuid, text, timestamptz, text) to service_role;
grant execute on function assign_bootstrap_workspace_owner(uuid, uuid) to service_role;
grant execute on function try_acquire_conversation_lock(uuid, text, uuid, integer) to service_role;
grant execute on function release_conversation_lock(uuid, text, uuid) to service_role;
grant execute on function claim_webhook_jobs(integer), claim_media_capture_jobs(integer) to service_role;

commit;
