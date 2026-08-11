# GATE-GA e rollout progressivo

`GET /platform/ga/releases/:key/readiness` é o avaliador único. Ele começa
bloqueado e exige evidências válidas de billing, governança, segurança, restore,
carga, SLO/owners, Meta live, política comercial, rollback e suporte. Também
exige `DEC-006` a `DEC-010`, exercícios aprovados, inventário Meta live e nenhum
achado alto/crítico sem tratamento formal.

As capabilities obrigatórias da V1 são `instagram.comment_automation` e
`instagram.messaging_automation`; ambas precisam de evidência, owner e próxima
revisão futura. Exercícios só contam com aprovação, conclusão e artefato. Restore
registra RPO/RTO e perda; carga registra pico, p95, perda, duplicação e violações
tenant. Um formulário marcado como `passed` sem essas medições continua bloqueado.

## Sequência

1. staging;
2. produção interna;
3. canário sintético;
4. pilotos pequenos;
5. coortes percentuais;
6. conclusão somente após janela aprovada.

Uma release só transiciona para `ready`, `rolling_out` ou `completed` com gate
verde. Habilitar workspace também exige a flag `gaRollout`. O schema permanece
aditivo durante a janela de reversão.

## Aborto imediato

- qualquer sinal de acesso cruzado entre tenants;
- perda ou duplicação material;
- corrupção de versão/estado;
- segredo exposto;
- entitlement sistematicamente incorreto;
- fila sem recuperação no orçamento;
- falha de envio ou SLO crítico acima do limite aprovado.

Ao abortar, use `paused` ou `rolled_back` com motivo. Reverta aplicação antes de
considerar rollback destrutivo de banco, mantenha jobs idempotentes e preserve
os dados criados pelo schema novo para forward-fix.

## Primeira semana

`DEC-009` deve nomear canal, horário, severidades, responsável primário e
backup. A triagem começa por request/correlation ID, saúde agregada, alerta e
runbook; acesso a conteúdo requer concessão temporária já auditada.
