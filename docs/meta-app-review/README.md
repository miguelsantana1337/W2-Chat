# Workstream Meta App Review — W2 Chat

**Histórias:** `US-005`, `US-056`, `US-165`  
**Owner de produto proposto:** Product Owner W2  
**Owner técnico proposto:** responsável pela integração Meta  
**Status geral:** `implementation_ready_external_blocked`
**Última revisão documental:** 2026-08-11

Este checklist acompanha a dependência externa da plataforma. Ele não contém credenciais, IDs reais, usernames de testers nem dados de clientes. Esses valores ficam exclusivamente no Meta App Dashboard e no cofre aprovado.

## 1. Escopo V1 a comprovar

| Capability | Permissão candidata | Evidência funcional | Status |
|---|---|---|---|
| Listar Páginas elegíveis | `pages_show_list` | OAuth retorna somente contas que o usuário pode escolher | `implemented_external_validation_pending` |
| Ler vínculo e contexto da Página | `pages_read_engagement` | descoberta da conta profissional vinculada | `implemented_external_validation_pending` |
| Identificar conta profissional conectada | `instagram_basic` | seleção, username e health check | `implemented_external_validation_pending` |
| Receber e tratar comentários | `instagram_manage_comments` | comentário elegível iniciando uma única Private Reply | `implemented_external_validation_pending` |
| Receber e responder mensagens | `instagram_manage_messages` | mensagem inbound e continuação determinística | `implemented_external_validation_pending` |
| Inscrever webhooks necessários | scopes acima; campos `comments,messages` | challenge, HMAC, POST/GET de `subscribed_apps` | `implemented_external_validation_pending` |

Este é o inventário mínimo implementado em `META_OAUTH_SCOPES`. O dashboard do
aplicativo continua sendo a confirmação externa final antes do Beta. Não solicitar
publicação de conteúdo, insights, anúncios ou qualquer permissão fora desta tabela.

## 2. Modo de login decidido

- [x] modo inicial: **Facebook Login for Business**, usando aplicativo Business central da W2;
- [x] OAuth iniciado em `www.facebook.com/{version}/dialog/oauth` com state assinado e PKCE;
- [x] troca do code em `graph.facebook.com/{version}/oauth/access_token`;
- [x] contas elegíveis descobertas em `/me/accounts` com `instagram_business_account`;
- [x] subscriptions e mensagens executadas em `graph.instagram.com/{version}`;
- [ ] confirmar os cinco scopes no dashboard e Advanced Access;
- [ ] validar a jornada com conta profissional Business ou Creator elegível;
- [x] registrar saúde, permissões, subscriptions e expiração por conexão.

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

### Roteiro reproduzível para o reviewer

1. Entrar com o tester lógico indicado nas instruções externas.
2. Abrir **Configuração > Integração Meta** no workspace sintético.
3. Clicar **Conectar Instagram**, autenticar na Meta e conceder somente os cinco scopes inventariados.
4. Escolher a conta profissional sintética e aguardar o estado **Instagram conectado**.
5. Na mídia sintética indicada, comentar a palavra-chave configurada.
6. Confirmar uma única Private Reply; responder no Direct e concluir o fluxo determinístico.
7. Voltar ao painel, usar **Verificar conexão**, depois demonstrar desconexão e reconexão.

Registrar em cada evidência: `commit`, ambiente, usuário lógico, workspace lógico,
data/hora, permissão demonstrada, resultado esperado e resultado observado. Nunca
registrar token, cookie, App Secret, Verify Token ou conversa de cliente real.

Para cada permissão, anexar instruções reproduzíveis, conta/tester lógico utilizado, timestamp, release/commit, resultado esperado e link de evidência no sistema externo aprovado.

## 6. Segurança e privacidade antes do envio

- [ ] App Secret e tokens somente em secret store server-side;
- [x] callback OAuth com state assinado, expiração, uso único, vínculo user/workspace e destino fixo;
- [x] callback não registra nem mantém `code`/token na URL final;
- [x] tokens criptografados e nunca devolvidos à UI;
- [x] webhook com challenge e `X-Hub-Signature-256` validado;
- [x] conta externa única entre workspaces e evento desconhecido registrado sem disparar fluxo;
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
