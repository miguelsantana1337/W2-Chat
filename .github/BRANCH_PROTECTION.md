# Proteção da branch principal

O workflow versionado em `workflows/ci.yml` cria o check obrigatório `validate`.

Configuração a aplicar em **Settings → Branches/Rulesets** do GitHub para `main`:

- exigir pull request antes do merge;
- exigir o status check `validate` atualizado;
- bloquear merge enquanto o check estiver falhando ou pendente;
- exigir resolução de conversas;
- impedir bypass, exceto procedimento de incidente registrado;
- manter force push e exclusão da branch desabilitados.

A configuração do repositório é estado externo ao Git e precisa ser confirmada com screenshot ou export do ruleset como evidência de `US-001`. A ausência dessa configuração não é compensada apenas pela existência do YAML.

