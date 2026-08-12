begin;

alter table flow_versions add column change_summary text;
alter table flows add column archived_at timestamptz;
alter table flow_versions drop constraint flow_versions_flow_id_content_hash_key;
alter table contact_identities add constraint contact_identities_test_tuple_key
  unique (workspace_id, id, contact_id, channel_account_id);

create table flow_test_recipients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  contact_id uuid not null,
  contact_identity_id uuid not null,
  channel_account_id uuid not null,
  authorized_by uuid not null references auth.users(id) on delete restrict,
  authorized_at timestamptz not null default now(),
  revoked_by uuid references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, contact_id)
    references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_identity_id)
    references contact_identities(workspace_id, id) on delete restrict,
  foreign key (workspace_id, channel_account_id)
    references channel_accounts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_identity_id, contact_id, channel_account_id)
    references contact_identities(workspace_id, id, contact_id, channel_account_id) on delete restrict,
  check ((revoked_at is null) = (revoked_by is null))
);

create unique index flow_test_recipients_active_identity_idx
  on flow_test_recipients (workspace_id, contact_identity_id)
  where revoked_at is null;
create index flow_test_recipients_workspace_idx
  on flow_test_recipients (workspace_id, authorized_at desc);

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
  v_current_hash text;
begin
  select * into v_flow from flows
  where id = p_flow_id and workspace_id = p_workspace_id for update;
  if not found then raise exception 'FLOW_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_flow.status = 'archived' then raise exception 'FLOW_ARCHIVED' using errcode = '55000'; end if;
  if v_flow.draft_revision <> p_expected_revision then
    raise exception 'FLOW_REVISION_CONFLICT' using errcode = '40001';
  end if;
  if jsonb_typeof(v_flow.draft_graph->'nodes') <> 'array'
    or jsonb_typeof(v_flow.draft_graph->'edges') <> 'array' then
    raise exception 'FLOW_GRAPH_INVALID' using errcode = '22023';
  end if;
  v_hash := encode(extensions.digest(v_flow.draft_graph::text, 'sha256'), 'hex');
  if v_flow.published_version_id is not null then
    select content_hash into v_current_hash from flow_versions
      where workspace_id = p_workspace_id and id = v_flow.published_version_id;
    if v_current_hash = v_hash then
      raise exception 'FLOW_IDENTICAL_TO_CURRENT_VERSION' using errcode = '23505';
    end if;
  end if;
  select coalesce(max(version_number), 0) + 1 into v_number
  from flow_versions where flow_id = p_flow_id;
  insert into flow_versions (
    workspace_id, flow_id, version_number, schema_version, graph,
    content_hash, published_by, change_summary
  ) values (
    p_workspace_id, p_flow_id, v_number,
    coalesce((v_flow.draft_graph->>'schemaVersion')::integer, 1),
    v_flow.draft_graph, v_hash, p_actor_user_id, 'Publicação do draft r' || p_expected_revision
  ) returning * into v_version;
  update flows set status = 'published', published_version_id = v_version.id,
    updated_by = p_actor_user_id
  where id = p_flow_id and workspace_id = p_workspace_id;
  return v_version;
end;
$$;

create or replace function rollback_flow_version(
  p_workspace_id uuid,
  p_flow_id uuid,
  p_source_version_id uuid,
  p_expected_revision bigint,
  p_actor_user_id uuid,
  p_publish boolean default true
)
returns flows language plpgsql security definer set search_path = public as $$
declare
  v_flow flows;
  v_source flow_versions;
  v_new_version flow_versions;
  v_number integer;
begin
  select * into v_flow from flows where workspace_id = p_workspace_id and id = p_flow_id for update;
  if not found then raise exception 'FLOW_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_flow.status = 'archived' then raise exception 'FLOW_ARCHIVED' using errcode = '55000'; end if;
  if v_flow.draft_revision <> p_expected_revision then
    raise exception 'FLOW_REVISION_CONFLICT' using errcode = '40001';
  end if;
  select * into v_source from flow_versions
    where workspace_id = p_workspace_id and flow_id = p_flow_id and id = p_source_version_id;
  if not found then raise exception 'FLOW_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;

  update flows set draft_graph = v_source.graph, draft_revision = draft_revision + 1,
    status = case when p_publish then 'published'::flow_status else 'draft'::flow_status end,
    updated_by = p_actor_user_id
  where workspace_id = p_workspace_id and id = p_flow_id
  returning * into v_flow;

  if p_publish then
    select coalesce(max(version_number), 0) + 1 into v_number from flow_versions where flow_id = p_flow_id;
    insert into flow_versions (
      workspace_id, flow_id, version_number, schema_version, graph, content_hash,
      published_by, source_version_id, change_summary
    ) values (
      p_workspace_id, p_flow_id, v_number, v_source.schema_version, v_source.graph,
      v_source.content_hash, p_actor_user_id, v_source.id,
      'Rollback da versão ' || v_source.version_number
    ) returning * into v_new_version;
    update flows set published_version_id = v_new_version.id
      where workspace_id = p_workspace_id and id = p_flow_id
      returning * into v_flow;
  end if;
  return v_flow;
end;
$$;

create or replace function archive_flow(
  p_workspace_id uuid,
  p_flow_id uuid,
  p_expected_revision bigint,
  p_active_execution_policy text,
  p_actor_user_id uuid
)
returns flows language plpgsql security definer set search_path = public as $$
declare v_flow flows;
begin
  if p_active_execution_policy not in ('continue', 'cancel') then
    raise exception 'FLOW_ARCHIVE_POLICY_INVALID' using errcode = '22023';
  end if;
  select * into v_flow from flows where workspace_id = p_workspace_id and id = p_flow_id for update;
  if not found then raise exception 'FLOW_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_flow.draft_revision <> p_expected_revision then
    raise exception 'FLOW_REVISION_CONFLICT' using errcode = '40001';
  end if;
  update triggers set is_active = false
    where workspace_id = p_workspace_id and flow_id = p_flow_id and is_active;
  if p_active_execution_policy = 'cancel' then
    update flow_executions set status = 'cancelled', completed_at = now(), wake_at = null,
      wait_reason = null, cancelled_by = p_actor_user_id,
      completion_reason = 'flow_archived', lock_version = lock_version + 1
    where workspace_id = p_workspace_id
      and flow_version_id in (select id from flow_versions where workspace_id = p_workspace_id and flow_id = p_flow_id)
      and status not in ('completed', 'failed', 'cancelled');
  end if;
  update flows set status = 'archived', archived_at = now(), updated_by = p_actor_user_id
    where workspace_id = p_workspace_id and id = p_flow_id returning * into v_flow;
  return v_flow;
end;
$$;

alter table flow_test_recipients enable row level security;
revoke all on table flow_test_recipients from public, anon, authenticated;
grant all on table flow_test_recipients to service_role;

revoke all on function rollback_flow_version(uuid, uuid, uuid, bigint, uuid, boolean) from public, anon, authenticated;
revoke all on function archive_flow(uuid, uuid, bigint, text, uuid) from public, anon, authenticated;
grant execute on function rollback_flow_version(uuid, uuid, uuid, bigint, uuid, boolean) to service_role;
grant execute on function archive_flow(uuid, uuid, bigint, text, uuid) to service_role;

commit;
