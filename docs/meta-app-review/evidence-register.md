# Registro de evidências — Meta App Review

Não inserir segredos, IDs pessoais, usernames reais nem links privados neste arquivo.
Os links e identificadores oficiais devem permanecer no sistema externo aprovado.

| Evidência | Scope/capability | Cenário | Commit | Ambiente lógico | Resultado esperado | Resultado observado | Link externo | Status |
|---|---|---|---|---|---|---|---|---|
| `META-EV-001` | `pages_show_list` | listar contas elegíveis no OAuth | `<COMMIT>` | `<AMBIENTE>` | somente contas autorizadas aparecem | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |
| `META-EV-002` | `instagram_basic` | escolher conta e verificar saúde | `<COMMIT>` | `<AMBIENTE>` | conta vinculada apenas ao workspace | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |
| `META-EV-003` | `instagram_manage_comments` | comentário e Private Reply única | `<COMMIT>` | `<AMBIENTE>` | uma resposta privada por comentário | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |
| `META-EV-004` | `instagram_manage_messages` | resposta no Direct e fluxo | `<COMMIT>` | `<AMBIENTE>` | conversa avança sem duplicação | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |
| `META-EV-005` | webhooks | inscrição `comments,messages` | `<COMMIT>` | `<AMBIENTE>` | subscription confirmada e HMAC aceito | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |
| `META-EV-006` | revogação | desconectar e reconectar | `<COMMIT>` | `<AMBIENTE>` | token antigo revogado e rotação auditada | `<PREENCHER>` | `<LINK_EXTERNO>` | `pending` |

## Checklist por gravação

- usar exclusivamente workspace e contas sintéticas;
- ocultar barra de endereço durante o retorno OAuth;
- limpar console, network inspector e gerenciador de senhas;
- mostrar o estado anterior, a ação e o resultado final;
- anotar timestamp e release/commit;
- validar que nenhum frame mostra token, cookie ou segredo central.
