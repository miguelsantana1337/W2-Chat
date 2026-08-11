# Isolamento multi-tenant

## Regra de ownership

Todo objeto comercial possui `workspace_id uuid not null`. Índices de consulta
começam pelo tenant e triggers comparam o ownership do filho com o pai. Uma
tentativa de associar, por exemplo, mídia do workspace B a lead do workspace A
falha com `TENANT_OWNERSHIP_MISMATCH`.

O `workspace_id` do cookie é apenas uma preferência. Em cada request privado, o
servidor revalida usuário, membership ativa, status do workspace e papel. Depois,
rotas e repositories recebem o ID explicitamente; inclusive buscas por UUID
aplicam `eq("workspace_id", workspaceId)` porque a aplicação usa service role.

## Webhooks e workers globais

Workers de webhook, outbox e captura são componentes de sistema, não requests de
usuário. Eles podem reivindicar filas globalmente, porém cada claim retorna o
`workspace_id`, locks usam chave composta `(workspace_id, conversation_key)` e
todo processamento carrega configurações, dados e namespace de Storage desse
ownership.

O webhook nunca aceita workspace enviado pelo cliente. Depois de validar HMAC,
o backend resolve `ig_account_id -> workspace_id` por um mapeamento único em
`app_settings`; a função transacional de enqueue repete essa conferência. Eventos
de contas válidas mas ainda não conectadas são reconhecidos sem executar fluxo.
Essa tabela é a ponte legada até `channel_accounts` do Sprint 5.

## RLS e Data API

RLS lê `auth.uid()` e exige membership ativa. Dados de leads podem ser lidos por
membros do tenant; filas operacionais exigem owner, admin ou operator. Escritas
comerciais não são concedidas diretamente a `authenticated`: passam pela API,
autorização de papel e RPCs transacionais.

O bucket `lead-media` é privado. O primeiro segmento do objeto é sempre o UUID do
workspace e a policy de Storage valida esse segmento. URLs assinadas são emitidas
somente após uma busca por `(workspace_id, media_id)` e uma segunda validação do
prefixo.

## Controle da plataforma W2

`platform_admin_users` é uma autorização independente. Ser owner de um cliente
não cria acesso W2. `/platform-console` lista apenas saúde agregada. Qualquer
diagnóstico adicional exige uma concessão temporária com motivo, expiração máxima
de oito horas e auditoria no workspace. Corpos de mensagens não fazem parte desse
contrato.

## Auditoria

`audit_logs`, `settings_audit_log` e `operation_audit_log` rejeitam `UPDATE` e
`DELETE` por trigger. Toda concessão de suporte registra ator, motivo, request e
expiração. Replays tenant-scoped mantêm referência ao item e ao operador.
