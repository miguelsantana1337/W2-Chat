# W2 Chat Platform V1 — Qualidade e release

**Spec ID:** W2C-QUALITY-V1  
**Status:** Draft executável  
**Relacionados:** [produto](./01-product-spec.md), [sistema](./02-system-spec.md), [dados](./03-domain-data-spec.md), [backlog](./04-executable-backlog.md)

## 1. Objetivo

Definir como cada incremento será validado e quais evidências autorizam a passagem de baseline, alpha, beta e disponibilidade geral. Um gate não é uma data: é uma decisão baseada em checks reproduzíveis, riscos residuais explícitos e owner nomeado.

## 2. Pirâmide e responsabilidades

| Camada | Finalidade | Execução mínima | Responsável primário |
|---|---|---|---|
| Static checks | tipos, lint, imports, schema e segredos | todo PR | autor do PR |
| Unit | regras puras, validação, policies e transitions | todo PR afetado | engenharia |
| Contract | payloads Meta, billing, storage e APIs internas | todo PR afetado | engenharia |
| Integration | Postgres/RLS, fila, outbox, runtime e providers fake | todo PR + branch principal | engenharia |
| E2E | jornadas de browser/API/dados | branch principal + pré-release | engenharia/QA |
| Resilience | duplicação, desordem, timeout, crash, carga e restore | nightly/pré-gate | engenharia/operação |
| Security/privacy | tenant escape, autorização, upload, SSRF e lifecycle de dados | contínuo + pré-GA | segurança/engenharia |
| Exploratório | clareza, estados extremos e compatibilidade real | review de sprint + pré-gate | produto/QA |

Nenhuma camada substitui outra. Mock de provider comprova nossa lógica; sandbox/conta de teste comprova integração; canário em produção comprova comportamento no ambiente real.

## 3. Ambientes

| Ambiente | Dados | Integrações | Objetivo | Regra de promoção |
|---|---|---|---|---|
| Local | fixtures sintéticas | adapters fake ou sandbox | desenvolvimento rápido | checks locais passam |
| Preview | banco efêmero ou namespace isolado | fake/sandbox | validar cada PR | CI + smoke por PR |
| Staging | dataset sintético representativo | sandbox/contas de teste reais | E2E, carga, review e restore | branch principal verde |
| Production | dados reais por tenant | produção | clientes e canários | gate aprovado + change record |

### 3.1 Invariantes de ambiente

- Nunca copiar dados pessoais de produção para preview/staging.
- Chaves e webhooks são separados por ambiente.
- O app mostra ambiente de forma inequívoca fora de produção.
- Migração é executada em staging com volume representativo antes de produção.
- Feature flags não são usadas como substituto permanente de autorização.
- Testes que enviam mensagens reais exigem destinatário allowlisted e orçamento limitado.

## 4. Pipeline de CI/CD

### 4.1 Checks de pull request

1. instalação reprodutível com lockfile;
2. validação de formato/lint;
3. typecheck;
4. unit e contract tests;
5. integration tests com banco limpo;
6. verificação de migrações e geração de tipos;
7. build de frontend e backend;
8. SAST, secret scan e dependências;
9. smoke E2E da jornada afetada;
10. validação de links e IDs da especificação quando `specs/` mudar.

### 4.2 Checks da branch principal

- todos os checks de PR;
- E2E completo em staging;
- teste RLS cruzando dois workspaces;
- fixtures contratuais dos webhooks;
- smoke do worker, scheduler e outbox;
- deploy automático em staging, nunca promoção automática ao GA.

### 4.3 Checks periódicos

- Nightly: caos conversacional, reconciliação, dead-letter/replay e scans completos.
- Semanal: restore em ambiente isolado e verificação de integridade.
- Pré-gate: carga, segurança, acessibilidade, compatibilidade e ensaio de rollback.

## 5. Cenários de aceite

Cada cenário abaixo precisa virar teste automatizado quando tecnicamente determinístico. Evidência manual é aceita somente quando provider/review/UX impedir automação, sempre com data, ambiente, versão, executor e artefato.

### 5.1 Identidade, tenant e autorização

#### AT-TENANT-001 — Isolamento de leitura

**Dado** dois usuários pertencentes a workspaces distintos e dados homônimos  
**Quando** cada um consulta lista, detalhe, busca, exportação e endpoint direto por ID  
**Então** recebe apenas registros do próprio workspace e tentativas cruzadas não revelam existência.

#### AT-TENANT-002 — Isolamento de escrita

**Dado** um ID válido de recurso de outro workspace  
**Quando** o usuário tenta atualizar, relacionar, publicar ou excluir o recurso  
**Então** a operação é rejeitada sem alteração lateral e gera sinal de segurança apropriado.

#### AT-TENANT-003 — Matriz de papéis

**Dado** owner, admin, builder, agent e viewer  
**Quando** executam cada ação da matriz de autorização  
**Então** apenas combinações permitidas são aceitas no servidor e a UI não oferece controle enganoso.

#### AT-TENANT-004 — Convite e remoção

**Dado** convite válido, expirado e já utilizado  
**Quando** destinatários tentam aceitá-los e um membro é removido  
**Então** somente o válido cria membership uma vez e a remoção revoga acesso/sessões conforme política.

#### AT-TENANT-005 — Suporte W2 auditado

**Dado** usuário de suporte sem vínculo com o workspace  
**Quando** solicita acesso operacional  
**Então** precisa de permissão explícita, motivo e duração, e cada leitura/ação sensível fica auditada.

#### AT-TENANT-006 — Backfill do legado

**Dado** snapshot representativo do sorteio antes da tenantização  
**Quando** a migração e o backfill são executados duas vezes  
**Então** dados pertencem ao workspace esperado, não duplicam e a jornada original continua funcional.

### 5.2 Meta, webhooks e mídia

#### AT-META-001 — OAuth completo

**Dado** owner autenticado e conta Meta elegível  
**Quando** conclui OAuth com state/PKCE válidos e seleciona uma conta  
**Então** a conexão fica ativa no workspace correto e nenhum token aparece no cliente ou log.

#### AT-META-002 — Callback hostil

**Dado** state ausente/reutilizado, redirect não permitido ou callback para outro workspace  
**Quando** o endpoint é chamado  
**Então** rejeita a tentativa, não persiste token e registra evento sanitizado.

#### AT-META-003 — Verificação e autenticidade de webhook

**Dado** challenge válido e payload com assinatura válida/inválida  
**Quando** a Meta verifica ou entrega o webhook  
**Então** challenge válido responde como exigido, payload válido é aceito rapidamente e inválido é rejeitado.

#### AT-META-004 — Duplicação e desordem

**Dado** o mesmo evento repetido e eventos da conversa entregues fora de ordem  
**Quando** o consumidor processa concorrência  
**Então** há uma única consequência lógica e a ordenação segue a regra canônica documentada.

#### AT-META-005 — Expiração/revogação

**Dado** conexão com token expirado, permissão removida ou conta desconectada  
**Quando** ocorre sync ou envio  
**Então** saúde muda, envio não entra em loop, owner recebe orientação e reconexão é segura.

#### AT-META-006 — Mídia privada

**Dado** anexo válido, expirado, grande, tipo divergente e download redirecionado a destino privado  
**Quando** a captura ocorre  
**Então** somente conteúdo permitido é salvo em storage privado e SSRF/tamanho/tipo inválido são bloqueados.

#### AT-META-007 — Matriz de capacidade

**Dado** conexão com capacidades/permissões parciais  
**Quando** o criador configura trigger ou mensagem  
**Então** apenas opções realmente suportadas são publicáveis e a limitação é explicada.

### 5.3 Runtime durável

#### AT-RUNTIME-001 — Execução simples versionada

**Dado** fluxo publicado com mensagem, pergunta, action e end  
**Quando** contato elegível entra e responde corretamente  
**Então** a execução usa uma única versão, persiste cada transição e conclui com efeitos esperados.

#### AT-RUNTIME-002 — Input inválido e retry

**Dado** pergunta tipada com validação e máximo de tentativas  
**Quando** chegam entradas inválidas e depois válida  
**Então** apenas a válida é salva, os retries são contados e o caminho de exaustão é determinístico.

#### AT-RUNTIME-003 — Choice e condition

**Dado** opções e condições com default explícito  
**Quando** postback, texto e variáveis diferentes são avaliados  
**Então** exatamente uma porta válida é escolhida e a explicação aparece no ledger.

#### AT-RUNTIME-004 — Delay recuperável

**Dado** execução aguardando delay e restart do worker  
**Quando** chega o horário de wake, inclusive após indisponibilidade  
**Então** ela retoma uma vez, respeita política/cancelamento e não depende de memória do processo.

#### AT-RUNTIME-005 — Subflow e ciclo

**Dado** subflow permitido, referência ausente e ciclo acima do limite  
**Quando** são executados  
**Então** o primeiro retorna corretamente e os casos inválidos falham de forma controlada/explicável.

#### AT-RUNTIME-006 — Evento enquanto aguarda

**Dado** execução aguardando um tipo específico de input  
**Quando** chegam mídia, texto e duplicata em ordens variadas  
**Então** somente o input esperado avança o passo e demais eventos seguem política registrada.

#### AT-RUNTIME-007 — Crash entre efeito e commit

**Dado** falha injetada antes/depois de persistir outbox/transição  
**Quando** o job é retomado  
**Então** não perde o efeito nem o executa duas vezes logicamente.

#### AT-RUNTIME-008 — Retry e dead-letter

**Dado** erro recuperável persistente e erro terminal  
**Quando** a política de retry se esgota  
**Então** backoff/jitter são aplicados, a mensagem vai à dead-letter e replay autorizado é idempotente.

#### AT-RUNTIME-009 — Handoff humano

**Dado** fluxo que chega ao handoff  
**Quando** atendente assume, conversa e escolhe retomar/encerrar  
**Então** a automação não compete com o humano e a decisão final é rastreável.

#### AT-RUNTIME-010 — Policy engine

**Dado** cenários dentro e fora da janela/capacidade permitida  
**Quando** runtime ou atendente tenta enviar  
**Então** envio permitido segue para outbox, bloqueio tem código/explicação e regra não fica duplicada na UI.

#### AT-RUNTIME-011 — Cancelamento

**Dado** execução ativa ou aguardando wake  
**Quando** campanha, contato ou operador autorizado cancela  
**Então** futuros efeitos não são emitidos e jobs tardios encerram sem ressuscitá-la.

### 5.4 Builder e publicação

#### AT-BUILDER-001 — Edição e autosave

**Dado** draft válido em dois browsers  
**Quando** ambos alteram a mesma revisão  
**Então** autosave não sobrescreve silenciosamente e oferece resolução/reload seguro.

#### AT-BUILDER-002 — Validação estrutural e semântica

**Dado** nós desconectados, ciclo proibido, propriedade inválida e variável ausente  
**Quando** o draft é validado/publicado  
**Então** erros apontam nó/campo e bloqueiam publicação; warning não bloqueante é distinguido.

#### AT-BUILDER-003 — Versão imutável

**Dado** fluxo publicado com execuções em curso  
**Quando** o draft muda e nova versão é publicada  
**Então** execuções antigas ficam na versão original e novas usam a versão nova.

#### AT-BUILDER-004 — Rollback

**Dado** ao menos duas versões publicadas  
**Quando** usuário promove versão anterior  
**Então** uma nova publicação auditada passa a ser corrente, sem mutar o histórico.

#### AT-BUILDER-005 — Simulador

**Dado** seed, variáveis e respostas fixas  
**Quando** o cenário roda repetidamente  
**Então** gera o mesmo trace sem enviar mensagem real nem alterar contatos reais.

#### AT-BUILDER-006 — Teste real controlado

**Dado** conta/destinatário allowlisted e fluxo válido  
**Quando** o owner inicia o teste  
**Então** execução é marcada como teste, respeita policy engine e não inscreve público não autorizado.

### 5.5 CRM e inbox

#### AT-CRM-001 — Resolução de identidade

**Dado** eventos do mesmo identificador de canal e contatos similares não comprovados  
**Quando** ocorre ingestão  
**Então** o identificador resolve ao mesmo contato e similaridade não funde pessoas automaticamente.

#### AT-CRM-002 — Campos, tags e timeline

**Dado** alterações automáticas e humanas  
**Quando** a ficha é consultada  
**Então** valores tipados, origem, ator e eventos aparecem uma vez e na ordem documentada.

#### AT-CRM-003 — Segmentos degradados

**Dado** segmento que referencia campo/tag arquivado  
**Quando** é calculado  
**Então** informa degradação e não retorna público silenciosamente incorreto.

#### AT-CRM-004 — Importação idempotente

**Dado** CSV com válidos, inválidos, duplicados e fórmula  
**Quando** preview é confirmado duas vezes/reexecutado  
**Então** regra de dedupe é respeitada, relatório fecha e células perigosas não viram fórmula exportável.

#### AT-CRM-005 — Exportação autorizada

**Dado** exportação assíncrona concluída e membership depois removida  
**Quando** o antigo membro tenta baixar  
**Então** autorização é reavaliada, acesso é negado e arquivo expira conforme política.

#### AT-INBOX-001 — Priorização e não lidas

**Dado** conversas em estados e responsáveis diferentes  
**Quando** mensagens chegam e são lidas  
**Então** lista, filtros, ordenação e contadores convergem sem duplicidade.

#### AT-INBOX-002 — Transcript e mídia

**Dado** mensagens automáticas, humanas, inbound, falhas e anexos  
**Quando** transcript é aberto  
**Então** origem, ordem, status e acesso privado aparecem corretamente.

#### AT-INBOX-003 — Concorrência de atendentes

**Dado** dois atendentes alterando a mesma conversa  
**Quando** atribuem, fecham ou respondem simultaneamente  
**Então** conflito é explícito, mensagem não duplica e o estado final é auditável.

#### AT-INBOX-004 — Nota interna

**Dado** nota inserida por atendente  
**Quando** transcript interno e canal externo são comparados  
**Então** a nota aparece apenas internamente para papéis permitidos.

#### AT-INBOX-005 — Resposta e retomada

**Dado** conversa em handoff  
**Quando** atendente responde e retoma do ponto seguro  
**Então** policy/outbox são usados e a automação continua exatamente uma vez.

### 5.6 Triggers, campanhas e analytics

#### AT-CAMPAIGN-001 — Comentário elegível

**Dado** mídia, autor e palavras elegíveis/não elegíveis  
**Quando** comentários chegam, inclusive duplicados  
**Então** somente eventos no escopo criam uma inscrição/execução.

#### AT-CAMPAIGN-002 — Roteamento de DM

**Dado** regras conflitantes, prioridade e fallback  
**Quando** a mensagem é recebida  
**Então** uma regra determinística vence ou o fallback/inbox é acionado com motivo.

#### AT-CAMPAIGN-003 — Reentrada

**Dado** políticas nunca, após intervalo e novo evento  
**Quando** o mesmo contato volta em diferentes momentos  
**Então** inscrição segue a política fixada na versão da campanha.

#### AT-CAMPAIGN-004 — Pausa e troca de versão

**Dado** campanha ativa com execuções em curso  
**Quando** é pausada ou o fluxo recebe nova versão  
**Então** novas inscrições param e execuções existentes mantêm a versão original.

#### AT-ANALYTICS-001 — Dedupe e reconciliação

**Dado** eventos analíticos repetidos e agregado apagado  
**Quando** ingestão/rebuild roda  
**Então** a métrica final é idêntica ao ledger sem cobrar/contar novamente.

#### AT-ANALYTICS-002 — Dimensões e versões

**Dado** duas versões do mesmo fluxo e timezone configurado  
**Quando** o dashboard é filtrado  
**Então** totais por versão/período reconciliam e definições ficam visíveis.

#### AT-ANALYTICS-003 — Isolamento analítico

**Dado** métricas de dois workspaces  
**Quando** usuário consulta dashboard ou endpoint de agregação  
**Então** só o próprio workspace é retornado, inclusive em filtro/ID manipulado.

### 5.7 Billing e entitlement

#### AT-BILLING-001 — Checkout e retorno

**Dado** owner e não-owner  
**Quando** iniciam checkout e manipulam redirect  
**Então** apenas owner obtém sessão vinculada ao workspace e redirect externo é rejeitado.

#### AT-BILLING-002 — Webhook duplicado/fora de ordem

**Dado** sequência de criação, pagamento, falha e cancelamento embaralhada/repetida  
**Quando** o ledger processa os eventos autenticados  
**Então** converge ao estado do provedor e registra cada consequência lógica uma vez.

#### AT-BILLING-003 — Trial, grace e cancelamento

**Dado** datas limítrofes e estados do contrato  
**Quando** entitlement é avaliado no servidor  
**Então** acesso muda exatamente segundo a política aprovada e preserva dados.

#### AT-BILLING-004 — Limite e uso justo

**Dado** workspace abaixo, no limiar e acima do uso aprovado  
**Quando** uma unidade nova é medida  
**Então** aviso/degradação/bloqueio segue regra versionada e retry não duplica consumo.

#### AT-NOTIFY-001 — Comunicação transacional

**Dado** convite, expiração de conexão, falha de cobrança e alteração de assinatura repetidos  
**Quando** o dispatcher de notificações processa esses eventos  
**Então** cada destinatário recebe no máximo um e-mail por evento/template/version, links são confiáveis e falhas/bounces ficam observáveis.

### 5.8 Governança, segurança e operação

#### AT-GOV-001 — Retenção

**Dado** dados antes/depois do prazo, exceção válida e dois workspaces  
**Quando** dry-run e job de descarte rodam  
**Então** apenas o escopo elegível é apagado/anonimizado e o relatório não contém o dado removido.

#### AT-GOV-002 — Solicitação de titular

**Dado** solicitação verificada de exportação e exclusão  
**Quando** o fluxo de aprovação é concluído  
**Então** todos os repositórios previstos são tratados e as exceções têm fundamento/owner.

#### AT-GOV-003 — Segredos e dados em logs

**Dado** erros contendo token, payload e campos pessoais  
**Quando** logs/traces são emitidos  
**Então** segredo é eliminado, conteúdo pessoal é minimizado/redigido e correlação permanece útil.

#### AT-GOV-004 — Upload e download hostil

**Dado** arquivo oversized, MIME falso, fórmula, malware conhecido ou URL privada  
**Quando** endpoints de mídia/import/export são exercitados  
**Então** controles correspondentes bloqueiam sem comprometer worker ou rede interna.

#### AT-GOV-005 — Exclusão de workspace

**Dado** owner reautenticado e workspace com assinatura/dados  
**Quando** solicita exclusão e passa o período de segurança aprovado  
**Então** acesso é congelado, jobs são cancelados e dados são tratados pela política auditada.

#### AT-OPS-001 — Alertas críticos

**Dado** lag, dead-letter, token inválido e taxa de falha acima dos limiares  
**Quando** métricas violam a janela  
**Então** alerta deduplicado chega ao owner correto com link para runbook/correlação.

#### AT-OPS-002 — Restore

**Dado** backup selecionado e ambiente isolado  
**Quando** restore é concluído  
**Então** checks de integridade, RLS, versões e contagens passam dentro do RTO registrado.

#### AT-OPS-003 — Pico e backpressure

**Dado** carga acima do pico projetado por período controlado  
**Quando** webhooks e jobs entram simultaneamente  
**Então** ingestão responde dentro do orçamento, fila aplica backpressure e nenhum evento lógico se perde.

#### AT-OPS-004 — Deploy compatível

**Dado** execuções antigas aguardando e nova versão de aplicação/schema  
**Quando** o deploy ocorre  
**Então** workers processam envelopes compatíveis ou os isolam sem corrupção.

#### AT-OPS-005 — Rollback

**Dado** release canário com erro que atende critério de aborto  
**Quando** rollback é acionado  
**Então** tráfego retorna à versão compatível, jobs não duplicam e dados novos permanecem tratáveis.

#### AT-OPS-006 — App em modo live

**Dado** usuário elegível sem papel de desenvolvedor/tester  
**Quando** conecta e executa os casos vendidos  
**Então** permissões aprovadas funcionam e capacidades não aprovadas continuam indisponíveis.

## 6. SLOs propostos e orçamento de performance

Estes valores são alvos iniciais a confirmar com baseline e custo no Sprint 14. Não são compromisso comercial até aprovação em `DEC-007`.

| ID | Indicador | Alvo inicial | Janela |
|---|---|---:|---|
| SLO-001 | disponibilidade da ingestão de webhook | 99,9% | 30 dias |
| SLO-002 | webhook reconhecido pelo endpoint | p95 ≤ 500 ms | 15 min |
| SLO-003 | evento válido disponível para consumo | p95 ≤ 5 s | 15 min |
| SLO-004 | job pronto inicia execução sem backlog anormal | p95 ≤ 10 s | 15 min |
| SLO-005 | envio aceito pela outbox após transição | p95 ≤ 5 s | 15 min |
| SLO-006 | páginas operacionais principais | p75 LCP ≤ 2,5 s | 7 dias |
| SLO-007 | consultas interativas do CRM/inbox | p95 ≤ 1 s no volume de referência | 15 min |
| SLO-008 | eventos lógicos perdidos | 0 conhecido | por incidente |
| SLO-009 | violação de isolamento tenant | 0 | sempre |
| SLO-010 | restore do serviço de dados | RTO ≤ 4 h, RPO ≤ 24 h | exercício mensal |

### 6.1 Error budget

- SLO de isolamento e perda não possuem orçamento tolerado.
- Consumo acelerado do orçamento de disponibilidade/latência congela rollout e prioriza confiabilidade.
- Falha de provider externo é medida separadamente, mas a plataforma ainda responde com estado honesto, retry e aviso.
- Métricas são segmentadas por ambiente, região, canal e classe de operação sem usar PII como label.

## 7. Observabilidade mínima

### 7.1 Logs estruturados

Campos mínimos: `timestamp`, `level`, `service`, `environment`, `release`, `request_id`, `correlation_id`, `workspace_id` tokenizado quando necessário, `channel_connection_id`, `event_id`, `execution_id`, `job_id`, `operation`, `outcome`, `error_code`.

Nunca registrar access/refresh token, segredo de webhook, cookie, header de autorização, URL assinada completa, corpo de mídia ou conteúdo integral de conversa por padrão.

### 7.2 Métricas

- webhook: taxa, autenticação inválida, latência e tamanho;
- fila: lag, ready, delayed, processing, retry e dead-letter;
- runtime: início, conclusão, wait, cancel, falha e duração por nó;
- outbox: pending, sent/accepted, failed, retry e idade;
- provider: status e erro categorizado;
- produto: workspaces ativos, fluxos publicados, inscrições e handoffs;
- custo: eventos, egress, armazenamento, funções/jobs e consumo por workspace;
- segurança: acesso negado, tenant mismatch, callback inválido e rate limit.

### 7.3 Traces

O caminho webhook → inbox de eventos → execução → outbox → provider deve compartilhar correlação. Sampling pode variar por sucesso/erro, preservando 100% de falhas críticas sem guardar conteúdo sensível.

## 8. Estratégia de migração

### 8.1 Expand/contract

1. adicionar estrutura compatível e índices de forma segura;
2. publicar código capaz de ler antigo/novo quando necessário;
3. executar backfill idempotente e observável;
4. validar contagens, nulos, relações e tenant;
5. alternar leitura/escrita por flag ou release;
6. remover legado apenas depois da janela de rollback.

Migração destrutiva, lock prolongado ou transformação irreversível exige plano específico, dry-run, estimativa de duração e aprovação operacional.

### 8.2 Evidência de migração

- versão e checksum;
- contagens antes/depois;
- duração e locks observados;
- linhas inválidas/quarentenadas;
- validação por workspace;
- procedimento de forward-fix/rollback de aplicação;
- owner da decisão de prosseguir.

## 9. Gates

### GATE-BASELINE — Fundação confiável

**Entrada:** Sprints 0–2 concluídos.  
**Evidências obrigatórias:**

- CI obrigatório e build reprodutível;
- `AT-META-003`, `AT-META-004`, `AT-META-006` com adapters/fixtures atuais;
- `AT-RUNTIME-007`, `AT-RUNTIME-008` adaptados ao fluxo atual;
- migrações com forward-fix documentado e logs com redaction;
- sorteio legado funcionando sobre a baseline endurecida;
- nenhum achado crítico/alto sem decisão formal.

**Saída:** liberar evolução do domínio em workspaces internos.

### GATE-ALPHA — Automatizador interno

**Entrada:** baseline aprovada e Sprints 3–10 concluídos.  
**Evidências obrigatórias:**

- `AT-TENANT-001` a `AT-TENANT-006`;
- OAuth/reconexão em conta de teste;
- fixtures de webhook e capabilities;
- `AT-RUNTIME-001` a `AT-RUNTIME-011`;
- `AT-BUILDER-001` a `AT-BUILDER-006`;
- template do sorteio equivalente ao comportamento aprovado;
- publish/rollback/simulador demonstrados;
- operação somente por feature flag interna.

**Saída:** liberar pilotos internos e preparação de beta.

### GATE-BETA — Clientes piloto

**Entrada:** alpha aprovada e Sprints 11–13 concluídos.  
**Evidências obrigatórias:**

- `AT-CRM-001` a `AT-CRM-005`;
- `AT-INBOX-001` a `AT-INBOX-005`;
- `AT-CAMPAIGN-001` a `AT-CAMPAIGN-004`;
- onboarding e runbook de suporte dos pilotos;
- capabilities vendidas compatíveis com permissões disponíveis;
- taxa de falha, duplicação, backlog e custo acompanhados;
- consentimento/termos do piloto e processo de incidente definidos.

**Saída:** liberar coorte privada por workspace, nunca cadastro público irrestrito.

### GATE-GA — Disponibilidade geral

**Entrada:** beta estabilizado e Sprints 14–16 concluídos.  
**Evidências obrigatórias:**

- todos os cenários billing, governance e ops aprovados;
- App Review/Advanced Access e modo live comprovados para cada feature exposta;
- billing e entitlements reconciliados em sandbox e canário;
- retenção e direitos de titular com aprovação jurídica/negócio;
- carga, restore, RPO/RTO e rollback exercitados;
- SLOs/alertas/runbooks ativos e owners definidos;
- nenhum achado crítico/alto aberto sem aceite formal excepcional;
- política de uso justo, preço, trial e suporte publicados;
- change record e plano de rollout aprovados.

**Saída:** liberar progressivamente coortes públicas, observando critérios de aborto.

## 10. Release e rollback

### 10.1 Checklist de release

- escopo e histórias ligadas à release;
- CI e E2E verdes no commit exato;
- migrações ensaiadas e compatíveis;
- flags/defaults revisados;
- dashboards e alertas ativos;
- mudanças de provider/policy revisadas;
- suporte e changelog preparados;
- owner de release e rollback identificados;
- janela e critério de sucesso/aborto definidos.

### 10.2 Estratégia de rollout

1. ambiente staging;
2. produção interna;
3. workspace canário sintético;
4. pequenos workspaces piloto;
5. percentual/coortes crescentes;
6. GA somente após janela de observação aprovada.

### 10.3 Critérios de aborto imediato

- possível leitura/escrita entre tenants;
- perda ou duplicação material de eventos/mensagens;
- corrupção de versão/estado de execução;
- segredo exposto;
- billing liberando/bloqueando acesso sistematicamente errado;
- fila crescendo sem recuperação dentro do orçamento;
- erro do canal acima do limite com causa na nova release.

Rollback de aplicação é preferível a rollback destrutivo de banco. Schema novo deve permanecer backward-compatible durante a janela de reversão; correção de dados usa forward-fix auditado.

## 11. Registro de evidência

Cada evidência de gate deve registrar:

| Campo | Exigência |
|---|---|
| Gate/AT | ID exato |
| Release | commit e identificador do deploy |
| Ambiente | staging/production e região quando relevante |
| Executor | pessoa ou job |
| Data/hora | ISO 8601 |
| Dataset | fixture/conta sintética, nunca segredo |
| Resultado | pass/fail/accepted-risk |
| Artefato | log sanitizado, relatório, vídeo curto ou screenshot |
| Defeito/risco | link quando falhar ou houver exceção |
| Aprovação | owner técnico/produto conforme o gate |

Evidência expirada por mudança de arquitetura, permissão, provider ou requisito deve ser reexecutada; não se copia aprovação de uma versão incompatível.
