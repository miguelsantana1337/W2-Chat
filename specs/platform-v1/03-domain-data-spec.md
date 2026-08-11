# 03 — Domain and data specification

## 1. Objetivo

Definir o modelo lógico mínimo da V1, seus limites de ownership, invariantes, índices e estratégia de migração. Os nomes são propostos; alterações durante implementação exigem atualização desta spec e da rastreabilidade.

## 2. Glossário de domínio

| Termo | Definição |
|---|---|
| Workspace | Tenant comercial isolado que possui membros, canais, contatos e automações |
| Member | Usuário autorizado a atuar em um workspace com papel definido |
| Channel account | Conta externa conectada, inicialmente um Instagram profissional |
| Contact | Pessoa conhecida dentro de um workspace |
| Contact identity | Identificador de um contato em um canal externo |
| Campaign | Agrupamento operacional de gatilhos, fluxo, vigência e métricas |
| Flow | Identidade editável de uma automação |
| Flow draft | Estado mutável do editor |
| Flow version | Snapshot imutável publicado |
| Trigger | Regra que inicia uma versão/fluxo diante de evento |
| Execution | Instância durável de uma versão para um contato/campanha |
| Conversation | Linha de atendimento entre workspace e contato por canal |
| Message | Registro de conteúdo recebido ou comando/resultado enviado |
| Inbound event | Evento autenticado vindo de provedor |
| Outbox message | Comando durável para tentativa de envio externo |
| Scheduled job | Ação futura ou retry que precisa acordar sem processo residente |
| Dead letter | Evento/job que esgotou política automática e exige revisão |

## 3. Mapa de entidades

```mermaid
erDiagram
    WORKSPACES ||--o{ WORKSPACE_MEMBERSHIPS : has
    USER_PROFILES ||--o{ WORKSPACE_MEMBERSHIPS : joins
    WORKSPACES ||--o{ CHANNEL_ACCOUNTS : owns
    WORKSPACES ||--o{ CONTACTS : owns
    CONTACTS ||--o{ CONTACT_IDENTITIES : has
    CHANNEL_ACCOUNTS ||--o{ CONTACT_IDENTITIES : scopes
    WORKSPACES ||--o{ CUSTOM_FIELD_DEFINITIONS : defines
    CONTACTS ||--o{ CONTACT_FIELD_VALUES : stores
    CUSTOM_FIELD_DEFINITIONS ||--o{ CONTACT_FIELD_VALUES : types
    WORKSPACES ||--o{ TAGS : defines
    CONTACTS ||--o{ CONTACT_TAGS : tagged
    TAGS ||--o{ CONTACT_TAGS : applied
    WORKSPACES ||--o{ FLOWS : owns
    FLOWS ||--o{ FLOW_VERSIONS : publishes
    WORKSPACES ||--o{ CAMPAIGNS : owns
    CAMPAIGNS ||--o{ TRIGGERS : activates
    FLOWS ||--o{ TRIGGERS : starts
    CONTACTS ||--o{ CAMPAIGN_ENROLLMENTS : enrolls
    CAMPAIGNS ||--o{ CAMPAIGN_ENROLLMENTS : contains
    FLOW_VERSIONS ||--o{ FLOW_EXECUTIONS : runs
    CONTACTS ||--o{ FLOW_EXECUTIONS : participates
    FLOW_EXECUTIONS ||--o{ EXECUTION_EVENTS : records
    CONTACTS ||--o{ CONVERSATIONS : converses
    CHANNEL_ACCOUNTS ||--o{ CONVERSATIONS : carries
    CONVERSATIONS ||--o{ MESSAGES : contains
    FLOW_EXECUTIONS ||--o{ OUTBOX_MESSAGES : emits
    FLOW_EXECUTIONS ||--o{ SCHEDULED_JOBS : schedules
    WORKSPACES ||--o{ MEDIA_ASSETS : owns
    WORKSPACES ||--o{ AUDIT_LOGS : audits
    WORKSPACES ||--o{ USAGE_EVENTS : meters
    WORKSPACES ||--o| SUBSCRIPTIONS : billed
```

## 4. Ownership

### 4.1 Globais de plataforma

- `user_profiles`;
- catálogo de planos;
- versões de schema de nós;
- templates oficiais;
- registros administrativos W2 estritamente necessários.

### 4.2 Obrigatoriamente associados a workspace

Todos os demais dados comerciais e operacionais. Quando uma tabela é alcançável apenas por FK, ainda deve possuir `workspace_id` se isso simplificar RLS, índices e auditoria sem risco de inconsistência. Nesse caso, triggers/constraints validam que o parent pertence ao mesmo workspace.

## 5. Catálogo de tabelas

### 5.1 `workspaces`

Campos principais:

- `id uuid pk`;
- `slug text unique`;
- `name text`;
- `status workspace_status` (`active`, `suspended`, `pending_deletion`, `deleted`);
- `timezone text`;
- `locale text default 'pt-BR'`;
- `settings jsonb` para preferências não sensíveis e validadas;
- timestamps.

Invariantes:

- slug normalizado e não reutilizado imediatamente após exclusão;
- suspensão bloqueia mutações e envios, preservando leitura administrativa conforme papel;
- exclusão é processo assíncrono, não `DELETE` direto da UI.

### 5.2 `user_profiles`

- `id uuid pk references auth.users`;
- `display_name`;
- `status`;
- timestamps.

Não armazena senha ou segredo de autenticação.

### 5.3 `workspace_memberships`

- `workspace_id`;
- `user_id`;
- `role membership_role`;
- `status` (`invited`, `active`, `disabled`);
- `invited_by`, `accepted_at`;
- unique `(workspace_id, user_id)`.

O último owner ativo não pode ser removido ou rebaixado sem transferir ownership.

### 5.4 `workspace_invitations`

- token armazenado como hash;
- email normalizado;
- papel;
- expiração;
- status de uso;
- uso único.

### 5.5 `channel_accounts`

- `id`, `workspace_id`;
- `provider` (`instagram` na V1);
- `external_account_id`;
- `username`, `display_name`;
- `connection_status`;
- `permissions text[]`;
- `token_expires_at`, `last_health_check_at`;
- `subscription_state jsonb` sanitizado;
- timestamps;
- unique `(provider, external_account_id)` para impedir vínculo simultâneo ambíguo.

### 5.6 `channel_credentials`

- `channel_account_id pk`;
- `encrypted_access_token`;
- `encryption_version`;
- `token_fingerprint`;
- `rotated_at`;
- metadados não secretos.

Sem acesso para papéis de aplicação via Data API; somente serviço confiável.

### 5.7 `contacts`

- `id`, `workspace_id`;
- `display_name`, `email_normalized`, `phone_e164` quando coletados;
- `status` (`active`, `opted_out`, `blocked`, `anonymized`);
- `first_seen_at`, `last_seen_at`;
- `created_source`;
- timestamps.

Não há unicidade global de e-mail/telefone. Regras de merge devem ser explícitas.

### 5.8 `contact_identities`

- `id`, `workspace_id`, `contact_id`, `channel_account_id`;
- `provider`;
- `external_contact_id`;
- `username`, `profile_snapshot jsonb` sanitizado;
- `last_interaction_at`;
- unique `(channel_account_id, external_contact_id)`.

### 5.9 `custom_field_definitions`

- `id`, `workspace_id`;
- `key`, `label`, `type`;
- `validation jsonb`;
- `is_sensitive`, `is_archived`;
- unique `(workspace_id, key)`.

### 5.10 `contact_field_values`

- `workspace_id`, `contact_id`, `field_definition_id`;
- `value jsonb` validado pelo tipo;
- `source_execution_id` opcional;
- timestamps;
- unique `(contact_id, field_definition_id)`.

Índices específicos podem ser adicionados para campos marcados como filtráveis; não criar índice genérico indiscriminado em todo JSON.

### 5.11 `tags` e `contact_tags`

`tags`:

- `id`, `workspace_id`, `name`, `color`, `archived_at`;
- unique case-insensitive `(workspace_id, name)`.

`contact_tags`:

- `workspace_id`, `contact_id`, `tag_id`;
- `applied_by_type`, `applied_by_id`, `applied_at`;
- unique `(contact_id, tag_id)`.

### 5.12 `flows`

- `id`, `workspace_id`;
- `name`, `description`;
- `status` (`draft`, `published`, `archived`);
- `published_version_id` nullable;
- `draft_graph jsonb`;
- `draft_revision bigint` para optimistic concurrency;
- `created_by`, `updated_by`;
- timestamps.

### 5.13 `flow_versions`

- `id`, `workspace_id`, `flow_id`;
- `version_number integer`;
- `schema_version integer`;
- `graph jsonb`;
- `content_hash text`;
- `published_by`, `published_at`;
- `source_version_id` opcional para rollback/duplicação;
- unique `(flow_id, version_number)`;
- unique `(flow_id, content_hash)` opcional para evitar publicação idêntica acidental.

Imutável após insert. Correções geram nova versão.

### 5.14 `campaigns`

- `id`, `workspace_id`;
- `name`, `status` (`draft`, `active`, `paused`, `completed`, `archived`);
- `starts_at`, `ends_at`;
- `reentry_policy jsonb`;
- timestamps.

### 5.15 `triggers`

- `id`, `workspace_id`, `campaign_id` opcional, `flow_id`;
- `type`;
- `config jsonb`;
- `priority integer`;
- `is_active`;
- `published_flow_version_id` ou resolução atômica documentada;
- timestamps.

Um trigger ativo sempre aponta para versão publicada válida.

### 5.16 `campaign_enrollments`

- `id`, `workspace_id`, `campaign_id`, `contact_id`;
- `entry_key` derivada da política de reentrada;
- `source_event_id`;
- `status`;
- timestamps;
- unique `(campaign_id, contact_id, entry_key)`.

### 5.17 `flow_executions`

- `id`, `workspace_id`, `flow_version_id`, `contact_id`;
- `campaign_id`, `enrollment_id`, `conversation_id` opcionais;
- `status execution_status`;
- `current_node_id`;
- `state jsonb` para variáveis de execução validadas;
- `wait_reason`, `wake_at`;
- `started_at`, `last_transition_at`, `completed_at`;
- `is_test boolean`;
- `cancelled_by`, `failure_code`;
- `lock_version bigint`;
- índices por workspace/status/wake e contato/status.

### 5.18 `execution_events`

Append-only:

- `id`, `workspace_id`, `execution_id`;
- `sequence bigint` único por execução;
- `event_type`;
- `node_id`;
- `source_event_id`;
- `idempotency_key` unique;
- `input_summary`, `output_summary` sanitizados;
- `error_code`, `attempt`;
- `occurred_at`.

Payloads secretos ou respostas completas de integração não entram nesta tabela.

### 5.19 `conversations`

- `id`, `workspace_id`, `channel_account_id`, `contact_id`;
- `status` (`open`, `waiting`, `resolved`, `blocked`);
- `automation_status` (`active`, `paused_by_human`, `paused_policy`, `none`);
- `assigned_to`;
- `last_message_at`, `last_inbound_at`;
- `messaging_window_expires_at` quando conhecido;
- unique parcial para uma conversa ativa por contato/canal conforme semântica do provider.

### 5.20 `messages`

- `id`, `workspace_id`, `conversation_id`;
- `direction` (`inbound`, `outbound`);
- `sender_type` (`contact`, `automation`, `human`, `system`);
- `provider_message_id`;
- `logical_message_key`;
- `content jsonb` com schema e conteúdo necessário;
- `status`;
- `flow_execution_id`, `node_id`, `operator_user_id` opcionais;
- `provider_occurred_at`, `created_at`;
- uniques condicionais para IDs do provider e logical key.

### 5.21 `inbound_events`

- envelope descrito em `02-system-spec.md`;
- `raw_payload` ou referência segura;
- `status`, `ignore_reason`, `attempt_count`, `next_attempt_at`;
- `lease_until`, `last_error_code`;
- unique `(channel_account_id, provider_event_id)`.

Se Supabase Queues for adotado, a tabela continua como ledger; a fila transporta o ID.

### 5.22 `outbox_messages`

- `id`, `workspace_id`, `channel_account_id`;
- `conversation_id`, `contact_identity_id`, `execution_id`;
- `logical_message_key unique`;
- `payload jsonb` validado;
- `status`, `attempt_count`, `next_attempt_at`, `lease_until`;
- `provider_message_id`, `delivery_certainty`;
- `last_error_code`;
- timestamps.

### 5.23 `scheduled_jobs`

- `id`, `workspace_id`;
- `kind` (`execution_wake`, `event_retry`, `outbox_retry`, `retention`, `export`, `health_check`);
- `dedupe_key unique`;
- `run_at`, `status`, `attempt_count`, `lease_until`;
- `payload jsonb` pequeno e referencial;
- timestamps.

Jobs grandes referenciam objetos, não duplicam snapshots sensíveis.

### 5.24 `media_assets`

- `id`, `workspace_id`, `contact_id`, `conversation_id`, `message_id`;
- `bucket`, `object_path`;
- `sha256`, `size_bytes`, `content_type`;
- `source_provider`, `capture_status`;
- `retention_until`, `deleted_at`;
- timestamps.

Bucket privado e path prefixado por workspace.

### 5.25 `audit_logs`

Append-only:

- `id`, `workspace_id` nullable apenas para ações globais;
- `actor_type`, `actor_id`;
- `action`, `target_type`, `target_id`;
- `result`;
- `request_id`;
- `metadata jsonb` sanitizado;
- `created_at`.

### 5.26 `usage_events` e agregados

`usage_events` append-only com quantidade e unidade; jobs criam agregados diários por workspace. Nunca armazenar corpo de mensagem em métrica.

### 5.27 `subscriptions`

- `workspace_id unique`;
- `provider_customer_id`, `provider_subscription_id`;
- `plan_code`, `status`, `trial_ends_at`, `current_period_end`;
- `cancel_at_period_end`, `grace_until`;
- timestamps.

IDs externos são únicos e webhooks usam ledger idempotente separado.

### 5.28 `data_subject_requests`

- `id`, `workspace_id`, `contact_id` opcional;
- `request_type`;
- `status`, `requested_at`, `due_at`, `completed_at`;
- `verification_state`;
- `result_ref`;
- auditoria de operador.

## 6. Formato do grafo publicado

```json
{
  "schemaVersion": 1,
  "entryNodeId": "start_1",
  "nodes": [
    {
      "id": "start_1",
      "type": "start",
      "name": "Início",
      "position": { "x": 0, "y": 0 },
      "config": {}
    },
    {
      "id": "question_phone",
      "type": "question",
      "name": "Capturar WhatsApp",
      "position": { "x": 240, "y": 0 },
      "config": {
        "message": "Qual é o seu WhatsApp com DDD?",
        "answerType": "phone",
        "saveTo": "contact.phone",
        "invalidReply": "Envie um telefone válido com DDD."
      }
    }
  ],
  "edges": [
    {
      "id": "edge_1",
      "source": "start_1",
      "sourcePort": "next",
      "target": "question_phone"
    }
  ],
  "settings": {
    "maxInternalTransitionsPerRun": 50,
    "onUnhandledMessage": "keep_waiting"
  }
}
```

O snapshot publicado inclui somente configurações necessárias à execução. Metadados visuais podem permanecer no mesmo snapshot, mas não afetam semântica.

## 7. Validação de publicação

O validador deve produzir lista de erros e warnings com `nodeId`/`edgeId`:

- schema suportado;
- IDs únicos;
- entry node único;
- tipos conhecidos;
- configs válidas;
- arestas e portas existentes;
- nós alcançáveis;
- saídas obrigatórias;
- variáveis existentes e tipo compatível;
- subfluxos existentes e sem recursão;
- gatilhos compatíveis com canal;
- templates dentro dos limites do provider;
- ciclos somente quando explicitamente suportados e limitados;
- segredos referenciados existentes sem revelar valores.

Warnings não bloqueantes incluem nó de fim ausente em ramo deliberadamente contínuo, mensagem extensa próxima ao limite e campo sensível sem política de retenção específica.

## 8. Estados e transições

### 8.1 Workspace

- `active -> suspended -> active` por operação autorizada;
- `active|suspended -> pending_deletion -> deleted`;
- `pending_deletion -> active` somente durante janela de cancelamento definida.

### 8.2 Canal

- `pending -> connected` após OAuth + health + subscription;
- `connected -> attention_required` por permissão/health parcial;
- `connected|attention_required -> expired|revoked|error`;
- qualquer não desconectado -> `disconnected` por ação explícita;
- reconexão cria auditoria e retorna a `connected` após verificação.

### 8.3 Fluxo

- novo fluxo possui draft;
- `draft -> published` cria versão;
- edição posterior mantém published version e altera somente draft;
- `published -> archived` desativa novos triggers, sem cancelar execuções automaticamente;
- rollback cria nova versão.

### 8.4 Campanha

- `draft -> active` exige trigger ativo e versão publicada;
- `active -> paused|completed`;
- `paused -> active|completed`;
- `completed -> archived`;
- arquivamento não apaga inscrições.

### 8.5 Execução

Transições somente pelo motor/command handler. Alterar status manualmente no banco não é operação suportada.

## 9. RLS e políticas

### Estratégia

- Usuário autenticado acessa linhas cujo `workspace_id` está em membership ativa.
- Políticas diferenciam leitura e mutação por papel quando acesso direto via Data API existir.
- Operações complexas usam API/RPC security invoker ou funções estreitamente definidas.
- `service_role` fica em backend confiável, mas repositories ainda exigem `workspace_id` explícito.
- Console de plataforma usa papel separado e funções auditadas; não depende de bypass informal.
- Storage replica a mesma separação por path e políticas.

### Teste obrigatório

Para cada tabela exposta:

1. member A lê o próprio workspace;
2. member A não lê workspace B;
3. member A não insere workspace B;
4. papel insuficiente não muta;
5. membership removida perde acesso imediatamente;
6. serviço confiável executa somente operação esperada.

## 10. Índices prioritários

- todas as FKs usadas em cascata/joins;
- `workspace_memberships(user_id, status)`;
- `channel_accounts(provider, external_account_id)` unique;
- `contact_identities(channel_account_id, external_contact_id)` unique;
- `contacts(workspace_id, last_seen_at desc)`;
- `flows(workspace_id, status, updated_at desc)`;
- `triggers(channel_account_id, type, is_active)` ou chave equivalente;
- `flow_executions(workspace_id, status, wake_at)`;
- `flow_executions(contact_id, status, last_transition_at)`;
- `execution_events(execution_id, sequence)` unique;
- `conversations(workspace_id, status, last_message_at desc)`;
- `messages(conversation_id, provider_occurred_at, id)`;
- `inbound_events(status, next_attempt_at)`;
- `outbox_messages(status, next_attempt_at)`;
- `scheduled_jobs(status, run_at)`;
- `audit_logs(workspace_id, created_at desc)`;
- agregados analíticos por workspace/data/flow.

Índices finais devem ser confirmados com `EXPLAIN` e perfil de carga, não apenas por intuição.

## 11. Retenção proposta para decisão

| Classe | Proposta inicial | Observação |
|---|---:|---|
| Payload bruto de webhook | 30 dias | Minimizar após diagnóstico |
| Ledger normalizado de evento | 180 dias | Pode ser agregado/anonimizado depois |
| Mensagens e contatos ativos | Enquanto contrato/finalidade permitir | Política do workspace e base aplicável |
| Mídia recebida | 90 dias por padrão | Configurável dentro das regras comerciais |
| Logs técnicos | 30 dias | Sem corpo de mensagem/segredo |
| Auditoria | 1 ano | Validar com jurídico e contrato |
| Métricas agregadas anonimizadas | Prazo comercial definido | Sem reidentificação prática |
| Exportações geradas | 24 horas | URL de uso único/curto |

Esses prazos são propostas de produto, não conclusão jurídica. Precisam de revisão antes de `GATE-GA`.

## 12. Migração do schema atual

### Etapa D1 — Preparar

- criar workspaces e workspace inicial;
- criar memberships e auth;
- adicionar `workspace_id` às estruturas atuais;
- backfill e constraints;
- provar isolamento.

### Etapa D2 — Generalizar identidade

- migrar `instagram_users` para `contacts + contact_identities`;
- migrar `leads` para campanha inicial, enrollment e execution correspondente;
- preservar IDs antigos em tabela de mapeamento temporária/auditoria.

### Etapa D3 — Generalizar configuração

- migrar `app_settings` para `channel_accounts`, credenciais e workspace settings;
- transformar mensagens do sorteio em `draft_graph` de template;
- publicar primeira `flow_version`.

### Etapa D4 — Introduzir ledger/fila/outbox

- eventos novos entram no ledger novo;
- compatibilidade lê antigos enquanto necessário;
- envios passam pela outbox;
- remover worker antigo somente após reconciliação e gate.

### Etapa D5 — Cortar legado

- comparar contagens, estados e amostras;
- congelar writes legados;
- remover dual-write;
- manter views/exports temporários se necessários;
- nunca apagar tabelas antigas no mesmo deploy do corte.

## 13. Dados de teste

- fixtures usam identidades e conteúdo sintéticos;
- nenhum token ou payload real entra no repositório;
- testes multi-tenant sempre criam ao menos workspaces A e B;
- testes de migração partem de snapshot mínimo do schema atual;
- payloads Meta são exemplos sanitizados e versionados;
- teste de mídia usa arquivos pequenos, seguros e gerados para o teste.

