# Runbook — webhook degradado

Valide subscription, callback, assinatura e último evento conhecido. Reinscreva somente após health check autenticado. Preserve fila e idempotência durante recuperação. Trate ausência de eventos esperados como possível perda e escale para integrações.

