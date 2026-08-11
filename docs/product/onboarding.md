# Onboarding guiado v1

O onboarding leva o workspace ao primeiro fluxo publicado sem criar um segundo
estado manual de progresso. A API deriva cada etapa dos dados já persistidos:

| Etapa | Evidência de conclusão |
|---|---|
| Workspace | workspace e membership owner já existem |
| Conexão | `channel_accounts.connection_status = active` |
| Template/draft | existe ao menos um fluxo |
| Teste controlado | existe execução marcada como teste |
| Publicação | o fluxo aponta para versão publicada |
| Ativação | existe trigger ativo |

Dispensar o painel grava apenas a preferência visual em
`onboarding_preferences`. Reabrir cria uma marca posterior, e nenhum dos dois
atos conclui uma etapa operacional.

A ajuda pública versionada está em `GET /status/docs/onboarding-v1`. Ela pode
ser consultada sem login e informa a política que governa o cálculo. O painel
liga diretamente para essa versão para evitar instruções desacopladas do
produto implantado.

O estado público da plataforma fica em `GET /status`. Incidentes são publicados
somente por `super_admin` em `PUT /platform/status/incidents/:key`; o payload
público não contém dados de workspace, contato ou diagnóstico interno.
