# W2 Chat Platform V1 — Spec-driven delivery

**Spec ID:** W2C-PLATFORM-V1  
**Status:** Draft executável  
**Baseline:** `main@14717260dc10f803d1cbb99af742e1b349b43a32`  
**Data de referência:** 2026-08-11  
**Produto:** W2 Chat  
**Responsável pelo produto:** W2  

## 1. Objetivo deste pacote

Este diretório é a fonte de verdade para transformar o W2 Chat atual — uma automação específica de sorteio no Instagram — em uma plataforma SaaS multi-tenant de automações conversacionais determinísticas, personalizáveis e sem IA generativa.

O pacote conecta, de forma rastreável:

1. visão e escopo de produto;
2. requisitos funcionais e não funcionais;
3. arquitetura e invariantes do sistema;
4. modelo de domínio e dados;
5. épicos, histórias e sprints;
6. critérios de aceite e testes;
7. gates de release;
8. decisões arquiteturais e riscos.

Uma funcionalidade não é considerada pronta apenas porque a interface existe. Ela precisa satisfazer seus requisitos, critérios de aceite, testes, observabilidade e documentação operacional.

## 2. Documentos

| Documento | Finalidade |
|---|---|
| [01-product-spec.md](./01-product-spec.md) | Visão, personas, escopo, jornadas e requisitos funcionais |
| [02-system-spec.md](./02-system-spec.md) | Arquitetura, motor de fluxos, integrações, segurança e requisitos não funcionais |
| [03-domain-data-spec.md](./03-domain-data-spec.md) | Modelo de domínio, tabelas, invariantes, RLS e migração |
| [04-executable-backlog.md](./04-executable-backlog.md) | Épicos e plano de execução sprint a sprint |
| [05-quality-release-spec.md](./05-quality-release-spec.md) | Estratégia de testes, observabilidade, ambientes e gates de release |
| [06-traceability-risks.md](./06-traceability-risks.md) | Matriz requisito → história → teste, riscos e decisões abertas |
| [ADR-001](./adr/ADR-001-data-driven-flow-engine.md) | Motor de fluxos orientado a dados |
| [ADR-002](./adr/ADR-002-multitenancy-and-rls.md) | Multi-tenancy e isolamento por RLS |
| [ADR-003](./adr/ADR-003-durable-event-processing.md) | Processamento durável, fila e outbox |
| [ADR-004](./adr/ADR-004-meta-platform-app.md) | Aplicativo Meta central e conexão OAuth |

## 3. Convenções de identificação

| Prefixo | Uso | Exemplo |
|---|---|---|
| `FR` | Requisito funcional | `FR-FLOW-007` |
| `NFR` | Requisito não funcional | `NFR-REL-003` |
| `EP` | Épico | `EP-04` |
| `US` | História executável | `US-041` |
| `AT` | Cenário de teste de aceite | `AT-RUNTIME-004` |
| `ADR` | Decisão arquitetural | `ADR-003` |
| `GATE` | Gate de marco ou release | `GATE-BETA` |
| `RISK` | Risco rastreado | `RISK-006` |

IDs publicados não devem ser reutilizados. Requisitos removidos recebem status `Deprecated`, preservando a rastreabilidade histórica.

## 4. Premissas de planejamento

- Sprints de referência: 2 semanas.
- Time de referência: 1 equipe enxuta e multifuncional.
- Estimativas: pontos Fibonacci (`1, 2, 3, 5, 8, 13`), não horas.
- Velocidade não é presumida. Os sprints definem ordem e dependência; o corte real deve respeitar a capacidade observada.
- Instagram é o único canal obrigatório na V1.
- A plataforma não terá IA generativa na V1.
- A pilha atual Express + TypeScript + React/Vite + Supabase + Vercel será evoluída, sem reescrita de framework sem ADR específico.
- O aplicativo Meta, App Review e Advanced Access são caminho crítico externo e devem avançar em paralelo.
- “Ilimitado” significa ausência de limites comerciais artificiais de contatos e fluxos no plano principal, sujeito a política de uso justo, limites dos canais e controles de abuso.

## 5. Definição de ferramenta operante

A V1 só é considerada operante quando uma empresa consegue, sem ajuda de desenvolvimento:

1. criar uma conta e um workspace;
2. conectar uma conta profissional do Instagram via OAuth;
3. criar um fluxo por blocos;
4. configurar um gatilho suportado;
5. validar e publicar uma versão do fluxo;
6. iniciar e concluir uma conversa real no Instagram;
7. capturar campos e tags do contato;
8. visualizar o histórico e assumir a conversa manualmente;
9. diagnosticar falhas sem consultar diretamente o banco;
10. administrar assinatura, membros e dados do workspace;
11. exportar ou solicitar exclusão dos dados aplicáveis;
12. operar dentro das políticas de mensagem da Meta.

## 6. Marcos

| Marco | Escopo mínimo | Gate |
|---|---|---|
| M0 — Baseline confiável | Fluxo de sorteio atual endurecido e observável | `GATE-BASELINE` |
| M1 — Alpha interno | Multi-tenant, conexão Meta e motor genérico sem builder público completo | `GATE-ALPHA` |
| M2 — Beta privado | Builder, CRM, inbox e clientes piloto | `GATE-BETA` |
| M3 — V1 pública | Cobrança, compliance, suporte, App Review e operação de produção | `GATE-GA` |

## 7. Processo spec-driven

Para cada mudança de produto:

1. atualizar ou criar requisito `FR/NFR`;
2. registrar decisão relevante em ADR;
3. criar ou ajustar história `US` com dependências;
4. definir critérios de aceite observáveis;
5. ligar a história a cenários `AT` e checks automatizados;
6. implementar atrás de migração/flag quando houver risco de compatibilidade;
7. anexar evidências de teste ao PR;
8. atualizar a matriz de rastreabilidade;
9. validar o gate do marco afetado.

## 8. Definition of Ready

Uma história pode entrar em sprint quando:

- possui objetivo e valor do usuário;
- possui critérios de aceite verificáveis;
- dependências anteriores estão concluídas ou planejadas;
- contrato de dados/API está definido quando aplicável;
- riscos de migração e segurança foram avaliados;
- existe estratégia de teste;
- não depende de uma decisão aberta bloqueante.

## 9. Definition of Done

Uma história está concluída quando:

- todos os critérios de aceite passam;
- testes proporcionais ao risco foram adicionados e passam;
- typecheck, lint/check equivalente, testes e build passam;
- migrações são reversíveis por forward-fix ou possuem plano documentado;
- logs não expõem segredos ou dados desnecessários;
- métricas/alertas necessários foram adicionados;
- acessibilidade e estados de erro/vazio/carregamento foram verificados na UI;
- documentação e rastreabilidade foram atualizadas;
- o Product Owner aceitou a demonstração do comportamento.

## 10. Fora do escopo da V1

- IA generativa ou classificação por LLM;
- WhatsApp, Telegram, Messenger ou TikTok como canal de produção;
- aplicativo móvel nativo;
- marketplace de integrações;
- execução arbitrária de JavaScript fornecido pelo cliente;
- white-label completo para agências;
- CRM de vendas completo;
- automação de e-mail proprietária;
- testes A/B avançados;
- paridade total com o ManyChat.

