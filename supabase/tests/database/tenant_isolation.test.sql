begin;

create extension if not exists pgtap with schema extensions;
select plan(21);

select has_column('public', 'leads', 'workspace_id', 'leads: ownership column exists');
select col_not_null('public', 'leads', 'workspace_id', 'leads: ownership is mandatory');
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
