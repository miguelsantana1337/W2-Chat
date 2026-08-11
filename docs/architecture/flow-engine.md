# Motor determinístico de fluxos

O motor interpreta somente snapshots de `flow_versions`. O draft nunca é
consultado durante uma execução e nenhuma configuração do cliente é avaliada
como JavaScript ou código de template.

## Publicação

`validateFlowGraph` aplica schemas fechados e versionados. Os tipos executáveis
são `start`, `message`, `question`, `choice`, `condition`, `action`, `delay`,
`webhook`, `subflow`, `human_handoff` e `end`. A publicação é
bloqueada por schema/config desconhecido, IDs duplicados, entrada ausente,
aresta inválida, nó inalcançável, saída ausente, variável inexistente ou tipo de
campo incompatível.

Cada erro possui código e, quando aplicável, `nodeId`, `edgeId` e `path`. A API
permite validar sem publicar em `POST /domain/flows/:id/validate`.

## Execução e ledger

`flow_executions` fixa `flow_version_id`, contato, conta de canal e contexto da
entrada. `execution_events` é append-only, sequencial por execução e possui
idempotency key única por workspace.

A função `apply_flow_execution_transition` recebe a revisão esperada e grava,
na mesma transação:

- alteração de campo tipado, quando houver;
- comando na outbox, quando houver;
- evento sanitizado no ledger;
- estado, nó atual e lock version da execução.

O provider é chamado somente depois do commit da outbox. O logical message key
é derivado de execução/nó/operação, impedindo duplicação em retry.

## Esperas, subfluxos e atendimento

Delays criam `flow_execution_jobs` com data absoluta e dedupe key. O worker
reserva jobs com `SKIP LOCKED`, retoma uma vez e registra retry/dead letter sem
manter Function aberta. Confirmações da outbox também criam jobs duráveis para
continuar o fluxo somente depois da aceitação lógica do envio.

Subfluxos criam execução filha fixada à versão referenciada, recebem somente o
mapa explícito de inputs e carregam profundidade/parent. Recursão é bloqueada na
publicação e novamente no banco. O término da filha agenda a retomada do pai.

Handoff abre um caso persistente, pausa a automação e exige comando idempotente
de owner/admin/operator para retomar. O comando, ator e resolução ficam no
ledger e no caso; cancelamento encerra jobs e efeitos ainda não enviados quando
isso é seguro.

## Política do Instagram

Uma janela de 24 horas só é aberta por inbound de mensagem elegível. A política
é verificada antes da criação da outbox e novamente antes da chamada ao provider,
retornando `allowed`, `blocked`, `human_only` ou `requires_reauth` com versão da
regra. Automação nunca solicita a tag `HUMAN_AGENT`.

## Webhook externo

O nó aceita somente HTTPS e um catálogo fechado de métodos, limites e
mapeamentos. DNS é resolvido e fixado na conexão TLS; loopback, link-local,
redes privadas, metadata e redirect para destino inseguro são bloqueados.
Headers secretos ficam criptografados em `integration_credentials`, não retornam
na API e não entram no ledger. A resposta possui timeout/tamanho máximo e somente
chaves mapeadas seguem para o estado da execução.

## Variáveis

Os scopes iniciais são `system`, `contact`, `campaign`, `execution`, `event` e
`webhook`. Tokens seguem `{{scope.key}}`; formatação usa tipo e locale, sem
interpretar HTML. Diagnósticos carregam presença/tipo e redigem valores marcados
como sensíveis.

## Harness

O runtime depende de uma interface de store. A suíte usa um store fake com
relógio controlado, ledger, fields e outbox em memória, exercitando o mesmo
interpretador usado em produção sem chamar a Meta.

As rotas de execução permanecem bloqueadas por `flowRuntime` e só abrem para os
workspaces piloto listados em `FEATURE_FLAGS_JSON` durante o checkpoint interno.
