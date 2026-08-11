# W2 Chat Platform V1 — Rastreabilidade, decisões e riscos

**Spec ID:** W2C-TRACE-V1  
**Status:** Draft executável  
**Relacionados:** [produto](./01-product-spec.md), [sistema](./02-system-spec.md), [backlog](./04-executable-backlog.md), [qualidade](./05-quality-release-spec.md)

## 1. Como usar a matriz

- Requisito sem história é escopo não planejado.
- História sem cenário de aceite deve criar ou ampliar um `AT` antes de entrar em sprint.
- Uma linha com vários IDs significa que todos aqueles requisitos possuem a mesma rota primária; critérios específicos continuam valendo no documento de origem.
- `AT` é a evidência end-to-end principal, não a totalidade dos testes unitários/contratuais necessários.
- Alteração de requisito deve atualizar esta matriz no mesmo PR.

## 2. Rastreabilidade funcional

### 2.1 Identidade e workspaces

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-IAM-001` | `US-031` | `AT-TENANT-003`, checks de sessão | Alpha |
| `FR-IAM-002`, `FR-IAM-003` | `US-032`, `US-035` | `AT-TENANT-001`, `AT-TENANT-004` | Alpha |
| `FR-IAM-004` | `US-033` | `AT-TENANT-003` | Alpha |
| `FR-IAM-005` | `US-034` | `AT-TENANT-004` | Alpha |
| `FR-IAM-006` | `US-035` | `AT-TENANT-001` | Alpha |
| `FR-IAM-007` | `US-031`, `US-034`, `US-044` | `AT-TENANT-004`, `AT-TENANT-005` | Alpha |
| `FR-IAM-008` | `US-044` | `AT-TENANT-005` | Alpha |

### 2.2 Conexão Instagram

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-CHN-001` | `US-051` | `AT-META-001`, `AT-META-002` | Alpha |
| `FR-CHN-002` | `US-052` | `AT-META-001` | Alpha |
| `FR-CHN-003` | `US-053` | `AT-META-003` | Alpha |
| `FR-CHN-004`, `FR-CHN-005`, `FR-CHN-006` | `US-054`, `US-055` | `AT-META-005` | Alpha |
| `FR-CHN-007` | `US-053`, `US-043` | `AT-TENANT-001`, `AT-META-003` | Alpha |
| `FR-CHN-008` | `US-086`, `US-124` | `AT-RUNTIME-010` | Alpha/Beta |
| `FR-CHN-009` | `US-044`, `US-054` | `AT-META-005`, auditoria | Alpha |

### 2.3 Fluxos e publicação

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-FLOW-001`, `FR-FLOW-002` | `US-063`, `US-091`, `US-093` | `AT-BUILDER-001` | Alpha |
| `FR-FLOW-003` | `US-073`, `US-092` | `AT-RUNTIME-001` | Alpha |
| `FR-FLOW-004` | `US-074`, `US-092` | `AT-RUNTIME-002` | Alpha |
| `FR-FLOW-005`, `FR-FLOW-006` | `US-081`, `US-092` | `AT-RUNTIME-003` | Alpha |
| `FR-FLOW-007` | `US-082`, `US-084`, `US-085` | `AT-RUNTIME-001`, `AT-RUNTIME-009`, `AT-RUNTIME-011` | Alpha |
| `FR-FLOW-008` | `US-083` | `AT-RUNTIME-004` | Alpha |
| `FR-FLOW-009` | `US-087` | `AT-GOV-004`, contract test do adapter | Alpha |
| `FR-FLOW-010` | `US-085`, `US-125` | `AT-RUNTIME-009`, `AT-INBOX-005` | Alpha/Beta |
| `FR-FLOW-011` | `US-084` | `AT-RUNTIME-005` | Alpha |
| `FR-FLOW-012` | `US-075`, `US-095` | `AT-BUILDER-002` | Alpha |
| `FR-FLOW-013` | `US-071`, `US-094` | `AT-BUILDER-002` | Alpha |
| `FR-FLOW-014` | `US-103` | `AT-BUILDER-005` | Alpha |
| `FR-FLOW-015` | `US-104` | `AT-BUILDER-006` | Alpha |
| `FR-FLOW-016`, `FR-FLOW-017` | `US-101`, `US-072` | `AT-BUILDER-003` | Alpha |
| `FR-FLOW-018` | `US-102` | `AT-BUILDER-004` | Alpha |
| `FR-FLOW-019`, `FR-FLOW-020` | `US-102` | testes E2E de lifecycle | Alpha |

### 2.4 Automação, triggers e campanhas

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-AUT-001`, `FR-AUT-002` | `US-131` | `AT-CAMPAIGN-001` | Beta |
| `FR-AUT-003`, `FR-AUT-004` | `US-132` | `AT-CAMPAIGN-002` | Beta |
| `FR-AUT-005` | `US-133`, `US-087` | `AT-META-007`, contract fixtures | Beta |
| `FR-AUT-006`, `FR-AUT-007` | `US-064`, `US-134` | `AT-CAMPAIGN-003`, `AT-CAMPAIGN-004` | Beta |
| `FR-AUT-008` | `US-021`, `US-072`, `US-083` | `AT-RUNTIME-004`, `AT-RUNTIME-007` | Baseline/Alpha |
| `FR-AUT-009` | `US-011`, `US-012` | `AT-META-004`, caos conversacional | Baseline |
| `FR-AUT-010` | `US-014`, `US-022`, `US-072` | `AT-RUNTIME-007` | Baseline/Alpha |
| `FR-AUT-011` | `US-021`, `US-022`, `US-023` | `AT-RUNTIME-008` | Baseline |
| `FR-AUT-012` | `US-023`, `US-135` | `AT-RUNTIME-008` | Beta |
| `FR-AUT-013` | `US-084`, `US-135` | `AT-RUNTIME-011` | Alpha/Beta |
| `FR-AUT-014` | `US-072`, `US-135` | todos os `AT-RUNTIME-*` | Beta |

### 2.5 CRM

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-CRM-001`, `FR-CRM-002` | `US-061` | `AT-CRM-001` | Alpha |
| `FR-CRM-003`, `FR-CRM-004` | `US-062`, `US-082`, `US-113` | `AT-CRM-002` | Beta |
| `FR-CRM-005` | `US-112` | `AT-CRM-002` | Beta |
| `FR-CRM-006` | `US-111` | `AT-TENANT-001`, teste de query/paginação | Beta |
| `FR-CRM-007` | `US-114` | `AT-CRM-003` | Beta |
| `FR-CRM-008` | `US-115` | `AT-CRM-004` | Beta |
| `FR-CRM-009` | `US-116` | `AT-CRM-005` | Beta |
| `FR-CRM-010` | `US-066`, `US-086` | `AT-RUNTIME-010`, teste de opt-out | Alpha |
| `FR-CRM-011` | `US-161`, `US-162` | `AT-GOV-001`, `AT-GOV-002` | GA |

### 2.6 Inbox

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-INB-001` | `US-121` | `AT-INBOX-001` | Beta |
| `FR-INB-002` | `US-122` | `AT-INBOX-002` | Beta |
| `FR-INB-003` | `US-123` | `AT-INBOX-003` | Beta |
| `FR-INB-004` | `US-124` | `AT-INBOX-003`, `AT-INBOX-005` | Beta |
| `FR-INB-005`, `FR-INB-006` | `US-085`, `US-125` | `AT-INBOX-005` | Beta |
| `FR-INB-007` | `US-123` | `AT-INBOX-004` | Beta |
| `FR-INB-008` | `US-126` | E2E de resposta rápida + `AT-INBOX-005` | Beta |

### 2.7 Analytics e operação

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-ANL-001`, `FR-ANL-002` | `US-141`, `US-142` | `AT-ANALYTICS-001`, `AT-ANALYTICS-002` | GA |
| `FR-ANL-003` | `US-122`, `US-141`, `US-142` | `AT-INBOX-002`, `AT-ANALYTICS-001` | GA |
| `FR-ANL-004` | `US-103`, `US-104`, `US-141` | `AT-BUILDER-005`, `AT-BUILDER-006`, `AT-ANALYTICS-001` | GA |
| `FR-OPS-001` | `US-143`, `US-145` | `AT-OPS-001` | GA |
| `FR-OPS-002` | `US-023`, `US-135`, `US-143` | `AT-RUNTIME-008` | Beta/GA |
| `FR-OPS-003` | `US-144` | `AT-ANALYTICS-001`, `AT-BILLING-004` | GA |

### 2.8 Comercial e governança

| Requisito | História(s) primária(s) | Aceite principal | Gate |
|---|---|---|---|
| `FR-BIL-001` | `US-151`, `US-152`, `US-153` | `AT-BILLING-001`, `AT-BILLING-002` | GA |
| `FR-BIL-002` | `US-151`, `US-152` | `AT-BILLING-001`, `AT-BILLING-002` | GA |
| `FR-BIL-003` | `US-153` | `AT-BILLING-003` | GA |
| `FR-BIL-004` | `US-144`, `US-153` | `AT-BILLING-004` | GA |
| `FR-GOV-001` | `US-161` | `AT-GOV-001` | GA |
| `FR-GOV-002` | `US-116`, `US-162` | `AT-GOV-002` | GA |
| `FR-GOV-003` | `US-066`, `US-134` | teste de evidência/opt-out e `AT-CAMPAIGN-003` | Beta/GA |
| `FR-GOV-004` | `US-044` e todas as mutações sensíveis | `AT-TENANT-005`, `AT-GOV-002` | Baseline/GA |
| `FR-GOV-005` | `US-003`, `US-052`, `US-163` | `AT-META-001`, `AT-GOV-003` | Alpha/GA |

### 2.9 Histórias habilitadoras e de marco

Estas histórias não representam um requisito funcional isolado, mas tornam os requisitos testáveis, migráveis ou liberáveis.

| História | Responsabilidade | Aceite/evidência principal | Gate |
|---|---|---|---|
| `US-002` | fixtures e harness sanitizado | contract tests Meta e cenários `AT-META-*` | Baseline |
| `US-004` | feature flags e separação de ambientes | `AT-OPS-005`, revisão de defaults | todos |
| `US-005`, `US-056` | preparação e pacote App Review | inventário de permissões e `AT-OPS-006` | Alpha/GA |
| `US-013` | evento dependente de identidade ainda não resolvida | `AT-RUNTIME-006`, caos conversacional | Baseline |
| `US-015` | suíte de caos de duplicação/desordem/crash | `AT-META-004`, `AT-RUNTIME-007` | Baseline |
| `US-025` | comprovante somente no passo correto | `AT-RUNTIME-006` + regressão do sorteio | Baseline |
| `US-065` | migração do sorteio para template | `AT-TENANT-006`, `AT-RUNTIME-001` | Alpha |
| `US-076` | harness de integração do motor | suíte `AT-RUNTIME-*` | Alpha |
| `US-105` | templates iniciais | `AT-BUILDER-002`, `AT-BUILDER-003` e teste de duplicação | Alpha |
| `US-136` | onboarding e feedback de pilotos | checklist/evidência de `GATE-BETA` | Beta |
| `US-155` | e-mails transacionais | `AT-NOTIFY-001` | GA |
| `US-165` | aprovação Meta e modo live | `AT-OPS-006` | GA |
| `US-166` | rollout, suporte e rollback | `AT-OPS-001`, `AT-OPS-005`, evidência de `GATE-GA` | GA |

## 3. Rastreabilidade não funcional

| Requisito | Implementação/história | Evidência primária | Gate |
|---|---|---|---|
| `NFR-REL-001`, `NFR-REL-002` | `US-011`, `US-021`, `US-023` | `AT-META-004`, `AT-RUNTIME-008` | Baseline |
| `NFR-REL-003` | `US-014`, `US-022`, `US-072` | `AT-RUNTIME-007` | Baseline/Alpha |
| `NFR-REL-004` | `US-021`, `US-083` | `AT-RUNTIME-004`, `AT-RUNTIME-008` | Baseline/Alpha |
| `NFR-REL-005` | `US-063`, `US-101`, `US-164` | `AT-BUILDER-003`, `AT-OPS-004` | Alpha/GA |
| `NFR-REL-006` | `US-022`, `US-072` | `AT-RUNTIME-007` | Baseline/Alpha |
| `NFR-REL-007` | `US-164` | `AT-OPS-002` | GA |
| `NFR-PERF-001` | `US-053`, `US-164` | carga de webhook + `SLO-002` | Alpha/GA |
| `NFR-PERF-002` | `US-021`, `US-022`, `US-164` | `AT-OPS-003`, `SLO-003`–`SLO-005` | GA |
| `NFR-PERF-003` | `US-111`, `US-121`, `US-142`, `US-164` | benchmark + `SLO-007` | Beta/GA |
| `NFR-PERF-004` | `US-091`, `US-092` | teste de 200 nós | Alpha |
| `NFR-PERF-005` | `US-111`, `US-112`, `US-121`, `US-122`, `US-135` | E2E/query plans de paginação | Beta |
| `NFR-SEC-001` | `US-041`, `US-042`, `US-043`, `US-045` | `AT-TENANT-001`, `AT-TENANT-002` | Alpha |
| `NFR-SEC-002` | `US-033`, `US-044` | `AT-TENANT-003`, `AT-TENANT-005` | Alpha |
| `NFR-SEC-003` | `US-003`, `US-052`, `US-163` | `AT-GOV-003` | Alpha/GA |
| `NFR-SEC-004` | `US-053`, `US-152` | `AT-META-003`, `AT-BILLING-002` | Alpha/GA |
| `NFR-SEC-005` | `US-024`, `US-087`, `US-163` | `AT-META-006`, `AT-GOV-004` | Alpha/GA |
| `NFR-SEC-006` | `US-031`, `US-051`, `US-163` | `AT-META-002`, security tests | Alpha/GA |
| `NFR-SEC-007` | `US-044` | auditoria + `AT-TENANT-005` | Alpha |
| `NFR-SEC-008` | `US-001`, `US-163` | CI scans e relatório de hardening | Baseline/GA |
| `NFR-DATA-001` | `US-061`, `US-161`, `US-162` | `AT-GOV-001`, `AT-GOV-002` | GA |
| `NFR-DATA-002` | `US-041`, `US-043` | `AT-TENANT-001`, catálogo de dados | Alpha |
| `NFR-DATA-003` | `US-161` | `AT-GOV-001` | GA |
| `NFR-DATA-004` | `US-116`, `US-162` | `AT-CRM-005`, `AT-GOV-002` | Beta/GA |
| `NFR-DATA-005` | `US-161`, `US-162` | `AT-GOV-001`, `AT-GOV-002` | GA |
| `NFR-OPS-001` | `US-003`, `US-135` | trace E2E e `AT-GOV-003` | Baseline/Beta |
| `NFR-OPS-002` | `US-003`, `US-141`, `US-143` | dashboards + `AT-OPS-001` | GA |
| `NFR-OPS-003` | `US-145` | `AT-OPS-001` | GA |
| `NFR-OPS-004` | `US-135`, `US-143` | review de incidente sintético | Beta/GA |
| `NFR-OPS-005` | `US-144` | medição reconciliada + `AT-BILLING-004` | GA |
| `NFR-UX-001` | histórias de UI `US-035`, `US-055`, `US-091`, `US-111`, `US-121`, `US-154` | matriz de viewport | por gate |
| `NFR-UX-002` | todas as histórias de UI | auditoria WCAG 2.2 AA dos fluxos críticos | por gate/GA |
| `NFR-UX-003` | todas as histórias de UI/dados | E2E dos estados loading/vazio/erro/403/retry | por gate |
| `NFR-UX-004` | todas as histórias de UI | review de conteúdo em português | por gate |

## 4. Dependências e saídas técnicas por sprint

| Sprint | Entrada técnica obrigatória | Saída verificável | Dependência externa/decisão |
|---:|---|---|---|
| 0 | baseline compilável | CI, fixtures, correlação, flags e trilha App Review | app Meta iniciado |
| 1 | fixtures e logs | ordering, lock e transição concorrente testados | nenhuma |
| 2 | invariantes de ordering | fila, outbox, scheduler, dead-letter, mídia privada e `GATE-BASELINE` | capacidade de queue/cron confirmada |
| 3 | runtime baseline estável | auth, memberships, papéis, convites e contexto | `DEC-001` |
| 4 | membership disponível + `GATE-BASELINE` | `workspace_id`, RLS, repositories, auditoria e isolamento | nenhuma |
| 5 | tenant/RLS | OAuth, token vault, subscriptions, saúde e review pack | permissões Meta/cenários de `DEC-008` |
| 6 | tenant + esquema versionável | contatos, campos, fluxos, campanhas, opt-out e template legado | nenhuma |
| 7 | domínio + canal | schemas, ledger e nós essenciais do runtime | nenhuma |
| 8 | engine I | condição, actions, delay, subflow, handoff, policy e webhook externo | capabilities Meta vigentes |
| 9 | schemas de nós estáveis | canvas, properties, autosave, validação e variáveis | design/accessibility review |
| 10 | builder I + runtime | publicação, rollback, simulação, teste real e templates | `GATE-ALPHA` |
| 11 | contatos e ledger | CRM, segmentos, import/export | política inicial de acesso a dados |
| 12 | handoff + outbox | inbox humano completo | política de resposta do canal |
| 13 | builder/CRM/inbox | triggers, campanhas, explainability e pilotos | `DEC-008`, `GATE-BETA` |
| 14 | pilotos produzindo eventos | analytics, health, usage e alertas | `DEC-003`, `DEC-004`, `DEC-006`, `DEC-007` |
| 15 | medição + produto beta | billing, entitlements, onboarding e e-mail | `DEC-002`, `DEC-003`, `DEC-004`, `DEC-005` |
| 16 | beta estável + contratos comerciais | retenção, titular, hardening, restore, modo live e rollout | `DEC-006`–`DEC-010`, `GATE-GA` |

## 5. Decisões abertas

| ID | Decisão | Opções/critério | Owner proposto | Prazo bloqueante |
|---|---|---|---|---|
| `DEC-001` | mecanismo de autenticação | manter Supabase Auth ou adapter alternativo; priorizar menor mudança, MFA futuro e sessão segura | Tech Lead | antes do Sprint 3 |
| `DEC-002` | provedor de billing | comparar disponibilidade Brasil, Pix/cartão, assinatura, webhook, portal, custo e suporte | Produto/Financeiro | antes do Sprint 15 |
| `DEC-003` | preço, trial e grace | margem low-ticket, impostos, churn, chargeback e clareza do contrato | Produto/Financeiro | fim do Sprint 14 |
| `DEC-004` | política de uso justo | unidades, limiares, aviso, proteção e processo de revisão sem cobrança surpresa | Produto/Tech | fim do Sprint 14 |
| `DEC-005` | e-mail transacional | provedor, domínio autenticado, reputação, templates e observabilidade | Tech/Operação | antes do Sprint 15 |
| `DEC-006` | retenção e tratamento de dados | prazos por classe, legal hold, backups, subprocessadores e base aplicável | Jurídico/Produto | fim do Sprint 14 |
| `DEC-007` | SLO/RPO/RTO públicos e internos | validar alvos da spec contra carga, arquitetura, custo e suporte | Tech/Produto | antes do `GATE-GA` |
| `DEC-008` | capabilities Meta vendidas | ligar cada trigger/envio a permissão aprovada e conta elegível | Produto/Integrações | antes do `GATE-BETA` |
| `DEC-009` | modelo de suporte e incidentes | canal, horário, severidades, SLA, status page e escalonamento | Operação/Produto | antes do Sprint 16 |
| `DEC-010` | região, subprocessadores e termos | localização do dado, DPA/termos, lista de fornecedores e comunicação | Jurídico/Tech | antes do `GATE-GA` |

Decisão é registrada no próprio item ou em ADR quando altera arquitetura. Vencimento sem decisão remove a história dependente do sprint; não autoriza premissa silenciosa.

## 6. Registro de riscos

Escala: probabilidade e impacto `Baixo`, `Médio`, `Alto`. Owner deve revisar os riscos em todo planejamento e gate.

| ID | Risco | Prob. | Impacto | Mitigação preventiva | Gatilho/contingência | Owner proposto |
|---|---|---:|---:|---|---|---|
| `RISK-001` | App Review/Advanced Access atrasar ou negar permissão | Alto | Alto | iniciar Sprint 0, escopo mínimo, screencasts e fixtures | desabilitar feature e restringir piloto a capability aprovada | Produto/Integrações |
| `RISK-002` | política/endpoint Meta mudar | Médio | Alto | adapter, capability matrix, contract fixtures e revisão antes de release | flag por capability, aviso e atualização do adapter | Integrações |
| `RISK-003` | eventos duplicados ou fora de ordem corromperem conversa | Alto | Alto | envelope canônico, event ID, ordering key, lock e ledger | pausar consumer afetado, reconciliar e replay idempotente | Backend |
| `RISK-004` | status do provider ser desconhecido e gerar reenvio indevido | Médio | Alto | outbox, chave lógica, reconciliation e estados `unknown` | não reenviar cegamente; consultar/reconciliar e escalar | Backend/Operação |
| `RISK-005` | vazamento entre workspaces | Baixo | Alto | RLS, workspace obrigatório, testes cruzados e menor privilégio | abortar rollout, revogar acesso, investigar e cumprir incidente | Segurança/Tech |
| `RISK-006` | custo marginal inviabilizar low ticket | Médio | Alto | medir eventos/storage/egress cedo e testar carga | aplicar proteção aprovada, otimizar e revisar oferta sem surpresa | Produto/Tech |
| `RISK-007` | mídia expirar antes de captura ou elevar storage | Alto | Médio | captura assíncrona imediata, limites, retenção e observabilidade | informar indisponibilidade; descarte/tiers conforme política | Backend/Produto |
| `RISK-008` | builder crescer até paridade impossível com ManyChat | Alto | Alto | catálogo fechado de nós V1 e regra de corte | adiar novos nós/templates; preservar runtime/segurança | Produto |
| `RISK-009` | migração do sorteio interromper operação atual | Médio | Alto | expand/contract, template equivalente, flag e reconciliação | manter adapter legado e voltar tráfego sem destruir dados | Tech Lead |
| `RISK-010` | fila/provider/banco indisponível | Médio | Alto | durable queue, backoff, circuit breaker, SLO e restore | backpressure, degradar com honestidade e executar runbook | Operação |
| `RISK-011` | fornecedor de billing não atender Brasil/economia | Médio | Alto | decisão por critérios e adapter antes da integração | trocar adapter/catálogo antes de GA; beta sem cobrança pública | Produto/Financeiro |
| `RISK-012` | retenção/consentimento definidos sem revisão adequada | Médio | Alto | `DEC-006`, data map e aprovação jurídico/produto | bloquear GA ou desabilitar coleta/feature afetada | Jurídico/Produto |
| `RISK-013` | time pequeno não sustentar 17 sprints pelo volume | Alto | Médio | medir velocidade, WIP limitado, vertical slices e corte explícito | mover escopo não crítico; nunca cortar invariantes | Tech Lead/Produto |
| `RISK-014` | resposta automatizada violar janela/finalidade do canal | Médio | Alto | policy engine central versionado e teste em modo live | bloquear envio, pausar campanha e notificar owner | Integrações/Produto |
| `RISK-015` | webhook externo virar vetor SSRF/exfiltração | Médio | Alto | HTTPS, egress control, DNS/IP checks, secrets vault e limites | desabilitar nó por flag, rotacionar segredo e investigar | Segurança/Backend |
| `RISK-016` | métricas divergirem do ledger e guiarem decisão errada | Médio | Médio | eventos versionados, dedupe e reconciliação | sinalizar atraso/degradação e reconstruir agregados | Dados/Backend |
| `RISK-017` | automação competir com atendente humano | Médio | Alto | estado de handoff, pause server-side e concorrência testada | pausar execução/conexão afetada e reconciliar transcript | Inbox/Backend |
| `RISK-018` | exclusão produzir dano irreversível ou incompleto | Médio | Alto | reautenticação, dupla aprovação, preview e job idempotente | congelar job, restaurar quando permitido e corrigir por repositório | Segurança/Dados |
| `RISK-019` | abuso/spam prejudicar app e clientes | Médio | Alto | rate limits, opt-out, uso justo, anomaly detection e audit | limitar workspace/campanha, preservar evidência e revisar | Trust/Produto |
| `RISK-020` | deploy/schema quebrar execuções aguardando | Médio | Alto | versão de envelope/grafo e schema backward-compatible | rollback de app, isolar job incompatível e forward-fix | Tech Lead |

## 7. Premissas que exigem validação

| Premissa | Como validar | Até quando |
|---|---|---|
| A pilha atual suporta evolução incremental | spike/migração baseline e build/deploy em S0–S4 | `GATE-BASELINE` |
| Um app Meta central atende o modelo SaaS | OAuth com múltiplos workspaces e revisão do app | Sprint 5 |
| O grafo V1 cobre o sorteio atual | migração e execução do template | Sprint 8 |
| Usuários low-ticket conseguem montar fluxo sem assistência | teste de usabilidade com template e fluxo vazio | `GATE-BETA` |
| A infraestrutura mantém margem | medição real + teste de carga + modelo de custo | Sprint 14 |
| As capabilities planejadas estarão aprovadas | modo live com usuário não desenvolvedor | Sprint 16 |
| Retenção proposta é adequada | revisão jurídica, produto e fornecedores | Sprint 14 |

## 8. Controle de mudança

### Mudança de requisito

1. registrar motivação e evidência;
2. alterar `FR/NFR` preservando IDs existentes ou deprecando-os;
3. avaliar dados, migração, API, segurança e política do canal;
4. atualizar histórias, critérios, `AT`, matriz e gate;
5. recalcular caminho crítico e comunicar escopo/prazo;
6. criar ADR quando a decisão for arquitetural ou difícil de reverter.

### Mudança urgente por provider/incidente

- mitigation/flag pode preceder a documentação para proteger usuários;
- o change record deve indicar owner, alcance, expiração e rollback;
- spec, fixture e teste de regressão são atualizados antes de encerrar o incidente;
- workaround sem data de remoção torna-se dívida bloqueante do próximo gate.

## 9. Checklist de refinamento por história

- requisito e épico ligados;
- dependências técnicas/externas disponíveis;
- dados, API e autorização definidos;
- comportamento idempotente e concorrente especificado;
- estados de erro, vazio, loading, retry e permissão cobertos;
- telemetria e dados sensíveis avaliados;
- `AT` primário e testes menores identificados;
- flag/migração/rollback definidos quando aplicável;
- decisão aberta e risco associados explicitamente;
- demo da sprint descreve valor observável, não apenas componentes internos.
