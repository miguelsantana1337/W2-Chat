# Domínio genérico da plataforma

Este documento descreve a primeira camada genérica que convive com a automação
legada do sorteio. A migração de referência é
`supabase/migrations/010_generic_domain_and_legacy_backfill.sql`.

## Separação de responsabilidades

- `contacts` representa a pessoa dentro de um workspace.
- `contact_identities` representa uma identidade externa em uma conta de canal.
- `campaign_enrollments` representa uma participação, sem duplicar o contato.
- `flows` contém somente o rascunho editável; `flow_versions` contém snapshots
  publicados e imutáveis.
- `triggers` sempre fixa uma versão publicada quando está ativo.
- preferências e eventos de comunicação aplicam opt-out/bloqueio antes da outbox
  e novamente antes de cada tentativa de envio.

Toda referência de domínio que cruza tabelas usa também `workspace_id`. Um UUID
globalmente válido não é suficiente para relacionar linhas de tenants distintos.

## Identidade

A chave da identidade é `(channel_account_id, external_contact_id)`. E-mail,
telefone e username não provocam merge automático. `resolve_contact_identity`
serializa criações concorrentes com advisory lock, sanitiza o snapshot e não
sobrepõe o nome mantido manualmente.

## Campos e tags

Campos aceitam os tipos `text`, `number`, `boolean`, `date`, `datetime`, `phone`,
`email` e `url`, com validação no serviço e no banco. A chave é estável; mudar o
label não altera o contrato usado nos grafos. Campos e tags são arquivados, não
apagados, e preservam a origem da atribuição.

## Draft e publicação

O cliente envia `expectedRevision` ao salvar ou publicar. Uma revisão obsoleta
retorna `FLOW_REVISION_CONFLICT` e inclui o rascunho atual para recuperação. A
publicação grava grafo, versão do schema, SHA-256, autor e data. Updates e deletes
de uma versão publicada são rejeitados por trigger append-only.

## Campanhas e reentrada

O ciclo válido é:

```text
draft -> active -> paused -> active
  |         |         |
  +------> archived <-+
            ^
active/paused -> completed -> archived
```

`once` usa uma entrada única por contato/campanha. `every_event` deriva a chave
do evento. `after_duration` divide o tempo em janelas do número de segundos
configurado. Pausa, vigência futura e encerramento bloqueiam novos enrollments.

## Compatibilidade temporária

O runtime antigo permanece atrás de `FEATURE_LEGACY_GIVEAWAY_RUNTIME_ENABLED`.
Enquanto a flag estiver ligada, cada evento também resolve o contato genérico e
liga o lead/enrollment ao novo domínio. A remoção do legado depende do gate do
motor de fluxos, não apenas da conclusão da migração de dados.
