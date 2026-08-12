alter type campaign_status add value if not exists 'scheduled' after 'draft';

begin;

create table trigger_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  trigger_id uuid not null,
  version_number integer not null check (version_number > 0),
  type text not null,
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  priority integer not null,
  flow_version_id uuid not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default now(),
  unique (workspace_id, id), unique (trigger_id, version_number),
  foreign key (workspace_id, trigger_id) references triggers(workspace_id, id) on delete restrict,
  foreign key (workspace_id, flow_version_id) references flow_versions(workspace_id, id) on delete restrict
);

create table campaign_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  campaign_id uuid not null,
  version_number integer not null check (version_number > 0),
  reentry_policy jsonb not null check (jsonb_typeof(reentry_policy) = 'object'),
  trigger_version_ids uuid[] not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default now(),
  unique (workspace_id, id), unique (campaign_id, version_number),
  foreign key (workspace_id, campaign_id) references campaigns(workspace_id, id) on delete restrict
);

alter table triggers add column current_version_id uuid;
alter table triggers add constraint triggers_current_version_workspace_fk
  foreign key (workspace_id, current_version_id) references trigger_versions(workspace_id, id) on delete restrict
  deferrable initially deferred;
alter table campaigns add column current_version_id uuid;
alter table campaigns add constraint campaigns_current_version_workspace_fk
  foreign key (workspace_id, current_version_id) references campaign_versions(workspace_id, id) on delete restrict
  deferrable initially deferred;

create table trigger_routing_decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  source_event_id uuid not null,
  contact_id uuid,
  channel_account_id uuid,
  trigger_id uuid,
  trigger_version_id uuid,
  campaign_id uuid,
  decision text not null check (decision in ('matched','fallback','inbox','ignored','blocked')),
  reason text not null,
  matched_port text,
  enrollment_id uuid,
  execution_id uuid,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  decided_at timestamptz not null default now(),
  unique (workspace_id, id), unique (workspace_id, source_event_id),
  foreign key (workspace_id, source_event_id) references webhook_events(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id) references contacts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, channel_account_id) references channel_accounts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, trigger_id) references triggers(workspace_id, id) on delete restrict,
  foreign key (workspace_id, trigger_version_id) references trigger_versions(workspace_id, id) on delete restrict,
  foreign key (workspace_id, campaign_id) references campaigns(workspace_id, id) on delete restrict,
  foreign key (workspace_id, enrollment_id) references campaign_enrollments(workspace_id, id) on delete restrict,
  foreign key (workspace_id, execution_id) references flow_executions(workspace_id, id) on delete restrict
);

create table beta_pilot_workspaces (
  workspace_id uuid primary key references workspaces(id) on delete restrict,
  status text not null check (status in ('enabled','revoked','graduated')),
  operational_owner_user_id uuid not null references auth.users(id) on delete restrict,
  allowed_data text[] not null default '{}',
  support_channel text not null,
  onboarding_checklist jsonb not null default '{}'::jsonb,
  enabled_by uuid references auth.users(id) on delete set null,
  enabled_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table beta_feedback_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  kind text not null check (kind in ('feedback','incident')),
  severity text not null check (severity in ('low','medium','high','critical')),
  title text not null,
  description text not null,
  product_version text not null,
  sprint text not null,
  status text not null default 'open' check (status in ('open','triaged','resolved','dismissed')),
  reported_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create index trigger_versions_lookup_idx on trigger_versions (workspace_id, trigger_id, version_number desc);
create index campaign_versions_lookup_idx on campaign_versions (workspace_id, campaign_id, version_number desc);
create index trigger_routing_decisions_event_idx on trigger_routing_decisions (workspace_id, source_event_id);
create index trigger_routing_decisions_execution_idx on trigger_routing_decisions (workspace_id, execution_id);
create index triggers_routing_idx on triggers (workspace_id, channel_account_id, type, priority, id) where is_active;
create trigger trigger_versions_immutable before update or delete on trigger_versions for each row execute function reject_immutable_domain_row();
create trigger campaign_versions_immutable before update or delete on campaign_versions for each row execute function reject_immutable_domain_row();
create trigger trigger_decisions_immutable before update or delete on trigger_routing_decisions for each row execute function reject_immutable_domain_row();
create trigger beta_pilots_updated_at before update on beta_pilot_workspaces for each row execute function set_updated_at();
create trigger beta_feedback_updated_at before update on beta_feedback_items for each row execute function set_updated_at();

create or replace function enforce_campaign_status_transition()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = old.status then return new; end if;
  if (old.status = 'draft' and new.status in ('scheduled','active','archived'))
    or (old.status = 'scheduled' and new.status in ('active','paused','archived'))
    or (old.status = 'active' and new.status in ('paused','completed','archived'))
    or (old.status = 'paused' and new.status in ('active','completed','archived'))
    or (old.status = 'completed' and new.status = 'archived') then
    return new;
  end if;
  raise exception 'CAMPAIGN_STATUS_TRANSITION_INVALID:%->%', old.status, new.status
    using errcode = '23514';
end;
$$;

create or replace function convert_first_flow_message_to_private_reply()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_comment_id text;
begin
  if new.flow_execution_id is null or new.command_type <> 'text' then return new; end if;
  select state->>'entry_private_reply_comment_id' into v_comment_id from flow_executions where id = new.flow_execution_id;
  if v_comment_id is not null and not exists (select 1 from outbound_commands where flow_execution_id = new.flow_execution_id) then
    new.command_type := 'private_reply'; new.comment_id := v_comment_id; new.recipient_id := null;
  end if;
  return new;
end;
$$;
create trigger flow_first_message_private_reply before insert on outbound_commands
for each row execute function convert_first_flow_message_to_private_reply();

create or replace function publish_trigger_rule(
  p_workspace_id uuid, p_trigger_id uuid, p_actor_user_id uuid
)
returns trigger_versions language plpgsql security definer set search_path = public as $$
declare v_trigger triggers; v_version trigger_versions; v_number integer; v_hash text;
begin
  select * into v_trigger from triggers where workspace_id = p_workspace_id and id = p_trigger_id for update;
  if not found then raise exception 'TRIGGER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_trigger.published_flow_version_id is null then raise exception 'TRIGGER_VERSION_REQUIRED' using errcode = '22023'; end if;
  if not exists (select 1 from flow_versions where workspace_id = p_workspace_id and id = v_trigger.published_flow_version_id and flow_id = v_trigger.flow_id) then
    raise exception 'TRIGGER_FLOW_VERSION_INVALID' using errcode = '22023';
  end if;
  select coalesce(max(version_number),0)+1 into v_number from trigger_versions where trigger_id = p_trigger_id;
  v_hash := encode(extensions.digest(jsonb_build_object('type',v_trigger.type,'config',v_trigger.config,'priority',v_trigger.priority,
    'flowVersionId',v_trigger.published_flow_version_id)::text,'sha256'),'hex');
  insert into trigger_versions (workspace_id,trigger_id,version_number,type,config,priority,flow_version_id,content_hash,published_by)
  values (p_workspace_id,p_trigger_id,v_number,v_trigger.type,v_trigger.config,v_trigger.priority,v_trigger.published_flow_version_id,v_hash,p_actor_user_id)
  returning * into v_version;
  update triggers set current_version_id = v_version.id where id = p_trigger_id;
  return v_version;
end;
$$;

create or replace function activate_campaign_version(
  p_workspace_id uuid, p_campaign_id uuid, p_actor_user_id uuid
)
returns campaign_versions language plpgsql security definer set search_path = public as $$
declare v_campaign campaigns; v_trigger triggers; v_trigger_version trigger_versions;
  v_ids uuid[] := '{}'; v_number integer; v_hash text; v_version campaign_versions;
  v_flow_version_id uuid;
begin
  select * into v_campaign from campaigns where workspace_id = p_workspace_id and id = p_campaign_id for update;
  if not found then raise exception 'CAMPAIGN_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_campaign.status not in ('draft','paused','scheduled') then raise exception 'CAMPAIGN_ACTIVATION_INVALID' using errcode = '55000'; end if;
  for v_trigger in select * from triggers where workspace_id = p_workspace_id and campaign_id = p_campaign_id order by priority,id loop
    if v_trigger.published_flow_version_id is null then
      select published_version_id into v_flow_version_id from flows
      where id = v_trigger.flow_id and workspace_id = p_workspace_id;
      if v_flow_version_id is null then
        raise exception 'CAMPAIGN_FLOW_UNPUBLISHED' using errcode = '22023';
      end if;
      update triggers set published_flow_version_id = v_flow_version_id
      where workspace_id = p_workspace_id and id = v_trigger.id
      returning * into v_trigger;
    end if;
    v_trigger_version := publish_trigger_rule(p_workspace_id,v_trigger.id,p_actor_user_id);
    v_ids := array_append(v_ids,v_trigger_version.id);
  end loop;
  if cardinality(v_ids) = 0 then raise exception 'CAMPAIGN_TRIGGER_REQUIRED' using errcode = '22023'; end if;
  select coalesce(max(version_number),0)+1 into v_number from campaign_versions where campaign_id = p_campaign_id;
  v_hash := encode(extensions.digest(jsonb_build_object('reentryPolicy',v_campaign.reentry_policy,'triggerVersionIds',v_ids)::text,'sha256'),'hex');
  insert into campaign_versions (workspace_id,campaign_id,version_number,reentry_policy,trigger_version_ids,content_hash,published_by)
  values (p_workspace_id,p_campaign_id,v_number,v_campaign.reentry_policy,v_ids,v_hash,p_actor_user_id) returning * into v_version;
  update campaigns set current_version_id = v_version.id,
    status = case when starts_at is not null and starts_at > now() then 'scheduled'::campaign_status else 'active'::campaign_status end
  where id = p_campaign_id;
  update triggers set is_active = true where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  return v_version;
end;
$$;

create or replace function transition_campaign(
  p_workspace_id uuid, p_campaign_id uuid, p_target campaign_status, p_actor_user_id uuid
)
returns campaigns language plpgsql security definer set search_path = public as $$
declare v_campaign campaigns; v_version campaign_versions;
begin
  select * into v_campaign from campaigns where workspace_id = p_workspace_id and id = p_campaign_id for update;
  if not found then raise exception 'CAMPAIGN_NOT_FOUND' using errcode = 'P0002'; end if;
  if not ((v_campaign.status = 'active' and p_target in ('paused','completed','archived'))
    or (v_campaign.status = 'scheduled' and p_target in ('paused','active','archived'))
    or (v_campaign.status = 'paused' and p_target in ('active','completed','archived'))
    or (v_campaign.status = 'completed' and p_target = 'archived')) then
    raise exception 'CAMPAIGN_TRANSITION_INVALID' using errcode = '55000';
  end if;
  update campaigns set status = p_target where id = p_campaign_id returning * into v_campaign;
  if p_target in ('paused','completed','archived') then
    update triggers set is_active = false where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  elsif p_target = 'active' then
    if v_campaign.current_version_id is null then raise exception 'CAMPAIGN_VERSION_REQUIRED' using errcode = '22023'; end if;
    select * into v_version from campaign_versions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and id = v_campaign.current_version_id;
    if not found or exists (
      select 1 from triggers
      where workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and (current_version_id is null or not (current_version_id = any(v_version.trigger_version_ids)))
    ) then
      raise exception 'CAMPAIGN_REPUBLICATION_REQUIRED' using errcode = '22023';
    end if;
    update triggers set is_active = true where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  end if;
  insert into audit_logs (workspace_id,actor_user_id,action,resource_kind,resource_id,metadata)
  values (p_workspace_id,p_actor_user_id,'campaign.transition','campaign',p_campaign_id::text,jsonb_build_object('target',p_target));
  return v_campaign;
end;
$$;

create or replace function enroll_contact_in_campaign(
  p_workspace_id uuid, p_campaign_id uuid, p_contact_id uuid, p_source_event_id uuid default null
)
returns campaign_enrollments language plpgsql security definer set search_path = public as $$
declare v_campaign campaigns; v_entry_key text; v_enrollment campaign_enrollments; v_last timestamptz;
begin
  select * into v_campaign from campaigns where id = p_campaign_id and workspace_id = p_workspace_id for update;
  if not found then raise exception 'CAMPAIGN_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_campaign.status = 'scheduled' and v_campaign.starts_at <= now() then
    update campaigns set status = 'active' where id = p_campaign_id returning * into v_campaign;
  end if;
  if v_campaign.status <> 'active' or (v_campaign.starts_at is not null and v_campaign.starts_at > now())
    or (v_campaign.ends_at is not null and v_campaign.ends_at <= now()) then
    raise exception 'CAMPAIGN_NOT_ACCEPTING_ENTRIES' using errcode = '55000';
  end if;
  if v_campaign.reentry_policy->>'mode' = 'once' then v_entry_key := 'once';
  elsif v_campaign.reentry_policy->>'mode' = 'every_event' then v_entry_key := 'event:' || coalesce(p_source_event_id::text,gen_random_uuid()::text);
  else
    select max(enrolled_at) into v_last from campaign_enrollments where workspace_id=p_workspace_id and campaign_id=p_campaign_id and contact_id=p_contact_id;
    if v_last is not null and v_last + make_interval(secs => (v_campaign.reentry_policy->>'durationSeconds')::integer) > now() then
      v_entry_key := 'cooldown:' || extract(epoch from v_last)::bigint::text;
    else v_entry_key := 'window:' || floor(extract(epoch from now())/greatest(60,(v_campaign.reentry_policy->>'durationSeconds')::integer))::bigint::text; end if;
  end if;
  insert into campaign_enrollments (workspace_id,campaign_id,contact_id,entry_key,source_event_id)
  values (p_workspace_id,p_campaign_id,p_contact_id,v_entry_key,p_source_event_id)
  on conflict (campaign_id,contact_id,entry_key) do update set updated_at=campaign_enrollments.updated_at
  returning * into v_enrollment;
  return v_enrollment;
end;
$$;

alter table trigger_versions enable row level security;
alter table campaign_versions enable row level security;
alter table trigger_routing_decisions enable row level security;
alter table beta_pilot_workspaces enable row level security;
alter table beta_feedback_items enable row level security;
create policy trigger_versions_member_select on trigger_versions for select to authenticated using (is_active_workspace_member(workspace_id));
create policy campaign_versions_member_select on campaign_versions for select to authenticated using (is_active_workspace_member(workspace_id));
create policy trigger_decisions_member_select on trigger_routing_decisions for select to authenticated using (is_active_workspace_member(workspace_id));
create policy beta_pilot_member_select on beta_pilot_workspaces for select to authenticated using (is_active_workspace_member(workspace_id));
create policy beta_feedback_member_select on beta_feedback_items for select to authenticated using (is_active_workspace_member(workspace_id));
grant select on trigger_versions,campaign_versions,trigger_routing_decisions,beta_pilot_workspaces,beta_feedback_items to authenticated;
grant all on trigger_versions,campaign_versions,trigger_routing_decisions,beta_pilot_workspaces,beta_feedback_items to service_role;
revoke all on function publish_trigger_rule(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function activate_campaign_version(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function transition_campaign(uuid,uuid,campaign_status,uuid) from public,anon,authenticated;
grant execute on function publish_trigger_rule(uuid,uuid,uuid) to service_role;
grant execute on function activate_campaign_version(uuid,uuid,uuid) to service_role;
grant execute on function transition_campaign(uuid,uuid,campaign_status,uuid) to service_role;

commit;
