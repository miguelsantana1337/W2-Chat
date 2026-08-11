# Backup, restore, carga e desastre

## Restore

1. Selecione backup e ambiente isolado; nunca restaure sobre produção.
2. Registre início, timestamp do backup e região sem expor credenciais.
3. Aplique checks de schema/migrations, FKs, contagens, versões publicadas,
   filas e buckets.
4. Rode pgTAP com workspaces A/B e compare hashes/contagens esperados.
5. Meça RPO e RTO reais e registre `resilience_exercises(kind=restore)`.
6. Destrua o ambiente isolado conforme a política aprovada.

Os alvos da spec são propostas até `DEC-007`; um formulário preenchido sem
restore real não vale como `pass`.

## Carga e backpressure

`pnpm load:smoke` exige alvo explícito e
`LOAD_TEST_CONFIRM=synthetic-staging`. Ele faz somente baseline HTTP de saúde.
O exercício de gate precisa ainda injetar dataset sintético em webhook, runtime,
outbox e inbox, medir p95, lag, retry, perdas, duplicatas e violações entre
tenants. Use limites aprovados e não aponte a ferramenta para produção sem change
record.

## Decisão de desastre

- pausar rollout e consumidores afetados;
- preservar ingestão durável quando seguro;
- acionar severidade/owner de `DEC-009`;
- publicar incidente sem dados de cliente;
- restaurar/forward-fix em ambiente validado;
- reconciliar eventos antes de retomar envios;
- registrar timeline, RPO/RTO, perda/duplicação e ação preventiva.
