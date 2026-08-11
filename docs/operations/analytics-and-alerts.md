# Analytics, medição e alertas

Analytics é reconstruído do ledger operacional em jobs assíncronos. O job apaga somente agregados da janela solicitada, recalcula versões/dimensões e registra uma reconciliação entre `flow_executions` e `analytics_daily_metrics`. O ledger de uso é append-only e deduplica por workspace, medidor, versão e unidade lógica.

Execuções `is_test=true` não entram em métricas nem medição comercial. Consultas de segmentos com menos de cinco execuções retornam supressão, não totais detalhados. Valores de custo ficam zerados até o peso interno de cada unidade ser aprovado; a tela deixa essa ausência explícita.

Os limiares atuais são propostas técnicas versionadas, não SLA comercial. Cada alerta inclui severidade, janela, owner, entidade correlata e runbook. Reconhecer ou resolver exige motivo e gera auditoria. O exercício de produção continua sendo evidência externa obrigatória do Gate GA.

## Reconstrução segura

1. um owner/admin/operator informa janela e motivo;
2. a API cria job idempotente e audita a solicitação;
3. o worker deriva agregados e unidades lógicas das fontes confiáveis;
4. a reconciliação registra contagem de fonte, agregado e divergência;
5. divergência mantém a métrica visível como degradada e exige investigação.

