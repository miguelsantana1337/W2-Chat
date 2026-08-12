begin;

create table billing_plans (
  id uuid primary key default gen_random_uuid(),
  plan_key text not null unique check (plan_key ~ '^[a-z][a-z0-9_]{1,49}$'),
  name text not null,
  description text not null default '',
  trial_days integer not null default 0 check (trial_days between 0 and 365),
  grace_days integer not null default 0 check (grace_days between 0 and 90),
  active boolean not null default true,
  configured_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table billing_prices (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references billing_plans(id) on delete restrict,
  provider text not null,
  environment text not null check (environment in ('sandbox','production')),
  external_price_id text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor>=0),
  interval text not null check (interval in ('month','year')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (provider,environment,external_price_id),
  unique (plan_id,provider,environment,interval)
);

create table billing_customers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references workspaces(id) on delete restrict,
  provider text not null,
  environment text not null check (environment in ('sandbox','production')),
  external_customer_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider,environment,external_customer_id),
  unique (workspace_id,id)
);

create table billing_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  requested_by uuid not null references auth.users(id) on delete restrict,
  price_id uuid not null references billing_prices(id) on delete restrict,
  idempotency_key text not null,
  provider text not null,
  environment text not null,
  external_session_id text,
  checkout_url text,
  return_url text not null,
  status text not null default 'creating' check (status in ('creating','open','completed','expired','failed')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,idempotency_key),
  unique (provider,environment,external_session_id),
  check (status<>'open' or (checkout_url is not null and external_session_id is not null and expires_at is not null))
);

create table billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references workspaces(id) on delete restrict,
  customer_id uuid,
  plan_id uuid not null references billing_plans(id) on delete restrict,
  price_id uuid references billing_prices(id) on delete restrict,
  provider text not null,
  environment text not null,
  external_subscription_id text not null,
  status text not null check (status in ('trialing','active','past_due','cancelled','expired','paused')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  provider_updated_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,id),
  unique (provider,environment,external_subscription_id),
  foreign key (workspace_id,customer_id) references billing_customers(workspace_id,id) on delete restrict
);

create table billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  environment text not null check (environment in ('sandbox','production')),
  external_event_id text not null,
  event_type text not null,
  event_created_at timestamptz not null,
  received_at timestamptz not null default now(),
  workspace_id uuid references workspaces(id) on delete restrict,
  external_customer_id text,
  external_subscription_id text,
  external_price_id text,
  subscription_status text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  payload_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(payload_summary)='object' and pg_column_size(payload_summary)<=8192),
  signature_fingerprint text not null,
  status text not null default 'pending' check (status in ('pending','processing','processed','ignored','failed','dead_letter')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  processed_at timestamptz,
  unique (provider,environment,external_event_id)
);

create table subscription_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  subscription_id uuid,
  billing_event_id uuid not null references billing_webhook_events(id) on delete restrict,
  consequence_key text not null,
  plan_id uuid references billing_plans(id) on delete restrict,
  status text not null,
  period_start timestamptz,
  period_end timestamptz,
  origin text not null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (billing_event_id,consequence_key),
  foreign key (workspace_id,subscription_id) references billing_subscriptions(workspace_id,id) on delete restrict
);

create table entitlement_policy_versions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references billing_plans(id) on delete restrict,
  version integer not null check (version>0),
  feature_key text not null,
  meter_key text,
  meter_version integer,
  allowance bigint check (allowance is null or allowance>=0),
  enforcement text not null check (enforcement in ('warn','degrade','block')),
  explanation text not null,
  effective_at timestamptz not null default now(),
  configured_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (plan_id,feature_key,version),
  foreign key (meter_key,meter_version) references usage_meter_definitions(meter_key,version) on delete restrict,
  check ((meter_key is null)=(meter_version is null))
);

create table workspace_entitlement_overrides (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  feature_key text not null,
  allowed boolean not null,
  allowance bigint,
  reason text not null,
  expires_at timestamptz not null,
  granted_by uuid not null references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at>created_at)
);

create table onboarding_preferences (
  workspace_id uuid primary key references workspaces(id) on delete restrict,
  dismissed_at timestamptz,
  dismissed_by uuid references auth.users(id) on delete set null,
  reopened_at timestamptz,
  updated_at timestamptz not null default now()
);

create table transactional_notification_templates (
  template_key text not null,
  version integer not null check (version>0),
  subject_template text not null,
  body_template text not null,
  required_variables text[] not null default '{}',
  transactional boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (template_key,version)
);

insert into transactional_notification_templates (template_key,version,subject_template,body_template,required_variables)
values
  ('workspace_invitation',1,'Convite para {{workspace_name}}','Use o link seguro e temporário para aceitar o convite: {{action_url}}',array['workspace_name','action_url']),
  ('connection_expired',1,'A conexão precisa ser renovada','A conexão {{channel_name}} expirou. Reconecte no workspace: {{action_url}}',array['channel_name','action_url']),
  ('payment_failed',1,'Não foi possível confirmar a cobrança','Revise a assinatura pelo portal seguro: {{action_url}}',array['action_url']),
  ('subscription_changed',1,'Sua assinatura foi atualizada','O estado da assinatura mudou para {{subscription_status}}. Consulte os detalhes: {{action_url}}',array['subscription_status','action_url']);

create table transactional_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces(id) on delete restrict,
  event_key text not null,
  recipient_hash text not null,
  encrypted_recipient text not null,
  template_key text not null,
  template_version integer not null,
  variables jsonb not null check (jsonb_typeof(variables)='object' and pg_column_size(variables)<=8192),
  trusted_action_origin text,
  status text not null default 'pending' check (status in ('pending','processing','accepted','failed','dead_letter','bounced')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  provider_message_id text,
  last_error text,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (event_key,recipient_hash,template_key,template_version),
  foreign key (template_key,template_version) references transactional_notification_templates(template_key,version) on delete restrict
);

create table public_status_incidents (
  id uuid primary key default gen_random_uuid(),
  incident_key text not null unique,
  title text not null,
  public_summary text not null,
  status text not null check (status in ('investigating','identified','monitoring','resolved')),
  severity text not null check (severity in ('minor','major','critical')),
  started_at timestamptz not null,
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);

create index billing_event_queue_idx on billing_webhook_events(status,available_at,received_at);
create index subscription_ledger_timeline_idx on subscription_ledger(workspace_id,occurred_at desc);
create index entitlement_override_lookup_idx on workspace_entitlement_overrides(workspace_id,feature_key,expires_at desc) where revoked_at is null;
create index notification_queue_idx on transactional_notification_outbox(status,available_at,created_at);
create index status_incidents_public_idx on public_status_incidents(status,updated_at desc);
create trigger billing_plans_updated_at before update on billing_plans for each row execute function set_updated_at();
create trigger billing_customers_updated_at before update on billing_customers for each row execute function set_updated_at();
create trigger billing_checkout_updated_at before update on billing_checkout_sessions for each row execute function set_updated_at();
create trigger billing_subscriptions_updated_at before update on billing_subscriptions for each row execute function set_updated_at();
create trigger onboarding_preferences_updated_at before update on onboarding_preferences for each row execute function set_updated_at();
create trigger status_incidents_updated_at before update on public_status_incidents for each row execute function set_updated_at();
create trigger subscription_ledger_immutable before update or delete on subscription_ledger for each row execute function reject_immutable_domain_row();
create trigger entitlement_policy_immutable before update or delete on entitlement_policy_versions for each row execute function reject_immutable_domain_row();
create trigger notification_templates_immutable before update or delete on transactional_notification_templates for each row execute function reject_immutable_domain_row();

create or replace function claim_billing_events(p_limit integer default 10)
returns setof billing_webhook_events language sql security definer set search_path=public as $$
  with claimed as (select id from billing_webhook_events where
      (status in ('pending','failed') and available_at<=now() or status='processing' and locked_at<now()-interval '10 minutes') and attempts<8
    order by event_created_at,received_at for update skip locked limit greatest(1,least(p_limit,50)))
  update billing_webhook_events event set status='processing',attempts=attempts+1,locked_at=now()
  from claimed where event.id=claimed.id returning event.*;
$$;

create or replace function apply_billing_event(p_event_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_event billing_webhook_events; v_plan billing_plans; v_price billing_prices; v_customer billing_customers;
  v_subscription billing_subscriptions; v_workspace_id uuid; v_ignored boolean:=false;
begin
  select * into v_event from billing_webhook_events where id=p_event_id for update;
  if not found then raise exception 'BILLING_EVENT_NOT_FOUND' using errcode='P0002'; end if;
  if v_event.status in ('processed','ignored') then return jsonb_build_object('eventId',v_event.id,'duplicate',true); end if;
  select * into v_price from billing_prices where provider=v_event.provider and environment=v_event.environment and external_price_id=v_event.external_price_id;
  if not found then raise exception 'BILLING_PRICE_UNKNOWN' using errcode='22023'; end if;
  select * into v_plan from billing_plans where id=v_price.plan_id;
  if v_event.workspace_id is not null then v_workspace_id:=v_event.workspace_id;
  else select * into v_customer from billing_customers where provider=v_event.provider and environment=v_event.environment and external_customer_id=v_event.external_customer_id;
    v_workspace_id:=v_customer.workspace_id; end if;
  if v_workspace_id is null then raise exception 'BILLING_WORKSPACE_UNKNOWN' using errcode='22023'; end if;
  select * into v_customer from billing_customers where workspace_id=v_workspace_id;
  if not found then
    insert into billing_customers(workspace_id,provider,environment,external_customer_id)
    values(v_workspace_id,v_event.provider,v_event.environment,coalesce(v_event.external_customer_id,'workspace:'||v_workspace_id)) returning * into v_customer;
  end if;
  select * into v_subscription from billing_subscriptions where workspace_id=v_workspace_id for update;
  if found and v_subscription.provider_updated_at>v_event.event_created_at then v_ignored:=true;
  else
    insert into billing_subscriptions(workspace_id,customer_id,plan_id,price_id,provider,environment,external_subscription_id,status,
      current_period_start,current_period_end,trial_ends_at,grace_ends_at,cancel_at_period_end,provider_updated_at)
    values(v_workspace_id,v_customer.id,v_plan.id,v_price.id,v_event.provider,v_event.environment,v_event.external_subscription_id,
      v_event.subscription_status,v_event.current_period_start,v_event.current_period_end,v_event.trial_ends_at,
      case when v_event.subscription_status='past_due' then v_event.event_created_at+make_interval(days=>v_plan.grace_days) else null end,
      v_event.cancel_at_period_end,v_event.event_created_at)
    on conflict(workspace_id) do update set customer_id=excluded.customer_id,plan_id=excluded.plan_id,price_id=excluded.price_id,
      external_subscription_id=excluded.external_subscription_id,status=excluded.status,current_period_start=excluded.current_period_start,
      current_period_end=excluded.current_period_end,trial_ends_at=excluded.trial_ends_at,grace_ends_at=excluded.grace_ends_at,
      cancel_at_period_end=excluded.cancel_at_period_end,provider_updated_at=excluded.provider_updated_at
    returning * into v_subscription;
  end if;
  insert into subscription_ledger(workspace_id,subscription_id,billing_event_id,consequence_key,plan_id,status,period_start,period_end,origin,details,occurred_at)
  values(v_workspace_id,v_subscription.id,v_event.id,case when v_ignored then 'ignored_out_of_order' else 'subscription_state_applied' end,
    v_plan.id,case when v_ignored then v_subscription.status else v_event.subscription_status end,
    v_event.current_period_start,v_event.current_period_end,'authenticated_webhook',jsonb_build_object('eventType',v_event.event_type,'ignoredOutOfOrder',v_ignored),v_event.event_created_at)
  on conflict(billing_event_id,consequence_key) do nothing;
  update billing_webhook_events set workspace_id=v_workspace_id,status=case when v_ignored then 'ignored' else 'processed' end,
    processed_at=now(),locked_at=null where id=v_event.id;
  return jsonb_build_object('workspaceId',v_workspace_id,'subscriptionId',v_subscription.id,'ignoredOutOfOrder',v_ignored);
end;
$$;

create or replace function claim_transactional_notifications(p_limit integer default 10)
returns setof transactional_notification_outbox language sql security definer set search_path=public as $$
  with claimed as (select id from transactional_notification_outbox where
      (status in ('pending','failed') and available_at<=now() or status='processing' and locked_at<now()-interval '10 minutes') and attempts<8
    order by created_at for update skip locked limit greatest(1,least(p_limit,50)))
  update transactional_notification_outbox item set status='processing',attempts=attempts+1,locked_at=now()
  from claimed where item.id=claimed.id returning item.*;
$$;

create or replace function configure_billing_plan(
  p_actor_user_id uuid,p_plan_key text,p_name text,p_description text,p_trial_days integer,p_grace_days integer,
  p_provider text,p_environment text,p_external_price_id text,p_currency text,p_amount_minor bigint,p_interval text,p_entitlements jsonb
)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_plan billing_plans; v_price billing_prices; v_item jsonb; v_version integer;
begin
  if jsonb_typeof(p_entitlements)<>'array' then raise exception 'ENTITLEMENTS_ARRAY_REQUIRED' using errcode='22023'; end if;
  insert into billing_plans(plan_key,name,description,trial_days,grace_days,configured_by)
  values(p_plan_key,p_name,p_description,p_trial_days,p_grace_days,p_actor_user_id)
  on conflict(plan_key) do update set name=excluded.name,description=excluded.description,trial_days=excluded.trial_days,
    grace_days=excluded.grace_days,active=true,configured_by=excluded.configured_by returning * into v_plan;
  insert into billing_prices(plan_id,provider,environment,external_price_id,currency,amount_minor,interval)
  values(v_plan.id,p_provider,p_environment,p_external_price_id,p_currency,p_amount_minor,p_interval)
  on conflict(plan_id,provider,environment,interval) do update set external_price_id=excluded.external_price_id,currency=excluded.currency,amount_minor=excluded.amount_minor,active=true
  returning * into v_price;
  for v_item in select value from jsonb_array_elements(p_entitlements) loop
    select coalesce(max(version),0)+1 into v_version from entitlement_policy_versions
      where plan_id=v_plan.id and feature_key=v_item->>'featureKey';
    insert into entitlement_policy_versions(plan_id,version,feature_key,meter_key,meter_version,allowance,enforcement,explanation,configured_by)
    values(v_plan.id,v_version,v_item->>'featureKey',nullif(v_item->>'meterKey',''),
      case when nullif(v_item->>'meterKey','') is null then null else coalesce((v_item->>'meterVersion')::integer,1) end,
      case when v_item ? 'allowance' and v_item->'allowance'<>'null'::jsonb then (v_item->>'allowance')::bigint else null end,
      v_item->>'enforcement',v_item->>'explanation',p_actor_user_id);
  end loop;
  insert into audit_logs(actor_user_id,actor_type,action,resource_kind,resource_id,metadata)
  values(p_actor_user_id,'platform_admin','billing.plan.configured','billing_plan',v_plan.id::text,
    jsonb_build_object('planKey',p_plan_key,'provider',p_provider,'environment',p_environment,'entitlementCount',jsonb_array_length(p_entitlements)));
  return jsonb_build_object('plan',to_jsonb(v_plan),'price',to_jsonb(v_price));
end;
$$;

alter table billing_plans enable row level security;
alter table billing_prices enable row level security;
alter table billing_customers enable row level security;
alter table billing_checkout_sessions enable row level security;
alter table billing_subscriptions enable row level security;
alter table billing_webhook_events enable row level security;
alter table subscription_ledger enable row level security;
alter table entitlement_policy_versions enable row level security;
alter table workspace_entitlement_overrides enable row level security;
alter table onboarding_preferences enable row level security;
alter table transactional_notification_templates enable row level security;
alter table transactional_notification_outbox enable row level security;
alter table public_status_incidents enable row level security;
create policy billing_plans_read on billing_plans for select to authenticated using(true);
create policy billing_prices_read on billing_prices for select to authenticated using(true);
create policy billing_customers_member_read on billing_customers for select to authenticated using(is_active_workspace_member(workspace_id));
create policy billing_checkout_member_read on billing_checkout_sessions for select to authenticated using(is_active_workspace_member(workspace_id));
create policy billing_subscriptions_member_read on billing_subscriptions for select to authenticated using(is_active_workspace_member(workspace_id));
create policy subscription_ledger_member_read on subscription_ledger for select to authenticated using(is_active_workspace_member(workspace_id));
create policy entitlement_policies_read on entitlement_policy_versions for select to authenticated using(true);
create policy entitlement_overrides_member_read on workspace_entitlement_overrides for select to authenticated using(is_active_workspace_member(workspace_id));
create policy onboarding_member_read on onboarding_preferences for select to authenticated using(is_active_workspace_member(workspace_id));
create policy notification_templates_read on transactional_notification_templates for select to authenticated using(true);
create policy public_incidents_read on public_status_incidents for select to anon,authenticated using(true);
grant select on billing_plans,billing_prices,billing_customers,billing_checkout_sessions,billing_subscriptions,subscription_ledger,entitlement_policy_versions,workspace_entitlement_overrides,onboarding_preferences,transactional_notification_templates,public_status_incidents to authenticated;
grant select on public_status_incidents to anon;
grant all on billing_plans,billing_prices,billing_customers,billing_checkout_sessions,billing_subscriptions,billing_webhook_events,subscription_ledger,entitlement_policy_versions,workspace_entitlement_overrides,onboarding_preferences,transactional_notification_templates,transactional_notification_outbox,public_status_incidents to service_role;
revoke all on function claim_billing_events(integer) from public,anon,authenticated;
revoke all on function apply_billing_event(uuid) from public,anon,authenticated;
revoke all on function claim_transactional_notifications(integer) from public,anon,authenticated;
revoke all on function configure_billing_plan(uuid,text,text,text,integer,integer,text,text,text,text,bigint,text,jsonb) from public,anon,authenticated;
grant execute on function claim_billing_events(integer) to service_role;
grant execute on function apply_billing_event(uuid) to service_role;
grant execute on function claim_transactional_notifications(integer) to service_role;
grant execute on function configure_billing_plan(uuid,text,text,text,integer,integer,text,text,text,text,bigint,text,jsonb) to service_role;

commit;
