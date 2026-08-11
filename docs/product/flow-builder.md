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

## Validação e publicação

`POST /domain/flows/:id/validate` usa o mesmo validador do publicador. Erros e
warnings aparecem em texto, focam o bloco correspondente e usam ícone/label além
da cor. Publicar sempre revalida o draft no servidor e exige confirmação da
`draft_revision` exata. O snapshot publicado é imutável.

O histórico mostra autor, data, hash e origem. Um rollback nunca edita uma versão
antiga: copia o snapshot escolhido e publica uma nova versão ligada por
`source_version_id`. Duplicações remapeiam todos os IDs de nós e arestas. Ao
arquivar, gatilhos são desativados e o operador escolhe explicitamente entre
deixar execuções ativas concluírem ou cancelá-las com encerramento auditável.

## Templates

A biblioteca inicial possui cinco modelos V1 versionados: comentário para Direct,
sorteio, lead magnet, cupom e qualificação. O backend valida cada template pelo
mesmo schema e remapeia IDs antes de criar o draft. Os modelos não contêm perfil,
link, código promocional ou outra informação comercial inventada.

## Simulação e teste real

O simulador roda o draft em memória, com relógio fixo e respostas ordenadas. Ele
reutiliza validação, templates e condições do motor, mas não cria contatos,
execuções, outbox, jobs ou métricas.

O teste real é uma operação diferente e destacada na interface. Exige papel com
`campaigns.manage`, uma identidade cadastrada em `flow_test_recipients` e uma
versão publicada. O backend resolve contato, canal e versão a partir da
autorização; não aceita esses IDs arbitrariamente. Toda execução é persistida com
`is_test=true`, permitindo sua exclusão dos indicadores de produção.

## Rollout

A API e a tela exigem `flowBuilder` para o workspace. Durante a alpha, configure
somente workspaces internos em `FEATURE_FLAGS_JSON`; isso não habilita
automaticamente `flowRuntime`.

O checklist técnico para abrir a alpha está em
[`docs/operations/alpha-gate.md`](../operations/alpha-gate.md).
