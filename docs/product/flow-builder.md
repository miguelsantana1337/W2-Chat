# Builder visual

O builder edita somente `flows.draft_graph`. Cada bloco possui schema fechado,
inspetor tipado e portas derivadas do tipo; o editor nunca oferece um campo para
JavaScript ou JSON executável.

## Edição

- arraste blocos para persistir posições;
- use zoom, pan e centralização pelos controles acessíveis;
- crie conexões escolhendo porta e destino no inspetor;
- ao remover um bloco conectado, confirme também a remoção das arestas;
- insira tokens pelo navegador de variáveis, que identifica tipos, campos
  arquivados e dados sensíveis.

## Autosave e concorrência

Alterações entram em debounce de 750 ms e são salvas com a `draft_revision`
esperada. Não existe last-write-wins silencioso. Em conflito, o servidor devolve
o draft atual e a interface permite recarregá-lo ou copiar as mudanças locais.
Sair com save pendente exibe confirmação e fechar a aba aciona `beforeunload`.

## Validação

`POST /domain/flows/:id/validate` usa o mesmo validador do publicador. Erros e
warnings aparecem em texto, focam o bloco correspondente e usam ícone/label além
da cor. A publicação do Sprint 10 só será liberada quando não houver erro
bloqueante.

## Rollout

A API e a tela exigem `flowBuilder` para o workspace. Durante a alpha, configure
somente workspaces internos em `FEATURE_FLAGS_JSON`; isso não habilita
automaticamente `flowRuntime`.
