# ADR-003 — Processamento durável com inbox, fila e outbox

**Status:** Aceita para planejamento  
**Data:** 2026-08-11  
**Decisores:** Tech Lead  
**Relacionados:** `FR-AUT-008`–`FR-AUT-014`, `NFR-REL-*`, `US-011`–`US-025`, `US-072`, `US-083`

## Contexto

Webhooks podem ser repetidos, atrasados, entregues fora de ordem e interrompidos por timeout/deploy. Providers também podem aceitar uma mensagem e falhar antes de devolver confirmação. Processar toda a conversa dentro do request HTTP ou depender de memória do processo cria perda, corrida e retry órfão.

## Decisão

Separar ingestão, decisão e efeitos:

1. webhook autentica, normaliza o envelope mínimo e persiste evento/inbox durável;
2. responde rapidamente ao provider;
3. fila agenda job por evento/execução;
4. consumidor adquire exclusão por chave de conversa/contato/canal;
5. transação valida estado esperado, grava ledger e comando de outbox;
6. dispatcher envia efeitos externos e reconcilia resultado;
7. erro temporário agenda retry com backoff/jitter;
8. esgotamento vai à dead-letter com replay autorizado/idempotente;
9. delay usa wake persistido, nunca timer em memória.

Cada envelope, job, transição e efeito possui chave idempotente. Estado `unknown` de provider não é tratado automaticamente como “não enviado”.

## Consequências positivas

- ACK não depende da duração da automação;
- deploy/restart não perde waits ou retries;
- efeito e avanço possuem trilha causal;
- duplicação/replay convergem sem repetir consequência lógica;
- lag, falha e dead-letter ficam observáveis.

## Custos e riscos

- aumenta quantidade de estados, tabelas e operação;
- “exactly once” externo não é garantido; exige idempotência/reconciliação;
- ordering precisa de timestamp do provider e desempate explícito;
- poison messages e jobs presos requerem tooling;
- outbox pode acumular e precisa de alertas/backpressure.

## Alternativas rejeitadas

1. **Processar no webhook:** frágil a timeout e picos.
2. **Promises/background após responder:** trabalho pode morrer com a função.
3. **Retry apenas quando chegar novo evento:** deixa conversas órfãs.
4. **Enviar diretamente dentro da transição sem outbox:** permite avançar sem comando durável ou reenviar após crash.

## Invariantes de validação

- `AT-META-004`;
- `AT-RUNTIME-004`, `AT-RUNTIME-006`, `AT-RUNTIME-007`, `AT-RUNTIME-008`, `AT-RUNTIME-011`;
- `AT-OPS-003`, `AT-OPS-004`, `AT-OPS-005`;
- todo evento aceito termina em estado terminal, retry agendado ou dead-letter;
- replay nunca altera evento bruto nem apaga tentativa anterior.

## Reavaliar quando

- volume/custo exigir outra tecnologia de fila;
- provider passar a oferecer idempotency/reconciliation mais forte;
- processamento multi-região tornar o lock atual inadequado;
- SLO de latência não for atendido com o desenho medido.

