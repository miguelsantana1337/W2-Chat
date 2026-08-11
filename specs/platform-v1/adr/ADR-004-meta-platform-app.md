# ADR-004 — Aplicativo Meta central com OAuth por workspace

**Status:** Aceita para planejamento, condicionada à validação de App Review  
**Data:** 2026-08-11  
**Decisores:** Product Owner e Tech Lead  
**Relacionados:** `FR-CHN-*`, `US-005`, `US-051`–`US-056`, `US-165`, `DEC-008`

## Contexto

Uma plataforma SaaS não deve pedir que cada cliente copie App Secret, Verify Token ou credenciais técnicas. Ao mesmo tempo, a disponibilidade real de eventos e envios depende de tipo de conta, permissões, modo do app, revisão e políticas vigentes da Meta.

## Decisão

Operar um aplicativo Meta controlado pela W2 e conectar cada conta profissional via OAuth:

- um callback stateful/allowlisted associa a autorização ao usuário/workspace;
- usuário seleciona somente contas elegíveis retornadas pelo provider;
- tokens ficam em cofre server-side, cifrados e nunca voltam integrais à UI;
- identificadores de conta/página resolvem o workspace do webhook;
- inscrições são automatizadas e verificadas;
- capability matrix por conexão determina quais triggers/envios podem ser publicados;
- saúde, expiração, revogação, reconexão e desconexão possuem lifecycle explícito;
- App Review e Advanced Access são workstream contínuo desde o Sprint 0;
- feature sem permissão/aprovação comprovada permanece atrás de flag e não é vendida.

## Consequências positivas

- onboarding simples e consistente;
- segredos do app não são distribuídos a clientes;
- adapter, observabilidade e review são centralizados;
- troca/renovação da conexão não apaga domínio do cliente;
- capabilities podem degradar honestamente por conexão.

## Custos e riscos

- a W2 assume manutenção, políticas, incidentes e revisão do app;
- aprovação externa integra o caminho crítico;
- uma degradação do app pode afetar vários workspaces;
- scopes/capabilities podem mudar sem acompanhar o roadmap;
- token storage e roteamento se tornam componentes sensíveis.

## Alternativas rejeitadas

1. **Cada cliente cria o próprio app:** onboarding e suporte incompatíveis com low ticket.
2. **Credenciais coladas em formulário:** expõe segredos e não resolve governança.
3. **Prometer features antes da aprovação:** cria produto que funciona só para desenvolvedores/testers.

## Invariantes de validação

- `AT-META-001` a `AT-META-007`;
- `AT-OPS-006` em modo live com usuário sem papel no app;
- webhook nunca confia em `workspace_id` fornecido no payload do cliente;
- segredo/token nunca aparece em browser, log ou export;
- inventário feature → scope → endpoint → evidência bloqueia `GATE-BETA` e `GATE-GA`.

## Reavaliar quando

- regras da Meta impedirem o modelo SaaS central;
- requisitos enterprise exigirem app dedicado;
- o primeiro canal adicional demandar separar “channel platform” do adapter atual;
- risco operacional justificar isolamento por app/coorte.
