# Automações e campanhas versionadas

O Sprint 13 substitui a palavra-chave fixa por regras publicadas e explicáveis. O runtime continua determinístico: nenhuma decisão depende de IA, e cada entrada conserva o evento de origem, a versão do trigger, a versão publicada do fluxo e a campanha.

## Pontos de entrada

- `comment_keyword`: correspondência `exact` ou `contains`, lista de palavras, normalização opcional de caixa/acentos e escopo `all` ou `selected` por mídia;
- `dm_keyword`: a mesma regra textual aplicada a mensagem recebida;
- `dm_catch_all`: fallback de menor prioridade que inicia um fluxo publicado; sem fallback, o evento segue para a inbox;
- `postback`: payload fixo que, durante uma execução em espera, resolve diretamente o ID estável de uma opção do nó `choice`.

Prioridade crescente e ID resolvem a ordem. Duas regras ativas com o mesmo canal, tipo e prioridade são recusadas na publicação. Eventos próprios, incompletos, sem permissão, fora do escopo ou sem regra recebem uma decisão com motivo no ledger `trigger_routing_decisions`.

## Publicação e lifecycle

Editar uma regra a devolve a draft. Publicá-la cria `trigger_versions`, um snapshot imutável com a versão publicada do fluxo e hash SHA-256. Ativar uma campanha cria `campaign_versions` contendo a política de reentrada e os IDs das versões de cada trigger.

Transições permitidas:

```text
draft -> scheduled | active | archived
scheduled -> active | paused | archived
active -> paused | completed | archived
paused -> active | completed | archived
completed -> archived
```

Pausar desabilita novas entradas sem cancelar execuções existentes. Reentrada pode ser `once`, `after_duration` (60 segundos a um ano) ou `every_event`; a inscrição usa uma chave única e o start do runtime usa `route:<source_event_id>`, portanto replay não cria uma segunda execução lógica.

## Private Reply e DM

O primeiro comando de um fluxo iniciado por comentário é convertido transacionalmente em `private_reply` vinculado ao comentário. Os comandos seguintes continuam como DM e passam pelas mesmas políticas de canal e outbox durável já aplicadas ao runtime e à inbox.

## Explicabilidade

`GET /automation/executions/:id` combina execução, versão, campanha, trigger, ledger, jobs, outbox e decisão de roteamento. O painel apresenta nó atual, condição de espera, retries e falhas sem mostrar conteúdo sensível irrestrito. O suporte W2 usa uma rota separada e só acessa o resumo sanitizado com um grant temporário e auditado.

