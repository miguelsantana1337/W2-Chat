# Programa beta controlado

O beta privado é um gate operacional, não uma promoção automática para produção geral. Um workspace só recebe as rotas de automação quando duas condições coexistem:

1. `betaProgram` está habilitada em `FEATURE_FLAGS_JSON` globalmente ou para o workspace;
2. `beta_pilot_workspaces.status` está como `enabled`.

Revogar qualquer uma interrompe novas entradas imediatamente. Execuções existentes permanecem inspecionáveis e devem ser concluídas ou canceladas pelo procedimento operacional aplicável.

## Critérios de entrada

- owner operacional é membro ativo e aceita a responsabilidade do piloto;
- dados permitidos estão enumerados, com retenção e finalidade conhecidas;
- conta profissional conectada tem apenas as permissões necessárias;
- existe canal de suporte e contato de escalonamento;
- App Review/Advanced Access aplicável foi comprovado para contas externas ao time do app;
- Alpha Gate foi concluído e nenhuma pendência crítica está aberta.

## Checklist de onboarding

- [ ] confirmar owner operacional, dados permitidos e canal de suporte;
- [ ] conectar a conta Instagram e conferir a matriz de capacidades;
- [ ] instalar ou criar um template, validar e publicar o fluxo;
- [ ] cadastrar destinatário permitido e executar teste real controlado;
- [ ] criar triggers, testar exemplos no preview e publicar as regras;
- [ ] ativar a campanha versionada e observar uma execução sintética;
- [ ] localizar a execução pelo ID e confirmar ledger, outbox e retry;
- [ ] exercitar pausa humana, retomada e revogação do beta;
- [ ] registrar feedback/incidente com severidade e versão do produto.

## Feedback, incidentes e saída

Feedback e incidente são gravados com severidade, versão e `Sprint 13`. Itens críticos bloqueiam expansão até triagem. A saída exige as evidências do `GATE-BETA`: pilotos completando J1, criação sem código, condição/campo customizado, handoff/retomada, recuperação sem edição direta de tabela, métricas sem teste e feedback convertido em backlog.

O status `graduated` registra a conclusão do piloto, mas não habilita GA. O rollout público só ocorre após os Sprints 14–16 e o `GATE-GA`.

