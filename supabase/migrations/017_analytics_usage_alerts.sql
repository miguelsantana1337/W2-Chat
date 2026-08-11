begin;

create table analytics_metric_definitions (
  metric_key text not null,
  version integer not null check (version > 0),
  label text not null,
  description text not null,
  unit text not null,
  source_table text not null,
  dedupe_rule text not null,
  excludes_tests boolean not null default true,
  sensitive boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (metric_key, version)
);

insert into analytics_metric_definitions
  (metric_key,version,label,description,unit,source_table,dedupe_rule,excludes_tests)
values
  ('campaign_enrollments',1,'Inscrições','Inscrições lógicas aceitas pela política da campanha.','enrollment','campaign_enrollments','campaign_enrollment.id',true),
  ('executions_started',1,'Execuções iniciadas','Execuções de produção fixadas a uma versão publicada.','execution','flow_executions','flow_execution.id',true),
  ('executions_completed',1,'Execuções concluídas','Execuções encerradas com sucesso.','execution','flow_executions','flow_execution.id + terminal status',true),
  ('executions_failed',1,'Execuções com falha','Execuções encerradas em estado failed.','execution','flow_executions','flow_execution.id + terminal status',true),
  ('executions_cancelled',1,'Execuções canceladas','Execuções canceladas de forma explícita.','execution','flow_executions','flow_execution.id + terminal status',true),
  ('executions_abandoned',1,'Abandono','Execuções aguardando entrada por mais de 24 horas.','execution','flow_executions','flow_execution.id + current state',true),
  ('messages_accepted',1,'Mensagens aceitas','Comandos únicos aceitos pelo provider.','message','outbound_commands','logical_message_key',true),
  ('messages_failed',1,'Mensagens falhas','Comandos em dead letter, falha ou entrega desconhecida.','message','outbound_commands','logical_message_key + current state',true);

create table analytics_daily_metrics (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  bucket_date date not null,
  timezone text not null,
  metric_key text not null,
  definition_version integer not null,
  dimension_key text not null,
  campaign_id uuid,
  trigger_id uuid,
  flow_id uuid,
  flow_version_id uuid,
  flow_version_number integer,
  value bigint not null check (value >= 0),
  source_count bigint not null check (source_count >= 0),
  rebuilt_at timestamptz not null default now(),
  primary key (workspace_id,bucket_date,metric_key,definition_version,dimension_key),
  foreign key (metric_key,definition_version) references analytics_metric_definitions(metric_key,version) on delete restrict,
  foreign key (workspace_id,campaign_id) references campaigns(workspace_id,id) on delete restrict,
  foreign key (workspace_id,trigger_id) references triggers(workspace_id,id) on delete restrict,
  foreign key (workspace_id,flow_version_id) references flow_versions(workspace_id,id) on delete restrict,
  foreign key (workspace_id,flow_id) references flows(workspace_id,id) on delete restrict
);

create table analytics_reconciliation_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  range_from date not null,
  range_to date not null,
  source_count bigint not null,
  aggregate_count bigint not null,
  divergent boolean not null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  completed_at timestamptz not null default now(),
  check (range_to >= range_from)
);

create table analytics_refresh_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  window_key text not null,
  range_from date not null,
  range_to date not null,
  status text not null default 'pending' check (status in ('pending','processing','completed','failed','dead_letter')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (workspace_id,window_key)
);

create table usage_meter_definitions (
  meter_key text not null,
  version integer not null check (version > 0),
  label text not null,
  unit text not null,
  source_table text not null,
  window_kind text not null check (window_kind in ('event','day','month')),
  dedupe_rule text not null,
  estimated_cost_micros bigint not null default 0 check (estimated_cost_micros >= 0),
  active boolean not null default true,
  primary key (meter_key,version)
);

insert into usage_meter_definitions
  (meter_key,version,label,unit,source_table,window_kind,dedupe_rule)
values
  ('active_contacts',1,'Contatos ativos','contact_month','contacts','month','contact.id + calendar month'),
  ('inbound_events',1,'Eventos recebidos','event','webhook_events','event','webhook_event.id'),
  ('executions',1,'Execuções','execution','flow_executions','event','flow_execution.id'),
  ('outbound_messages',1,'Mensagens de saída','message','outbound_commands','event','logical_message_key'),
  ('stored_bytes',1,'Armazenamento privado','byte','lead_media','event','lead_media.id + captured size'),
  ('background_jobs',1,'Jobs processados','job','flow_execution_jobs','event','flow_execution_job.id'),
  ('external_calls',1,'Chamadas externas','call','execution_events','event','execution_event.id');

create table usage_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  meter_key text not null,
  meter_version integer not null,
  logical_unit_key text not null,
  quantity bigint not null check (quantity >= 0),
  occurred_at timestamptz not null,
  source_ref text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  recorded_at timestamptz not null default now(),
  unique (workspace_id,meter_key,meter_version,logical_unit_key),
  foreign key (meter_key,meter_version) references usage_meter_definitions(meter_key,version) on delete restrict
);

create table operational_alert_rules (
  rule_key text not null,
  version integer not null check (version > 0),
  title text not null,
  severity text not null check (severity in ('info','warning','high','critical')),
  threshold jsonb not null check (jsonb_typeof(threshold) = 'object'),
  window_seconds integer not null check (window_seconds between 60 and 2592000),
  owner_role text not null,
  runbook_path text not null,
  active boolean not null default true,
  primary key (rule_key,version)
);

insert into operational_alert_rules
  (rule_key,version,title,severity,threshold,window_seconds,owner_role,runbook_path)
values
  ('queue_lag',1,'Fila acima do orçamento','high','{"seconds":10}',900,'operations','docs/operations/runbooks/queue-lag.md'),
  ('dead_letter',1,'Dead letter detectada','high','{"count":1}',900,'operations','docs/operations/runbooks/dead-letter.md'),
  ('delivery_failure_rate',1,'Taxa de falha de envio elevada','high','{"rate":0.05,"minimum":20}',900,'integrations','docs/operations/runbooks/delivery-failure.md'),
  ('token_invalid',1,'Token ou permissão de canal inválida','critical','{"count":1}',900,'integrations','docs/operations/runbooks/token-invalid.md'),
  ('webhook_degraded',1,'Webhook ou inscrição degradada','high','{"count":1}',900,'integrations','docs/operations/runbooks/webhook-degraded.md'),
  ('usage_anomaly',1,'Uso operacional anômalo','warning','{"multiplier":2,"minimum":100}',86400,'product','docs/operations/runbooks/usage-anomaly.md');

create table operational_alerts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  rule_key text not null,
  rule_version integer not null,
  dedupe_key text not null,
  severity text not null,
  status text not null default 'open' check (status in ('open','acknowledged','resolved')),
  observed_value numeric not null,
  threshold_value numeric not null,
  technical_entity_kind text,
  technical_entity_id text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  occurrence_count integer not null default 1 check (occurrence_count > 0),
  acknowledged_by uuid references auth.users(id) on delete set null,
  acknowledged_at timestamptz,
  resolution_reason text,
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  unique (workspace_id,rule_key,dedupe_key),
  foreign key (rule_key,rule_version) references operational_alert_rules(rule_key,version) on delete restrict
);

create index analytics_daily_filter_idx on analytics_daily_metrics
  (workspace_id,bucket_date,metric_key,campaign_id,flow_id,flow_version_id);
create index analytics_jobs_queue_idx on analytics_refresh_jobs (status,available_at,created_at);
create index usage_ledger_window_idx on usage_ledger (workspace_id,meter_key,occurred_at);
create index operational_alerts_active_idx on operational_alerts (workspace_id,status,severity,last_seen_at desc);

create trigger analytics_definitions_immutable before update or delete on analytics_metric_definitions
for each row execute function reject_immutable_domain_row();
create trigger usage_definitions_immutable before update or delete on usage_meter_definitions
for each row execute function reject_immutable_domain_row();
create trigger usage_ledger_immutable before update or delete on usage_ledger
for each row execute function reject_immutable_domain_row();
create trigger alert_rules_immutable before update or delete on operational_alert_rules
for each row execute function reject_immutable_domain_row();

create or replace function rebuild_analytics_window(
  p_workspace_id uuid, p_from date, p_to date
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_timezone text; v_source bigint; v_aggregate bigint; v_run_id uuid;
begin
  if p_to < p_from or p_to - p_from > 366 then raise exception 'ANALYTICS_RANGE_INVALID' using errcode='22023'; end if;
  select timezone into v_timezone from workspaces where id=p_workspace_id;
  if not found then raise exception 'WORKSPACE_NOT_FOUND' using errcode='P0002'; end if;
  delete from analytics_daily_metrics where workspace_id=p_workspace_id and bucket_date between p_from and p_to;

  insert into analytics_daily_metrics (
    workspace_id,bucket_date,timezone,metric_key,definition_version,dimension_key,
    campaign_id,trigger_id,flow_id,flow_version_id,flow_version_number,value,source_count
  )
  select p_workspace_id,source.bucket_date,v_timezone,source.metric_key,1,
    concat_ws(':',coalesce(source.campaign_id::text,'-'),coalesce(source.trigger_id::text,'-'),source.flow_id,source.flow_version_id),
    source.campaign_id,source.trigger_id,source.flow_id,source.flow_version_id,source.flow_version_number,count(*),count(*)
  from (
    select (execution.started_at at time zone v_timezone)::date bucket_date,'executions_started'::text metric_key,
      execution.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number
    from flow_executions execution join flow_versions version on version.id=execution.flow_version_id and version.workspace_id=execution.workspace_id
    where execution.workspace_id=p_workspace_id and not execution.is_test
      and (execution.started_at at time zone v_timezone)::date between p_from and p_to
    union all
    select (execution.completed_at at time zone v_timezone)::date,
      case execution.status when 'completed' then 'executions_completed' when 'failed' then 'executions_failed' else 'executions_cancelled' end,
      execution.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number
    from flow_executions execution join flow_versions version on version.id=execution.flow_version_id and version.workspace_id=execution.workspace_id
    where execution.workspace_id=p_workspace_id and not execution.is_test and execution.status in ('completed','failed','cancelled')
      and (execution.completed_at at time zone v_timezone)::date between p_from and p_to
    union all
    select (execution.started_at at time zone v_timezone)::date,'executions_abandoned',execution.campaign_id,execution.trigger_id,
      version.flow_id,execution.flow_version_id,version.version_number
    from flow_executions execution join flow_versions version on version.id=execution.flow_version_id and version.workspace_id=execution.workspace_id
    where execution.workspace_id=p_workspace_id and not execution.is_test and execution.status='waiting_input'
      and execution.last_transition_at < now()-interval '24 hours'
      and (execution.started_at at time zone v_timezone)::date between p_from and p_to
  ) source
  group by source.bucket_date,source.metric_key,source.campaign_id,source.trigger_id,source.flow_id,source.flow_version_id,source.flow_version_number;

  insert into analytics_daily_metrics (
    workspace_id,bucket_date,timezone,metric_key,definition_version,dimension_key,
    campaign_id,trigger_id,flow_id,flow_version_id,flow_version_number,value,source_count
  )
  select p_workspace_id,(enrollment.enrolled_at at time zone v_timezone)::date,v_timezone,'campaign_enrollments',1,
    concat_ws(':',enrollment.campaign_id::text,coalesce(execution.trigger_id::text,'-'),coalesce(version.flow_id::text,'-'),coalesce(execution.flow_version_id::text,'-')),
    enrollment.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number,count(*),count(*)
  from campaign_enrollments enrollment
  left join flow_executions execution on execution.enrollment_id=enrollment.id and not execution.is_test
  left join flow_versions version on version.id=execution.flow_version_id
  where enrollment.workspace_id=p_workspace_id and (enrollment.enrolled_at at time zone v_timezone)::date between p_from and p_to
  group by (enrollment.enrolled_at at time zone v_timezone)::date,enrollment.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number;

  insert into analytics_daily_metrics (
    workspace_id,bucket_date,timezone,metric_key,definition_version,dimension_key,
    campaign_id,trigger_id,flow_id,flow_version_id,flow_version_number,value,source_count
  )
  select p_workspace_id,(command.created_at at time zone v_timezone)::date,v_timezone,
    case when command.status='accepted' then 'messages_accepted' else 'messages_failed' end,1,
    concat_ws(':',coalesce(execution.campaign_id::text,'-'),coalesce(execution.trigger_id::text,'-'),coalesce(version.flow_id::text,'-'),coalesce(execution.flow_version_id::text,'-')),
    execution.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number,count(*),count(*)
  from outbound_commands command
  left join flow_executions execution on execution.id=command.flow_execution_id and not execution.is_test
  left join flow_versions version on version.id=execution.flow_version_id
  where command.workspace_id=p_workspace_id and command.status in ('accepted','failed','dead_letter','unknown_delivery')
    and (command.created_at at time zone v_timezone)::date between p_from and p_to
    and (command.flow_execution_id is null or execution.id is not null)
  group by (command.created_at at time zone v_timezone)::date,case when command.status='accepted' then 'messages_accepted' else 'messages_failed' end,
    execution.campaign_id,execution.trigger_id,version.flow_id,execution.flow_version_id,version.version_number;

  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'inbound_events',1,event.id::text,1,event.received_at,'webhook_event:'||event.id from webhook_events event
  where event.workspace_id=p_workspace_id and (event.received_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'executions',1,execution.id::text,1,execution.started_at,'flow_execution:'||execution.id from flow_executions execution
  where execution.workspace_id=p_workspace_id and not execution.is_test and (execution.started_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'outbound_messages',1,command.logical_message_key,1,command.created_at,'outbound_command:'||command.id from outbound_commands command
  where command.workspace_id=p_workspace_id and (command.created_at at time zone v_timezone)::date between p_from and p_to
    and not exists (select 1 from flow_executions execution where execution.id=command.flow_execution_id and execution.is_test) on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'stored_bytes',1,media.id::text,coalesce(media.size_bytes,0),media.received_at,'lead_media:'||media.id from lead_media media
  where media.workspace_id=p_workspace_id and media.capture_status='captured' and (media.received_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'background_jobs',1,job.id::text,1,job.created_at,'flow_job:'||job.id from flow_execution_jobs job
  join flow_executions execution on execution.id=job.execution_id and not execution.is_test
  where job.workspace_id=p_workspace_id and (job.created_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'external_calls',1,event.id::text,1,event.occurred_at,'execution_event:'||event.id from execution_events event
  join flow_executions execution on execution.id=event.execution_id and not execution.is_test
  where event.workspace_id=p_workspace_id and event.event_type in ('webhook_succeeded','webhook_failed')
    and (event.occurred_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;
  insert into usage_ledger (workspace_id,meter_key,meter_version,logical_unit_key,quantity,occurred_at,source_ref)
  select p_workspace_id,'active_contacts',1,contact.id::text||':'||to_char(contact.last_seen_at at time zone v_timezone,'YYYY-MM'),1,
    contact.last_seen_at,'contact:'||contact.id from contacts contact where contact.workspace_id=p_workspace_id
    and (contact.last_seen_at at time zone v_timezone)::date between p_from and p_to on conflict do nothing;

  select count(*) into v_source from flow_executions where workspace_id=p_workspace_id and not is_test
    and (started_at at time zone v_timezone)::date between p_from and p_to;
  select coalesce(sum(source_count),0) into v_aggregate from analytics_daily_metrics
    where workspace_id=p_workspace_id and bucket_date between p_from and p_to and metric_key='executions_started';
  insert into analytics_reconciliation_runs (workspace_id,range_from,range_to,source_count,aggregate_count,divergent,details)
  values (p_workspace_id,p_from,p_to,v_source,v_aggregate,v_source<>v_aggregate,
    jsonb_build_object('metric','executions_started','difference',v_source-v_aggregate)) returning id into v_run_id;
  return jsonb_build_object('reconciliationRunId',v_run_id,'sourceCount',v_source,'aggregateCount',v_aggregate,'divergent',v_source<>v_aggregate);
end;
$$;

create or replace function enqueue_analytics_refresh_jobs()
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  insert into analytics_refresh_jobs (workspace_id,window_key,range_from,range_to)
  select id,to_char(now(),'YYYY-MM-DD-HH24'),(now()-interval '7 days')::date,now()::date
  from workspaces where status='active' on conflict do nothing;
  get diagnostics v_count=row_count; return v_count;
end;
$$;

create or replace function claim_analytics_refresh_jobs(p_limit integer default 5)
returns setof analytics_refresh_jobs language sql security definer set search_path=public as $$
  with claimed as (
    select id from analytics_refresh_jobs where status in ('pending','failed') and available_at<=now()
      and attempts<5 order by created_at for update skip locked limit greatest(1,least(p_limit,20))
  )
  update analytics_refresh_jobs job set status='processing',attempts=attempts+1,locked_at=now()
  from claimed where job.id=claimed.id returning job.*;
$$;

create or replace function evaluate_operational_alerts(p_workspace_id uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare v_hour text:=to_char(date_trunc('hour',now()),'YYYY-MM-DD-HH24'); v_count integer:=0;
  v_value numeric; v_threshold numeric; v_total numeric; v_average numeric; v_entity_id text;
begin
  select id::text,extract(epoch from now()-created_at) into v_entity_id,v_value from webhook_event_jobs
    where workspace_id=p_workspace_id and status in ('pending','processing','failed') order by created_at limit 1; v_threshold:=10;
  if coalesce(v_value,0)>v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'queue_lag',1,v_hour,'high',v_value,v_threshold,'webhook_job',v_entity_id,jsonb_build_object('runbook','docs/operations/runbooks/queue-lag.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value returning 1 into v_count; end if;
  select count(*) into v_value from webhook_event_jobs where workspace_id=p_workspace_id and status='dead_letter';
  select id::text into v_entity_id from webhook_event_jobs where workspace_id=p_workspace_id and status='dead_letter' order by created_at desc limit 1; v_threshold:=1;
  if v_value>=v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'dead_letter',1,v_hour,'high',v_value,v_threshold,'webhook_job',v_entity_id,jsonb_build_object('runbook','docs/operations/runbooks/dead-letter.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value; v_count:=v_count+1; end if;
  select count(*),count(*) filter (where status in ('failed','dead_letter','unknown_delivery')) into v_total,v_value
    from outbound_commands where workspace_id=p_workspace_id and created_at>=now()-interval '15 minutes'; v_threshold:=0.05;
  select id::text into v_entity_id from outbound_commands where workspace_id=p_workspace_id and status in ('failed','dead_letter','unknown_delivery') order by created_at desc limit 1;
  if v_total>=20 and v_value/v_total>v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'delivery_failure_rate',1,v_hour,'high',v_value/v_total,v_threshold,'outbound_command',v_entity_id,jsonb_build_object('sampleSize',v_total,'runbook','docs/operations/runbooks/delivery-failure.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value,metadata=excluded.metadata; v_count:=v_count+1; end if;
  select count(*) into v_value from channel_accounts where workspace_id=p_workspace_id and connection_status in ('expired','revoked','error')
    and health_error_code is not null; v_threshold:=1;
  select id::text into v_entity_id from channel_accounts where workspace_id=p_workspace_id and connection_status in ('expired','revoked','error') and health_error_code is not null order by updated_at desc limit 1;
  if v_value>=v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'token_invalid',1,v_hour,'critical',v_value,v_threshold,'channel_account',v_entity_id,jsonb_build_object('runbook','docs/operations/runbooks/token-invalid.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value; v_count:=v_count+1; end if;
  select count(*) into v_value from channel_accounts where workspace_id=p_workspace_id and connection_status='degraded';
  select id::text into v_entity_id from channel_accounts where workspace_id=p_workspace_id and connection_status='degraded' order by updated_at desc limit 1; v_threshold:=1;
  if v_value>=v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'webhook_degraded',1,v_hour,'high',v_value,v_threshold,'channel_account',v_entity_id,jsonb_build_object('runbook','docs/operations/runbooks/webhook-degraded.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value; v_count:=v_count+1; end if;
  select coalesce(sum(quantity),0) into v_value from usage_ledger where workspace_id=p_workspace_id
    and meter_key in ('inbound_events','executions','outbound_messages','background_jobs','external_calls') and occurred_at>=date_trunc('day',now());
  select coalesce(avg(daily.total),0) into v_average from (
    select date_trunc('day',occurred_at),sum(quantity) total from usage_ledger where workspace_id=p_workspace_id
      and meter_key in ('inbound_events','executions','outbound_messages','background_jobs','external_calls')
      and occurred_at>=date_trunc('day',now())-interval '7 days' and occurred_at<date_trunc('day',now()) group by 1
  ) daily; v_threshold:=greatest(100,v_average*2);
  if v_value>v_threshold then insert into operational_alerts (workspace_id,rule_key,rule_version,dedupe_key,severity,observed_value,threshold_value,technical_entity_kind,technical_entity_id,metadata)
    values (p_workspace_id,'usage_anomaly',1,to_char(date_trunc('day',now()),'YYYY-MM-DD'),'warning',v_value,v_threshold,'workspace',p_workspace_id::text,jsonb_build_object('baselineAverage',v_average,'runbook','docs/operations/runbooks/usage-anomaly.md'))
    on conflict (workspace_id,rule_key,dedupe_key) do update set last_seen_at=now(),occurrence_count=operational_alerts.occurrence_count+1,observed_value=excluded.observed_value,threshold_value=excluded.threshold_value,metadata=excluded.metadata; v_count:=v_count+1; end if;
  return v_count;
end;
$$;

create or replace function summarize_workspace_usage(p_workspace_id uuid,p_from timestamptz,p_to timestamptz)
returns table (meter_key text,meter_version integer,label text,unit text,quantity numeric,estimated_cost_micros numeric)
language sql security definer set search_path=public as $$
  select ledger.meter_key,ledger.meter_version,definition.label,definition.unit,sum(ledger.quantity),
    sum(ledger.quantity*definition.estimated_cost_micros)
  from usage_ledger ledger join usage_meter_definitions definition
    on definition.meter_key=ledger.meter_key and definition.version=ledger.meter_version
  where ledger.workspace_id=p_workspace_id and ledger.occurred_at>=p_from and ledger.occurred_at<p_to
  group by ledger.meter_key,ledger.meter_version,definition.label,definition.unit order by ledger.meter_key;
$$;

alter table analytics_metric_definitions enable row level security;
alter table analytics_daily_metrics enable row level security;
alter table analytics_reconciliation_runs enable row level security;
alter table analytics_refresh_jobs enable row level security;
alter table usage_meter_definitions enable row level security;
alter table usage_ledger enable row level security;
alter table operational_alert_rules enable row level security;
alter table operational_alerts enable row level security;
create policy analytics_definitions_read on analytics_metric_definitions for select to authenticated using (true);
create policy analytics_metrics_member_read on analytics_daily_metrics for select to authenticated using (is_active_workspace_member(workspace_id));
create policy analytics_reconciliation_member_read on analytics_reconciliation_runs for select to authenticated using (is_active_workspace_member(workspace_id));
create policy usage_definitions_read on usage_meter_definitions for select to authenticated using (true);
create policy usage_ledger_member_read on usage_ledger for select to authenticated using (is_active_workspace_member(workspace_id));
create policy alert_rules_read on operational_alert_rules for select to authenticated using (true);
create policy alerts_member_read on operational_alerts for select to authenticated using (is_active_workspace_member(workspace_id));
grant select on analytics_metric_definitions,analytics_daily_metrics,analytics_reconciliation_runs,usage_meter_definitions,usage_ledger,operational_alert_rules,operational_alerts to authenticated;
grant all on analytics_metric_definitions,analytics_daily_metrics,analytics_reconciliation_runs,analytics_refresh_jobs,usage_meter_definitions,usage_ledger,operational_alert_rules,operational_alerts to service_role;
revoke all on function rebuild_analytics_window(uuid,date,date) from public,anon,authenticated;
revoke all on function enqueue_analytics_refresh_jobs() from public,anon,authenticated;
revoke all on function claim_analytics_refresh_jobs(integer) from public,anon,authenticated;
revoke all on function evaluate_operational_alerts(uuid) from public,anon,authenticated;
revoke all on function summarize_workspace_usage(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function rebuild_analytics_window(uuid,date,date) to service_role;
grant execute on function enqueue_analytics_refresh_jobs() to service_role;
grant execute on function claim_analytics_refresh_jobs(integer) to service_role;
grant execute on function evaluate_operational_alerts(uuid) to service_role;
grant execute on function summarize_workspace_usage(uuid,timestamptz,timestamptz) to service_role;

commit;
