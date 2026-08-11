# Workstream Meta App Review — W2 Chat

**Histórias:** `US-005`, `US-056`, `US-165`  
**Owner de produto proposto:** Product Owner W2  
**Owner técnico proposto:** responsável pela integração Meta  
**Status geral:** `not_started_external`  
**Última revisão documental:** 2026-08-11

Este checklist acompanha a dependência externa da plataforma. Ele não contém credenciais, IDs reais, usernames de testers nem dados de clientes. Esses valores ficam exclusivamente no Meta App Dashboard e no cofre aprovado.

## 1. Escopo V1 a comprovar

| Capability | Permissão candidata | Evidência funcional | Status |
|---|---|---|---|
| Identificar conta profissional conectada | `instagram_business_basic` no Instagram Login, ou equivalente aprovado no modo escolhido | OAuth, seleção da conta e health check | `to_validate_in_dashboard` |
| Receber e tratar comentários | `instagram_business_manage_comments` | comentário elegível iniciando uma única Private Reply | `to_validate_in_dashboard` |
| Receber e responder mensagens | `instagram_business_manage_messages` | mensagem inbound, continuação permitida e handoff humano | `to_validate_in_dashboard` |
| Inscrever webhooks necessários | depende do modo de login e dos campos disponíveis | challenge, assinatura e recebimento de fixture equivalente | `to_validate_in_dashboard` |

As permissões acima são candidatas extraídas da documentação oficial da coleção Instagram API. O inventário final precisa ser confirmado no dashboard do aplicativo e ligado a endpoint, feature e evidência antes do Beta. Não solicitar `instagram_business_content_publish` na V1 sem uma história aprovada que realmente publique conteúdo.

## 2. Escolha do modo de login

- [ ] escolher exatamente um modo inicial: Instagram Login ou Facebook Login for Business;
- [ ] registrar a decisão e os scopes efetivamente exibidos no dashboard;
- [ ] alinhar Graph host, token, conta profissional e subscriptions ao modo escolhido;
- [ ] não misturar token/host/permissões dos dois modos;
- [ ] validar a jornada com conta profissional Business ou Creator elegível;
- [ ] registrar limitações/capabilities por conexão.

## 3. Ativos e URLs obrigatórios

Preencher somente com URLs oficiais antes do envio:

| Item | Valor | Owner | Status |
|---|---|---|---|
| domínio de produção verificado | `<PREENCHER_URL_OFICIAL>` | Produto/Tech | `missing` |
| política de privacidade | `<PREENCHER_URL_OFICIAL>` | Jurídico/Produto | `missing` |
| termos de uso | `<PREENCHER_URL_OFICIAL>` | Jurídico/Produto | `missing` |
| instruções de exclusão de dados | `<PREENCHER_URL_OFICIAL>` | Jurídico/Tech | `missing` |
| callback OAuth | `<PREENCHER_URL_OFICIAL>` | Tech | `missing` |
| callback webhook | `<PREENCHER_URL_OFICIAL>/webhooks/meta` | Tech | `missing` |
| página/status de suporte | `<PREENCHER_URL_OFICIAL>` | Operação | `missing` |

Nenhuma URL deve ser inventada. O gate permanece bloqueado enquanto o valor oficial estiver ausente.

## 4. Contas e papéis de teste

Manter o vínculo apenas no dashboard/cofre:

| Registro lógico | Requisito | Credencial no Git | Status |
|---|---|---:|---|
| `META-APP-ADMIN-01` | pessoa responsável pelo app | proibida | `to_assign` |
| `META-APP-DEVELOPER-01` | pessoa técnica com papel mínimo necessário | proibida | `to_assign` |
| `META-TESTER-01` | tester aceito no app | proibida | `to_assign` |
| `IG-PROFESSIONAL-TEST-01` | conta Business/Creator ligada ao tester | proibida | `to_assign` |
| `IG-RECIPIENT-TEST-01` | conta que inicia a conversa de teste | proibida | `to_assign` |

O material oficial consultado informa que testers precisam ter papel no app, conceder as permissões necessárias e possuir papel na conta profissional usada no teste. Confirmar novamente no dashboard no momento do envio.

## 5. Evidências por cenário

Cada screencast deve ser curto, narrado, sem cortes que escondam o fluxo e sem mostrar segredos.

- [ ] login na plataforma e escolha do workspace sintético;
- [ ] início do OAuth e retorno à aplicação;
- [ ] seleção da conta profissional elegível;
- [ ] confirmação do estado conectado e subscriptions;
- [ ] configuração de trigger por comentário;
- [ ] comentário da conta de teste em mídia pertencente à conta profissional;
- [ ] uma única Private Reply vinculada ao comentário;
- [ ] resposta do destinatário iniciando/continuando a conversa;
- [ ] mensagem enviada pela automação dentro da elegibilidade;
- [ ] handoff e resposta humana no inbox;
- [ ] revogação/reconexão e estado de saúde;
- [ ] exclusão/desconexão aplicável;
- [ ] usuário de modo live sem papel de desenvolvedor no teste final de `US-165`.

Para cada permissão, anexar instruções reproduzíveis, conta/tester lógico utilizado, timestamp, release/commit, resultado esperado e link de evidência no sistema externo aprovado.

## 6. Segurança e privacidade antes do envio

- [ ] App Secret e tokens somente em secret store server-side;
- [ ] callback OAuth com state, expiração e redirect allowlist;
- [ ] webhook com challenge e `X-Hub-Signature-256` validado;
- [ ] minimização e retenção documentadas;
- [ ] fluxo de exclusão de dados testável;
- [ ] screencasts sem tokens, cookies, IDs pessoais ou conversas reais;
- [ ] testers e dados integralmente sintéticos;
- [ ] feature não aprovada escondida por capability/feature flag;
- [ ] owner de renovação e revisão futura definido.

## 7. Fontes primárias de acompanhamento

- Coleção oficial da Meta para Instagram API: <https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api>
- Meta for Developers / App Dashboard: <https://developers.facebook.com/apps/>
- Documentação de App Review: <https://developers.facebook.com/docs/app-review/>

Permissões, nomes de produtos e telas podem mudar. Conferir as fontes e o dashboard novamente em `US-056` e `US-165`; este arquivo registra planejamento, não comprova aprovação externa.

## 8. Registro de bloqueios

| Data | Item | Impacto | Ação/owner | Status |
|---|---|---|---|---|
| 2026-08-11 | App, domínio, URLs e testers ainda não confirmados no ambiente externo | impede evidência e modo live | Produto/Tech devem provisionar sem versionar credenciais | `open` |
