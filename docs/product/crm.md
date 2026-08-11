# CRM de contatos

O CRM opera sobre `contacts` e `contact_identities`; semelhança de nome, e-mail ou
telefone não funde pessoas automaticamente. A lista usa cursor composto por
`last_seen_at` e `id`, busca identidade/nome/telefone/e-mail e aplica filtros de
status, tag, campo, campanha e período sempre dentro do workspace.

## Ficha e timeline

A ficha agrega identidades, campos tipados, tags e inscrições em campanhas.
Valores sensíveis são redigidos para viewer. A timeline combina alterações
manuais/automáticas, execuções, mensagens de outbox e campanhas, identifica
origem/ator e pagina por cursor. Eventos próprios são append-only.

Campos continuam validados pelo tipo no serviço e no banco. Campo ou tag
arquivado não aceita novas aplicações. Usuários sem `contacts.manage` têm acesso
somente de leitura.

## Segmentos

Segmentos armazenam somente expressões da allowlist de filtros. A contagem é
calculada no momento da consulta e inclui horário. Se uma tag ou campo
referenciado foi arquivado/removido, o segmento retorna `degraded=true`, razão e
`count=null`; ele não gera público possivelmente incorreto.

## Importação e exportação

CSV de importação deve ser UTF-8, ter até 2 MB/5.000 linhas e cabeçalhos únicos.
O preview classifica inválidos, novos e atualizações antes da confirmação. O job
confirmado tem chave idempotente e roda fora do request com relatório final.

Exportações também são jobs. As células neutralizam prefixos de fórmula, o
arquivo fica em bucket privado e expira logicamente em 24 horas. Cada download
reavalia sessão, membership e papel; só então emite URL assinada de 60 segundos.
Importações e exportações concluídas geram `audit_logs`.
