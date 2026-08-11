# Gate da alpha controlada

## Critérios técnicos

- migrations `001` a `013` aplicadas na ordem e pgTAP verde em uma base efêmera;
- typecheck, testes, validação das specs e build de produção verdes;
- `flowBuilder` e `flowRuntime` habilitados somente nos workspaces pilotos;
- ao menos uma conexão Meta piloto saudável e uma identidade própria autorizada
  para o teste real;
- publicação, rollback, duplicação, arquivamento e simulação verificados;
- dashboard/alertas de filas e dead letters acessíveis à operação;
- nenhum segredo, payload sensível ou conteúdo de mensagem em logs.

## Evidência externa obrigatória

Antes de incluir uma conta que não seja developer/tester do App Meta, concluir
App Review/Advanced Access para as permissões efetivamente usadas. Registrar a
evidência em `docs/meta-app-review/evidence-register.md`; não tratar sucesso com
conta de desenvolvimento como aprovação de produção.

## Saída e rollback

Se a alpha falhar, desabilitar as duas feature flags do workspace. Isso impede
novas edições/execuções sem apagar dados. Depois, pausar gatilhos ativos, deixar
execuções seguras concluírem ou cancelá-las explicitamente, e preservar versões,
ledger e auditoria para diagnóstico.
