# Billing e entitlements

## Estado desta entrega

O Sprint 15 entrega o contrato provider-neutral, um adapter `sandbox`, ledger por
webhook, catálogo versionável e decisões de entitlement explicáveis. Ele não
escolhe silenciosamente provedor, preço ou política comercial: `DEC-002`,
`DEC-003` e `DEC-004` continuam bloqueantes para uma oferta real.

O adapter `disabled` é o padrão seguro. Nesse estado, o painel mostra que o
catálogo não está configurado e nenhum checkout é iniciado.

## Fonte de verdade

O redirect do checkout apenas devolve o usuário ao painel. A assinatura muda
somente quando um evento autenticado entra em `billing_webhook_events`, é
deduplicado por provider/ambiente/ID externo e aplicado por
`apply_billing_event`.

Eventos mais antigos que `provider_updated_at` são registrados no
`subscription_ledger` como `ignored_out_of_order`. Eventos duplicados retornam o
registro existente. Falhas usam backoff, recuperação de lock e `dead_letter`
após oito tentativas.

## Catálogo e ambientes

- `billing_plans` representa o produto interno.
- `billing_prices` liga plano, provider, ambiente, moeda e intervalo.
- Catálogos `sandbox` e `production` são separados.
- Apenas um `super_admin` W2 configura catálogo pela API da plataforma.
- Apenas o papel `owner` do workspace inicia checkout ou abre o portal.
- A return URL precisa ser um caminho relativo na origem de
  `PUBLIC_BASE_URL`.

Para ensaio local, configure `BILLING_PROVIDER=sandbox`,
`BILLING_WEBHOOK_SECRET` e `PUBLIC_BASE_URL`. O checkout sandbox não representa
pagamento real e gera um evento lógico isolado quando confirmado pelo owner.

## Cálculo de entitlement

A ordem de decisão no servidor é:

1. override temporário, vigente e auditado;
2. existência e vigência da assinatura;
3. trial, período ativo, grace de `past_due` ou período restante após
   cancelamento;
4. política mais recente do recurso no plano;
5. uso reconciliado no `usage_ledger`;
6. consequência `warn`, `degrade` ou `block`.

Ausência de política nunca concede um recurso por inferência. O painel exibe o
código, explicação, uso e allowance. A flag `billingEnforcement` inicia em
shadow mode: as decisões são calculadas e observáveis, mas a ativação comercial
depende de catálogo e políticas aprovados.

## Ativação de produção

Antes de trocar o adapter live e ativar enforcement:

- aprovar `DEC-002`, `DEC-003` e `DEC-004`;
- criar um adapter que normalize os eventos do provider para `BillingEvent`;
- usar segredo de webhook e credenciais distintos por ambiente;
- reconciliar checkout, duplicata, atraso, cancelamento, falha e portal em
  sandbox e canário;
- publicar política de uso justo e caminho de regularização;
- registrar evidência no `GATE-GA`.

Nenhum desses itens é considerado aprovado apenas pela existência deste código.
