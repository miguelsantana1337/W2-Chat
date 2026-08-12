begin;

create type contact_status as enum ('active', 'opted_out', 'blocked', 'anonymized');
create type custom_field_type as enum (
  'text', 'number', 'boolean', 'date', 'datetime', 'phone', 'email', 'url'
);
create type flow_status as enum ('draft', 'published', 'archived');
create type campaign_status as enum ('draft', 'active', 'paused', 'completed', 'archived');
create type campaign_enrollment_status as enum ('active', 'completed', 'cancelled');
create type communication_status as enum ('unknown', 'granted', 'opted_out', 'blocked');

alter table channel_accounts
  add constraint channel_accounts_workspace_id_id_key unique (workspace_id, id);
alter table instagram_users
  add constraint instagram_users_workspace_id_id_key unique (workspace_id, id);
alter table leads
  add constraint leads_workspace_id_id_key unique (workspace_id, id);
alter table webhook_events
  add constraint webhook_events_workspace_id_id_key unique (workspace_id, id);
alter table outbound_commands
  add constraint outbound_commands_workspace_id_id_key unique (workspace_id, id);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  display_name text,
  display_name_source text not null default 'provider'
    check (display_name_source in ('provider', 'flow', 'manual', 'migration')),
  email_normalized text,
  phone_e164 text,
  status contact_status not null default 'active',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_source text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (email_normalized is null or email_normalized = lower(trim(email_normalized))),
  check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$')
);

create table contact_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  channel_account_id uuid not null,
  provider channel_provider not null default 'instagram',
  external_contact_id text not null,
  username text,
  profile_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(profile_snapshot) = 'object'),
  last_interaction_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (channel_account_id, external_contact_id),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, channel_account_id)
    references channel_accounts(workspace_id, id) on delete restrict
);

create table custom_field_definitions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  label text not null check (length(trim(label)) between 1 and 80),
  type custom_field_type not null,
  validation jsonb not null default '{}'::jsonb
    check (jsonb_typeof(validation) = 'object'),
  is_sensitive boolean not null default false,
  is_archived boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, key)
);

create table contact_field_values (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  field_definition_id uuid not null,
  value jsonb not null,
  source_type text not null check (source_type in ('manual', 'execution', 'migration', 'import')),
  source_actor_id uuid references auth.users(id) on delete set null,
  source_execution_id uuid,
  source_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (contact_id, field_definition_id),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, field_definition_id)
    references custom_field_definitions(workspace_id, id) on delete restrict
);

create table tags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 60),
  color text not null default '#315c49' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create unique index tags_workspace_name_ci_key on tags (workspace_id, lower(name));

create table contact_tags (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  tag_id uuid not null,
  applied_by_type text not null check (applied_by_type in ('user', 'execution', 'migration', 'import')),
  applied_by_id uuid,
  applied_at timestamptz not null default now(),
  primary key (contact_id, tag_id),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, tag_id)
    references tags(workspace_id, id) on delete restrict
);

create table flows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  system_key text,
  name text not null check (length(trim(name)) between 1 and 100),
  description text,
  status flow_status not null default 'draft',
  published_version_id uuid,
  draft_graph jsonb not null default '{"schemaVersion":1,"nodes":[],"edges":[]}'::jsonb
    check (jsonb_typeof(draft_graph) = 'object'),
  draft_revision bigint not null default 1 check (draft_revision > 0),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, system_key)
);

create table flow_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  flow_id uuid not null,
  version_number integer not null check (version_number > 0),
  schema_version integer not null default 1 check (schema_version > 0),
  graph jsonb not null check (jsonb_typeof(graph) = 'object'),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default now(),
  source_version_id uuid,
  unique (workspace_id, id),
  unique (flow_id, version_number),
  unique (flow_id, content_hash),
  foreign key (workspace_id, flow_id)
    references flows(workspace_id, id) on delete restrict,
  foreign key (workspace_id, source_version_id)
    references flow_versions(workspace_id, id) on delete restrict
);

alter table flows add constraint flows_published_version_workspace_fk
  foreign key (workspace_id, published_version_id)
  references flow_versions(workspace_id, id) on delete restrict
  deferrable initially deferred;

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  system_key text,
  name text not null check (length(trim(name)) between 1 and 100),
  status campaign_status not null default 'draft',
  starts_at timestamptz,
  ends_at timestamptz,
  reentry_policy jsonb not null default '{"mode":"once"}'::jsonb
    check (jsonb_typeof(reentry_policy) = 'object'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, system_key),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (reentry_policy->>'mode' in ('once', 'every_event', 'after_duration')),
  check (
    reentry_policy->>'mode' <> 'after_duration'
    or ((reentry_policy->>'durationSeconds')::integer between 60 and 31536000)
  )
);

create table triggers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  system_key text,
  campaign_id uuid,
  flow_id uuid not null,
  channel_account_id uuid,
  type text not null,
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  priority integer not null default 100,
  is_active boolean not null default false,
  published_flow_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, system_key),
  foreign key (workspace_id, campaign_id)
    references campaigns(workspace_id, id) on delete restrict,
  foreign key (workspace_id, flow_id)
    references flows(workspace_id, id) on delete restrict,
  foreign key (workspace_id, published_flow_version_id)
    references flow_versions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, channel_account_id)
    references channel_accounts(workspace_id, id) on delete restrict
);

create table campaign_enrollments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  campaign_id uuid not null,
  contact_id uuid not null,
  entry_key text not null,
  source_event_id uuid,
  status campaign_enrollment_status not null default 'active',
  enrolled_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (campaign_id, contact_id, entry_key),
  foreign key (workspace_id, campaign_id)
    references campaigns(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, source_event_id)
    references webhook_events(workspace_id, id) on delete restrict
);

create table contact_communication_preferences (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  provider channel_provider not null default 'instagram',
  purpose text not null default 'automation',
  status communication_status not null default 'unknown',
  source text not null,
  reason text,
  evidence_ref text,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (contact_id, provider, purpose),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict
);

create table contact_communication_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  provider channel_provider not null,
  purpose text not null,
  previous_status communication_status,
  new_status communication_status not null,
  source text not null,
  reason text,
  evidence_fingerprint text,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict
);

create table legacy_contact_migration_map (
  legacy_instagram_user_id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  contact_identity_id uuid not null,
  migrated_at timestamptz not null default now(),
  unique (contact_id),
  unique (contact_identity_id),
  foreign key (workspace_id, legacy_instagram_user_id)
    references instagram_users(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_identity_id)
    references contact_identities(workspace_id, id) on delete restrict
);

create table legacy_lead_domain_map (
  legacy_lead_id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  flow_id uuid not null,
  flow_version_id uuid not null,
  campaign_id uuid not null,
  enrollment_id uuid not null,
  migrated_at timestamptz not null default now(),
  unique (enrollment_id),
  foreign key (workspace_id, legacy_lead_id)
    references leads(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, flow_id)
    references flows(workspace_id, id) on delete restrict,
  foreign key (workspace_id, flow_version_id)
    references flow_versions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, campaign_id)
    references campaigns(workspace_id, id) on delete restrict,
  foreign key (workspace_id, enrollment_id)
    references campaign_enrollments(workspace_id, id) on delete restrict
);

create table domain_migration_reconciliation (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  migration_key text not null,
  legacy_identity_count bigint not null,
  mapped_identity_count bigint not null,
  legacy_lead_count bigint not null,
  mapped_enrollment_count bigint not null,
  expected_field_value_count bigint not null,
  migrated_field_value_count bigint not null,
  verified_at timestamptz not null default now(),
  unique (workspace_id, id)
);

alter table outbound_commands add column contact_id uuid;
alter table outbound_commands add constraint outbound_commands_contact_workspace_fk
  foreign key (workspace_id, contact_id)
  references contacts(workspace_id, id) on delete restrict;
create index outbound_commands_contact_idx on outbound_commands (workspace_id, contact_id, created_at desc);

create index contacts_workspace_activity_idx on contacts (workspace_id, last_seen_at desc, id);
create index contact_identities_contact_idx on contact_identities (workspace_id, contact_id);
create index custom_fields_workspace_active_idx
  on custom_field_definitions (workspace_id, is_archived, key);
create index tags_workspace_active_idx on tags (workspace_id, archived_at, name);
create index flows_workspace_status_idx on flows (workspace_id, status, updated_at desc);
create index campaigns_workspace_status_idx on campaigns (workspace_id, status, updated_at desc);
create index triggers_channel_active_idx on triggers (channel_account_id, type, is_active, priority);
create index enrollments_contact_idx on campaign_enrollments (workspace_id, contact_id, enrolled_at desc);
create index communication_events_contact_idx
  on contact_communication_events (workspace_id, contact_id, created_at desc);

create trigger contacts_set_updated_at before update on contacts
for each row execute function set_updated_at();
create trigger contact_identities_set_updated_at before update on contact_identities
for each row execute function set_updated_at();
create trigger custom_field_definitions_set_updated_at before update on custom_field_definitions
for each row execute function set_updated_at();
create trigger contact_field_values_set_updated_at before update on contact_field_values
for each row execute function set_updated_at();
create trigger tags_set_updated_at before update on tags
for each row execute function set_updated_at();
create trigger flows_set_updated_at before update on flows
for each row execute function set_updated_at();
create trigger campaigns_set_updated_at before update on campaigns
for each row execute function set_updated_at();
create trigger triggers_set_updated_at before update on triggers
for each row execute function set_updated_at();
create trigger campaign_enrollments_set_updated_at before update on campaign_enrollments
for each row execute function set_updated_at();
create trigger contact_communication_preferences_set_updated_at
before update on contact_communication_preferences
for each row execute function set_updated_at();

create or replace function reject_immutable_domain_row()
returns trigger language plpgsql as $$
begin
  raise exception 'IMMUTABLE_DOMAIN_ROW' using errcode = '42501';
end;
$$;

create trigger flow_versions_immutable before update or delete on flow_versions
for each row execute function reject_immutable_domain_row();
create trigger contact_communication_events_append_only
before update or delete on contact_communication_events
for each row execute function reject_immutable_domain_row();
create trigger legacy_contact_map_append_only before update or delete on legacy_contact_migration_map
for each row execute function reject_immutable_domain_row();
create trigger legacy_lead_map_append_only before update or delete on legacy_lead_domain_map
for each row execute function reject_immutable_domain_row();
create trigger domain_reconciliation_append_only
before update or delete on domain_migration_reconciliation
for each row execute function reject_immutable_domain_row();

create or replace function validate_custom_field_value(
  p_type custom_field_type,
  p_value jsonb,
  p_validation jsonb default '{}'::jsonb
)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  v_text text;
  v_number numeric;
  v_date date;
  v_datetime timestamptz;
begin
  if p_value is null or p_value = 'null'::jsonb then return false; end if;
  if p_type = 'number' then
    if jsonb_typeof(p_value) <> 'number' then return false; end if;
    v_number := (p_value #>> '{}')::numeric;
    return (p_validation->>'min' is null or v_number >= (p_validation->>'min')::numeric)
      and (p_validation->>'max' is null or v_number <= (p_validation->>'max')::numeric);
  end if;
  if p_type = 'boolean' then return jsonb_typeof(p_value) = 'boolean'; end if;
  if jsonb_typeof(p_value) <> 'string' then return false; end if;
  v_text := p_value #>> '{}';
  if p_type = 'text' then
    return (p_validation->>'minLength' is null or length(v_text) >= (p_validation->>'minLength')::integer)
      and (p_validation->>'maxLength' is null or length(v_text) <= (p_validation->>'maxLength')::integer);
  elsif p_type = 'date' then
    if v_text !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    v_date := v_text::date;
    return true;
  elsif p_type = 'datetime' then
    v_datetime := v_text::timestamptz;
    return true;
  elsif p_type = 'phone' then
    return v_text ~ '^\+[1-9][0-9]{7,14}$'
      or (coalesce((p_validation->>'allowLegacy')::boolean, false) and length(trim(v_text)) > 0);
  elsif p_type = 'email' then
    return v_text ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$';
  elsif p_type = 'url' then
    return v_text ~* '^https?://[^[:space:]]+$';
  end if;
  return false;
exception when others then
  return false;
end;
$$;

create or replace function enforce_contact_field_value_type()
returns trigger language plpgsql set search_path = public as $$
declare v_definition custom_field_definitions;
begin
  select * into v_definition from custom_field_definitions
  where id = new.field_definition_id and workspace_id = new.workspace_id;
  if not found then raise exception 'FIELD_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_definition.is_archived then raise exception 'FIELD_DEFINITION_ARCHIVED' using errcode = 'P0001'; end if;
  if not validate_custom_field_value(v_definition.type, new.value, v_definition.validation) then
    raise exception 'CUSTOM_FIELD_VALUE_INVALID' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger contact_field_values_validate before insert or update on contact_field_values
for each row execute function enforce_contact_field_value_type();

create or replace function enforce_active_tag_assignment()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (
    select 1 from tags
    where id = new.tag_id and workspace_id = new.workspace_id and archived_at is null
  ) then
    raise exception 'TAG_NOT_FOUND_OR_ARCHIVED' using errcode = 'P0002';
  end if;
  return new;
end;
$$;
create trigger contact_tags_validate before insert or update on contact_tags
for each row execute function enforce_active_tag_assignment();

create or replace function enforce_active_trigger_version()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.is_active and new.published_flow_version_id is null then
    raise exception 'ACTIVE_TRIGGER_REQUIRES_VERSION' using errcode = '23514';
  end if;
  if new.published_flow_version_id is not null and not exists (
    select 1 from flow_versions version
    where version.id = new.published_flow_version_id
      and version.workspace_id = new.workspace_id and version.flow_id = new.flow_id
  ) then raise exception 'TRIGGER_VERSION_FLOW_MISMATCH' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger triggers_validate_version before insert or update on triggers
for each row execute function enforce_active_trigger_version();

create or replace function enforce_campaign_status_transition()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = old.status then return new; end if;
  if (old.status = 'draft' and new.status in ('active', 'archived'))
    or (old.status = 'active' and new.status in ('paused', 'completed', 'archived'))
    or (old.status = 'paused' and new.status in ('active', 'completed', 'archived'))
    or (old.status = 'completed' and new.status = 'archived') then
    return new;
  end if;
  raise exception 'CAMPAIGN_STATUS_TRANSITION_INVALID:%->%', old.status, new.status
    using errcode = '23514';
end;
$$;
create trigger campaigns_validate_status before update of status on campaigns
for each row execute function enforce_campaign_status_transition();

create or replace function enforce_campaign_enrollment_lifecycle()
returns trigger language plpgsql set search_path = public as $$
declare v_campaign campaigns;
begin
  select * into v_campaign from campaigns
  where id = new.campaign_id and workspace_id = new.workspace_id;
  if not found then raise exception 'CAMPAIGN_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_campaign.status <> 'active' then
    raise exception 'CAMPAIGN_NOT_ACCEPTING_ENTRIES' using errcode = 'P0001';
  end if;
  if v_campaign.starts_at is not null and v_campaign.starts_at > now() then
    raise exception 'CAMPAIGN_NOT_STARTED' using errcode = 'P0001';
  end if;
  if v_campaign.ends_at is not null and v_campaign.ends_at <= now() then
    raise exception 'CAMPAIGN_ENDED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger campaign_enrollments_validate before insert on campaign_enrollments
for each row execute function enforce_campaign_enrollment_lifecycle();

create or replace function resolve_contact_identity(
  p_workspace_id uuid,
  p_external_account_id text,
  p_external_contact_id text,
  p_username text default null,
  p_profile_snapshot jsonb default '{}'::jsonb,
  p_created_source text default 'inbound'
)
returns contacts language plpgsql security definer set search_path = public as $$
declare
  v_channel channel_accounts;
  v_identity contact_identities;
  v_contact contacts;
  v_snapshot jsonb;
begin
  if p_external_contact_id is null or length(trim(p_external_contact_id)) = 0 then
    raise exception 'EXTERNAL_CONTACT_ID_REQUIRED' using errcode = '22023';
  end if;
  select * into v_channel from channel_accounts
  where workspace_id = p_workspace_id and provider = 'instagram'
    and external_account_id = p_external_account_id;
  if not found then raise exception 'CHANNEL_ACCOUNT_NOT_FOUND' using errcode = 'P0002'; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_workspace_id::text || ':' || v_channel.id::text || ':' || p_external_contact_id, 0
  ));
  select * into v_identity from contact_identities
  where channel_account_id = v_channel.id and external_contact_id = p_external_contact_id
  for update;
  v_snapshot := coalesce(p_profile_snapshot, '{}'::jsonb)
    - 'access_token' - 'accessToken' - 'token' - 'email' - 'phone';
  if pg_column_size(v_snapshot) > 8192 then v_snapshot := '{}'::jsonb; end if;

  if found then
    update contact_identities set
      username = coalesce(nullif(trim(p_username), ''), username),
      profile_snapshot = profile_snapshot || v_snapshot,
      last_interaction_at = now()
    where id = v_identity.id;
    update contacts set last_seen_at = now() where id = v_identity.contact_id
    returning * into v_contact;
    return v_contact;
  end if;

  insert into contacts (workspace_id, created_source)
  values (p_workspace_id, left(coalesce(nullif(p_created_source, ''), 'inbound'), 80))
  returning * into v_contact;
  insert into contact_identities (
    workspace_id, contact_id, channel_account_id, external_contact_id,
    username, profile_snapshot
  ) values (
    p_workspace_id, v_contact.id, v_channel.id, p_external_contact_id,
    nullif(trim(p_username), ''), v_snapshot
  );
  return v_contact;
end;
$$;

create or replace function set_contact_communication_status(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_status communication_status,
  p_source text,
  p_reason text default null,
  p_actor_user_id uuid default null,
  p_evidence_ref text default null,
  p_provider channel_provider default 'instagram',
  p_purpose text default 'automation'
)
returns contact_communication_preferences
language plpgsql security definer set search_path = public as $$
declare
  v_current contact_communication_preferences;
  v_result contact_communication_preferences;
begin
  if not exists (select 1 from contacts where id = p_contact_id and workspace_id = p_workspace_id) then
    raise exception 'CONTACT_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_current from contact_communication_preferences
  where contact_id = p_contact_id and provider = p_provider and purpose = p_purpose
  for update;
  if coalesce(v_current.status, 'unknown') in ('opted_out', 'blocked') and p_status = 'granted' then
    if p_actor_user_id is null or p_source in ('inbound', 'import')
      or p_reason is null or length(trim(p_reason)) < 10 then
      raise exception 'COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY'
        using errcode = '42501';
    end if;
  end if;

  insert into contact_communication_preferences (
    workspace_id, contact_id, provider, purpose, status, source, reason,
    evidence_ref, changed_by, changed_at
  ) values (
    p_workspace_id, p_contact_id, p_provider, p_purpose, p_status,
    left(p_source, 80), p_reason, p_evidence_ref, p_actor_user_id, now()
  ) on conflict (contact_id, provider, purpose) do update set
    status = excluded.status,
    source = excluded.source,
    reason = excluded.reason,
    evidence_ref = excluded.evidence_ref,
    changed_by = excluded.changed_by,
    changed_at = now()
  returning * into v_result;

  update contacts set status = case
    when p_status = 'blocked' then 'blocked'::contact_status
    when p_status = 'opted_out' then 'opted_out'::contact_status
    when p_status = 'granted' and status in ('blocked', 'opted_out') then 'active'::contact_status
    else status end
  where id = p_contact_id and workspace_id = p_workspace_id;

  insert into contact_communication_events (
    workspace_id, contact_id, provider, purpose, previous_status, new_status,
    source, reason, evidence_fingerprint, actor_user_id
  ) values (
    p_workspace_id, p_contact_id, p_provider, p_purpose, v_current.status,
    p_status, left(p_source, 80), p_reason,
    case when p_evidence_ref is null then null
      else encode(extensions.digest(p_evidence_ref, 'sha256'), 'hex') end,
    p_actor_user_id
  );
  return v_result;
end;
$$;

create or replace function contact_communication_decision(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_provider channel_provider default 'instagram',
  p_purpose text default 'automation'
)
returns table (allowed boolean, decision_code text)
language sql stable security definer set search_path = public as $$
  select
    case when contact.status in ('blocked', 'opted_out', 'anonymized') then false
      when preference.status in ('blocked', 'opted_out') then false else true end,
    case when contact.status = 'blocked' or preference.status = 'blocked' then 'contact_blocked'
      when contact.status = 'opted_out' or preference.status = 'opted_out' then 'contact_opted_out'
      when contact.status = 'anonymized' then 'contact_anonymized'
      else 'allowed' end
  from contacts contact
  left join contact_communication_preferences preference
    on preference.contact_id = contact.id and preference.provider = p_provider
      and preference.purpose = p_purpose
  where contact.id = p_contact_id and contact.workspace_id = p_workspace_id;
$$;

create or replace function assert_contact_can_receive(
  p_workspace_id uuid,
  p_contact_id uuid
)
returns void language plpgsql security definer set search_path = public as $$
declare v_allowed boolean; v_code text;
begin
  if p_contact_id is null then return; end if;
  select allowed, decision_code into v_allowed, v_code
  from contact_communication_decision(p_workspace_id, p_contact_id);
  if not found then raise exception 'CONTACT_NOT_FOUND' using errcode = 'P0002'; end if;
  if not v_allowed then raise exception 'COMMUNICATION_BLOCKED:%', v_code using errcode = '42501'; end if;
end;
$$;

create or replace function create_flow_draft(
  p_workspace_id uuid,
  p_name text,
  p_description text,
  p_graph jsonb,
  p_actor_user_id uuid
)
returns flows language plpgsql security definer set search_path = public as $$
declare v_flow flows;
begin
  if jsonb_typeof(p_graph) <> 'object' then
    raise exception 'FLOW_GRAPH_INVALID' using errcode = '22023';
  end if;
  insert into flows (
    workspace_id, name, description, draft_graph, created_by, updated_by
  ) values (
    p_workspace_id, trim(p_name), nullif(trim(p_description), ''), p_graph,
    p_actor_user_id, p_actor_user_id
  ) returning * into v_flow;
  return v_flow;
end;
$$;

create or replace function update_flow_draft(
  p_workspace_id uuid,
  p_flow_id uuid,
  p_expected_revision bigint,
  p_graph jsonb,
  p_actor_user_id uuid
)
returns flows language plpgsql security definer set search_path = public as $$
declare v_flow flows;
begin
  if jsonb_typeof(p_graph) <> 'object' then
    raise exception 'FLOW_GRAPH_INVALID' using errcode = '22023';
  end if;
  update flows set
    draft_graph = p_graph,
    draft_revision = draft_revision + 1,
    updated_by = p_actor_user_id
  where id = p_flow_id and workspace_id = p_workspace_id
    and status <> 'archived' and draft_revision = p_expected_revision
  returning * into v_flow;
  if not found then
    if not exists (select 1 from flows where id = p_flow_id and workspace_id = p_workspace_id) then
      raise exception 'FLOW_NOT_FOUND' using errcode = 'P0002';
    end if;
    raise exception 'FLOW_REVISION_CONFLICT' using errcode = '40001';
  end if;
  return v_flow;
end;
$$;

create or replace function publish_flow_draft(
  p_workspace_id uuid,
  p_flow_id uuid,
  p_expected_revision bigint,
  p_actor_user_id uuid
)
returns flow_versions language plpgsql security definer set search_path = public as $$
declare
  v_flow flows;
  v_version flow_versions;
  v_number integer;
  v_hash text;
begin
  select * into v_flow from flows
  where id = p_flow_id and workspace_id = p_workspace_id for update;
  if not found then raise exception 'FLOW_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_flow.draft_revision <> p_expected_revision then
    raise exception 'FLOW_REVISION_CONFLICT' using errcode = '40001';
  end if;
  if jsonb_typeof(v_flow.draft_graph->'nodes') <> 'array'
    or jsonb_typeof(v_flow.draft_graph->'edges') <> 'array' then
    raise exception 'FLOW_GRAPH_INVALID' using errcode = '22023';
  end if;
  select coalesce(max(version_number), 0) + 1 into v_number
  from flow_versions where flow_id = p_flow_id;
  v_hash := encode(extensions.digest(v_flow.draft_graph::text, 'sha256'), 'hex');
  insert into flow_versions (
    workspace_id, flow_id, version_number, schema_version, graph,
    content_hash, published_by
  ) values (
    p_workspace_id, p_flow_id, v_number,
    coalesce((v_flow.draft_graph->>'schemaVersion')::integer, 1),
    v_flow.draft_graph, v_hash, p_actor_user_id
  ) returning * into v_version;
  update flows set status = 'published', published_version_id = v_version.id,
    updated_by = p_actor_user_id
  where id = p_flow_id;
  return v_version;
exception when unique_violation then
  raise exception 'FLOW_IDENTICAL_VERSION_EXISTS' using errcode = '23505';
end;
$$;

create or replace function enroll_contact_in_campaign(
  p_workspace_id uuid,
  p_campaign_id uuid,
  p_contact_id uuid,
  p_source_event_id uuid default null
)
returns campaign_enrollments
language plpgsql security definer set search_path = public as $$
declare v_campaign campaigns; v_entry_key text; v_enrollment campaign_enrollments;
begin
  select * into v_campaign from campaigns
  where id = p_campaign_id and workspace_id = p_workspace_id for update;
  if not found then raise exception 'CAMPAIGN_NOT_FOUND' using errcode = 'P0002'; end if;
  v_entry_key := case v_campaign.reentry_policy->>'mode'
    when 'once' then 'once'
    when 'every_event' then 'event:' || coalesce(p_source_event_id::text, gen_random_uuid()::text)
    when 'after_duration' then 'window:' || floor(
      extract(epoch from now())
      / greatest(60, (v_campaign.reentry_policy->>'durationSeconds')::integer)
    )::bigint::text
    else 'once' end;
  insert into campaign_enrollments (
    workspace_id, campaign_id, contact_id, entry_key, source_event_id
  ) values (
    p_workspace_id, p_campaign_id, p_contact_id, v_entry_key, p_source_event_id
  ) on conflict (campaign_id, contact_id, entry_key) do update
    set updated_at = campaign_enrollments.updated_at
  returning * into v_enrollment;
  return v_enrollment;
end;
$$;

create or replace function queue_private_reply_scoped(
  p_workspace_id uuid,
  p_trigger_id uuid,
  p_lead_id uuid,
  p_contact_id uuid,
  p_ig_account_id text,
  p_comment_id text,
  p_body text
)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_command_id uuid;
begin
  if not exists (
    select 1 from comment_triggers where id = p_trigger_id and workspace_id = p_workspace_id
      and comment_id = p_comment_id and ig_account_id = p_ig_account_id
  ) then raise exception 'COMMENT_TRIGGER_NOT_FOUND' using errcode = 'P0002'; end if;
  perform assert_contact_can_receive(p_workspace_id, p_contact_id);
  insert into outbound_commands (
    workspace_id, logical_message_key, command_type, lead_id, contact_id,
    comment_trigger_id, ig_account_id, comment_id, kind, body
  ) values (
    p_workspace_id, 'private_reply:' || p_comment_id, 'private_reply', p_lead_id,
    p_contact_id, p_trigger_id, p_ig_account_id, p_comment_id, 'private_reply', p_body
  ) on conflict (logical_message_key) do update set body = outbound_commands.body
  returning id into v_command_id;
  return v_command_id;
end;
$$;

create or replace function ensure_inbound_response_outbox(p_provider_message_id text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_message inbound_messages;
  v_account_id text;
  v_contact_id uuid;
  v_command_id uuid;
begin
  select * into v_message from inbound_messages
  where provider_message_id = p_provider_message_id for update;
  if not found then raise exception 'INBOUND_MESSAGE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_message.responded_at is not null or not v_message.response_ready then return null; end if;
  if v_message.response_text is null or v_message.response_kind is null then
    raise exception 'INBOUND_RESPONSE_NOT_PREPARED' using errcode = 'P0001';
  end if;
  select instagram_users.ig_account_id, legacy_contact_migration_map.contact_id
  into v_account_id, v_contact_id
  from leads
  join instagram_users on instagram_users.id = leads.instagram_user_id
  left join legacy_contact_migration_map
    on legacy_contact_migration_map.legacy_instagram_user_id = instagram_users.id
  where leads.id = v_message.lead_id;
  perform assert_contact_can_receive(v_message.workspace_id, v_contact_id);
  insert into outbound_commands (
    workspace_id, logical_message_key, command_type, lead_id, contact_id,
    inbound_message_id, ig_account_id, recipient_id, kind, body
  ) values (
    v_message.workspace_id, 'inbound_response:' || p_provider_message_id, 'text',
    v_message.lead_id, v_contact_id, v_message.id, v_account_id,
    v_message.sender_igsid, v_message.response_kind, v_message.response_text
  ) on conflict (logical_message_key) do update set body = outbound_commands.body
  returning id into v_command_id;
  return v_command_id;
end;
$$;

create or replace function build_legacy_giveaway_graph(p_workspace_id uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare v_settings app_settings;
begin
  select * into v_settings from app_settings where workspace_id = p_workspace_id;
  return jsonb_build_object(
    'schemaVersion', 1,
    'templateKey', 'legacy_giveaway_v1',
    'nodes', jsonb_build_array(
      jsonb_build_object('id','start','type','start','version',1),
      jsonb_build_object('id','welcome','type','message','version',1,'config',
        jsonb_build_object('text',coalesce(v_settings.welcome_message,'Olá! Responda com seu nome completo.'))),
      jsonb_build_object('id','name','type','question','version',1,'config',
        jsonb_build_object('fieldKey','name','valueType','text','prompt','Qual é o seu nome completo?')),
      jsonb_build_object('id','whatsapp','type','question','version',1,'config',
        jsonb_build_object('fieldKey','phone','valueType','phone','prompt',coalesce(v_settings.ask_whatsapp_message,'Qual é o seu WhatsApp?'))),
      jsonb_build_object('id','city','type','question','version',1,'config',
        jsonb_build_object('fieldKey','city','valueType','text','prompt',coalesce(v_settings.ask_city_message,'Em qual cidade você mora?'))),
      jsonb_build_object('id','neighborhood','type','question','version',1,'config',
        jsonb_build_object('fieldKey','neighborhood','valueType','text','prompt',coalesce(v_settings.ask_neighborhood_message,'Qual é o seu bairro?'))),
      jsonb_build_object('id','gift_recipient','type','question','version',1,'config',
        jsonb_build_object('fieldKey','gift_recipient','valueType','text','prompt',coalesce(v_settings.ask_gift_recipient_message,'Quem você quer presentear?'))),
      jsonb_build_object('id','instructions','type','message','version',1,'config',
        jsonb_build_object('text',coalesce(v_settings.final_instructions,'Siga os perfis e envie o print.'))),
      jsonb_build_object('id','proof','type','question','version',1,'config',
        jsonb_build_object('fieldKey','proof','valueType','image','prompt',coalesce(v_settings.proof_reminder_message,'Envie uma imagem.'))),
      jsonb_build_object('id','confirmation','type','message','version',1,'config',
        jsonb_build_object('text',coalesce(v_settings.proof_received_message,'Print recebido!'))),
      jsonb_build_object('id','end','type','end','version',1)
    ),
    'edges', jsonb_build_array(
      jsonb_build_object('from','start','to','welcome'),
      jsonb_build_object('from','welcome','to','name'),
      jsonb_build_object('from','name','to','whatsapp'),
      jsonb_build_object('from','whatsapp','to','city'),
      jsonb_build_object('from','city','to','neighborhood'),
      jsonb_build_object('from','neighborhood','to','gift_recipient'),
      jsonb_build_object('from','gift_recipient','to','instructions'),
      jsonb_build_object('from','instructions','to','proof'),
      jsonb_build_object('from','proof','to','confirmation'),
      jsonb_build_object('from','confirmation','to','end')
    )
  );
end;
$$;

create or replace function provision_workspace_generic_defaults(p_workspace_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from workspaces where id = p_workspace_id) then
    raise exception 'WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into custom_field_definitions (
    workspace_id, key, label, type, validation, is_sensitive
  ) values
    (p_workspace_id,'name','Nome completo','text','{}',false),
    (p_workspace_id,'phone','WhatsApp','phone','{"allowLegacy":true}',true),
    (p_workspace_id,'city','Cidade','text','{}',false),
    (p_workspace_id,'neighborhood','Bairro','text','{}',false),
    (p_workspace_id,'gift_recipient','Presenteado','text','{}',false)
  on conflict (workspace_id, key) do nothing;

  insert into flows (
    workspace_id, system_key, name, description, status, draft_graph, draft_revision
  ) values (
    p_workspace_id, 'legacy_giveaway', 'Sorteio — fluxo migrado',
    'Representação V1 imutável da automação original.', 'draft',
    build_legacy_giveaway_graph(p_workspace_id), 1
  ) on conflict (workspace_id, system_key) do nothing;

  insert into flow_versions (
    workspace_id, flow_id, version_number, schema_version, graph, content_hash
  )
  select flow.workspace_id, flow.id, 1, 1, flow.draft_graph,
    encode(extensions.digest(flow.draft_graph::text, 'sha256'), 'hex')
  from flows flow
  where flow.workspace_id = p_workspace_id and flow.system_key = 'legacy_giveaway'
  on conflict (flow_id, version_number) do nothing;

  update flows flow set status = 'published', published_version_id = version.id
  from flow_versions version
  where flow.workspace_id = p_workspace_id and flow.system_key = 'legacy_giveaway'
    and version.flow_id = flow.id and version.version_number = 1
    and flow.published_version_id is null;

  insert into campaigns (
    workspace_id, system_key, name, status, reentry_policy
  ) values (
    p_workspace_id, 'legacy_giveaway', 'Sorteio — campanha migrada',
    'draft', '{"mode":"once"}'
  ) on conflict (workspace_id, system_key) do nothing;
end;
$$;

create or replace function provision_workspace_generic_defaults_trigger()
returns trigger language plpgsql set search_path = public as $$
begin
  perform provision_workspace_generic_defaults(new.id);
  return new;
end;
$$;
create trigger workspaces_provision_generic_domain
after insert on workspaces for each row execute function provision_workspace_generic_defaults_trigger();

create or replace function sync_legacy_trigger_from_channel()
returns trigger language plpgsql set search_path = public as $$
declare v_flow flows; v_campaign campaigns;
begin
  perform provision_workspace_generic_defaults(new.workspace_id);
  select * into v_flow from flows
  where workspace_id = new.workspace_id and system_key = 'legacy_giveaway';
  select * into v_campaign from campaigns
  where workspace_id = new.workspace_id and system_key = 'legacy_giveaway';
  if new.connection_status not in ('disconnected', 'revoked') then
    update campaigns set status = case when status = 'draft' then 'active' else status end
    where id = v_campaign.id;
    insert into triggers (
      workspace_id, system_key, campaign_id, flow_id, channel_account_id,
      type, config, priority, is_active, published_flow_version_id
    ) values (
      new.workspace_id, 'legacy_giveaway_comment', v_campaign.id, v_flow.id, new.id,
      'instagram_comment_keyword',
      jsonb_build_object(
        'match','contains','keywords',jsonb_build_array(coalesce(
          (select giveaway_keyword from app_settings where workspace_id = new.workspace_id),
          'SORTEIO'
        ))
      ),
      100, true, v_flow.published_version_id
    ) on conflict (workspace_id, system_key) do update set
      channel_account_id = excluded.channel_account_id,
      config = excluded.config,
      published_flow_version_id = excluded.published_flow_version_id,
      is_active = true;
  else
    update triggers set is_active = false
    where workspace_id = new.workspace_id and system_key = 'legacy_giveaway_comment'
      and channel_account_id = new.id;
  end if;
  return new;
end;
$$;
create trigger channel_accounts_sync_generic_domain
after insert or update of connection_status on channel_accounts
for each row execute function sync_legacy_trigger_from_channel();

create or replace function link_legacy_lead_to_generic_domain(
  p_workspace_id uuid,
  p_lead_id uuid,
  p_contact_id uuid
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_flow flows;
  v_campaign campaigns;
  v_enrollment campaign_enrollments;
begin
  perform provision_workspace_generic_defaults(p_workspace_id);
  select * into v_flow from flows
  where workspace_id = p_workspace_id and system_key = 'legacy_giveaway';
  select * into v_campaign from campaigns
  where workspace_id = p_workspace_id and system_key = 'legacy_giveaway';
  if v_campaign.status = 'draft' then
    update campaigns set status = 'active' where id = v_campaign.id returning * into v_campaign;
  end if;
  insert into campaign_enrollments (
    workspace_id, campaign_id, contact_id, entry_key
  ) values (
    p_workspace_id, v_campaign.id, p_contact_id, 'legacy:' || p_lead_id::text
  ) on conflict (campaign_id, contact_id, entry_key) do update
    set updated_at = campaign_enrollments.updated_at
  returning * into v_enrollment;
  insert into legacy_lead_domain_map (
    legacy_lead_id, workspace_id, contact_id, flow_id, flow_version_id,
    campaign_id, enrollment_id
  ) values (
    p_lead_id, p_workspace_id, p_contact_id, v_flow.id, v_flow.published_version_id,
    v_campaign.id, v_enrollment.id
  ) on conflict (legacy_lead_id) do nothing;
end;
$$;

create or replace function complete_outbound_command(
  p_command_id uuid,
  p_provider_recipient_id text,
  p_provider_message_id text
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_command outbound_commands;
  v_trigger comment_triggers;
  v_instagram_user_id uuid;
  v_lead_id uuid;
  v_contact contacts;
begin
  select * into v_command from outbound_commands where id = p_command_id for update;
  if not found then raise exception 'OUTBOX_COMMAND_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_command.status = 'accepted' then return; end if;
  if v_command.status <> 'processing' then
    raise exception 'OUTBOX_COMMAND_NOT_PROCESSING' using errcode = 'P0001';
  end if;
  perform assert_contact_can_receive(v_command.workspace_id, v_command.contact_id);
  v_lead_id := v_command.lead_id;

  if v_command.command_type = 'private_reply' then
    select * into v_trigger from comment_triggers
    where id = v_command.comment_trigger_id for update;
    if not found then raise exception 'COMMENT_TRIGGER_NOT_FOUND' using errcode = 'P0002'; end if;
    select * into v_contact from resolve_contact_identity(
      v_command.workspace_id, v_command.ig_account_id, p_provider_recipient_id,
      v_trigger.username, jsonb_build_object('username', v_trigger.username), 'private_reply'
    );
    perform assert_contact_can_receive(v_command.workspace_id, v_contact.id);

    insert into instagram_users (
      workspace_id, ig_account_id, instagram_scoped_user_id, username, last_interaction_at
    ) values (
      v_command.workspace_id, v_command.ig_account_id, p_provider_recipient_id,
      v_trigger.username, now()
    ) on conflict (ig_account_id, instagram_scoped_user_id) do update set
      username = coalesce(excluded.username, instagram_users.username),
      last_interaction_at = now()
    returning id into v_instagram_user_id;

    insert into leads (
      workspace_id, instagram_user_id, source_comment_id, source_media_id, keyword
    ) values (
      v_command.workspace_id, v_instagram_user_id, v_trigger.comment_id,
      v_trigger.media_id, v_trigger.keyword
    ) on conflict (instagram_user_id) do update
      set instagram_user_id = excluded.instagram_user_id
    returning id into v_lead_id;
    perform link_legacy_lead_to_generic_domain(v_command.workspace_id, v_lead_id, v_contact.id);

    update comment_triggers set status = 'sent', recipient_igsid = p_provider_recipient_id,
      provider_message_id = p_provider_message_id, sent_at = now(), last_error = null
    where id = v_trigger.id;
  end if;

  if v_command.inbound_message_id is not null then
    update inbound_messages set response_message_id = p_provider_message_id, responded_at = now()
    where id = v_command.inbound_message_id;
  end if;
  insert into outbound_messages (
    workspace_id, lead_id, kind, recipient_igsid, provider_message_id, body
  ) values (
    v_command.workspace_id, v_lead_id, v_command.kind, p_provider_recipient_id,
    p_provider_message_id, v_command.body
  ) on conflict (provider_message_id) do nothing;
  update outbound_commands set lead_id = v_lead_id,
    contact_id = coalesce(contact_id, v_contact.id), status = 'accepted',
    provider_recipient_id = p_provider_recipient_id,
    provider_message_id = p_provider_message_id, accepted_at = now(),
    locked_at = null, last_error = null
  where id = p_command_id;
end;
$$;

create or replace function run_legacy_domain_backfill()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_workspace record;
  v_legacy_identity_count bigint;
  v_mapped_identity_count bigint;
  v_legacy_lead_count bigint;
  v_mapped_enrollment_count bigint;
  v_expected_field_count bigint;
  v_migrated_field_count bigint;
begin
  insert into channel_accounts (
    workspace_id, provider, external_account_id, display_name, connection_status,
    health_error_code
  )
  select distinct user_row.workspace_id, 'instagram'::channel_provider, user_row.ig_account_id,
    'Instagram legado ' || user_row.ig_account_id,
    'disconnected'::channel_connection_status, 'legacy_backfill'
  from instagram_users user_row
  where not exists (
    select 1 from channel_accounts account
    where account.provider = 'instagram'
      and account.external_account_id = user_row.ig_account_id
  )
  on conflict (provider, external_account_id) do nothing;

  insert into contacts (
    id, workspace_id, display_name, display_name_source, phone_e164,
    status, first_seen_at, last_seen_at, created_source, created_at, updated_at
  )
  select user_row.id, user_row.workspace_id, lead.full_name,
    case when lead.full_name is null then 'provider' else 'migration' end,
    case
      when regexp_replace(coalesce(lead.whatsapp,''),'[^0-9]','','g') ~ '^[1-9][0-9]{7,14}$'
        and lead.whatsapp like '+%'
        then '+' || regexp_replace(lead.whatsapp,'[^0-9]','','g')
      when length(regexp_replace(coalesce(lead.whatsapp,''),'[^0-9]','','g')) in (10,11)
        then '+55' || regexp_replace(lead.whatsapp,'[^0-9]','','g')
      when regexp_replace(coalesce(lead.whatsapp,''),'[^0-9]','','g') ~ '^55[0-9]{10,11}$'
        then '+' || regexp_replace(lead.whatsapp,'[^0-9]','','g')
      else null end,
    'active', user_row.created_at, user_row.last_interaction_at,
    'legacy_instagram_user', user_row.created_at, user_row.updated_at
  from instagram_users user_row
  left join leads lead on lead.instagram_user_id = user_row.id
  on conflict (id) do nothing;

  insert into contact_identities (
    id, workspace_id, contact_id, channel_account_id, provider,
    external_contact_id, username, profile_snapshot, last_interaction_at,
    created_at, updated_at
  )
  select user_row.id, user_row.workspace_id, user_row.id, account.id, 'instagram',
    user_row.instagram_scoped_user_id, user_row.username,
    jsonb_strip_nulls(jsonb_build_object('username', user_row.username, 'source', 'legacy')),
    user_row.last_interaction_at, user_row.created_at, user_row.updated_at
  from instagram_users user_row
  join channel_accounts account
    on account.workspace_id = user_row.workspace_id
    and account.provider = 'instagram'
    and account.external_account_id = user_row.ig_account_id
  on conflict (channel_account_id, external_contact_id) do nothing;

  insert into legacy_contact_migration_map (
    legacy_instagram_user_id, workspace_id, contact_id, contact_identity_id
  )
  select user_row.id, user_row.workspace_id, user_row.id, identity.id
  from instagram_users user_row
  join contact_identities identity
    on identity.id = user_row.id and identity.workspace_id = user_row.workspace_id
  on conflict (legacy_instagram_user_id) do nothing;

  insert into custom_field_definitions (
    workspace_id, key, label, type, validation, is_sensitive
  )
  select workspace.id, definition.key, definition.label,
    definition.type::custom_field_type, definition.validation, definition.is_sensitive
  from workspaces workspace
  cross join (values
    ('name','Nome completo','text','{}'::jsonb,false),
    ('phone','WhatsApp','phone','{"allowLegacy":true}'::jsonb,true),
    ('city','Cidade','text','{}'::jsonb,false),
    ('neighborhood','Bairro','text','{}'::jsonb,false),
    ('gift_recipient','Presenteado','text','{}'::jsonb,false)
  ) as definition(key,label,type,validation,is_sensitive)
  on conflict (workspace_id, key) do nothing;

  insert into flows (
    workspace_id, system_key, name, description, status, draft_graph, draft_revision
  )
  select workspace.id, 'legacy_giveaway', 'Sorteio — fluxo migrado',
    'Representação V1 imutável da automação original.', 'draft',
    build_legacy_giveaway_graph(workspace.id), 1
  from workspaces workspace
  on conflict (workspace_id, system_key) do nothing;

  insert into flow_versions (
    workspace_id, flow_id, version_number, schema_version, graph, content_hash
  )
  select flow.workspace_id, flow.id, 1, 1, flow.draft_graph,
    encode(extensions.digest(flow.draft_graph::text, 'sha256'), 'hex')
  from flows flow where flow.system_key = 'legacy_giveaway'
  on conflict (flow_id, version_number) do nothing;

  update flows flow set status = 'published', published_version_id = version.id
  from flow_versions version
  where flow.system_key = 'legacy_giveaway' and version.flow_id = flow.id
    and version.version_number = 1 and flow.published_version_id is null;

  insert into campaigns (
    workspace_id, system_key, name, status, reentry_policy
  )
  select workspace.id, 'legacy_giveaway', 'Sorteio — campanha migrada',
    case when exists (
      select 1 from instagram_users user_row where user_row.workspace_id = workspace.id
    ) or exists (
      select 1 from channel_accounts account_row
      where account_row.workspace_id = workspace.id
        and account_row.connection_status not in ('disconnected', 'revoked')
    ) then 'active'::campaign_status else 'draft'::campaign_status end,
    '{"mode":"once"}'::jsonb
  from workspaces workspace
  on conflict (workspace_id, system_key) do nothing;

  insert into triggers (
    workspace_id, system_key, campaign_id, flow_id, channel_account_id,
    type, config, priority, is_active, published_flow_version_id
  )
  select campaign.workspace_id, 'legacy_giveaway_comment', campaign.id, flow.id,
    account.id, 'instagram_comment_keyword',
    jsonb_build_object(
      'match','contains',
      'keywords',jsonb_build_array(coalesce(settings.giveaway_keyword,'SORTEIO'))
    ), 100, account.id is not null, flow.published_version_id
  from campaigns campaign
  join flows flow on flow.workspace_id = campaign.workspace_id
    and flow.system_key = 'legacy_giveaway'
  left join app_settings settings on settings.workspace_id = campaign.workspace_id
  left join lateral (
    select account_row.id from channel_accounts account_row
    where account_row.workspace_id = campaign.workspace_id and account_row.provider = 'instagram'
    order by account_row.connected_at desc nulls last, account_row.created_at asc
    limit 1
  ) account on true
  where campaign.system_key = 'legacy_giveaway'
  on conflict (workspace_id, system_key) do update set
    campaign_id = excluded.campaign_id,
    flow_id = excluded.flow_id,
    channel_account_id = excluded.channel_account_id,
    config = excluded.config,
    published_flow_version_id = excluded.published_flow_version_id,
    is_active = excluded.is_active;

  insert into campaign_enrollments (
    workspace_id, campaign_id, contact_id, entry_key, status,
    enrolled_at, completed_at, created_at, updated_at
  )
  select lead.workspace_id, campaign.id, contact_map.contact_id,
    'legacy:' || lead.id::text,
    case when lead.status in ('validated','rejected','disqualified')
      then 'completed'::campaign_enrollment_status else 'active'::campaign_enrollment_status end,
    lead.created_at,
    case when lead.status in ('validated','rejected','disqualified') then lead.updated_at else null end,
    lead.created_at, lead.updated_at
  from leads lead
  join legacy_contact_migration_map contact_map
    on contact_map.legacy_instagram_user_id = lead.instagram_user_id
  join campaigns campaign on campaign.workspace_id = lead.workspace_id
    and campaign.system_key = 'legacy_giveaway'
  on conflict (campaign_id, contact_id, entry_key) do nothing;

  insert into legacy_lead_domain_map (
    legacy_lead_id, workspace_id, contact_id, flow_id, flow_version_id,
    campaign_id, enrollment_id
  )
  select lead.id, lead.workspace_id, contact_map.contact_id, flow.id,
    flow.published_version_id, campaign.id, enrollment.id
  from leads lead
  join legacy_contact_migration_map contact_map
    on contact_map.legacy_instagram_user_id = lead.instagram_user_id
  join flows flow on flow.workspace_id = lead.workspace_id and flow.system_key = 'legacy_giveaway'
  join campaigns campaign on campaign.workspace_id = lead.workspace_id
    and campaign.system_key = 'legacy_giveaway'
  join campaign_enrollments enrollment on enrollment.campaign_id = campaign.id
    and enrollment.contact_id = contact_map.contact_id
    and enrollment.entry_key = 'legacy:' || lead.id::text
  on conflict (legacy_lead_id) do nothing;

  insert into contact_field_values (
    workspace_id, contact_id, field_definition_id, value, source_type, source_reference,
    created_at, updated_at
  )
  select lead.workspace_id, contact_map.contact_id, definition.id, value_item.value,
    'migration', 'legacy_lead:' || lead.id::text, lead.created_at, lead.updated_at
  from leads lead
  join legacy_contact_migration_map contact_map
    on contact_map.legacy_instagram_user_id = lead.instagram_user_id
  cross join lateral (values
    ('name', to_jsonb(lead.full_name)),
    ('phone', to_jsonb(lead.whatsapp)),
    ('city', to_jsonb(lead.city)),
    ('neighborhood', to_jsonb(lead.neighborhood)),
    ('gift_recipient', to_jsonb(lead.gift_recipient))
  ) value_item(key,value)
  join custom_field_definitions definition
    on definition.workspace_id = lead.workspace_id and definition.key = value_item.key
  where value_item.value is not null and value_item.value <> 'null'::jsonb
  on conflict (contact_id, field_definition_id) do nothing;

  update outbound_commands command set contact_id = contact_map.contact_id
  from leads lead
  join legacy_contact_migration_map contact_map
    on contact_map.legacy_instagram_user_id = lead.instagram_user_id
  where command.lead_id = lead.id and command.contact_id is null;

  for v_workspace in select id from workspaces order by id loop
    select count(*) into v_legacy_identity_count from instagram_users
      where workspace_id = v_workspace.id;
    select count(*) into v_mapped_identity_count from legacy_contact_migration_map
      where workspace_id = v_workspace.id;
    select count(*) into v_legacy_lead_count from leads
      where workspace_id = v_workspace.id;
    select count(*) into v_mapped_enrollment_count from legacy_lead_domain_map
      where workspace_id = v_workspace.id;
    select coalesce(sum(
      (lead.full_name is not null)::integer + (lead.whatsapp is not null)::integer
      + (lead.city is not null)::integer + (lead.neighborhood is not null)::integer
      + (lead.gift_recipient is not null)::integer
    ),0) into v_expected_field_count from leads lead
      where lead.workspace_id = v_workspace.id;
    select count(*) into v_migrated_field_count from contact_field_values
      where workspace_id = v_workspace.id and source_type = 'migration'
        and source_reference like 'legacy_lead:%';

    if v_legacy_identity_count <> v_mapped_identity_count
      or v_legacy_lead_count <> v_mapped_enrollment_count
      or v_expected_field_count <> v_migrated_field_count then
      raise exception 'GENERIC_DOMAIN_RECONCILIATION_FAILED workspace=% identities=%/% leads=%/% fields=%/%',
        v_workspace.id, v_legacy_identity_count, v_mapped_identity_count,
        v_legacy_lead_count, v_mapped_enrollment_count,
        v_expected_field_count, v_migrated_field_count using errcode = 'P0001';
    end if;

    insert into domain_migration_reconciliation (
      workspace_id, migration_key, legacy_identity_count, mapped_identity_count,
      legacy_lead_count, mapped_enrollment_count,
      expected_field_value_count, migrated_field_value_count
    ) values (
      v_workspace.id, 'legacy_giveaway_v1',
      v_legacy_identity_count, v_mapped_identity_count,
      v_legacy_lead_count, v_mapped_enrollment_count,
      v_expected_field_count, v_migrated_field_count
    );
  end loop;
end;
$$;

select run_legacy_domain_backfill();

alter table contacts enable row level security;
alter table contact_identities enable row level security;
alter table custom_field_definitions enable row level security;
alter table contact_field_values enable row level security;
alter table tags enable row level security;
alter table contact_tags enable row level security;
alter table flows enable row level security;
alter table flow_versions enable row level security;
alter table campaigns enable row level security;
alter table triggers enable row level security;
alter table campaign_enrollments enable row level security;
alter table contact_communication_preferences enable row level security;
alter table contact_communication_events enable row level security;
alter table legacy_contact_migration_map enable row level security;
alter table legacy_lead_domain_map enable row level security;
alter table domain_migration_reconciliation enable row level security;

create policy contacts_member_select on contacts for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy contact_identities_member_select on contact_identities for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy custom_fields_member_select on custom_field_definitions for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy contact_field_values_member_select on contact_field_values for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy tags_member_select on tags for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy contact_tags_member_select on contact_tags for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy flows_member_select on flows for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy flow_versions_member_select on flow_versions for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy campaigns_member_select on campaigns for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy triggers_member_select on triggers for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy enrollments_member_select on campaign_enrollments for select to authenticated
using (is_active_workspace_member(workspace_id));
create policy communication_preferences_member_select on contact_communication_preferences
for select to authenticated using (is_active_workspace_member(workspace_id));
create policy communication_events_member_select on contact_communication_events
for select to authenticated using (is_active_workspace_member(workspace_id));

grant select on table contacts, contact_identities, custom_field_definitions,
  contact_field_values, tags, contact_tags, flows, flow_versions, campaigns,
  triggers, campaign_enrollments to authenticated;
revoke all on table contact_communication_preferences, contact_communication_events,
  legacy_contact_migration_map, legacy_lead_domain_map,
  domain_migration_reconciliation from public, anon, authenticated;
grant all on table contacts, contact_identities, custom_field_definitions,
  contact_field_values, tags, contact_tags, flows, flow_versions, campaigns,
  triggers, campaign_enrollments, contact_communication_preferences,
  contact_communication_events, legacy_contact_migration_map,
  legacy_lead_domain_map, domain_migration_reconciliation to service_role;

revoke execute on function queue_private_reply(uuid, uuid, text, text, text) from service_role;
revoke execute on function queue_private_reply_scoped(uuid, uuid, uuid, text, text, text) from service_role;
revoke all on function resolve_contact_identity(uuid, text, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function set_contact_communication_status(uuid, uuid, communication_status, text, text, uuid, text, channel_provider, text) from public, anon, authenticated;
revoke all on function contact_communication_decision(uuid, uuid, channel_provider, text) from public, anon, authenticated;
revoke all on function assert_contact_can_receive(uuid, uuid) from public, anon, authenticated;
revoke all on function create_flow_draft(uuid, text, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function update_flow_draft(uuid, uuid, bigint, jsonb, uuid) from public, anon, authenticated;
revoke all on function publish_flow_draft(uuid, uuid, bigint, uuid) from public, anon, authenticated;
revoke all on function enroll_contact_in_campaign(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function queue_private_reply_scoped(uuid, uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function run_legacy_domain_backfill() from public, anon, authenticated;
revoke all on function provision_workspace_generic_defaults(uuid) from public, anon, authenticated;
revoke all on function link_legacy_lead_to_generic_domain(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function resolve_contact_identity(uuid, text, text, text, jsonb, text) to service_role;
grant execute on function set_contact_communication_status(uuid, uuid, communication_status, text, text, uuid, text, channel_provider, text) to service_role;
grant execute on function contact_communication_decision(uuid, uuid, channel_provider, text) to service_role;
grant execute on function assert_contact_can_receive(uuid, uuid) to service_role;
grant execute on function create_flow_draft(uuid, text, text, jsonb, uuid) to service_role;
grant execute on function update_flow_draft(uuid, uuid, bigint, jsonb, uuid) to service_role;
grant execute on function publish_flow_draft(uuid, uuid, bigint, uuid) to service_role;
grant execute on function enroll_contact_in_campaign(uuid, uuid, uuid, uuid) to service_role;
grant execute on function queue_private_reply_scoped(uuid, uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function run_legacy_domain_backfill() to service_role;
grant execute on function provision_workspace_generic_defaults(uuid) to service_role;
grant execute on function link_legacy_lead_to_generic_domain(uuid, uuid, uuid) to service_role;

commit;
