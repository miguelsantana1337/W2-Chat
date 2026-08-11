# Hardening para GA

## Automação no CI

`pnpm security:scan` executa secret scan e regras SAST bloqueantes para chave
privada, tokens conhecidos, `eval`, construção dinâmica de função, HTML inseguro
e shell exec. O CI também roda `pnpm audit --prod --audit-level high`, a suíte
completa, build e pgTAP/RLS em Supabase isolado. Dependabot cobre npm e GitHub
Actions.

Esse conjunto é baseline, não pentest. O registro `security_findings` exige
owner e prazo; risco alto/crítico só deixa de bloquear o gate quando corrigido,
marcado como falso positivo ou aceito formalmente com aprovador e validade.

## Escopo manual obrigatório

- sessão, recovery, reautenticação e papéis;
- RLS e Storage com workspaces A/B;
- OAuth state/callback/token rotation;
- HMAC e replay de webhooks Meta, billing e e-mail;
- upload MIME/tamanho, CSV formula injection e URLs privadas/SSRF;
- XSS, CSRF/same-origin e redirect allowlist;
- dependências, imagem/container e segredos do deploy.

## Rotação exercitada

Em staging, rotacione separadamente `SETTINGS_ENCRYPTION_KEY` somente com plano
de recriptografia, OAuth state key, Meta App Secret, secrets de webhook, billing,
e-mail, Supabase service role e cron. Registre tempo, impacto, rollback e prova
sanitizada como exercício `secret_rotation`. Não salve o valor antigo ou novo na
evidência.
