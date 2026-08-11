begin;

create extension if not exists pgtap with schema extensions;
select plan(68);

select has_column('public', 'leads', 'workspace_id', 'leads: ownership column exists');
select col_not_null('public', 'leads', 'workspace_id', 'leads: ownership is mandatory');
select has_column('public', 'flows', 'archived_at', 'flows: archive timestamp exists');
select has_table('public', 'flow_test_recipients', 'flow tests: recipient allowlist exists');
select has_table('public', 'saved_segments', 'crm: saved segments exist');
select has_table('public', 'contact_timeline_events', 'crm: contact timeline exists');
select has_table('public', 'conversations', 'inbox: conversations exist');
select has_table('public', 'messages', 'inbox: canonical messages exist');
select has_table('public', 'trigger_versions', 'automation: immutable trigger versions exist');
select has_table('public', 'campaign_versions', 'automation: immutable campaign versions exist');
select has_table('public', 'trigger_routing_decisions', 'automation: routing ledger exists');
select has_table('public', 'beta_pilot_workspaces', 'beta: controlled workspace registry exists');
select has_table('public', 'analytics_metric_definitions', 'analytics: semantic dictionary exists');
select has_table('public', 'analytics_daily_metrics', 'analytics: daily aggregates exist');
select has_table('public', 'analytics_refresh_jobs', 'analytics: async reconciliation jobs exist');
select has_table('public', 'usage_ledger', 'usage: idempotent logical units exist');
select has_table('public', 'operational_alerts', 'operations: alert lifecycle exists');
select has_table('public', 'billing_subscriptions', 'billing: canonical subscription exists');
select has_table('public', 'billing_webhook_events', 'billing: authenticated event inbox exists');
select has_table('public', 'subscription_ledger', 'billing: immutable consequence ledger exists');
select has_table('public', 'entitlement_policy_versions', 'billing: versioned entitlement policies exist');
select has_table('public', 'onboarding_preferences', 'onboarding: resumable visual preference exists');
select has_table('public', 'transactional_notification_outbox', 'notifications: durable idempotent outbox exists');
select has_table('public', 'public_status_incidents', 'status: public incident projection exists');
select has_table('public', 'governance_decisions', 'governance: blocking decisions are explicit');
select has_table('public', 'retention_policy_versions', 'governance: retention policy is versioned');
select has_table('public', 'legal_holds', 'governance: scoped legal holds exist');
select has_table('public', 'retention_jobs', 'governance: retention dry-run and execution jobs exist');
select has_table('public', 'retention_evidence', 'governance: erasure evidence excludes removed data');
select has_table('public', 'data_subject_requests', 'governance: subject requests are traceable');
select has_table('public', 'workspace_deletion_requests', 'governance: workspace deletion has cooling-off');
select has_table('public', 'release_evidence', 'ga: release evidence registry exists');
select has_table('public', 'security_findings', 'security: formal finding lifecycle exists');
select has_table('public', 'resilience_exercises', 'resilience: restore and load exercises exist');
select has_table('public', 'app_review_capabilities', 'meta: commercial capabilities map to evidence');
select has_table('public', 'ga_releases', 'ga: release state machine exists');
select has_table('public', 'ga_rollout_cohorts', 'ga: progressive workspace cohorts exist');
select policies_are('public','data_subject_requests',array['subject_requests_member_read'],'governance/subject: tenant read policy exists');
select policies_are('public','retention_jobs',array['retention_jobs_member_read'],'governance/retention: tenant read policy exists');
select policies_are(
  'public',
  'leads',
  array['tenant_member_select'],
  'leads/select: RLS policy exists'
);

insert into auth.users (id, email)
values
  ('10000000-0000-4000-8000-000000000001', 'user-a@example.test'),
  ('20000000-0000-4000-8000-000000000002', 'user-b@example.test');

insert into workspaces (id, slug, name)
values
  ('a0000000-0000-4000-8000-000000000001', 'workspace-a', 'Workspace A'),
  ('b0000000-0000-4000-8000-000000000002', 'workspace-b', 'Workspace B');

insert into workspace_memberships (workspace_id, user_id, role, status, accepted_at)
values
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'owner', 'active', now()),
  ('b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'viewer', 'active', now());

insert into app_settings (workspace_id, singleton_key, meta_ig_account_id)
values
  ('a0000000-0000-4000-8000-000000000001', 'default', 'ig-account-a'),
  ('b0000000-0000-4000-8000-000000000002', 'default', 'ig-account-b');

insert into channel_accounts (
  id, workspace_id, external_account_id, display_name, connection_status
) values
  ('a4000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'ig-oauth-a', 'OAuth A', 'active'),
  ('b4000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'ig-oauth-b', 'OAuth B', 'active');

insert into channel_credentials (
  channel_account_id, encrypted_access_token, token_fingerprint
) values
  ('a4000000-0000-4000-8000-000000000001', 'encrypted-a', 'fingerprint-a'),
  ('b4000000-0000-4000-8000-000000000002', 'encrypted-b', 'fingerprint-b');

insert into instagram_users (
  id, workspace_id, ig_account_id, instagram_scoped_user_id
) values
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'ig-account-a', 'contact-a'),
  ('b1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'ig-account-b', 'contact-b');

insert into leads (id, workspace_id, instagram_user_id, keyword)
values
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'A'),
  ('b2000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'B');

insert into lead_media (
  id, workspace_id, lead_id, provider_message_id, media_type, storage_path,
  capture_status
) values
  ('a3000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'media-a', 'image', 'a0000000-0000-4000-8000-000000000001/lead/media-a.jpg', 'captured'),
  ('b3000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'media-b', 'image', 'b0000000-0000-4000-8000-000000000002/lead/media-b.jpg', 'captured');

select lives_ok(
  $$select run_legacy_domain_backfill()$$,
  'generic-domain/backfill: first run succeeds'
);

select lives_ok(
  $$select run_legacy_domain_backfill()$$,
  'generic-domain/backfill: second run is idempotent'
);

select throws_ok(
  $$update flow_versions set graph = '{}'::jsonb where workspace_id = 'a0000000-0000-4000-8000-000000000001'$$,
  '42501',
  'IMMUTABLE_DOMAIN_ROW',
  'flow_versions/update: published snapshots are immutable'
);

insert into flows (
  id, workspace_id, name, status, draft_graph
) values (
  'a5000000-0000-4000-8000-000000000001',
  'a0000000-0000-4000-8000-000000000001',
  'Fluxo pgTAP', 'draft',
  '{"schemaVersion":1,"entryNodeId":"start","nodes":[{"id":"start","type":"start","name":"Inicio","position":{"x":0,"y":0},"config":{}},{"id":"end","type":"end","name":"Fim","position":{"x":200,"y":0},"config":{"reason":"done"}}],"edges":[{"id":"edge","source":"start","sourcePort":"next","target":"end"}],"settings":{"maxInternalTransitionsPerRun":50,"onUnhandledMessage":"keep_waiting"}}'
);
insert into flow_versions (
  id, workspace_id, flow_id, version_number, schema_version, graph, content_hash
)
select 'a6000000-0000-4000-8000-000000000001', workspace_id, id, 1, 1,
  draft_graph, repeat('a', 64)
from flows where id = 'a5000000-0000-4000-8000-000000000001';

select lives_ok(
  $$select start_flow_execution(
    'a0000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001',
    'a4000000-0000-4000-8000-000000000001',
    'pgtap:start'
  )$$,
  'flow/start: creates an execution fixed to a version'
);
select lives_ok(
  $$select start_flow_execution(
    'a0000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001',
    'a4000000-0000-4000-8000-000000000001',
    'pgtap:start'
  )$$,
  'flow/start: retry is idempotent'
);
select is(
  (select count(*)::integer from flow_executions where start_idempotency_key = 'pgtap:start'),
  1,
  'flow/start: idempotency creates one row'
);
select lives_ok(
  $$select apply_flow_execution_transition(
    p_workspace_id => 'a0000000-0000-4000-8000-000000000001',
    p_execution_id => (select id from flow_executions where start_idempotency_key = 'pgtap:start'),
    p_expected_lock_version => 1,
    p_idempotency_key => 'pgtap:transition:start',
    p_event_type => 'node_completed', p_node_id => 'start',
    p_next_node_id => 'end', p_next_status => 'running', p_state => '{}'
  )$$,
  'flow/transition: first application succeeds'
);
select lives_ok(
  $$select apply_flow_execution_transition(
    p_workspace_id => 'a0000000-0000-4000-8000-000000000001',
    p_execution_id => (select id from flow_executions where start_idempotency_key = 'pgtap:start'),
    p_expected_lock_version => 1,
    p_idempotency_key => 'pgtap:transition:start',
    p_event_type => 'node_completed', p_node_id => 'start',
    p_next_node_id => 'end', p_next_status => 'running', p_state => '{}'
  )$$,
  'flow/transition: retry does not conflict or duplicate'
);
select is(
  (select count(*)::integer from execution_events event
    join flow_executions execution on execution.id = event.execution_id
    where execution.start_idempotency_key = 'pgtap:start'),
  2,
  'flow/ledger: start and transition exist exactly once'
);

select lives_ok(
  $$select record_contact_inbound_window(
    'a0000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001',
    'message', now()
  )$$,
  'channel/window: inbound message opens the messaging window'
);
select results_eq(
  $$select decision from evaluate_instagram_outbound_policy(
    'a0000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001',
    'ig-oauth-a', 'text', null
  )$$,
  array['allowed'::text],
  'channel/policy: text is allowed inside an inbound window'
);
select lives_ok(
  $$select schedule_flow_execution_wake(
    p_workspace_id => 'a0000000-0000-4000-8000-000000000001',
    p_execution_id => (select id from flow_executions where start_idempotency_key = 'pgtap:start'),
    p_expected_lock_version => 2,
    p_idempotency_key => 'pgtap:delay', p_node_id => 'delay',
    p_next_node_id => 'end', p_state => '{}', p_output_summary => '{}',
    p_wake_at => now() + interval '1 hour', p_wait_reason => 'delay',
    p_dedupe_key => 'pgtap:wake'
  )$$,
  'flow/delay: durable wake is scheduled transactionally'
);
select is(
  (select count(*)::integer from flow_execution_jobs where dedupe_key = 'pgtap:wake'),
  1,
  'flow/delay: one deduplicated job exists'
);

insert into storage.objects (bucket_id, name)
values
  ('lead-media', 'a0000000-0000-4000-8000-000000000001/lead/media-a.jpg'),
  ('lead-media', 'b0000000-0000-4000-8000-000000000002/lead/media-b.jpg');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';

select results_eq(
  $$select id from leads order by id$$,
  array['a2000000-0000-4000-8000-000000000001'::uuid],
  'leads/select/owner: workspace A cannot read workspace B'
);

select is_empty(
  $$select id from leads where id = 'b2000000-0000-4000-8000-000000000002'$$,
  'leads/select-by-id/owner: foreign UUID is invisible'
);

select throws_ok(
  $$update leads set full_name = 'cross-tenant' where id = 'b2000000-0000-4000-8000-000000000002'$$,
  '42501',
  'permission denied for table leads',
  'leads/update/owner: Data API mutation is backend-only'
);

select throws_ok(
  $$select * from app_settings$$,
  '42501',
  'permission denied for table app_settings',
  'app_settings/select/owner: encrypted secrets are not exposed'
);

select results_eq(
  $$select name from storage.objects order by name$$,
  array['a0000000-0000-4000-8000-000000000001/lead/media-a.jpg'::text],
  'storage/select/owner: own workspace prefix is visible'
);

select is_empty(
  $$select name from storage.objects where name like 'b0000000-%'$$,
  'storage/select/owner: foreign workspace prefix is invisible'
);

select policies_are(
  'public',
  'channel_accounts',
  array['channel_accounts_member_select'],
  'channel_accounts/select: workspace membership policy exists'
);

select results_eq(
  $$select external_account_id from channel_accounts order by external_account_id$$,
  array['ig-oauth-a'::text],
  'channel_accounts/select/owner: own OAuth connection is visible'
);

select is_empty(
  $$select id from channel_accounts where external_account_id = 'ig-oauth-b'$$,
  'channel_accounts/select/owner: foreign OAuth connection is invisible'
);

select throws_ok(
  $$select * from channel_credentials$$,
  '42501',
  'permission denied for table channel_credentials',
  'channel_credentials/select/owner: encrypted credential is backend-only'
);

select throws_ok(
  $$select * from unrouted_webhook_events$$,
  '42501',
  'permission denied for table unrouted_webhook_events',
  'unrouted_webhook_events/select/owner: global routing diagnostics are backend-only'
);

select results_eq(
  $$select id from contacts order by id$$,
  array['a1000000-0000-4000-8000-000000000001'::uuid],
  'contacts/select/owner: migrated contact is isolated to workspace A'
);

select is_empty(
  $$select id from contacts where workspace_id = 'b0000000-0000-4000-8000-000000000002'$$,
  'contacts/select/owner: migrated contact from workspace B is invisible'
);

reset role;
update workspace_memberships
set status = 'disabled'
where workspace_id = 'a0000000-0000-4000-8000-000000000001'
  and user_id = '10000000-0000-4000-8000-000000000001';
set local role authenticated;

select is_empty(
  $$select id from leads$$,
  'leads/select/disabled: removed membership loses access immediately'
);

select is_empty(
  $$select name from storage.objects$$,
  'storage/select/disabled: removed membership loses media access immediately'
);

select * from finish();
rollback;
