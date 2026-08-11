# ADR-002 — Multi-tenancy compartilhada com RLS

**Status:** Aceita para planejamento  
**Data:** 2026-08-11  
**Decisores:** Tech Lead e responsável por segurança  
**Relacionados:** `FR-IAM-*`, `NFR-SEC-001`, `NFR-DATA-002`, `US-032`–`US-045`

## Contexto

O W2 Chat precisa atender várias empresas com custo compatível com low ticket. O estado atual parte de uma operação única; adicionar filtros informais no frontend ou em alguns endpoints não constitui isolamento.

As opções principais são banco por tenant, schema por tenant ou tabelas compartilhadas com chave de workspace. A V1 precisa preservar simplicidade operacional sem aceitar vazamento lateral.

## Decisão

Usar Postgres/Supabase compartilhado com:

- `workspaces` e `memberships` como raiz de autorização;
- `workspace_id NOT NULL` em todo objeto comercial tenant-owned;
- foreign keys que impedem relações cruzadas quando tecnicamente viável;
- RLS baseada em membership e papel;
- authorization check no servidor para ações de domínio;
- contexto de workspace explícito em repository/service;
- índices iniciados por `workspace_id` nas consultas tenant-scoped;
- storage privado com caminhos/policies tenant-scoped;
- console W2 separado, sem membership implícita;
- acesso de suporte temporário, justificado e auditado;
- suíte automatizada com dois ou mais tenants em todo gate.

Tabelas genuinamente globais precisam ser allowlisted e justificadas no catálogo de dados.

## Consequências positivas

- menor custo e complexidade operacional na V1;
- uma migração de schema atende todos os workspaces;
- RLS oferece defesa adicional mesmo se um filtro de aplicação faltar;
- queries, métricas e operações podem usar padrão consistente.

## Custos e riscos

- qualquer tabela/consulta sem tenant pode ser crítica;
- RLS mal escrita causa vazamento ou indisponibilidade;
- índices e cardinalidade precisam considerar tenants grandes;
- jobs com service role não podem ignorar scoping por conveniência;
- exportação, analytics e suporte exigem testes cruzados próprios.

## Alternativas rejeitadas

1. **Filtro somente na aplicação:** defesa insuficiente contra ID manipulado/bug.
2. **Banco por tenant:** isolamento forte, mas provisionamento, migração, pool e custo são excessivos para a V1.
3. **Schema por tenant:** aumenta complexidade de migrations e conexão sem benefício proporcional agora.

## Invariantes de validação

- `AT-TENANT-001` a `AT-TENANT-006`;
- `AT-ANALYTICS-003` e `AT-CRM-005`;
- nenhuma policy se baseia em `workspace_id` recebido sem verificar membership;
- service role só é usada em boundary interna com workspace resolvido e auditoria;
- teste de isolamento bloqueia `GATE-BASELINE` e `GATE-GA`.

## Reavaliar quando

- exigência contratual/regulatória pedir isolamento físico;
- um tenant exceder capacidade/ruído aceitável do ambiente compartilhado;
- a operação adotar plano enterprise com residência ou chave dedicada;
- métricas mostrarem que particionamento lógico não atende custo/performance.

