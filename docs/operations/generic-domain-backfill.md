# Runbook — backfill do domínio genérico

## Objetivo

Migrar usuários e leads existentes para contatos, identidades, campos, versão
imutável do fluxo e enrollments, sem interromper o runtime legado.

## Antes de aplicar

1. Confirme que as migrations `001` a `009` foram aplicadas na ordem.
2. Faça backup lógico da base e registre o ponto de restauração.
3. Registre as contagens por workspace de `instagram_users`, `leads` e respostas
   preenchidas (`full_name`, `whatsapp`, `city`, `neighborhood`,
   `gift_recipient`).
4. Mantenha `FEATURE_LEGACY_GIVEAWAY_RUNTIME_ENABLED=true` durante o rollout.

## Aplicação

A migration `010_generic_domain_and_legacy_backfill.sql` executa o backfill na
mesma transação da criação do schema. Qualquer divergência de contagem gera
`GENERIC_DOMAIN_RECONCILIATION_FAILED` e faz rollback integral.

Depois da aplicação, execute novamente com uma role confiável:

```sql
select run_legacy_domain_backfill();
```

A segunda execução deve concluir sem criar contatos, identidades, versões ou
enrollments duplicados.

## Verificação

```sql
select workspace_id, migration_key,
  legacy_identity_count, mapped_identity_count,
  legacy_lead_count, mapped_enrollment_count,
  expected_field_value_count, migrated_field_value_count,
  verified_at
from domain_migration_reconciliation
order by verified_at desc, workspace_id;
```

Para cada linha, os pares de contagem devem ser iguais. Faça também uma amostra
de contatos com e sem lead, leads completos/incompletos, números legados e dois
workspaces diferentes. Confirme que a conta do workspace A nunca aparece para
uma sessão autenticada apenas no workspace B.

## Rollback

Antes de liberar escrita real no motor novo, reverta restaurando o backup/ponto
de restauração e o release anterior. Não apague mapas ou versões individualmente:
eles são append-only justamente para preservar rastreabilidade. Se a migration
foi aplicada e o problema está apenas no runtime novo, mantenha os dados e
reverta a flag de execução.
