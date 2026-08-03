begin;

create table app_settings (
  singleton_key text primary key default 'default' check (singleton_key = 'default'),
  workspace_name text not null default 'W2 Chat',
  public_base_url text,
  meta_graph_base_url text not null default 'https://graph.instagram.com'
    check (meta_graph_base_url in ('https://graph.instagram.com', 'https://graph.facebook.com')),
  meta_api_version text not null default 'v23.0' check (meta_api_version ~ '^v[0-9]+\.[0-9]+$'),
  meta_ig_account_id text,
  meta_access_token_encrypted text,
  meta_app_secret_encrypted text,
  meta_verify_token_encrypted text,
  giveaway_keyword text not null default 'SORTEIO',
  required_instagram_profiles text[] not null default '{}',
  welcome_message text not null default 'Olá! Vi seu comentário com {{keyword}}. 🎁 Para participar, responda esta mensagem com seu nome completo.',
  ask_whatsapp_message text not null default 'Ótimo! Qual é o seu WhatsApp com DDD?',
  ask_city_message text not null default 'Em qual cidade você mora?',
  ask_neighborhood_message text not null default 'E qual é o seu bairro?',
  ask_gift_recipient_message text not null default 'Para finalizar: quem você quer presentear?',
  final_instructions text not null default 'Agora siga os perfis acima e envie aqui um print mostrando que concluiu essa etapa.',
  proof_reminder_message text not null default 'Para concluir, envie uma imagem (print) mostrando que você seguiu os perfis.',
  proof_received_message text not null default 'Print recebido! ✅ Seu cadastro está aguardando validação da nossa equipe.',
  already_received_message text not null default 'Seu print já foi recebido e continua aguardando validação. ✅',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table settings_audit_log (
  id uuid primary key default gen_random_uuid(),
  changed_fields text[] not null,
  changed_by text not null default 'admin_panel',
  changed_at timestamptz not null default now()
);

create trigger app_settings_set_updated_at
before update on app_settings
for each row execute function set_updated_at();

alter table app_settings enable row level security;
alter table settings_audit_log enable row level security;

grant all on table app_settings, settings_audit_log to service_role;

commit;

