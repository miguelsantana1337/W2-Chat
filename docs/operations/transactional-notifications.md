# Notificações transacionais

## Escopo

O outbox cobre os eventos essenciais da V1:

- convite de workspace;
- conexão expirada, revogada ou em erro;
- falha de cobrança;
- alteração relevante de assinatura.

Preferência de marketing não participa desse fluxo. Os templates são imutáveis
por `template_key + version`, e cada envio é deduplicado por
`event_key + recipient_hash + template + version`.

## Privacidade e segurança

O destinatário é criptografado com `SETTINGS_ENCRYPTION_KEY`; apenas o hash é
usado para deduplicação. Endereço e corpo não entram no log. Variáveis possuem
limite de tamanho, links com ação precisam usar a origem confiável registrada e
convites mantêm a expiração de sete dias da identidade.

O endpoint de entrega é um adapter HTTP genérico. `DEC-005` deve selecionar o
provider, autenticar domínio/remetente e aprovar reputação antes de produção.
Configure somente após isso:

- `TRANSACTIONAL_EMAIL_ENDPOINT`;
- `TRANSACTIONAL_EMAIL_API_KEY`;
- `TRANSACTIONAL_EMAIL_FROM`;
- `TRANSACTIONAL_EMAIL_WEBHOOK_SECRET`.

## Operação

Sem provider completamente configurado, itens permanecem `pending` e não gastam
tentativas. `NotificationWorker` reclama itens com `FOR UPDATE SKIP LOCKED`. Um job em
`processing` há mais de dez minutos pode ser recuperado; falhas usam backoff e
chegam a `dead_letter` após oito tentativas. Respostas `accepted` e `bounced`
chegam em `POST /webhooks/email` com HMAC no header
`X-W2-Email-Signature`. Um callback `accepted` atrasado não reverte um bounce.

Para diagnóstico, use apenas ID do outbox, template, tentativas, estado e código
sanitizado. Não copie o destinatário descriptografado para tickets ou logs.

## Checklist de ativação

1. Aprovar `DEC-005` e o contrato do provider.
2. Autenticar domínio e remetente.
3. Cadastrar segredos separados por ambiente.
4. Testar convite, cobrança, expiração de conexão, duplicata e bounce com dados
   sintéticos.
5. Validar alertas/dead letters e rotação de credencial.
6. Anexar evidência ao `GATE-GA`.
