# Migração do tenant legado

O Sprint 4 adiciona `workspace_id` a todos os objetos comerciais. A migração
`008_tenant_isolation.sql` não cria um tenant artificial em uma instalação vazia.
Quando encontra dados legados, ela usa por padrão:

- ID: `00000000-0000-4000-8000-000000000001`
- slug: `legacy-bootstrap`
- nome: `W2 Chat - legado`

O runner pode configurar esses valores na mesma sessão antes da migração:

```sql
set app.bootstrap_workspace_id = '11111111-1111-4111-8111-111111111111';
set app.bootstrap_workspace_slug = 'empresa-legada';
set app.bootstrap_workspace_name = 'Empresa legada';
```

## Reconciliação

A migração registra contagem anterior, posterior e ownership nulo em
`tenant_migration_reconciliation`. Ela aborta a transação se uma contagem mudar
ou se restar uma linha sem tenant. O `NOT NULL` é aplicado somente depois dessa
verificação. O workspace usa `INSERT ... ON CONFLICT`, portanto a reconciliação
não duplica tenant nem dados.

Depois de o primeiro usuário real existir no Supabase Auth, um operador com a
service role atribui o owner uma única vez:

```sql
select assign_bootstrap_workspace_owner(
  '<auth-user-id>'::uuid,
  '00000000-0000-4000-8000-000000000001'::uuid
);
```

O primeiro administrador da plataforma W2 também é provisionado explicitamente;
membership em workspace nunca concede esse acesso:

```sql
insert into platform_admin_users (user_id, role)
values ('<auth-user-id>'::uuid, 'super_admin')
on conflict (user_id) do update set role = excluded.role, status = 'active';
```

## Forward-fix

Se a migração abortar, nenhuma alteração é persistida. Corrija a relação pai que
causou `TENANT_RECONCILIATION_FAILED` e reaplique a migração. Não remova o
`NOT NULL`, não desabilite RLS e não edite contagens manualmente. Para mover um
registro atribuído ao tenant incorreto, execute uma migração nova que atualize o
objeto raiz e seus filhos na mesma transação, registre IDs e contagens em
`audit_logs`, e valide zero divergências antes do commit.

## Rollback

Depois de produção receber dados de mais de um tenant, remover `workspace_id`
não é um rollback seguro. O rollback operacional é restaurar o snapshot anterior
à migração. Depois da abertura multi-tenant, qualquer correção deve ser forward-only.
