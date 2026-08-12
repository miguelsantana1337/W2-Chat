# W2 Chat — captação de leads pelo Instagram

Backend Node.js + TypeScript que recebe webhooks da Meta, identifica comentários com a palavra `SORTEIO`, inicia uma conversa privada e coleta os dados do participante em etapas.

O projeto também inclui um painel administrativo responsivo para configurar a integração, editar todas as mensagens, acompanhar leads e validar os prints recebidos.

## Evolução para plataforma

O pacote [W2 Chat Platform V1](./specs/platform-v1/README.md) é a fonte de verdade para evoluir esta automação específica para um SaaS multi-tenant de chatbots determinísticos e sem IA. Ele contém requisitos, arquitetura, domínio de dados, backlog de 17 sprints, cenários de aceite, gates de release, riscos e ADRs.

O desenvolvimento é executado na ordem desse pacote. O [checklist de App Review](./docs/meta-app-review/README.md) acompanha a dependência externa da Meta desde o Sprint 0.

## Fluxo implementado

1. A Meta envia um webhook de comentário.
2. O backend valida `X-Hub-Signature-256`, persiste o evento e responde rapidamente à Meta.
3. Se o comentário contiver a palavra isolada `SORTEIO` (sem diferenciar maiúsculas/minúsculas), é enviada uma **Private Reply** pedindo que a pessoa responda com o nome.
4. Depois que a pessoa responde no Direct, o fluxo pergunta, nesta ordem:
   - nome;
   - WhatsApp com DDD;
   - cidade;
   - bairro;
   - quem quer presentear.
5. Cada resposta é salva em `lead_answers` e também refletida em `leads` para facilitar consultas.
6. Ao final, o bot pede para seguir os perfis configurados e enviar um print.
7. Qualquer mensagem recebida com anexo do tipo `image` salva a mídia e muda o lead para `awaiting_validation`.
8. Os endpoints internos permitem listar leads e alterar o status manualmente.

> A primeira mensagem usa a Private Reply vinculada ao comentário. A Meta permite apenas uma resposta privada por comentário; mensagens posteriores só podem continuar depois que o usuário responder, dentro da janela de mensagens aplicável. Consulte [Private Replies — coleção oficial da Meta](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api?entity=request-23987686-af579d08-121e-4897-8f45-5fd41ace49df).

## Estrutura

```text
.
├── src
│   ├── config/          # validação das variáveis de ambiente
│   ├── domain/          # regras puras do questionário
│   ├── lib/             # Supabase, logger e erros
│   ├── middleware/      # autenticação interna e erros HTTP
│   ├── repositories/    # acesso ao Supabase
│   ├── routes/          # webhook Meta e API interna
│   ├── services/        # Meta API, conversa e worker idempotente
│   ├── types/
│   ├── utils/
│   ├── app.ts
│   └── server.ts
├── supabase/migrations/001_initial_schema.sql
├── supabase/migrations/002_admin_settings.sql
├── web
│   ├── src/             # painel React: visão geral, leads e configuração
│   ├── index.html
│   └── vite.config.ts
├── tests/
├── .env.example
├── Dockerfile
├── vercel.json
└── package.json
```

## Pré-requisitos

- Node.js 20 ou superior;
- pnpm 11 (o Corepack pode instalá-lo);
- projeto no Supabase;
- conta profissional do Instagram (Business ou Creator);
- aplicativo no [Meta for Developers](https://developers.facebook.com/) com acesso às APIs do Instagram;
- URL pública HTTPS para o webhook em desenvolvimento ou produção.

## 1. Configurar o Supabase

Crie um projeto e aplique todas as migrations de `supabase/migrations` na ordem
numérica. Antes da `008_tenant_isolation.sql` em uma base com dados, siga o
[runbook da migração legada](./docs/operations/legacy-tenant-migration.md).

Se estiver usando a Supabase CLI vinculada ao projeto:

```bash
supabase db push
```

A migração cria:

- usuários do Instagram e leads;
- respostas individuais e imagens recebidas;
- histórico de status;
- auditoria de mensagens de entrada e saída;
- fila durável e idempotente de webhooks;
- funções SQL transacionais para avançar o formulário sem pular etapas em caso de retry;
- configurações persistidas do painel e auditoria de alterações;
- ownership obrigatório por workspace, RLS por membership e Storage privado;
- console W2 com autorização separada e acesso de suporte temporário/auditado.
- conexão OAuth guiada com conta Instagram única por workspace, credencial criptografada,
  histórico de rotação e diagnóstico de webhooks sem rota.
- contatos/identidades genéricos, campos e tags reutilizáveis, drafts com
  optimistic concurrency, versões imutáveis, campanhas e enrollments.

Para uma base com dados legados, valide a migration `010` pelo
[runbook do domínio genérico](./docs/operations/generic-domain-backfill.md). O
[contrato arquitetural](./docs/architecture/generic-domain.md) explica identidade,
versionamento, reentrada e convivência temporária com o sorteio antigo.
O [motor determinístico](./docs/architecture/flow-engine.md) documenta validação,
execuções fixadas à versão, ledger e transações com outbox.

Em **Project Settings > API**, copie a URL do projeto e a chave `service_role`. Nunca use essa chave no frontend.

## 2. Variáveis de ambiente

Copie o exemplo:

```powershell
Copy-Item .env.example .env
```

Preencha:

| Variável | Uso |
|---|---|
| `SUPABASE_URL` | URL do projeto Supabase |
| `SUPABASE_ANON_KEY` | chave pública usada pelo backend exclusivamente nas operações do Supabase Auth |
| `SUPABASE_SERVICE_ROLE_KEY` | chave secreta `service_role` |
| `SETTINGS_ENCRYPTION_KEY` | chave hexadecimal de 64 caracteres usada para criptografar os segredos salvos pelo painel |
| `META_APP_ID` | ID do aplicativo central da W2 usado no OAuth |
| `META_APP_SECRET` | segredo do aplicativo central, somente server-side |
| `META_VERIFY_TOKEN` | segredo central usado no challenge do webhook |
| `META_OAUTH_REDIRECT_URI` | callback OAuth exata; se ausente, deriva de `PUBLIC_BASE_URL` |
| `META_OAUTH_SCOPES` | permissões mínimas solicitadas pelo fluxo central |
| `OAUTH_STATE_SIGNING_KEY` | chave hexadecimal dedicada para assinar o state; recomendada em produção |
| `META_API_VERSION` | versão suportada da Graph API, por exemplo `v24.0` |
| `META_ACCESS_TOKEN`, `META_IG_ACCOUNT_ID`, `META_GRAPH_BASE_URL` | ponte legada temporária; não aparecem na jornada guiada |
| `GIVEAWAY_KEYWORD` | palavra de disparo; padrão `SORTEIO` |
| `REQUIRED_INSTAGRAM_PROFILES` | perfis separados por vírgula |
| `FINAL_INSTRUCTIONS` | texto que acompanha o pedido do print |
| `BILLING_PROVIDER` | `disabled` por padrão ou `sandbox` para o ensaio provider-neutral |
| `BILLING_WEBHOOK_SECRET` | segredo HMAC exclusivo do webhook de billing sandbox |
| `TRANSACTIONAL_EMAIL_ENDPOINT`, `TRANSACTIONAL_EMAIL_API_KEY`, `TRANSACTIONAL_EMAIL_FROM` | adapter HTTP do provider transacional aprovado |
| `TRANSACTIONAL_EMAIL_WEBHOOK_SECRET` | segredo HMAC exclusivo dos callbacks de entrega/bounce |

Gere os segredos locais, por exemplo, com:

```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
```

A URL e as chaves `anon`/`service_role` do Supabase precisam continuar no `.env`, pois são necessárias para autenticação e operações confiáveis do backend. A `service_role` nunca é enviada ao navegador. Os tokens obtidos pelo OAuth são criptografados com AES-256-GCM no backend, e o painel recebe apenas metadados e um fingerprint não reversível.

## 3. Rodar localmente

```bash
corepack enable
pnpm install
pnpm dev
```

Durante o desenvolvimento:

- painel: `http://localhost:5173`;
- API: `http://localhost:3000`.

O Vite encaminha as chamadas do painel para a API automaticamente. No build de produção, o próprio backend serve o painel na rota `/`, portanto existe somente uma URL pública.

O servidor expõe:

- `GET /health`
- `GET /webhooks/meta` — verificação do webhook
- `POST /webhooks/meta` — eventos da Meta
- `GET/POST/DELETE /auth/*` — identidade, sessão, workspaces e membros
- `GET/POST/DELETE /channels/instagram/*` — OAuth, seleção, saúde e desconexão do canal
- `GET/POST/PUT/PATCH/DELETE /domain/*` — contatos, campos, tags, fluxos,
  campanhas, enrollments e política de comunicação
- `GET/POST/PUT/DELETE /crm/*` — busca/ficha/timeline de contatos, segmentos e
  jobs privados de importação/exportação
- `GET/POST/PATCH /inbox/*` — conversas, transcript, atribuição, notas, respostas
  humanas e retomada de automação
- `GET/POST/PATCH /automation/*` — triggers, campanhas versionadas, preview,
  capacidades, detalhe de execução e feedback do beta
- `GET/POST /analytics/*` — funil por versão, dicionário, uso reconciliado,
  alertas, runbooks e rebuild auditado
- `GET/POST /billing/*` — catálogo, assinatura, checkout/portal, entitlements e
  onboarding; somente owner contrata
- `GET/POST /governance/*` — retenção, legal hold, titular, export privado e
  exclusão de workspace com reautenticação
- `POST /webhooks/billing` e `POST /webhooks/email` — ledgers autenticados,
  idempotentes e recuperáveis
- `GET /status` e `GET /status/docs/onboarding-v1` — estado e ajuda pública sem
  dados internos
- `POST/GET /domain/executions/*` — harness controlado, retomada e ledger de
  execuções do motor
- `GET/PUT /domain/credentials` — metadados e rotação de headers secretos para
  webhooks externos; valores nunca são retornados
- `GET /internal/leads`
- `PATCH /internal/leads/:id/status`
- `GET/PUT /internal/settings`
- `POST /internal/settings/test-meta`
- `GET/POST /platform/*` — console W2 separado das memberships de clientes

## Painel administrativo

Abra `http://localhost:5173` em desenvolvimento ou a raiz do domínio em produção. Crie uma conta ou entre por e-mail e senha usando Supabase Auth. Access/refresh tokens ficam em cookies `HttpOnly`; as rotas privadas não aceitam a antiga chave administrativa como sessão de usuário.

O painel contém:

- **Visão geral:** indicadores, leads recentes e checklist da integração;
- **Fluxos:** canvas visual, inspetor tipado, autosave por revisão, validação,
  publicação imutável, histórico/rollback, templates, simulador e teste real
  controlado para workspaces com `flowBuilder`;
- **Contatos:** busca/filtros estáveis, ficha/timeline, segmentos e importação ou
  exportação CSV assíncrona;
- **Inbox:** conversas priorizadas, transcript, atribuição, notas internas,
  resposta humana com policy/outbox e controle da automação;
- **Campanhas:** triggers de comentário/DM/postback, preview determinístico,
  lifecycle versionado, reentrada e explicação de execução para pilotos com
  `betaProgram`; consulte [automações](./docs/product/automation-campaigns.md) e
  [programa beta](./docs/operations/beta-program.md);
- **Analytics:** funil por período/campanha/fluxo/versão, definição visível,
  proteção de segmentos pequenos, uso operacional e alertas ligados a
  [runbooks](./docs/operations/analytics-and-alerts.md);
- **Assinatura:** catálogo por ambiente, checkout/portal restritos ao owner,
  ledger de assinatura e [entitlements explicáveis](./docs/product/billing-entitlements.md);
- **Onboarding:** checklist derivado do estado real, dispensável e retomável,
  conforme o [guia versionado](./docs/product/onboarding.md);
- **Governança:** dry-run de retenção, aprovação separada, legal hold,
  solicitações de titular e [descarte auditado](./docs/governance/retention-and-erasure.md);
- **Operações:** saúde das filas, dead letters e replay auditado;
- **Equipe:** memberships, papéis e convites de uso único;
- **Configuração > Integração Meta:** conexão guiada, seleção da conta profissional, saúde, reconexão e desconexão, sem campos de token ou App Secret;
- **Configuração > Campanha:** palavra-chave e perfis obrigatórios;
- **Configuração > Mensagens:** edição de cada pergunta, instrução e confirmação do fluxo.

O console interno fica em `/platform-console`. Ele requer provisionamento
explícito em `platform_admin_users`; ser owner ou admin de um workspace não
concede acesso W2.

As notificações essenciais usam outbox e templates versionados. A ativação de um
provider real segue o [runbook transacional](./docs/operations/transactional-notifications.md).

Ao trocar `SETTINGS_ENCRYPTION_KEY`, os segredos já armazenados deixam de poder ser descriptografados. Guarde essa chave em um gerenciador de segredos e mantenha backup seguro.

Para criar uma URL HTTPS durante o desenvolvimento, use um túnel como Cloudflare Tunnel ou ngrok e aponte-o para a porta 3000. A callback será:

```text
https://SEU-DOMINIO-PUBLICO/webhooks/meta
```

## 4. Configurar o aplicativo na Meta

O produto usa um aplicativo Business central da W2. Os clientes nunca copiam App Secret,
Verify Token ou access token. Os menus da Meta podem mudar, mas a configuração técnica
central necessária é esta:

1. Crie ou abra um aplicativo do tipo **Business** no Meta for Developers.
2. Adicione **Facebook Login for Business** e o produto **Instagram**.
3. Cadastre a callback `https://SEU-DOMINIO/channels/instagram/oauth/callback` exatamente como `META_OAUTH_REDIRECT_URI`.
4. Solicite somente `pages_show_list`, `instagram_basic`, `pages_read_engagement`, `instagram_manage_comments` e `instagram_manage_messages`.
5. Em **Webhooks / Instagram**, informe:
   - Callback URL: `https://SEU-DOMINIO/webhooks/meta`
   - Verify Token: exatamente o valor de `META_VERIFY_TOKEN`
6. Assine os campos `comments` e `messages`.
7. No W2 Flow, o owner/admin clica em **Conectar Instagram**, conclui o OAuth e escolhe uma das contas profissionais elegíveis. O backend guarda o token no cofre e inscreve/verifica os webhooks automaticamente.
8. Para diagnóstico central, a inscrição equivalente é:

```bash
curl -X POST "https://graph.instagram.com/VERSAO/IG_ACCOUNT_ID/subscribed_apps?subscribed_fields=comments,messages" \
  -H "Authorization: Bearer SEU_ACCESS_TOKEN"
```

9. Em modo de desenvolvimento, teste apenas com contas adicionadas como administradores, desenvolvedores ou testers. Para usuários reais, coloque o app em **Live**, conclua a verificação do negócio quando solicitada e obtenha **Advanced Access/App Review** para as permissões usadas.

Referências de payload e comportamento: [Comment webhook](https://www.postman.com/meta/instagram/request/23987686-db99ce99-bf76-475c-8b76-718576c11cae), [Messaging webhook](https://www.postman.com/meta/instagram/request/23987686-95cce6f6-b811-41dc-b560-d43741c5002a) e [Webhooks da Messenger Platform](https://www.postman.com/meta/messenger-platform-api/folder/22794852-b5d97624-14d8-4e67-a2e4-529add49ca58), todos publicados pela Meta.

## API interna

As rotas `/internal/*` exigem sessão de usuário válida, workspace ativo e papel suficiente. O backend valida os cookies `HttpOnly`, a origem nas mutações e a membership no servidor. IDs de workspace fornecidos pelo cliente nunca bastam para conceder acesso.

### Listar leads

```bash
GET /internal/leads?status=awaiting_validation&page=1&limit=25
```

Filtros aceitos:

- `status`: `collecting`, `awaiting_proof`, `awaiting_validation`, `validated`, `rejected` ou `disqualified`;
- `search`: procura por nome, WhatsApp ou cidade;
- `page` e `limit` (máximo 100).

### Mudar status

```bash
PATCH /internal/leads/UUID_DO_LEAD/status
Content-Type: application/json

{"status":"validated","note":"Print conferido","changedBy":"maria"}
```

Cada mudança manual é registrada em `lead_status_history`.

## Qualidade e build

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

Com Docker:

```bash
docker build -t w2-chat .
docker run --env-file .env -p 3000:3000 w2-chat
```

No Docker ou servidor tradicional, o processo permanece ativo e executa o worker que busca eventos no Supabase. Na Vercel, cada webhook registra o processamento com `waitUntil()` e não depende de um processo permanentemente ligado. Eventos com falha usam retry exponencial e, após o limite configurado, ficam com status `dead_letter` em `webhook_events` para inspeção.

## Deploy na Vercel

O projeto está preparado para ser importado diretamente do GitHub como uma aplicação Express + Vite:

1. Importe `miguelsantana1337/W2-Chat` e selecione a branch `main`.
2. Não defina um Output Directory manual. O comando `pnpm build` gera o frontend em `public/` e a Vercel detecta `src/server.ts` como a Function Express.
3. Em **Settings > Environment Variables**, configure no mínimo:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SETTINGS_ENCRYPTION_KEY`
   - `CRON_SECRET`
4. Configure também `PUBLIC_BASE_URL`, `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_OAUTH_REDIRECT_URI` e `OAUTH_STATE_SIGNING_KEY`. Textos e perfis continuam editáveis pelo painel.
5. Faça o deploy e abra a URL fornecida pela Vercel.
6. No painel W2 Flow, use **Conectar Instagram**. As callbacks centrais são `https://SEU-PROJETO.vercel.app/channels/instagram/oauth/callback` e `https://SEU-PROJETO.vercel.app/webhooks/meta`.

O webhook persiste o evento antes de responder à Meta. Em seguida, a Vercel mantém a Function viva para processá-lo em segundo plano com `waitUntil()`. O endpoint abaixo permite recuperar eventos pendentes ou com falha:

```text
GET /api/cron/process-webhooks
Authorization: Bearer <CRON_SECRET>
```

Para projetos Vercel Pro, você pode adicionar ao `vercel.json` um cron por minuto:

```json
{
  "crons": [
    {
      "path": "/api/cron/process-webhooks",
      "schedule": "0 3 * * *"
    }
  ]
}
```

A Vercel envia `CRON_SECRET` automaticamente no header `Authorization` para chamadas de Cron. O plano Hobby só aceita cron diário; nele, o processamento normal continua funcionando pelo webhook, mas para retry periódico em produção use Vercel Pro ou um agendador do Supabase. Consulte [Express na Vercel](https://vercel.com/docs/frameworks/backend/express), [`waitUntil`](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package) e [limites de Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing).

## Segurança e operação

- O corpo bruto do webhook é validado com HMAC SHA-256 antes de ser aceito.
- Tokens e headers sensíveis são removidos dos logs.
- A API privada usa Supabase Auth, cookies `HttpOnly`, validação de origem e autorização por papel.
- O payload da Meta é persistido e deduplicado por ID de comentário/mensagem.
- Não exponha `.env`, `service_role`, App Secret ou access token em frontend ou logs.
- URLs de imagens fornecidas pela Meta são baixadas por worker com allowlist/limite de tipo e tamanho, e o arquivo é salvo no bucket privado `lead-media`; o painel recebe apenas URL assinada de curta duração.
- Nome, WhatsApp e localização são dados pessoais. Defina prazo de retenção, controle de acesso e base legal compatíveis com a LGPD e com o regulamento do sorteio.
