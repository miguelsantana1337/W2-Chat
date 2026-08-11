begin;

create type crm_job_status as enum ('pending', 'processing', 'completed', 'failed', 'cancelled');

create table contact_timeline_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  event_type text not null,
  actor_type text not null check (actor_type in ('user', 'execution', 'system', 'import')),
  actor_id uuid,
  source_type text not null,
  source_id text,
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  occurred_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, contact_id) references contacts(workspace_id, id) on delete restrict
);

create table saved_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 100),
  expression jsonb not null check (jsonb_typeof(expression) = 'object'),
  created_by uuid not null references auth.users(id) on delete restrict,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, name)
);

create table contact_import_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  requested_by uuid not null references auth.users(id) on delete restrict,
  idempotency_key text not null,
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object'),
  dedupe_rule text not null check (dedupe_rule in ('email', 'phone', 'external_id')),
  status crm_job_status not null default 'pending',
  total_rows integer not null default 0,
  processed_rows integer not null default 0,
  valid_rows integer not null default 0,
  invalid_rows integer not null default 0,
  created_rows integer not null default 0,
  updated_rows integer not null default 0,
  report jsonb not null default '{}'::jsonb,
  last_error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, idempotency_key)
);

create table contact_import_rows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  import_job_id uuid not null,
  row_number integer not null check (row_number > 0),
  normalized_data jsonb not null check (jsonb_typeof(normalized_data) = 'object'),
  validation_errors text[] not null default '{}',
  processed_at timestamptz,
  outcome text check (outcome in ('created', 'updated', 'invalid', 'skipped')),
  contact_id uuid,
  unique (import_job_id, row_number),
  foreign key (workspace_id, import_job_id) references contact_import_jobs(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id) references contacts(workspace_id, id) on delete restrict
);

create table contact_export_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  requested_by uuid not null references auth.users(id) on delete restrict,
  idempotency_key text not null,
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  status crm_job_status not null default 'pending',
  processed_rows integer not null default 0,
  object_path text,
  expires_at timestamptz,
  last_error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, idempotency_key),
  check ((status = 'completed') = (object_path is not null and expires_at is not null))
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('crm-exports', 'crm-exports', false, 52428800, array['text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create index contacts_workspace_cursor_idx on contacts (workspace_id, last_seen_at desc, id desc);
create index contacts_workspace_name_idx on contacts (workspace_id, lower(display_name));
create index contacts_workspace_email_idx on contacts (workspace_id, email_normalized) where email_normalized is not null;
create index contacts_workspace_phone_idx on contacts (workspace_id, phone_e164) where phone_e164 is not null;
create index contact_timeline_cursor_idx on contact_timeline_events (workspace_id, contact_id, occurred_at desc, id desc);
create index saved_segments_workspace_idx on saved_segments (workspace_id, archived_at, updated_at desc);
create index contact_import_jobs_queue_idx on contact_import_jobs (status, created_at) where status in ('pending', 'processing');
create index contact_export_jobs_queue_idx on contact_export_jobs (status, created_at) where status in ('pending', 'processing');

create trigger saved_segments_set_updated_at before update on saved_segments
for each row execute function set_updated_at();
create trigger contact_timeline_immutable before update or delete on contact_timeline_events
for each row execute function reject_immutable_domain_row();

create or replace function record_contact_field_timeline()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  select key into v_key from custom_field_definitions where id = new.field_definition_id;
  insert into contact_timeline_events (
    workspace_id, contact_id, event_type, actor_type, actor_id, source_type, source_id, summary, occurred_at
  ) values (
    new.workspace_id, new.contact_id, 'field_changed',
    case when new.source_type = 'execution' then 'execution' else 'user' end,
    coalesce(new.source_actor_id, new.source_execution_id), new.source_type,
    coalesce(new.source_execution_id::text, new.source_actor_id::text),
    jsonb_build_object('fieldKey', v_key, 'valueChanged', true), new.updated_at
  );
  return new;
end;
$$;

create trigger contact_field_values_timeline after insert or update on contact_field_values
for each row execute function record_contact_field_timeline();

create or replace function record_contact_tag_timeline()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_row contact_tags; v_name text;
begin
  v_row := case when tg_op = 'DELETE' then old else new end;
  select name into v_name from tags where id = v_row.tag_id;
  insert into contact_timeline_events (
    workspace_id, contact_id, event_type, actor_type, actor_id, source_type, source_id, summary
  ) values (
    v_row.workspace_id, v_row.contact_id,
    case when tg_op = 'DELETE' then 'tag_removed' else 'tag_added' end,
    case when v_row.applied_by_type = 'execution' then 'execution' else 'user' end,
    v_row.applied_by_id, v_row.applied_by_type, v_row.applied_by_id::text,
    jsonb_build_object('tagId', v_row.tag_id, 'tagName', v_name)
  );
  return v_row;
end;
$$;

create trigger contact_tags_timeline after insert or delete on contact_tags
for each row execute function record_contact_tag_timeline();

create or replace function search_contacts(
  p_workspace_id uuid,
  p_search text default null,
  p_status contact_status default null,
  p_tag_id uuid default null,
  p_campaign_id uuid default null,
  p_field_key text default null,
  p_field_value jsonb default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_cursor_at timestamptz default null,
  p_cursor_id uuid default null,
  p_limit integer default 25
)
returns table(contact jsonb, cursor_at timestamptz, cursor_id uuid)
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'display_name', c.display_name, 'email_normalized', c.email_normalized,
    'phone_e164', c.phone_e164, 'status', c.status, 'created_source', c.created_source,
    'first_seen_at', c.first_seen_at, 'last_seen_at', c.last_seen_at,
    'identities', coalesce((select jsonb_agg(jsonb_build_object(
      'id', ci.id, 'provider', ci.provider, 'username', ci.username,
      'external_contact_id', ci.external_contact_id, 'last_interaction_at', ci.last_interaction_at
    ) order by ci.last_interaction_at desc) from contact_identities ci
      where ci.workspace_id = c.workspace_id and ci.contact_id = c.id), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'color', t.color))
      from contact_tags ct join tags t on t.id = ct.tag_id and t.workspace_id = ct.workspace_id
      where ct.workspace_id = c.workspace_id and ct.contact_id = c.id), '[]'::jsonb)
  ), c.last_seen_at, c.id
  from contacts c
  where c.workspace_id = p_workspace_id
    and (p_status is null or c.status = p_status)
    and (p_search is null or p_search = '' or c.display_name ilike '%' || p_search || '%'
      or c.email_normalized ilike '%' || p_search || '%' or c.phone_e164 ilike '%' || p_search || '%'
      or exists (select 1 from contact_identities ci where ci.workspace_id = c.workspace_id
        and ci.contact_id = c.id and (ci.username ilike '%' || p_search || '%'
          or ci.external_contact_id ilike '%' || p_search || '%')))
    and (p_tag_id is null or exists (select 1 from contact_tags ct
      where ct.workspace_id = c.workspace_id and ct.contact_id = c.id and ct.tag_id = p_tag_id))
    and (p_campaign_id is null or exists (select 1 from campaign_enrollments ce
      where ce.workspace_id = c.workspace_id and ce.contact_id = c.id and ce.campaign_id = p_campaign_id))
    and (p_field_key is null or exists (
      select 1 from contact_field_values cfv join custom_field_definitions cfd
        on cfd.id = cfv.field_definition_id and cfd.workspace_id = cfv.workspace_id
      where cfv.workspace_id = c.workspace_id and cfv.contact_id = c.id
        and cfd.key = p_field_key and (p_field_value is null or cfv.value = p_field_value)))
    and (p_from is null or c.last_seen_at >= p_from) and (p_to is null or c.last_seen_at <= p_to)
    and (p_cursor_at is null or (c.last_seen_at, c.id) < (p_cursor_at, p_cursor_id))
  order by c.last_seen_at desc, c.id desc
  limit greatest(1, least(p_limit, 100));
$$;

create or replace function claim_contact_import_jobs(p_limit integer default 5)
returns setof contact_import_jobs language sql security definer set search_path = public as $$
  with candidates as (
    select id from contact_import_jobs where status = 'pending'
    order by created_at for update skip locked limit greatest(1, least(p_limit, 20))
  )
  update contact_import_jobs job set status = 'processing', started_at = coalesce(started_at, now())
  from candidates where job.id = candidates.id returning job.*;
$$;

create or replace function claim_contact_export_jobs(p_limit integer default 5)
returns setof contact_export_jobs language sql security definer set search_path = public as $$
  with candidates as (
    select id from contact_export_jobs where status = 'pending'
    order by created_at for update skip locked limit greatest(1, least(p_limit, 20))
  )
  update contact_export_jobs job set status = 'processing', started_at = coalesce(started_at, now())
  from candidates where job.id = candidates.id returning job.*;
$$;

alter table contact_timeline_events enable row level security;
alter table saved_segments enable row level security;
alter table contact_import_jobs enable row level security;
alter table contact_import_rows enable row level security;
alter table contact_export_jobs enable row level security;
create policy contact_timeline_member_select on contact_timeline_events for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy saved_segments_member_select on saved_segments for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy contact_import_jobs_member_select on contact_import_jobs for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy contact_export_jobs_member_select on contact_export_jobs for select to authenticated
using (is_active_workspace_member(workspace_id));
grant select on contact_timeline_events, saved_segments, contact_import_jobs, contact_export_jobs to authenticated;
revoke all on contact_import_rows from public, anon, authenticated;
grant all on contact_timeline_events, saved_segments, contact_import_jobs, contact_import_rows, contact_export_jobs to service_role;
revoke all on function search_contacts(uuid, text, contact_status, uuid, uuid, text, jsonb, timestamptz, timestamptz, timestamptz, uuid, integer) from public, anon, authenticated;
revoke all on function claim_contact_import_jobs(integer) from public, anon, authenticated;
revoke all on function claim_contact_export_jobs(integer) from public, anon, authenticated;
grant execute on function search_contacts(uuid, text, contact_status, uuid, uuid, text, jsonb, timestamptz, timestamptz, timestamptz, uuid, integer) to service_role;
grant execute on function claim_contact_import_jobs(integer) to service_role;
grant execute on function claim_contact_export_jobs(integer) to service_role;

commit;
