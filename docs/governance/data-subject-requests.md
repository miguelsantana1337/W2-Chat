# Solicitações de titular

O fluxo registra titular, método de verificação, escopo, fundamento, prazo,
owner operacional e ator. A descrição da verificação não deve conter documento,
senha ou resposta de segurança.

## Estados

`draft → preview_ready|conflict → approved → processing → completed|failed`.
O preview contém apenas contagens. Legal hold gera conflito para exclusão ou
anonimização; exportação permanece possível. Toda aprovação deve vir de usuário
diferente do solicitante.

Exportações usam JSON estruturado `schemaVersion: 1`, bucket privado
`subject-exports`, expiração de 24 horas e URL assinada de 60 segundos. Cada
download exige reautenticação por senha na sessão atual.

Exclusão é implementada como anonimização irreversível para preservar apenas
integridade mínima de ledgers e agregados. O executor:

- cancela automação e enrollment ativos;
- redige mensagens e estado de execução;
- remove campos e tags;
- rompe IDs externos com hashes sem o identificador original;
- limpa perfil, nome, e-mail e telefone;
- trata os registros legados mapeados.

Eventos de processo ficam em ledger imutável com resumos sem PII. Falhas usam
retry limitado e nenhum log inclui payload exportado.
