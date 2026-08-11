begin;

create type channel_provider as enum ('instagram');
create type channel_connection_status as enum (
  'pending', 'active', 'degraded', 'expired', 'revoked', 'disconnected', 'error'
);
create type oauth_authorization_status as enum (
  'pending', 'exchanging', 'accounts_ready', 'completed', 'cancelled', 'failed'
);

create table channel_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  provider channel_provider not null default 'instagram',
  external_account_id text not null,
  page_id text,
  username text,
  display_name text,
  connection_status channel_connection_status not null default 'pending',
  permissions text[] not null default '{}',
  token_expires_at timestamptz,
  last_health_check_at timestamptz,
  health_error_code text,
  subscription_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(subscription_state) = 'object'),
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_account_id)
);

create table channel_credentials (
  channel_account_id uuid primary key references channel_accounts(id) on delete cascade,
  encrypted_access_token text,
  encryption_version integer not null default 1 check (encryption_version > 0),
  token_fingerprint text not null,
  rotated_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table channel_credential_history (
  id uuid primary key default gen_random_uuid(),
  channel_account_id uuid not null references channel_accounts(id) on delete restrict,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  token_fingerprint text not null,
  rotation_reason text not null,
  rotated_by uuid references auth.users(id) on delete set null,
  rotated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create table oauth_authorization_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  state_hash bytea not null unique,
  encrypted_code_verifier text not null,
  encrypted_candidates text,
  status oauth_authorization_status not null default 'pending',
  requested_permissions text[] not null,
  request_id text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create table unrouted_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  provider channel_provider not null default 'instagram',
  external_account_id text,
  event_type text not null,
  reason text not null,
  payload_hash text not null,
  payload_metadata jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);

create index channel_accounts_workspace_idx
  on channel_accounts (workspace_id, connection_status, created_at desc);
create unique index channel_accounts_one_live_provider_idx
  on channel_accounts (workspace_id, provider)
  where connection_status not in ('disconnected', 'revoked');
create index channel_accounts_health_idx
  on channel_accounts (connection_status, token_expires_at, last_health_check_at);
create index channel_credential_history_workspace_idx
  on channel_credential_history (workspace_id, rotated_at desc);
create index oauth_authorization_sessions_lookup_idx
  on oauth_authorization_sessions (workspace_id, user_id, status, expires_at);
create index unrouted_webhook_events_received_idx
  on unrouted_webhook_events (received_at desc, external_account_id);

create trigger channel_accounts_set_updated_at before update on channel_accounts
for each row execute function set_updated_at();
create trigger channel_credentials_set_updated_at before update on channel_credentials
for each row execute function set_updated_at();
create trigger oauth_authorization_sessions_set_updated_at before update on oauth_authorization_sessions
for each row execute function set_updated_at();
create trigger channel_credential_history_append_only before update or delete on channel_credential_history
for each row execute function reject_audit_mutation();
create trigger unrouted_webhook_events_append_only before update or delete on unrouted_webhook_events
for each row execute function reject_audit_mutation();

create or replace function consume_meta_oauth_state(
  p_state_hash bytea,
  p_user_id uuid,
  p_workspace_id uuid
)
returns oauth_authorization_sessions
language plpgsql security definer set search_path = public as $$
declare v_session oauth_authorization_sessions;
begin
  update oauth_authorization_sessions
  set status = 'exchanging', consumed_at = now(), error_code = null
  where state_hash = p_state_hash
    and user_id = p_user_id
    and workspace_id = p_workspace_id
    and status = 'pending'
    and consumed_at is null
    and expires_at > now()
  returning * into v_session;

  if not found then
    raise exception 'OAUTH_STATE_INVALID' using errcode = 'P0001';
  end if;
  return v_session;
end;
$$;

create or replace function store_meta_oauth_candidates(
  p_session_id uuid,
  p_user_id uuid,
  p_workspace_id uuid,
  p_encrypted_candidates text
)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update oauth_authorization_sessions
  set encrypted_candidates = p_encrypted_candidates, status = 'accounts_ready'
  where id = p_session_id and user_id = p_user_id and workspace_id = p_workspace_id
    and status = 'exchanging' and expires_at > now();
  if not found then raise exception 'OAUTH_SESSION_INVALID' using errcode = 'P0001'; end if;
end;
$$;

create or replace function mark_meta_oauth_failed(
  p_session_id uuid,
  p_user_id uuid,
  p_workspace_id uuid,
  p_status oauth_authorization_status,
  p_error_code text
)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('cancelled', 'failed') then
    raise exception 'OAUTH_FAILURE_STATUS_INVALID' using errcode = 'P0001';
  end if;
  update oauth_authorization_sessions
  set status = p_status, error_code = left(p_error_code, 100), consumed_at = coalesce(consumed_at, now())
  where id = p_session_id and user_id = p_user_id and workspace_id = p_workspace_id
    and status in ('pending', 'exchanging');
end;
$$;

create or replace function link_meta_channel_account(
  p_session_id uuid,
  p_user_id uuid,
  p_workspace_id uuid,
  p_external_account_id text,
  p_page_id text,
  p_username text,
  p_display_name text,
  p_permissions text[],
  p_token_expires_at timestamptz,
  p_encrypted_access_token text,
  p_token_fingerprint text,
  p_request_id text default null
)
returns channel_accounts
language plpgsql security definer set search_path = public as $$
declare
  v_session oauth_authorization_sessions;
  v_existing channel_accounts;
  v_account channel_accounts;
  v_previous_fingerprint text;
begin
  select * into v_session from oauth_authorization_sessions
  where id = p_session_id and user_id = p_user_id and workspace_id = p_workspace_id
    and status = 'accounts_ready' and expires_at > now()
  for update;
  if not found then raise exception 'OAUTH_SESSION_INVALID' using errcode = 'P0001'; end if;

  select * into v_existing from channel_accounts
  where provider = 'instagram' and external_account_id = p_external_account_id
  for update;
  if found and v_existing.workspace_id <> p_workspace_id then
    raise exception 'CHANNEL_ACCOUNT_ALREADY_LINKED' using errcode = '23505';
  end if;

  if found then
    select token_fingerprint into v_previous_fingerprint from channel_credentials
    where channel_account_id = v_existing.id;
    update channel_accounts set
      page_id = p_page_id,
      username = p_username,
      display_name = p_display_name,
      connection_status = 'pending',
      permissions = p_permissions,
      token_expires_at = p_token_expires_at,
      connected_by = p_user_id,
      connected_at = now(),
      disconnected_at = null,
      health_error_code = null
    where id = v_existing.id returning * into v_account;
  else
    insert into channel_accounts (
      workspace_id, external_account_id, page_id, username, display_name,
      connection_status, permissions, token_expires_at, connected_by, connected_at
    ) values (
      p_workspace_id, p_external_account_id, p_page_id, p_username, p_display_name,
      'pending', p_permissions, p_token_expires_at, p_user_id, now()
    ) returning * into v_account;
  end if;

  if v_previous_fingerprint is not null then
    insert into channel_credential_history (
      channel_account_id, workspace_id, token_fingerprint, rotation_reason, rotated_by
    ) values (
      v_account.id, p_workspace_id, v_previous_fingerprint, 'oauth_reconnection', p_user_id
    );
  end if;

  insert into channel_credentials (
    channel_account_id, encrypted_access_token, token_fingerprint, rotated_at, revoked_at
  ) values (
    v_account.id, p_encrypted_access_token, p_token_fingerprint, now(), null
  ) on conflict (channel_account_id) do update set
    encrypted_access_token = excluded.encrypted_access_token,
    token_fingerprint = excluded.token_fingerprint,
    rotated_at = now(),
    revoked_at = null;

  update oauth_authorization_sessions
  set status = 'completed', encrypted_candidates = null, completed_at = now()
  where id = p_session_id;

  insert into audit_logs (
    workspace_id, actor_user_id, action, resource_kind, resource_id, request_id, metadata
  ) values (
    p_workspace_id, p_user_id,
    case when v_existing.id is null then 'channel.connected' else 'channel.reconnected' end,
    'channel_account', v_account.id::text, p_request_id,
    jsonb_build_object(
      'provider', 'instagram', 'external_account_id', p_external_account_id,
      'token_fingerprint', p_token_fingerprint, 'permissions', p_permissions
    )
  );
  return v_account;
end;
$$;

-- Channel accounts become the primary trusted router while app_settings remains
-- a temporary compatibility source for pre-OAuth tenants.
create or replace function resolve_root_workspace_from_meta_account()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from channel_accounts
  where provider = 'instagram' and external_account_id = new.ig_account_id
    and connection_status not in ('disconnected', 'revoked');
  if v_workspace_id is null then
    select workspace_id into v_workspace_id from app_settings
    where meta_ig_account_id = new.ig_account_id;
  end if;
  if v_workspace_id is null then raise exception 'META_ACCOUNT_NOT_ROUTED' using errcode = 'P0002'; end if;
  if new.workspace_id is not null and new.workspace_id <> v_workspace_id then
    raise exception 'META_ACCOUNT_WORKSPACE_MISMATCH' using errcode = '42501';
  end if;
  new.workspace_id := v_workspace_id;
  return new;
end;
$$;

create or replace function enqueue_webhook_events(p_events jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_event_id uuid;
  v_inserted integer := 0;
  v_workspace_id uuid;
  v_account_id text;
begin
  if jsonb_typeof(p_events) <> 'array' then raise exception 'p_events deve ser array'; end if;
  for v_item in select value from jsonb_array_elements(p_events) loop
    v_workspace_id := nullif(v_item->>'workspace_id', '')::uuid;
    v_account_id := nullif(v_item->>'ig_account_id', '');
    if v_workspace_id is null or not (
      exists (
        select 1 from channel_accounts account
        where account.workspace_id = v_workspace_id
          and account.provider = 'instagram'
          and account.external_account_id = v_account_id
          and account.connection_status not in ('disconnected', 'revoked')
      ) or exists (
        select 1 from app_settings settings
        where settings.workspace_id = v_workspace_id and settings.meta_ig_account_id = v_account_id
      )
    ) then raise exception 'META_ACCOUNT_WORKSPACE_MISMATCH' using errcode = '42501'; end if;

    v_event_id := null;
    insert into webhook_events (
      workspace_id, provider_event_id, event_type, ig_account_id, conversation_key,
      occurred_at, received_at, payload_version, payload
    ) values (
      v_workspace_id, v_item->>'provider_event_id', v_item->>'event_type', v_account_id,
      v_item->>'conversation_key', (v_item->>'occurred_at')::timestamptz,
      (v_item->>'received_at')::timestamptz, (v_item->>'payload_version')::integer,
      v_item->'payload'
    ) on conflict (provider_event_id) do nothing returning id into v_event_id;
    if v_event_id is null then
      select id into v_event_id from webhook_events
      where provider_event_id = v_item->>'provider_event_id' and workspace_id = v_workspace_id;
      if v_event_id is null then raise exception 'WEBHOOK_EVENT_TENANT_COLLISION' using errcode = '42501'; end if;
    else v_inserted := v_inserted + 1;
    end if;
    insert into webhook_event_jobs (workspace_id, event_id)
    values (v_workspace_id, v_event_id) on conflict (event_id) do nothing;
  end loop;
  return v_inserted;
end;
$$;

alter table channel_accounts enable row level security;
alter table channel_credentials enable row level security;
alter table channel_credential_history enable row level security;
alter table oauth_authorization_sessions enable row level security;
alter table unrouted_webhook_events enable row level security;

create policy channel_accounts_member_select on channel_accounts
for select to authenticated using (is_active_workspace_member(workspace_id));
grant select on table channel_accounts to authenticated;

revoke all on table channel_credentials, channel_credential_history,
  oauth_authorization_sessions, unrouted_webhook_events from public, anon, authenticated;
grant all on table channel_accounts, channel_credentials, channel_credential_history,
  oauth_authorization_sessions, unrouted_webhook_events to service_role;

revoke all on function consume_meta_oauth_state(bytea, uuid, uuid) from public, anon, authenticated;
revoke all on function store_meta_oauth_candidates(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function mark_meta_oauth_failed(uuid, uuid, uuid, oauth_authorization_status, text) from public, anon, authenticated;
revoke all on function link_meta_channel_account(uuid, uuid, uuid, text, text, text, text, text[], timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function consume_meta_oauth_state(bytea, uuid, uuid) to service_role;
grant execute on function store_meta_oauth_candidates(uuid, uuid, uuid, text) to service_role;
grant execute on function mark_meta_oauth_failed(uuid, uuid, uuid, oauth_authorization_status, text) to service_role;
grant execute on function link_meta_channel_account(uuid, uuid, uuid, text, text, text, text, text[], timestamptz, text, text, text) to service_role;

commit;
