begin;

create type workspace_status as enum ('active', 'suspended', 'pending_deletion', 'deleted');
create type user_profile_status as enum ('active', 'disabled');
create type membership_role as enum ('owner', 'admin', 'builder', 'operator', 'viewer');
create type membership_status as enum ('invited', 'active', 'disabled');
create type invitation_status as enum ('pending', 'accepted', 'revoked', 'expired');

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and length(slug) between 3 and 50),
  name text not null check (length(trim(name)) between 2 and 80),
  status workspace_status not null default 'active',
  timezone text not null default 'America/Sao_Paulo',
  locale text not null default 'pt-BR',
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  status user_profile_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table workspace_memberships (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role membership_role not null,
  status membership_status not null default 'active',
  invited_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  email_normalized text not null check (email_normalized = lower(trim(email_normalized))),
  role membership_role not null check (role <> 'owner'),
  token_hash bytea not null unique,
  status invitation_status not null default 'pending',
  invited_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index workspace_invitations_pending_email_idx
  on workspace_invitations (workspace_id, email_normalized)
  where status = 'pending';

create table auth_audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  outcome text not null,
  request_id text,
  email_hash text,
  ip_hash text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_type text not null default 'user',
  action text not null,
  resource_kind text not null,
  resource_id text,
  request_id text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index workspace_memberships_user_idx
  on workspace_memberships (user_id, status, workspace_id);
create index workspace_memberships_workspace_idx
  on workspace_memberships (workspace_id, status, role);
create index workspace_invitations_workspace_idx
  on workspace_invitations (workspace_id, status, created_at desc);
create index audit_logs_workspace_idx
  on audit_logs (workspace_id, created_at desc);
create index auth_audit_events_user_idx
  on auth_audit_events (user_id, created_at desc);

create trigger workspaces_set_updated_at
before update on workspaces
for each row execute function set_updated_at();

create trigger user_profiles_set_updated_at
before update on user_profiles
for each row execute function set_updated_at();

create trigger workspace_memberships_set_updated_at
before update on workspace_memberships
for each row execute function set_updated_at();

create trigger workspace_invitations_set_updated_at
before update on workspace_invitations
for each row execute function set_updated_at();

create or replace function create_user_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into user_profiles (id, display_name)
  values (new.id, nullif(trim(new.raw_user_meta_data->>'display_name'), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger auth_user_created_profile
after insert on auth.users
for each row execute function create_user_profile_for_auth_user();

insert into user_profiles (id, display_name)
select id, nullif(trim(raw_user_meta_data->>'display_name'), '')
from auth.users
on conflict (id) do nothing;

create or replace function is_active_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from workspace_memberships membership
    join user_profiles profile on profile.id = membership.user_id
    join workspaces workspace on workspace.id = membership.workspace_id
    where membership.workspace_id = p_workspace_id
      and membership.user_id = auth.uid()
      and membership.status = 'active'
      and profile.status = 'active'
      and workspace.status <> 'deleted'
  );
$$;

create or replace function active_workspace_role(p_workspace_id uuid)
returns membership_role
language sql
stable
security definer
set search_path = public
as $$
  select membership.role
  from workspace_memberships membership
  join user_profiles profile on profile.id = membership.user_id
  join workspaces workspace on workspace.id = membership.workspace_id
  where membership.workspace_id = p_workspace_id
    and membership.user_id = auth.uid()
    and membership.status = 'active'
    and profile.status = 'active'
    and workspace.status <> 'deleted';
$$;

create or replace function create_workspace_with_owner(
  p_user_id uuid,
  p_name text,
  p_slug text
)
returns workspaces
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace workspaces;
begin
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'USER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if length(trim(p_name)) not between 2 and 80 then
    raise exception 'WORKSPACE_NAME_INVALID' using errcode = 'P0001';
  end if;
  if lower(trim(p_slug)) !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    or length(trim(p_slug)) not between 3 and 50 then
    raise exception 'WORKSPACE_SLUG_INVALID' using errcode = 'P0001';
  end if;

  insert into workspaces (name, slug)
  values (trim(p_name), lower(trim(p_slug)))
  returning * into v_workspace;

  insert into workspace_memberships (workspace_id, user_id, role, status, accepted_at)
  values (v_workspace.id, p_user_id, 'owner', 'active', now());

  insert into audit_logs (
    workspace_id, actor_user_id, action, resource_kind, resource_id, metadata
  ) values (
    v_workspace.id, p_user_id, 'workspace.created', 'workspace', v_workspace.id::text,
    jsonb_build_object('role', 'owner')
  );

  return v_workspace;
exception
  when unique_violation then
    raise exception 'WORKSPACE_SLUG_TAKEN' using errcode = 'P0001';
end;
$$;

create or replace function accept_workspace_invitation(
  p_user_id uuid,
  p_token_hash bytea
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation workspace_invitations;
  v_email text;
begin
  select * into v_invitation
  from workspace_invitations
  where token_hash = p_token_hash
  for update;

  if not found or v_invitation.status <> 'pending' then
    raise exception 'INVITATION_INVALID' using errcode = 'P0001';
  end if;
  if v_invitation.expires_at <= now() then
    update workspace_invitations set status = 'expired' where id = v_invitation.id;
    raise exception 'INVITATION_EXPIRED' using errcode = 'P0001';
  end if;

  select lower(email) into v_email from auth.users where id = p_user_id;
  if v_email is null or v_email <> v_invitation.email_normalized then
    raise exception 'INVITATION_EMAIL_MISMATCH' using errcode = 'P0001';
  end if;

  insert into workspace_memberships (
    workspace_id, user_id, role, status, invited_by, accepted_at
  ) values (
    v_invitation.workspace_id, p_user_id, v_invitation.role, 'active',
    v_invitation.invited_by, now()
  )
  on conflict (workspace_id, user_id) do update
  set role = excluded.role, status = 'active', invited_by = excluded.invited_by, accepted_at = now();

  update workspace_invitations
  set status = 'accepted', accepted_by = p_user_id, accepted_at = now()
  where id = v_invitation.id;

  insert into audit_logs (
    workspace_id, actor_user_id, action, resource_kind, resource_id, metadata
  ) values (
    v_invitation.workspace_id, p_user_id, 'invitation.accepted', 'workspace_membership',
    p_user_id::text, jsonb_build_object('role', v_invitation.role)
  );

  return v_invitation.workspace_id;
end;
$$;

create or replace function create_workspace_invitation(
  p_actor_user_id uuid,
  p_workspace_id uuid,
  p_email_normalized text,
  p_role membership_role,
  p_token_hash bytea,
  p_expires_at timestamptz,
  p_request_id text default null
)
returns workspace_invitations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_role membership_role;
  v_invitation workspace_invitations;
begin
  select role into v_actor_role
  from workspace_memberships
  where workspace_id = p_workspace_id and user_id = p_actor_user_id and status = 'active'
  for update;
  if not found or v_actor_role not in ('owner', 'admin') then
    raise exception 'MEMBERSHIP_FORBIDDEN' using errcode = 'P0001';
  end if;
  if p_role = 'owner' then
    raise exception 'INVITATION_OWNER_FORBIDDEN' using errcode = 'P0001';
  end if;
  if p_expires_at <= now() or p_expires_at > now() + interval '8 days' then
    raise exception 'INVITATION_EXPIRATION_INVALID' using errcode = 'P0001';
  end if;

  update workspace_invitations
  set status = 'revoked'
  where workspace_id = p_workspace_id
    and email_normalized = lower(trim(p_email_normalized))
    and status = 'pending';

  insert into workspace_invitations (
    workspace_id, email_normalized, role, token_hash, invited_by, expires_at
  ) values (
    p_workspace_id,
    lower(trim(p_email_normalized)),
    p_role,
    p_token_hash,
    p_actor_user_id,
    p_expires_at
  ) returning * into v_invitation;

  insert into audit_logs (
    workspace_id, actor_user_id, action, resource_kind, resource_id, request_id, metadata
  ) values (
    p_workspace_id, p_actor_user_id, 'invitation.created', 'workspace_invitation',
    v_invitation.id::text, p_request_id,
    jsonb_build_object('role', p_role, 'email_domain', split_part(v_invitation.email_normalized, '@', 2))
  );

  return v_invitation;
end;
$$;

create or replace function change_workspace_membership(
  p_actor_user_id uuid,
  p_workspace_id uuid,
  p_member_user_id uuid,
  p_next_role membership_role,
  p_remove boolean default false,
  p_request_id text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor workspace_memberships;
  v_target workspace_memberships;
  v_owner_count integer;
begin
  select * into v_actor from workspace_memberships
  where workspace_id = p_workspace_id and user_id = p_actor_user_id and status = 'active'
  for update;
  if not found or v_actor.role not in ('owner', 'admin') then
    raise exception 'MEMBERSHIP_FORBIDDEN' using errcode = 'P0001';
  end if;

  select * into v_target from workspace_memberships
  where workspace_id = p_workspace_id and user_id = p_member_user_id and status = 'active'
  for update;
  if not found then
    raise exception 'MEMBERSHIP_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_actor.role = 'admin' and (v_target.role = 'owner' or p_next_role = 'owner') then
    raise exception 'OWNER_CHANGE_REQUIRES_OWNER' using errcode = 'P0001';
  end if;

  if v_target.role = 'owner' and (p_remove or p_next_role <> 'owner') then
    select count(*) into v_owner_count
    from workspace_memberships
    where workspace_id = p_workspace_id and role = 'owner' and status = 'active';
    if v_owner_count <= 1 then
      raise exception 'LAST_OWNER_REQUIRED' using errcode = 'P0001';
    end if;
  end if;

  if p_remove then
    update workspace_memberships
    set status = 'disabled'
    where workspace_id = p_workspace_id and user_id = p_member_user_id;
  else
    update workspace_memberships
    set role = p_next_role
    where workspace_id = p_workspace_id and user_id = p_member_user_id;
  end if;

  insert into audit_logs (
    workspace_id, actor_user_id, action, resource_kind, resource_id, request_id, metadata
  ) values (
    p_workspace_id,
    p_actor_user_id,
    case when p_remove then 'membership.removed' else 'membership.role_changed' end,
    'workspace_membership',
    p_member_user_id::text,
    p_request_id,
    jsonb_build_object('previous_role', v_target.role, 'next_role', p_next_role)
  );
end;
$$;

alter table workspaces enable row level security;
alter table user_profiles enable row level security;
alter table workspace_memberships enable row level security;
alter table workspace_invitations enable row level security;
alter table auth_audit_events enable row level security;
alter table audit_logs enable row level security;

create policy workspaces_member_select on workspaces
for select to authenticated
using (is_active_workspace_member(id));

create policy profiles_self_select on user_profiles
for select to authenticated
using (id = auth.uid());

create policy memberships_workspace_select on workspace_memberships
for select to authenticated
using (is_active_workspace_member(workspace_id));

create policy invitations_admin_select on workspace_invitations
for select to authenticated
using (active_workspace_role(workspace_id) in ('owner', 'admin'));

create policy audit_logs_admin_select on audit_logs
for select to authenticated
using (active_workspace_role(workspace_id) in ('owner', 'admin'));

revoke all on table workspaces, user_profiles, workspace_memberships, workspace_invitations,
  auth_audit_events, audit_logs from public, anon;
grant select on table workspaces, user_profiles, workspace_memberships, workspace_invitations,
  audit_logs to authenticated;
grant all on table workspaces, user_profiles, workspace_memberships, workspace_invitations,
  auth_audit_events, audit_logs to service_role;

revoke all on function create_workspace_with_owner(uuid, text, text) from public, anon, authenticated;
revoke all on function accept_workspace_invitation(uuid, bytea) from public, anon, authenticated;
revoke all on function create_workspace_invitation(uuid, uuid, text, membership_role, bytea, timestamptz, text)
  from public, anon, authenticated;
revoke all on function change_workspace_membership(uuid, uuid, uuid, membership_role, boolean, text)
  from public, anon, authenticated;
grant execute on function create_workspace_with_owner(uuid, text, text) to service_role;
grant execute on function accept_workspace_invitation(uuid, bytea) to service_role;
grant execute on function create_workspace_invitation(uuid, uuid, text, membership_role, bytea, timestamptz, text)
  to service_role;
grant execute on function change_workspace_membership(uuid, uuid, uuid, membership_role, boolean, text)
  to service_role;
grant execute on function is_active_workspace_member(uuid), active_workspace_role(uuid)
  to authenticated, service_role;

commit;
