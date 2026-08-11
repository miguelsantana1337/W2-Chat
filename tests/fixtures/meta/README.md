# Fixtures sanitizadas da Meta

Estas fixtures representam somente formas de payload necessárias aos testes. Todos os IDs, nomes, horários e URLs são sintéticos; `example.invalid` é reservado para documentação e não deve resolver na internet.

## Catálogo

| Arquivo | Cenário |
|---|---|
| `comment.json` | comentário com palavra-chave |
| `message.json` | mensagem de texto recebida |
| `image.json` | mensagem com anexo de imagem |
| `echo.json` | eco de mensagem da própria conta |
| `postback.json` | resposta interativa mapeada para uma opção estável |
| `duplicate.json` | mesma mensagem entregue duas vezes |
| `unknown.json` | campo futuro/desconhecido |

## Como adicionar uma fixture

1. Copie apenas a estrutura mínima necessária; não versione payload bruto de produção.
2. Substitua IDs, nomes, usernames, textos, horários e URLs por valores claramente sintéticos.
3. Remova tokens, cookies, assinaturas, e-mails, telefones, mídia real e metadados desnecessários.
4. Use `example.invalid` para URLs que não devem ser acessadas.
5. Adicione o comportamento esperado em `tests/webhook-fixtures.test.ts`.
6. Execute `pnpm test`, `pnpm typecheck` e verifique que nenhum segredo sentinela aparece nos logs.

Uma alteração incompatível no envelope normalizado deve falhar nos testes contratuais ou incrementar `NORMALIZED_WEBHOOK_VERSION` com migração/compatibilidade documentada.
