# 02 — System specification

## 1. Escopo técnico

Esta especificação define a arquitetura da W2 Chat Platform V1. Ela não prescreve uma reescrita do projeto. A evolução parte da base Express + TypeScript + React/Vite + Supabase + Vercel e separa o produto em domínios que possam ser extraídos apenas quando escala ou operação justificarem.

### Restrições aceitas

- Instagram é o único adapter de canal obrigatório na V1.
- O motor interpreta grafos configurados pelo cliente; ele não executa código arbitrário.
- Postgres é a fonte de verdade de estado comercial e de execução.
- Entrega externa segue semântica “pelo menos uma tentativa”; efeitos internos devem ser idempotentes.
- Nenhuma Function em memória é fonte de verdade para sessão de fluxo, lock, retry ou rate limit.
- `service_role`, segredos de canal e chaves de integração nunca chegam ao navegador.
- Versões publicadas são imutáveis.

## 2. Contexto

```mermaid
flowchart LR
    User["Usuário do painel"] --> Web["React/Vite Web App"]
    Web --> API["Express API"]
    Instagram["Instagram / Meta"] --> Ingress["Webhook ingress"]
    Ingress --> DB[("Supabase Postgres")]
    Ingress --> Queue["Durable event queue"]
    Queue --> Worker["Event worker"]
    Worker --> Engine["Flow engine"]
    Engine --> DB
    Engine --> Outbox["Message outbox"]
    Outbox --> Sender["Channel sender"]
    Sender --> Instagram
    Scheduler["Scheduler / cron"] --> Queue
    Engine --> Storage["Private media storage"]
    API --> DB
    API --> Storage
    Billing["Billing provider"] --> BillingIngress["Billing webhook"]
    BillingIngress --> DB
```

## 3. Componentes

### 3.1 Web App

Responsabilidades:

- autenticação e seleção de workspace;
- builder, CRM, inbox, analytics e configurações;
- autorização de apresentação, sem substituir autorização da API/RLS;
- estados de loading, vazio, erro, retry e permissão negada;
- não armazenar tokens de canal nem chave de serviço.

### 3.2 API

Responsabilidades:

- autenticar sessão e resolver membership;
- aplicar autorização por papel;
- expor comandos e consultas do painel;
- validar payloads com esquemas versionados;
- emitir auditoria para ações sensíveis;
- iniciar exportações, replays e operações assíncronas;
- gerar URLs assinadas de curta duração para mídia privada.

### 3.3 Webhook ingress

Responsabilidades:

1. receber corpo bruto;
2. validar assinatura do provedor;
3. identificar adapter e conta de canal;
4. normalizar eventos para envelope interno;
5. persistir payload bruto e normalizado;
6. deduplicar por chave do provedor;
7. publicar na fila durável;
8. responder dentro do orçamento do provedor.

O ingress não executa o fluxo e não envia mensagens.

### 3.4 Event worker

Responsabilidades:

- consumir eventos com visibility timeout;
- classificar falha temporária ou permanente;
- obter lock lógico por `workspace_id + channel_account_id + external_contact_id`;
- respeitar ordenação do provedor;
- chamar roteador de gatilhos e motor;
- confirmar, devolver ou arquivar mensagem da fila;
- emitir métricas de atraso, retry e dead letter.

### 3.5 Trigger router

Responsabilidades:

- encontrar gatilhos publicados e ativos compatíveis;
- aplicar escopo de campanha/publicação;
- aplicar regra de keyword normalizada;
- verificar política de reentrada;
- evitar inicializações duplicadas;
- decidir entre execução ativa, novo fluxo e resposta padrão.

### 3.6 Flow engine

Responsabilidades:

- carregar versão imutável do fluxo;
- avaliar um ou mais passos até alcançar boundary externo;
- persistir todas as transições;
- produzir comandos de saída na outbox;
- agendar esperas;
- pausar para input ou atendimento humano;
- finalizar, cancelar ou falhar com motivo explícito;
- nunca depender do estado em memória após a transação.

### 3.7 Message dispatcher

Responsabilidades:

- consumir outbox;
- validar novamente elegibilidade e opt-out no momento do envio;
- aplicar rate limiting por provider e conta;
- enviar via adapter;
- armazenar ID do provedor e resultado sanitizado;
- fazer retry seguro para falhas temporárias;
- classificar rejeições permanentes;
- correlacionar callbacks de entrega quando disponíveis.

### 3.8 Scheduler

Responsabilidades:

- tornar jobs vencidos visíveis para consumo;
- acordar retries sem depender de novo webhook;
- recuperar leases expirados;
- detectar filas sem consumidor;
- executar com idempotência em invocações sobrepostas.

### 3.9 Platform admin

Responsabilidades:

- saúde agregada, conexões degradadas, backlog e custo;
- suporte com acesso mínimo e auditado;
- suspensão de workspace e contenção de abuso;
- replay e recuperação controlados;
- nenhuma mutação silenciosa de dados de cliente.

## 4. Envelope de evento interno

Todo adapter converte o evento para:

```ts
interface ChannelEventEnvelope {
  eventId: string;
  provider: "instagram";
  providerEventId: string;
  eventType:
    | "comment.created"
    | "message.received"
    | "message.echo"
    | "postback.received"
    | "story.mentioned"
    | "connection.changed"
    | "unknown";
  occurredAt: string;
  receivedAt: string;
  workspaceId: string;
  channelAccountId: string;
  externalContactId?: string;
  correlationId?: string;
  payloadVersion: 1;
  normalized: Record<string, unknown>;
  rawPayloadRef: string;
}
```

### Invariantes do envelope

- `eventId` é UUID interno.
- `providerEventId + channelAccountId` é único quando o provedor fornece ID.
- Eventos sem ID usam hash canônico do payload e campos estáveis.
- `occurredAt` usa timestamp do provedor; `receivedAt` é observabilidade.
- O payload bruto pode ser retido separadamente conforme política aprovada.
- Campos sensíveis não entram em labels de métrica.

## 5. Ordenação e concorrência

### 5.1 Chave de serialização

Eventos conversacionais usam:

```text
workspace_id + channel_account_id + external_contact_id
```

Comentários sem contato identificado usam temporariamente o ID do comentário. Assim que a Private Reply retornar o IGSID, o vínculo deve ser persistido antes de liberar a continuação dependente.

### 5.2 Ordem

1. `occurred_at` do provedor;
2. sequência do provedor, se existir;
3. `received_at`;
4. UUID interno como desempate estável.

### 5.3 Mensagem antes da criação do contato

Uma mensagem de usuário cuja origem depende de comentário ainda em processamento não pode ser marcada como sucesso silencioso. Ela recebe classificação `dependency_not_ready` e retry curto até:

- o vínculo ser criado; ou
- a janela de espera expirar e o evento ir para revisão com motivo.

### 5.4 Lock

O consumidor deve usar lock transacional/advisory ou primitiva equivalente no Postgres. Locks em memória são insuficientes. A transação recarrega o estado depois de adquirir o lock.

## 6. Semântica do motor de fluxos

### 6.1 Estados de execução

```text
pending -> running -> waiting_input -> running
                   -> waiting_time  -> running
                   -> human_handoff -> running | completed | cancelled
                   -> completed
                   -> failed
                   -> cancelled
```

`failed` pode ser recuperável por replay/migração explícita. `cancelled` é terminal na V1.

### 6.2 Ciclo de avaliação

Dentro de uma transação:

1. carregar execução e versão;
2. validar estado atual;
3. aplicar evento ou job idempotente;
4. avaliar o nó atual;
5. persistir evento de execução;
6. atualizar variáveis e próximo nó;
7. criar outbox/job quando necessário;
8. pausar ou continuar em nós puramente internos;
9. limitar quantidade de transições internas por ciclo;
10. commit.

Um envio só é considerado solicitado após existir registro na outbox. A chamada à Meta ocorre fora da transação do motor.

### 6.3 Contrato de nó

```ts
interface FlowNodeV1 {
  id: string;
  type:
    | "start"
    | "message"
    | "question"
    | "choice"
    | "condition"
    | "action"
    | "delay"
    | "webhook"
    | "subflow"
    | "human_handoff"
    | "end";
  name: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
}
```

Cada `type` possui schema discriminado e versionado. Configurações desconhecidas são rejeitadas ao publicar.

### 6.4 Boundaries externos

O motor para a avaliação quando:

- cria mensagem na outbox;
- espera input;
- agenda data futura;
- chama webhook externo;
- entrega para humano;
- inicia subfluxo que requer execução separada;
- conclui ou falha.

### 6.5 Variáveis

Escopos:

- `system`: timestamp, canal, workspace e execução;
- `contact`: campos do contato;
- `campaign`: atributos da inscrição;
- `execution`: respostas e resultados temporários;
- `event`: payload normalizado do evento atual;
- `webhook`: resultado sanitizado da última integração.

Referências usam sintaxe explícita, por exemplo `{{contact.phone}}`. O publicador valida existência e compatibilidade de tipo.

### 6.6 Condições

Operadores mínimos:

- igual/diferente;
- contém/não contém;
- começa/termina com;
- maior/menor/entre;
- existe/não existe;
- antes/depois;
- possui/não possui tag;
- qualquer/todas as condições.

Comparações de string declaram normalização de caixa e acento. Valores inválidos seguem caminho `else` e registram diagnóstico, salvo configuração que exija falha.

### 6.7 Esperas

- Espera relativa e data absoluta.
- Timezone declarada pelo workspace ou contato quando disponível.
- O job não mantém Function aberta.
- Ao acordar, elegibilidade do canal é reavaliada.
- Se envio automático não for permitido, a execução pausa com `channel_window_closed` e nunca força envio.

### 6.8 Subfluxos

- O grafo publicado deve detectar referência ausente.
- Pilha de subfluxos possui profundidade máxima configurada.
- Recursão direta é bloqueada na V1.
- Recursão indireta é detectada na publicação.

## 7. Idempotência, fila e outbox

### 7.1 Inbound

- Chave única por conta de canal + evento do provedor.
- Evento duplicado retorna sucesso ao provedor e não recria efeito.
- Payload divergente com mesma chave gera alerta de integridade.

### 7.2 Transições

Cada aplicação possui `idempotency_key` derivada de:

```text
execution_id + source_event_id + node_id + operation_kind
```

### 7.3 Outbox

Estados:

```text
pending -> leased -> sent
                  -> retry_scheduled
                  -> failed_permanent
                  -> cancelled
```

- A criação da outbox ocorre na mesma transação da transição.
- Um `logical_message_key` único impede múltiplos comandos lógicos.
- Como o provedor pode aceitar a mensagem e a resposta se perder, o sistema deve tratar `unknown_delivery` separadamente e não reenviar cegamente quando houver risco de duplicidade.
- Replays exigem ação explícita quando o resultado externo for desconhecido.

### 7.4 Retry

Classificação mínima:

- `transient_network`;
- `provider_rate_limit`;
- `provider_5xx`;
- `dependency_not_ready`;
- `invalid_payload`;
- `policy_blocked`;
- `auth_revoked`;
- `not_found`;
- `unknown_delivery`;
- `internal_invariant_violation`.

Backoff usa jitter e respeita `Retry-After`. Limites variam por classe. `invalid_payload`, `policy_blocked` e invariantes não fazem retry automático ilimitado.

## 8. Adapter de canal

```ts
interface ChannelAdapter {
  provider: "instagram";
  verifyWebhook(input: RawWebhookInput, account?: ChannelAccount): Promise<boolean>;
  normalizeWebhook(input: RawWebhookInput): Promise<ChannelEventEnvelope[]>;
  connect(input: OAuthCallbackInput): Promise<ConnectedChannel>;
  refresh(connection: ChannelAccount): Promise<ConnectionHealth>;
  subscribe(connection: ChannelAccount): Promise<SubscriptionResult>;
  disconnect(connection: ChannelAccount): Promise<void>;
  validateMessage(input: OutboundMessage): Promise<PolicyDecision>;
  sendMessage(input: OutboundMessage): Promise<SendResult>;
}
```

O domínio não pode importar tipos específicos da Meta fora do adapter.

## 9. OAuth e segredos

- Um único aplicativo Meta de produção pertence à plataforma.
- `state` OAuth é assinado, de uso único, curto e ligado à sessão/workspace.
- Tokens são criptografados com envelope/versionamento de chave.
- O banco registra metadados de token, nunca exibe valor integral.
- Rotação de chave suporta recriptografia progressiva.
- Logs, erros, tracing e auditoria redigem tokens, assinaturas e cabeçalhos.
- Desconexão revoga quando possível e invalida localmente sempre.
- A tela diferencia erro de configuração, permissão, expiração e indisponibilidade.

## 10. Media pipeline

1. evento registra referência temporária do provedor;
2. job baixa a mídia com timeout, limite de bytes e Content-Type permitido;
3. arquivo é verificado e armazenado em bucket privado por workspace;
4. hash e metadados são registrados;
5. URL do provedor deixa de ser a fonte de verdade;
6. painel recebe URL assinada de curta duração;
7. retenção remove objeto e metadados conforme política;
8. falha de captura aparece na inbox, sem fingir que existe comprovante válido.

## 11. Webhooks externos configuráveis

- somente `https://` na V1;
- bloqueio de loopback, link-local, redes privadas e endpoints de metadata;
- resolução DNS validada antes e durante conexão;
- limite de redirecionamentos;
- timeout e tamanho máximo de resposta;
- headers secretos armazenados criptografados;
- allowlist de métodos e Content-Type;
- template de payload sem execução de código;
- resposta mapeada por JSON path limitado;
- logs sanitizados;
- retry configurável dentro de limites da plataforma.

## 12. Autorização

### Matriz resumida

| Ação | Owner | Admin | Builder | Operator | Viewer |
|---|---:|---:|---:|---:|---:|
| Cobrança e exclusão do workspace | ✓ | — | — | — | — |
| Membros e canal | ✓ | ✓ | — | — | — |
| Criar/publicar fluxo | ✓ | ✓ | ✓ | — | — |
| Ver contatos e analytics | ✓ | ✓ | ✓ | ✓ | ✓ |
| Responder inbox | ✓ | ✓ | — | ✓ | — |
| Exportar contatos | ✓ | ✓ | conforme permissão futura | — | — |
| Alterar retenção | ✓ | ✓ | — | — | — |

Toda autorização é conferida no servidor e apoiada por RLS. A UI apenas esconde ações para melhorar experiência.

## 13. API de aplicação

Prefixo proposto: `/api/v1`.

### Recursos principais

- `/session`, `/workspaces`, `/memberships`, `/invitations`;
- `/channels`, `/channels/instagram/oauth/*`, `/channels/:id/health`;
- `/flows`, `/flows/:id/draft`, `/flows/:id/validate`, `/flows/:id/publish`;
- `/flows/:id/versions`, `/flows/:id/simulations`;
- `/triggers`, `/campaigns`;
- `/contacts`, `/segments`, `/imports`, `/exports`;
- `/conversations`, `/conversations/:id/messages`, `/assignments`;
- `/executions`, `/executions/:id/events`, `/executions/:id/cancel`;
- `/operations/dead-letters`, `/operations/replays`;
- `/analytics/*`, `/usage/*`;
- `/billing/*`, `/data-requests/*`, `/audit-logs`.

### Regras de contrato

- respostas de erro usam código estável, mensagem humana e `requestId`;
- paginação por cursor para timelines e listas grandes;
- mutações críticas aceitam `Idempotency-Key`;
- payloads possuem limite e schema;
- filtros desconhecidos são rejeitados;
- API não retorna colunas de segredo;
- breaking changes exigem nova versão.

## 14. Requisitos não funcionais

### Confiabilidade

#### NFR-REL-001 — Durabilidade

Evento aceito e confirmado ao provedor deve estar persistido de forma durável.

#### NFR-REL-002 — Sem perda silenciosa

Todo evento termina em `processed`, `ignored_with_reason`, `retry_scheduled` ou `dead_letter`.

#### NFR-REL-003 — Idempotência

Retries não podem repetir efeitos internos lógicos.

#### NFR-REL-004 — Recuperação automática

Retries agendados devem ocorrer sem depender da chegada de novo webhook.

#### NFR-REL-005 — Deploy seguro

Execuções ativas devem continuar em versão compatível após deploy.

#### NFR-REL-006 — Outbox transacional

Não pode existir avanço de execução que dependa de mensagem sem comando durável correspondente.

#### NFR-REL-007 — Backup

Backups e restauração devem ser testados antes do Gate GA.

### Performance — metas propostas

#### NFR-PERF-001 — ACK de webhook

O p95 interno do webhook deve permanecer abaixo de 2 segundos e nunca exceder deliberadamente o limite do provedor.

#### NFR-PERF-002 — Latência de automação

Sem espera configurada e com provedor saudável, o p95 entre persistência do evento e tentativa de envio deve ser inferior a 5 segundos no perfil de carga validado.

#### NFR-PERF-003 — Painel

Consultas comuns do painel devem responder em p95 abaixo de 1 segundo na API para o conjunto de dados do teste de escala V1.

#### NFR-PERF-004 — Builder

O editor deve manter interação utilizável com pelo menos 200 nós no fluxo de teste.

#### NFR-PERF-005 — Paginação

Listas de contatos, conversas e execuções nunca carregam o conjunto inteiro sem paginação.

### Segurança

#### NFR-SEC-001 — Isolamento

Testes automatizados devem provar que usuários de um workspace não acessam dados de outro.

#### NFR-SEC-002 — Menor privilégio

Papéis recebem apenas ações necessárias; console W2 é separado.

#### NFR-SEC-003 — Segredos

Segredos são criptografados em repouso, redigidos em observabilidade e nunca retornados integralmente.

#### NFR-SEC-004 — Webhook authenticity

Webhooks de canal e cobrança são autenticados antes de qualquer efeito.

#### NFR-SEC-005 — SSRF

Webhooks configuráveis não podem alcançar redes ou serviços internos.

#### NFR-SEC-006 — Sessões

Sessões usam proteção contra roubo, fixação e CSRF conforme o mecanismo escolhido.

#### NFR-SEC-007 — Auditoria

Ações sensíveis possuem trilha append-only acessível apenas a papéis autorizados.

#### NFR-SEC-008 — Supply chain

Dependências usam lockfile, auditoria e política de atualização controlada.

### Dados e privacidade

#### NFR-DATA-001 — Minimização

O sistema coleta e retém somente dados necessários às finalidades configuradas e obrigações aplicáveis.

#### NFR-DATA-002 — Residência lógica

Todo objeto comercial possui workspace proprietário ou justificativa explícita para ser global.

#### NFR-DATA-003 — Retenção

Classes de dado possuem política configurada e job de aplicação observável.

#### NFR-DATA-004 — Exportabilidade

Exportações são consistentes, versionadas e não expõem dados de outro tenant.

#### NFR-DATA-005 — Exclusão

Exclusão/anonimização é idempotente, auditada e testada.

### Operabilidade

#### NFR-OPS-001 — Correlação

Logs correlacionam `requestId`, `eventId`, `executionId`, `workspaceId` e `channelAccountId` quando aplicável.

#### NFR-OPS-002 — Métricas

Fila, retries, dead letters, envios, falhas, latência, conexões e uso possuem métricas.

#### NFR-OPS-003 — Alertas

Alertas acionáveis possuem owner e runbook.

#### NFR-OPS-004 — Diagnóstico no produto

Suporte não deve depender de query manual no banco para falhas comuns.

#### NFR-OPS-005 — Custo

Uso técnico por workspace deve permitir calcular custo marginal e identificar anomalias.

### Experiência e acessibilidade

#### NFR-UX-001 — Responsividade

CRM e inbox suportam desktop e viewport móvel; builder pode declarar desktop mínimo na V1.

#### NFR-UX-002 — Acessibilidade

Fluxos críticos seguem WCAG 2.2 AA como alvo, incluindo teclado, foco, labels, contraste e anúncios de erro.

#### NFR-UX-003 — Estados explícitos

Toda tela de dados possui loading, vazio, erro, permissão negada e retry quando aplicável.

#### NFR-UX-004 — Linguagem

Textos operacionais são em português claro, sem expor jargão interno desnecessário.

## 15. Compatibilidade e migração

- Endpoints atuais continuam disponíveis durante migração controlada ou recebem adaptador temporário.
- O fluxo de sorteio existente torna-se template e versão de fluxo.
- Migrações adicionam novas estruturas antes de remover singletons.
- Dual-write só é permitido com prazo e critério de remoção.
- Feature flags separam tenants piloto da operação estável.
- Nenhuma migração destrutiva entra sem backup, teste e plano de forward-fix.

## 16. Referências externas normativas/técnicas

- Meta Instagram API: <https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api>
- Meta Private Replies: <https://www.postman.com/meta/instagram/request/23987686-189d7215-22b3-403f-b2f5-a46c7e66a514>
- Supabase RLS: <https://supabase.com/docs/guides/database/postgres/row-level-security>
- Supabase Queues: <https://supabase.com/docs/guides/queues>
- Supabase Cron: <https://supabase.com/docs/guides/cron>
- Supabase Storage access control: <https://supabase.com/docs/guides/storage/security/access-control>
- Vercel Workflows: <https://vercel.com/workflows>
- ANPD — direitos do titular: <https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1>

