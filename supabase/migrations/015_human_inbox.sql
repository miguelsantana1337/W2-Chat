begin;

create type inbox_conversation_status as enum ('open', 'pending', 'closed', 'blocked');
create type inbox_automation_status as enum ('active', 'paused_by_human', 'paused_policy', 'none');
create type inbox_message_direction as enum ('inbound', 'outbound');
create type inbox_sender_type as enum ('contact', 'automation', 'human', 'system');
create type inbox_message_status as enum ('received', 'queued', 'accepted', 'delivered', 'failed', 'unknown_delivery');

create table conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  channel_account_id uuid not null,
  contact_id uuid not null,
  status inbox_conversation_status not null default 'open',
  automation_status inbox_automation_status not null default 'active',
  automation_pause_reason text,
  automation_paused_by uuid references auth.users(id) on delete set null,
  automation_paused_at timestamptz,
  assigned_to uuid references auth.users(id) on delete set null,
  revision bigint not null default 1 check (revision > 0),
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  messaging_window_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, channel_account_id) references channel_accounts(workspace_id, id) on delete restrict,
  foreign key (workspace_id, contact_id) references contacts(workspace_id, id) on delete restrict
);
create unique index conversations_one_active_idx on conversations (workspace_id, channel_account_id, contact_id)
where status <> 'closed';

create table messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  conversation_id uuid not null,
  direction inbox_message_direction not null,
  sender_type inbox_sender_type not null,
  provider_message_id text,
  logical_message_key text,
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  status inbox_message_status not null,
  flow_execution_id uuid,
  node_id text,
  operator_user_id uuid references auth.users(id) on delete set null,
  provider_occurred_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict,
  foreign key (workspace_id, flow_execution_id) references flow_executions(workspace_id, id) on delete restrict
);
create unique index messages_provider_id_idx on messages (workspace_id, provider_message_id) where provider_message_id is not null;
create unique index messages_logical_key_idx on messages (workspace_id, logical_message_key) where logical_message_key is not null;

create table conversation_reads (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id),
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict
);

create table conversation_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  conversation_id uuid not null,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict
);

create table conversation_audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  conversation_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  previous_value jsonb,
  new_value jsonb,
  command_id text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, conversation_id, command_id),
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict
);

create table quick_replies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 80),
  shortcut text not null check (shortcut ~ '^/[a-z0-9_-]{2,30}$'),
  body text not null check (length(body) between 1 and 2000),
  sort_order integer not null default 100,
  archived_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, name),
  unique (workspace_id, shortcut)
);

alter table flow_executions add column conversation_id uuid;
alter table flow_executions add constraint flow_executions_conversation_workspace_fk
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict;
alter table outbound_commands add column conversation_id uuid;
alter table outbound_commands add column operator_user_id uuid references auth.users(id) on delete set null;
alter table outbound_commands add constraint outbound_commands_conversation_workspace_fk
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete restrict;

create index conversations_inbox_cursor_idx on conversations (workspace_id, last_message_at desc, id desc);
create index conversations_assignment_idx on conversations (workspace_id, assigned_to, status, last_message_at desc);
create index messages_transcript_idx on messages (workspace_id, conversation_id, provider_occurred_at desc, id desc);
create index conversation_notes_timeline_idx on conversation_notes (workspace_id, conversation_id, created_at desc);
create index quick_replies_workspace_idx on quick_replies (workspace_id, archived_at, sort_order, name);
create trigger conversations_set_updated_at before update on conversations for each row execute function set_updated_at();
create trigger messages_set_updated_at before update on messages for each row execute function set_updated_at();
create trigger quick_replies_set_updated_at before update on quick_replies for each row execute function set_updated_at();
create trigger conversation_notes_immutable before update or delete on conversation_notes for each row execute function reject_immutable_domain_row();
create trigger conversation_audit_immutable before update or delete on conversation_audit_events for each row execute function reject_immutable_domain_row();

create or replace function resolve_active_conversation(
  p_workspace_id uuid, p_channel_account_id uuid, p_contact_id uuid, p_occurred_at timestamptz default now()
)
returns conversations language plpgsql security definer set search_path = public as $$
declare v_conversation conversations;
begin
  select * into v_conversation from conversations where workspace_id = p_workspace_id
    and channel_account_id = p_channel_account_id and contact_id = p_contact_id and status <> 'closed'
    order by created_at desc limit 1 for update;
  if not found then
    insert into conversations (workspace_id, channel_account_id, contact_id, last_message_at)
    values (p_workspace_id, p_channel_account_id, p_contact_id, p_occurred_at)
    returning * into v_conversation;
  end if;
  return v_conversation;
end;
$$;

create or replace function update_conversation_control(
  p_workspace_id uuid, p_conversation_id uuid, p_expected_revision bigint,
  p_actor_user_id uuid, p_command_id text, p_status inbox_conversation_status default null,
  p_assigned_to uuid default null, p_assignment_provided boolean default false,
  p_automation_status inbox_automation_status default null, p_pause_reason text default null
)
returns conversations language plpgsql security definer set search_path = public as $$
declare v_before conversations; v_after conversations;
begin
  select * into v_before from conversations where workspace_id = p_workspace_id and id = p_conversation_id for update;
  if not found then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (select 1 from conversation_audit_events where workspace_id = p_workspace_id
    and conversation_id = p_conversation_id and command_id = p_command_id) then
    return v_before;
  end if;
  if v_before.revision <> p_expected_revision then raise exception 'CONVERSATION_REVISION_CONFLICT' using errcode = '40001'; end if;
  if p_assignment_provided and p_assigned_to is not null and not exists (
    select 1 from workspace_memberships where workspace_id = p_workspace_id and user_id = p_assigned_to and status = 'active'
  ) then raise exception 'ASSIGNEE_NOT_ELIGIBLE' using errcode = '22023'; end if;
  update conversations set
    status = coalesce(p_status, status),
    assigned_to = case when p_assignment_provided then p_assigned_to else assigned_to end,
    automation_status = coalesce(p_automation_status, automation_status),
    automation_pause_reason = case when p_automation_status is null then automation_pause_reason
      when p_automation_status = 'paused_by_human' then p_pause_reason else null end,
    automation_paused_by = case when p_automation_status = 'paused_by_human' then p_actor_user_id else null end,
    automation_paused_at = case when p_automation_status = 'paused_by_human' then now() else null end,
    revision = revision + 1
  where id = p_conversation_id returning * into v_after;
  insert into conversation_audit_events (
    workspace_id, conversation_id, actor_user_id, action, previous_value, new_value, command_id
  ) values (
    p_workspace_id, p_conversation_id, p_actor_user_id, 'conversation.control_changed',
    jsonb_build_object('status',v_before.status,'assignedTo',v_before.assigned_to,'automationStatus',v_before.automation_status),
    jsonb_build_object('status',v_after.status,'assignedTo',v_after.assigned_to,'automationStatus',v_after.automation_status),
    p_command_id
  ) on conflict (workspace_id, conversation_id, command_id) do nothing;
  return v_after;
end;
$$;

create or replace function queue_human_inbox_reply(
  p_workspace_id uuid, p_conversation_id uuid, p_actor_user_id uuid,
  p_logical_message_key text, p_body text
)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_conversation conversations; v_identity contact_identities; v_account channel_accounts;
  v_decision record; v_command_id uuid;
begin
  select * into v_conversation from conversations where workspace_id = p_workspace_id and id = p_conversation_id for update;
  if not found then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_identity from contact_identities where workspace_id = p_workspace_id
    and contact_id = v_conversation.contact_id and channel_account_id = v_conversation.channel_account_id
    order by last_interaction_at desc limit 1;
  select * into v_account from channel_accounts where workspace_id = p_workspace_id and id = v_conversation.channel_account_id;
  if v_identity.id is null or v_account.id is null then raise exception 'CONVERSATION_CHANNEL_CONTEXT_MISSING' using errcode = 'P0002'; end if;
  select * into v_decision from evaluate_instagram_outbound_policy(
    p_workspace_id, v_conversation.contact_id, v_account.external_account_id, 'text', null
  );
  if v_decision.decision <> 'allowed' then
    raise exception 'HUMAN_REPLY_POLICY_BLOCKED:%', v_decision.reason using errcode = '55000';
  end if;
  insert into outbound_commands (
    workspace_id, logical_message_key, command_type, contact_id, ig_account_id,
    recipient_id, kind, body, conversation_id, operator_user_id
  ) values (
    p_workspace_id, p_logical_message_key, 'text', v_conversation.contact_id,
    v_account.external_account_id, v_identity.external_contact_id, 'acknowledgement',
    p_body, p_conversation_id, p_actor_user_id
  ) on conflict (logical_message_key) do update set updated_at = outbound_commands.updated_at
  returning id into v_command_id;
  return v_command_id;
end;
$$;

create or replace function normalize_inbox_outbound_command()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_conversation conversations; v_channel_id uuid; v_sender inbox_sender_type;
begin
  if new.workspace_id is null or new.contact_id is null then return new; end if;
  if new.conversation_id is null then
    select id into v_channel_id from channel_accounts where workspace_id = new.workspace_id
      and external_account_id = new.ig_account_id order by created_at desc limit 1;
    if v_channel_id is null then return new; end if;
    v_conversation := resolve_active_conversation(new.workspace_id, v_channel_id, new.contact_id, new.created_at);
    update outbound_commands set conversation_id = v_conversation.id where id = new.id;
  else select * into v_conversation from conversations where id = new.conversation_id; end if;
  v_sender := case when new.operator_user_id is not null then 'human'::inbox_sender_type else 'automation'::inbox_sender_type end;
  insert into messages (
    workspace_id, conversation_id, direction, sender_type, provider_message_id,
    logical_message_key, content, status, flow_execution_id, node_id, operator_user_id, created_at
  ) values (
    new.workspace_id, v_conversation.id, 'outbound', v_sender, new.provider_message_id,
    new.logical_message_key, jsonb_build_object('type','text','text',new.body),
    case new.status when 'accepted' then 'accepted'::inbox_message_status
      when 'failed' then 'failed'::inbox_message_status when 'dead_letter' then 'failed'::inbox_message_status
      when 'unknown_delivery' then 'unknown_delivery'::inbox_message_status else 'queued'::inbox_message_status end,
    new.flow_execution_id, new.flow_node_id, new.operator_user_id, new.created_at
  ) on conflict (workspace_id, logical_message_key) where logical_message_key is not null do nothing;
  update conversations set last_message_at = greatest(last_message_at, new.created_at) where id = v_conversation.id;
  return new;
end;
$$;

create trigger outbound_commands_normalize_inbox after insert on outbound_commands
for each row execute function normalize_inbox_outbound_command();

create or replace function sync_inbox_outbound_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update messages set provider_message_id = coalesce(new.provider_message_id, provider_message_id),
    status = case new.status when 'accepted' then 'accepted'::inbox_message_status
      when 'failed' then 'failed'::inbox_message_status when 'dead_letter' then 'failed'::inbox_message_status
      when 'unknown_delivery' then 'unknown_delivery'::inbox_message_status else status end
  where workspace_id = new.workspace_id and logical_message_key = new.logical_message_key;
  return new;
end;
$$;
create trigger outbound_commands_sync_inbox after update of status, provider_message_id on outbound_commands
for each row execute function sync_inbox_outbound_status();

create or replace function normalize_inbox_inbound_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_contact_id uuid; v_channel_id uuid; v_conversation conversations;
begin
  select map.contact_id into v_contact_id from legacy_lead_domain_map map
    where map.workspace_id = new.workspace_id and map.legacy_lead_id = new.lead_id;
  select id into v_channel_id from channel_accounts where workspace_id = new.workspace_id
    order by case when connection_status = 'active' then 0 else 1 end, created_at desc limit 1;
  if v_contact_id is null or v_channel_id is null then return new; end if;
  v_conversation := resolve_active_conversation(new.workspace_id, v_channel_id, v_contact_id, new.received_at);
  insert into messages (
    workspace_id, conversation_id, direction, sender_type, provider_message_id,
    content, status, provider_occurred_at, created_at
  ) values (
    new.workspace_id, v_conversation.id, 'inbound', 'contact', new.provider_message_id,
    jsonb_build_object('type',new.message_type,'text',new.message_text), 'received', new.received_at, new.received_at
  ) on conflict (workspace_id, provider_message_id) where provider_message_id is not null do nothing;
  update conversations set last_message_at = greatest(last_message_at, new.received_at),
    last_inbound_at = greatest(coalesce(last_inbound_at, new.received_at), new.received_at),
    messaging_window_expires_at = new.received_at + interval '24 hours'
  where id = v_conversation.id;
  return new;
end;
$$;
create trigger inbound_messages_normalize_inbox after insert on inbound_messages
for each row execute function normalize_inbox_inbound_message();

create or replace function list_inbox_conversations(
  p_workspace_id uuid, p_user_id uuid, p_status inbox_conversation_status default null,
  p_unassigned boolean default false, p_assigned_to uuid default null, p_tag_id uuid default null,
  p_from timestamptz default null, p_to timestamptz default null,
  p_cursor_at timestamptz default null, p_cursor_id uuid default null, p_limit integer default 25
)
returns table(conversation jsonb, cursor_at timestamptz, cursor_id uuid)
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'status', c.status, 'automation_status', c.automation_status,
    'automation_pause_reason', c.automation_pause_reason, 'assigned_to', c.assigned_to,
    'revision', c.revision, 'last_message_at', c.last_message_at, 'last_inbound_at', c.last_inbound_at,
    'messaging_window_expires_at', c.messaging_window_expires_at,
    'contact', jsonb_build_object('id',ct.id,'display_name',ct.display_name,'email',ct.email_normalized,'phone',ct.phone_e164),
    'channel', jsonb_build_object('id',ca.id,'provider',ca.provider,'username',ca.username,'status',ca.connection_status),
    'last_message', (select jsonb_build_object('direction',m.direction,'sender_type',m.sender_type,'content',m.content,'status',m.status,'at',coalesce(m.provider_occurred_at,m.created_at))
      from messages m where m.workspace_id = c.workspace_id and m.conversation_id = c.id
      order by coalesce(m.provider_occurred_at,m.created_at) desc, m.id desc limit 1),
    'unread_count', (select count(*) from messages m where m.workspace_id = c.workspace_id and m.conversation_id = c.id
      and m.direction = 'inbound' and m.created_at > coalesce((select last_read_at from conversation_reads r where r.conversation_id = c.id and r.user_id = p_user_id), '-infinity'::timestamptz))
  ), c.last_message_at, c.id
  from conversations c join contacts ct on ct.id = c.contact_id and ct.workspace_id = c.workspace_id
    join channel_accounts ca on ca.id = c.channel_account_id and ca.workspace_id = c.workspace_id
  where c.workspace_id = p_workspace_id and (p_status is null or c.status = p_status)
    and (not p_unassigned or c.assigned_to is null) and (p_assigned_to is null or c.assigned_to = p_assigned_to)
    and (p_tag_id is null or exists (select 1 from contact_tags tag where tag.workspace_id = c.workspace_id and tag.contact_id = c.contact_id and tag.tag_id = p_tag_id))
    and (p_from is null or c.last_message_at >= p_from) and (p_to is null or c.last_message_at <= p_to)
    and (p_cursor_at is null or (c.last_message_at,c.id) < (p_cursor_at,p_cursor_id))
  order by c.last_message_at desc, c.id desc limit greatest(1,least(p_limit,100));
$$;

insert into conversations (workspace_id, channel_account_id, contact_id, last_message_at, last_inbound_at, messaging_window_expires_at)
select distinct on (message.workspace_id, account.id, map.contact_id)
  message.workspace_id, account.id, map.contact_id, message.received_at, message.received_at,
  message.received_at + interval '24 hours'
from inbound_messages message
join legacy_lead_domain_map map on map.workspace_id = message.workspace_id and map.legacy_lead_id = message.lead_id
join lateral (select id from channel_accounts where workspace_id = message.workspace_id order by
  case when connection_status = 'active' then 0 else 1 end, created_at desc limit 1) account on true
where not exists (select 1 from conversations existing where existing.workspace_id = message.workspace_id
  and existing.channel_account_id = account.id and existing.contact_id = map.contact_id and existing.status <> 'closed')
order by message.workspace_id, account.id, map.contact_id, message.received_at desc;

insert into messages (workspace_id, conversation_id, direction, sender_type, provider_message_id, content, status, provider_occurred_at, created_at)
select inbound.workspace_id, conversation.id, 'inbound', 'contact', inbound.provider_message_id,
  jsonb_build_object('type',inbound.message_type,'text',inbound.message_text), 'received', inbound.received_at, inbound.received_at
from inbound_messages inbound
join legacy_lead_domain_map map on map.workspace_id = inbound.workspace_id and map.legacy_lead_id = inbound.lead_id
join conversations conversation on conversation.workspace_id = inbound.workspace_id and conversation.contact_id = map.contact_id and conversation.status <> 'closed'
on conflict (workspace_id, provider_message_id) where provider_message_id is not null do nothing;

insert into messages (workspace_id, conversation_id, direction, sender_type, provider_message_id, logical_message_key,
  content, status, flow_execution_id, node_id, operator_user_id, created_at)
select command.workspace_id, conversation.id, 'outbound',
  case when command.operator_user_id is not null then 'human'::inbox_sender_type else 'automation'::inbox_sender_type end,
  command.provider_message_id, command.logical_message_key, jsonb_build_object('type','text','text',command.body),
  case command.status when 'accepted' then 'accepted'::inbox_message_status when 'failed' then 'failed'::inbox_message_status
    when 'dead_letter' then 'failed'::inbox_message_status when 'unknown_delivery' then 'unknown_delivery'::inbox_message_status
    else 'queued'::inbox_message_status end,
  command.flow_execution_id, command.flow_node_id, command.operator_user_id, command.created_at
from outbound_commands command
join channel_accounts account on account.workspace_id = command.workspace_id and account.external_account_id = command.ig_account_id
join conversations conversation on conversation.workspace_id = command.workspace_id and conversation.contact_id = command.contact_id
  and conversation.channel_account_id = account.id and conversation.status <> 'closed'
where command.workspace_id is not null and command.contact_id is not null
on conflict (workspace_id, logical_message_key) where logical_message_key is not null do nothing;

update conversations conversation set last_message_at = aggregate.last_message_at,
  last_inbound_at = aggregate.last_inbound_at,
  messaging_window_expires_at = case when aggregate.last_inbound_at is null then null else aggregate.last_inbound_at + interval '24 hours' end
from (select conversation_id, max(created_at) last_message_at,
  max(created_at) filter (where direction = 'inbound') last_inbound_at from messages group by conversation_id) aggregate
where conversation.id = aggregate.conversation_id;

alter table conversations enable row level security;
alter table messages enable row level security;
alter table conversation_reads enable row level security;
alter table conversation_notes enable row level security;
alter table conversation_audit_events enable row level security;
alter table quick_replies enable row level security;
create policy conversations_member_select on conversations for select to authenticated using (is_active_workspace_member(workspace_id));
create policy messages_member_select on messages for select to authenticated using (is_active_workspace_member(workspace_id));
create policy notes_member_select on conversation_notes for select to authenticated using (is_active_workspace_member(workspace_id));
create policy conversation_audit_member_select on conversation_audit_events for select to authenticated using (is_active_workspace_member(workspace_id));
create policy quick_replies_member_select on quick_replies for select to authenticated using (is_active_workspace_member(workspace_id));
revoke all on conversation_reads from public, anon, authenticated;
grant select on conversations, messages, conversation_notes, conversation_audit_events, quick_replies to authenticated;
grant all on conversations, messages, conversation_reads, conversation_notes, conversation_audit_events, quick_replies to service_role;
revoke all on function resolve_active_conversation(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function update_conversation_control(uuid, uuid, bigint, uuid, text, inbox_conversation_status, uuid, boolean, inbox_automation_status, text) from public, anon, authenticated;
revoke all on function queue_human_inbox_reply(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function list_inbox_conversations(uuid, uuid, inbox_conversation_status, boolean, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, integer) from public, anon, authenticated;
grant execute on function resolve_active_conversation(uuid, uuid, uuid, timestamptz) to service_role;
grant execute on function update_conversation_control(uuid, uuid, bigint, uuid, text, inbox_conversation_status, uuid, boolean, inbox_automation_status, text) to service_role;
grant execute on function queue_human_inbox_reply(uuid, uuid, uuid, text, text) to service_role;
grant execute on function list_inbox_conversations(uuid, uuid, inbox_conversation_status, boolean, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, integer) to service_role;

commit;
