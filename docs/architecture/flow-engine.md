# Motor determinístico de fluxos

O motor interpreta somente snapshots de `flow_versions`. O draft nunca é
consultado durante uma execução e nenhuma configuração do cliente é avaliada
como JavaScript ou código de template.

## Publicação

`validateFlowGraph` aplica schemas fechados e versionados. No primeiro recorte,
os tipos executáveis são `start`, `message`, `question` e `end`. A publicação é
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

## Variáveis

Os scopes iniciais são `system`, `contact`, `campaign`, `execution`, `event` e
`webhook`. Tokens seguem `{{scope.key}}`; formatação usa tipo e locale, sem
interpretar HTML. Diagnósticos carregam presença/tipo e redigem valores marcados
como sensíveis.

## Harness

O runtime depende de uma interface de store. A suíte usa um store fake com
relógio controlado, ledger, fields e outbox em memória, exercitando o mesmo
interpretador usado em produção sem chamar a Meta.
