# Inbox humano

## Conversa e transcript

Existe no máximo uma conversa ativa por contato e conta de canal. A lista é
ordenada por `(last_message_at, id)`, filtra estado, responsável, tag e período e
calcula não lidas a partir de mensagens inbound posteriores ao `last_read_at` do
usuário. Reabrir/ler reconcilia o contador sem criar uma segunda conversa.

Triggers de compatibilidade normalizam o pipeline legado de inbound e a outbox
durável em `messages`. O transcript diferencia contato, automação, humano,
sistema e nota interna, preserva status conhecido e correlação com execução. Uma
mídia expõe apenas seu ID; o download continua passando pela autorização e URL
assinada curta do bucket privado.

## Controle humano

Atribuição, transferência, estado e pausa usam `revision` otimista. Cada comando
possui ID idempotente e gera audit event com ator, estado anterior e novo. Um
membro desativado não pode receber atribuição.

Assumir uma conversa define `paused_by_human`. A retomada obriga uma decisão:
continuar uma execução em handoff, encerrá-la ou iniciar um fluxo publicado. O
comando do runtime e a mudança de controle são idempotentes e auditados.

## Respostas e notas

Antes de responder, a interface consulta a política do canal; a função SQL a
reavalia dentro da mesma operação que insere a outbox. O `logical_message_key`
evita duplicidade após clique repetido, refresh ou retry. Templates no texto usam
renderização estrita: variável ausente bloqueia o envio.

Notas ficam em tabela append-only e jamais entram na outbox. Respostas rápidas
são compartilhadas por workspace, ordenadas e pesquisáveis; nome e atalho são
únicos. O atendente sempre insere o texto no composer e pode revisá-lo antes do
envio, que mantém a mesma policy e outbox.
