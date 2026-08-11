# 04 — Executable backlog

## 1. Como executar este backlog

- Cada sprint é uma onda de dependência de duas semanas, não uma promessa de capacidade.
- Antes do planejamento, o time seleciona histórias até a velocidade sustentável observada.
- História acima de 8 pontos deve ser dividida antes de entrar em execução.
- Dependência externa da Meta pode avançar em paralelo, mas não é considerada concluída sem evidência.
- Bugs que violam invariantes de tenant, idempotência ou política do canal bloqueiam o gate correspondente.
- IDs de histórias são a unidade de rastreabilidade em PRs, branches, testes e release notes.

## 2. Catálogo de épicos

| Épico | Nome | Resultado |
|---|---|---|
| EP-00 | Engenharia e entrega | CI, ambientes, flags, observabilidade e disciplina spec-driven |
| EP-01 | Confiabilidade do baseline | Sorteio atual sem perda silenciosa, corrida ou retry órfão |
| EP-02 | Identidade e multi-tenancy | Usuários, workspaces, papéis e isolamento comprovado |
| EP-03 | Plataforma Meta | OAuth, conexão, webhooks por tenant e App Review |
| EP-04 | Domínio e motor de fluxos | Grafos versionados e execução durável determinística |
| EP-05 | Builder no-code | Edição, validação, simulação, publicação e templates |
| EP-06 | CRM | Contatos, campos, tags, segmentos, importação e exportação |
| EP-07 | Inbox humana | Conversas, atribuição, resposta, pausa e retomada |
| EP-08 | Triggers e campanhas | Entradas configuráveis, reentrada e campanhas recorrentes |
| EP-09 | Analytics e operações | Funis, uso, saúde, alertas, dead letter e replay |
| EP-10 | Comercial | Assinatura, entitlements, onboarding e comunicações |
| EP-11 | Segurança e governança | Retenção, direitos, backup, hardening e auditoria |
| EP-12 | Beta e GA | Pilotos, App Review, rollout e operação pública |

## 3. Dependência macro

```mermaid
flowchart LR
    S0["Sprint 0 — Baseline"] --> S1["Sprint 1 — Ordering"]
    S1 --> S2["Sprint 2 — Queue/outbox"]
    S2 --> S3["Sprint 3 — IAM"]
    S3 --> S4["Sprint 4 — Tenant/RLS"]
    S4 --> S5["Sprint 5 — Meta OAuth"]
    S4 --> S6["Sprint 6 — Domínio"]
    S5 --> S7["Sprint 7 — Engine I"]
    S6 --> S7
    S7 --> S8["Sprint 8 — Engine II"]
    S8 --> S9["Sprint 9 — Builder I"]
    S9 --> S10["Sprint 10 — Builder II"]
    S6 --> S11["Sprint 11 — CRM"]
    S8 --> S12["Sprint 12 — Inbox"]
    S10 --> S13["Sprint 13 — Triggers/campanhas"]
    S11 --> S13
    S12 --> S13
    S13 --> S14["Sprint 14 — Analytics/ops"]
    S14 --> S15["Sprint 15 — Comercial"]
    S15 --> S16["Sprint 16 — Governança/GA"]
```

## Sprint 0 — Baseline de engenharia

**Objetivo:** tornar toda mudança subsequente validável, observável e reversível.  
**Gate associado:** preparação de `GATE-BASELINE`.  
**Dependências externas iniciadas:** criação/configuração do aplicativo Meta e checklist de App Review.

### US-001 — Pipeline CI obrigatório — 5 pts

**Epic:** EP-00  
**Depende de:** nenhuma  
**História:** Como equipe, quero validar automaticamente cada mudança para impedir regressões básicas na `main`.

**Critérios de aceite:**

- Dado um pull request, quando o pipeline executar, então instalação com lockfile, typecheck, testes e build são executados.
- Dado um check falho, quando o PR for avaliado, então merge deve permanecer bloqueado pela configuração do repositório ou pela regra documentada equivalente.
- Dado um pipeline concluído, então artefatos/logs permitem identificar o comando e a falha sem expor segredos.
- Dado o commit baseline, então o pipeline passa sem alteração funcional.

**Evidência:** execução verde vinculada ao PR e comandos reproduzíveis localmente.

### US-002 — Harness de testes com fixtures sanitizadas — 5 pts

**Epic:** EP-00  
**Depende de:** US-001  
**História:** Como desenvolvedor, quero fixtures versionadas de eventos Meta para testar comportamento sem usar dados reais.

**Critérios de aceite:**

- Dado o diretório de fixtures, então existem exemplos de comentário, mensagem, imagem, eco, evento duplicado e payload desconhecido.
- Dado qualquer fixture, então não há token, ID pessoal real ou segredo.
- Quando um payload normalizado mudar de forma incompatível, então um teste falha ou a versão do envelope é incrementada.
- O README de testes explica como adicionar fixture e qual dado deve ser sanitizado.

### US-003 — Correlação e redaction de observabilidade — 5 pts

**Epic:** EP-00  
**Depende de:** US-001  
**História:** Como suporte, quero correlacionar requisição e evento sem expor credenciais.

**Critérios de aceite:**

- Toda requisição recebe ou preserva `requestId`.
- Webhooks aceitos registram `eventId` e, quando resolvidos, `workspaceId`/`channelAccountId`.
- Authorization, assinatura, tokens e campos catalogados são redigidos em logs e erros.
- Um teste automatizado confirma que valores secretos sentinela não aparecem no output capturado.

### US-004 — Feature flags e ambientes — 3 pts

**Epic:** EP-00  
**Depende de:** US-001  
**História:** Como equipe, quero ativar módulos novos por ambiente/workspace para migrar sem big bang.

**Critérios de aceite:**

- Existe contrato tipado para flags e valores default seguros.
- Flags server-side não podem ser habilitadas pelo navegador.
- Uma flag pode ser limitada a workspaces piloto.
- Estado de flag relevante aparece em diagnóstico administrativo, sem expor segredo.

### US-005 — Workstream de App Review — 3 pts

**Epic:** EP-03  
**Depende de:** nenhuma  
**História:** Como responsável pelo produto, quero iniciar cedo o dossiê da Meta para não descobrir bloqueios somente no lançamento.

**Critérios de aceite:**

- Existe checklist versionado de permissões mínimas, modo de login, URLs, políticas e materiais de demonstração.
- Contas/testers de desenvolvimento necessários estão identificados sem registrar credenciais no Git.
- Cada requisito externo possui owner, status e evidência esperada.
- Riscos ou exigências não cobertas viram item em `06-traceability-risks.md`.

**Sprint review:** pipeline verde, fixtures demonstradas, logs correlacionados e checklist Meta aberto.

## Sprint 1 — Ordering, idempotência e concorrência

**Objetivo:** impedir que mensagens rápidas ou fora de ordem corrompam o formulário atual.

### US-011 — Envelope com timestamp do provedor — 5 pts

**Epic:** EP-01  
**Depende de:** US-002, US-003  
**História:** Como motor, quero preservar o momento real do evento para ordenar conversas corretamente.

**Critérios de aceite:**

- Comentários e mensagens normalizados possuem `occurredAt`, `receivedAt` e versão de payload.
- Eventos sem timestamp válido recebem fallback documentado e diagnóstico.
- Persistência e claim não descartam `occurredAt`.
- Testes provam ordenação por `occurredAt` antes de `receivedAt`.

### US-012 — Lock por contato/canal — 8 pts

**Epic:** EP-01  
**Depende de:** US-011  
**História:** Como sistema, quero serializar transições do mesmo contato para evitar gravações concorrentes no mesmo passo.

**Critérios de aceite:**

- Duas Functions processando eventos do mesmo contato não aplicam transições simultâneas.
- Eventos de contatos diferentes continuam processáveis em paralelo.
- Estado do lead/execução é relido depois da obtenção do lock.
- Lock expirado/abortado não deixa estado permanente inacessível.
- Teste concorrente reproduz duas respostas rápidas e comprova ordem/resultado.

### US-013 — Dependência “lead ainda não criado” — 5 pts

**Epic:** EP-01  
**Depende de:** US-011, US-012  
**História:** Como participante, quero que minha resposta imediata à Private Reply não seja perdida.

**Critérios de aceite:**

- Dado mensagem sem lead mas com origem potencial em comentário recente, quando processada, então recebe `dependency_not_ready` e retry curto.
- Dado que o lead aparece antes do limite, quando o retry ocorrer, então a mensagem é processada uma vez.
- Dado que a dependência nunca aparece, então o evento termina em revisão com motivo, não em sucesso silencioso.
- O painel/diagnóstico distingue mensagem não relacionada de dependência pendente.

### US-014 — Transição SQL verifica passo esperado — 5 pts

**Epic:** EP-01  
**Depende de:** US-012  
**História:** Como sistema, quero rejeitar uma resposta aplicada a estado obsoleto.

**Critérios de aceite:**

- A operação de salvar resposta recebe passo esperado e compara sob lock.
- Estado divergente não sobrescreve resposta anterior.
- Conflito é classificado para reavaliação, não como erro genérico.
- Teste prova que duas mensagens não são salvas como a mesma pergunta.

### US-015 — Suíte de caos conversacional — 5 pts

**Epic:** EP-01  
**Depende de:** US-011, US-012, US-013, US-014  
**História:** Como equipe, quero reproduzir duplicidade, reorder e corrida antes de produção.

**Critérios de aceite:**

- Cenários cobrem evento duplicado, entrega invertida, dois workers, timeout após persistência e mensagem antes do lead.
- Cada cenário afirma estado do lead, respostas, mensagens e status do evento.
- A suíte roda de forma determinística no CI.
- Falhas incluem IDs/cenário suficientes para diagnóstico.

**Sprint review:** demonstração com respostas invertidas preservando os campos corretos.

## Sprint 2 — Fila durável, outbox, mídia e operação

**Objetivo:** completar `GATE-BASELINE` e remover dependência de novo webhook para retry.

### US-021 — Consumidor de fila com scheduler — 8 pts

**Epic:** EP-01  
**Depende de:** US-015  
**História:** Como operação, quero que eventos vencidos sejam processados mesmo sem novo tráfego.

**Critérios de aceite:**

- Evento persistido publica somente referência segura na fila durável.
- Consumidor usa visibility timeout e confirma somente após resultado persistido.
- Retry com `next_attempt_at` acorda por scheduler/queue sem novo webhook.
- Invocações sobrepostas do scheduler são idempotentes.
- Métricas mostram tamanho e idade da fila.

### US-022 — Outbox de mensagens — 8 pts

**Epic:** EP-01  
**Depende de:** US-012, US-021  
**História:** Como sistema, quero separar avanço do fluxo da chamada externa para não perder ou duplicar comando de mensagem.

**Critérios de aceite:**

- Avanço que requer envio cria outbox na mesma transação.
- Dispatcher envia e persiste resultado fora da transação do fluxo.
- `logical_message_key` impede comando lógico duplicado.
- Resultado desconhecido não é reenviado cegamente.
- Testes cobrem falha antes do envio, após aceitação e antes da confirmação local.

### US-023 — Dead letter e replay inicial — 5 pts

**Epic:** EP-09  
**Depende de:** US-021, US-022, US-003  
**História:** Como suporte, quero ver e recuperar falhas esgotadas sem editar tabela.

**Critérios de aceite:**

- Tela protegida lista evento/outbox, erro sanitizado, tentativas e timestamps.
- Replay exige motivo e confirmação.
- Replay cria auditoria e nova tentativa idempotente.
- Itens de `unknown_delivery` exibem aviso e não permitem replay comum sem decisão explícita.

### US-024 — Captura de mídia em Storage privado — 8 pts

**Epic:** EP-01  
**Depende de:** US-021  
**História:** Como operador, quero que o comprovante continue disponível após expirar a URL da Meta.

**Critérios de aceite:**

- Imagem recebida gera job de captura com limites de tamanho, timeout e tipo.
- Objeto é salvo em bucket privado com namespace de ownership compatível com o workspace bootstrap e a migração do Sprint 4.
- O painel usa URL assinada curta.
- Falha de captura aparece como falha, não como comprovante válido.
- Teste do Sprint 2 confirma que acesso público é negado; a suíte cruzada A/B passa a ser obrigatória em `US-045`.

### US-025 — Comprovante somente no passo correto — 3 pts

**Epic:** EP-01  
**Depende de:** US-014, US-024  
**História:** Como gestor, quero impedir que qualquer imagem pule as perguntas do fluxo.

**Critérios de aceite:**

- Imagem só conclui prova quando o estado espera prova.
- Imagem recebida antes disso não altera campos/passos e recebe resposta configurada ou diagnóstico definido.
- Attachment sem URL/captura válida não marca `awaiting_validation`.
- Testes cobrem imagem em cada estado do fluxo atual.

**Sprint review:** matar worker, aguardar retry e comprovar retomada automática; visualizar mídia privada.  
**Gate:** `GATE-BASELINE` candidato.

## Sprint 3 — Autenticação e workspaces

**Objetivo:** substituir a chave administrativa por identidade e contexto de tenant.

### US-031 — Autenticação e sessão de usuário — 8 pts

**Epic:** EP-02  
**Depende de:** US-001, US-004  
**História:** Como usuário, quero criar conta, entrar, sair e recuperar acesso com segurança.

**Critérios de aceite:**

- Cadastro/login/logout/recuperação funcionam no ambiente de teste.
- Sessão expirada retorna 401 estável e a UI conduz ao login sem loop.
- Rotas privadas não aceitam a chave legada como sessão de usuário.
- Proteções de CSRF/fixação são testadas conforme mecanismo escolhido.
- Eventos de autenticação relevantes são auditados sem registrar credencial.

### US-032 — Workspace e membership owner — 5 pts

**Epic:** EP-02  
**Depende de:** US-031  
**História:** Como novo usuário, quero criar um workspace e tornar-me owner.

**Critérios de aceite:**

- Criação é transacional: workspace e membership owner existem juntos.
- Slug/nome inválidos retornam validação clara.
- Usuário sem workspace é conduzido ao onboarding.
- O último owner não pode ser removido sem transferência.

### US-033 — Autorização por papéis — 8 pts

**Epic:** EP-02  
**Depende de:** US-032  
**História:** Como owner, quero delegar acesso sem conceder privilégios desnecessários.

**Critérios de aceite:**

- Matriz `owner/admin/builder/operator/viewer` é aplicada server-side.
- Um papel insuficiente recebe 403, não 404 enganoso nem mutação parcial.
- Testes de autorização cobrem ao menos uma ação permitida e negada por papel.
- UI não oferece ação conhecida como proibida, sem depender disso para segurança.

### US-034 — Convites e gestão de membros — 5 pts

**Epic:** EP-02  
**Depende de:** US-032, US-033  
**História:** Como owner/admin, quero convidar e administrar minha equipe.

**Critérios de aceite:**

- Convite tem token hash, uso único e expiração.
- Reenvio invalida ou controla token anterior conforme regra documentada.
- Aceite cria/ativa membership no workspace correto.
- Alteração de papel e remoção geram auditoria.
- Admin não pode promover alguém a owner sem regra explícita de owner.

### US-035 — Seletor de workspace — 3 pts

**Epic:** EP-02  
**Depende de:** US-032  
**História:** Como membro de várias empresas, quero alternar workspace sem confundir contexto.

**Critérios de aceite:**

- O workspace ativo é visível em todas as telas privadas.
- Troca limpa caches/dados do tenant anterior.
- Deep link para workspace sem membership é negado.
- Recarregar preserva contexto autorizado sem expor outro tenant.

**Sprint review:** dois usuários e dois workspaces com papéis diferentes.

## Sprint 4 — Tenantização, RLS e migração inicial

**Objetivo:** provar isolamento antes de construir dados comerciais novos.

### US-041 — Workspace ID e backfill do legado — 8 pts

**Epic:** EP-02  
**Depende de:** US-032, GATE-BASELINE  
**História:** Como plataforma, quero atribuir os dados atuais a um workspace inicial sem perda.

**Critérios de aceite:**

- Migração cria workspace inicial configurável e preenche ownership nas tabelas legadas.
- Constraints `not null` entram somente depois da reconciliação.
- Contagens e IDs críticos antes/depois são comparados.
- Reexecução segura não duplica workspace nem dados.
- Plano de forward-fix é documentado.

### US-042 — Políticas RLS por membership — 8 pts

**Epic:** EP-02  
**Depende de:** US-033, US-041  
**História:** Como cliente, quero garantia de banco de que outro tenant não acessa meus dados.

**Critérios de aceite:**

- Tabelas expostas possuem RLS e políticas por membership ativa.
- SELECT/INSERT/UPDATE/DELETE entre workspaces são negados nos testes.
- Papel insuficiente não muta dados sensíveis.
- Membership removida perde acesso imediatamente.
- Views expostas respeitam RLS ou são revogadas.

### US-043 — Repositories exigem workspace — 5 pts

**Epic:** EP-02  
**Depende de:** US-041  
**História:** Como equipe, quero evitar query server-side acidental sem escopo de tenant.

**Critérios de aceite:**

- Métodos comerciais recebem `workspaceId` explícito ou contexto tipado.
- Busca por ID também verifica workspace.
- Lint/teste arquitetural sinaliza repository comercial sem escopo quando viável.
- Teste com service role prova que ID de outro workspace não é retornado por rota tenant-scoped.

### US-044 — Auditoria append-only e console W2 mínimo — 8 pts

**Epic:** EP-09, EP-11  
**Depende de:** US-033, US-041  
**História:** Como administrador W2, quero diagnosticar tenants sem ganhar acesso implícito irrestrito.

**Critérios de aceite:**

- Console usa autorização separada de membership comum.
- Lista workspaces e saúde agregada sem mostrar corpos de mensagem por padrão.
- Acesso de suporte a detalhe exige motivo e gera auditoria.
- Auditoria não pode ser editada pela API comum.
- Toda ação de suspensão/replay futura pode referenciar ator e request.

### US-045 — Suíte de isolamento multi-tenant — 5 pts

**Epic:** EP-02  
**Depende de:** US-042, US-043, US-044  
**História:** Como responsável por segurança, quero uma suíte que bloqueie regressões de isolamento.

**Critérios de aceite:**

- Fixtures criam workspaces A/B, usuários e papéis.
- API, Data API usada e Storage são testados contra acesso cruzado.
- A suíte roda no CI com banco isolado.
- Falha identifica tabela/operação/papel afetados.

**Sprint review:** tentativa explícita de leitura e mutação cruzada negada em API, banco e mídia.

## Sprint 5 — Meta OAuth e ciclo de conexão

**Objetivo:** permitir que um cliente conecte Instagram sem segredos técnicos.

### US-051 — Início e callback OAuth — 8 pts

**Epic:** EP-03  
**Depende de:** US-031, US-032, US-003  
**História:** Como owner/admin, quero autorizar a plataforma pelo login oficial da Meta.

**Critérios de aceite:**

- Início OAuth exige membership e papel permitido.
- `state` é assinado, curto, uso único e ligado a sessão/workspace.
- Callback rejeita state ausente, expirado, reutilizado ou de outro workspace.
- Erro/cancelamento retorna experiência recuperável.
- Código/token nunca aparece em log ou URL final do painel.

### US-052 — Seleção de conta e cofre de token — 8 pts

**Epic:** EP-03, EP-11  
**Depende de:** US-051, US-042  
**História:** Como cliente, quero selecionar minha conta profissional e armazenar a autorização com segurança.

**Critérios de aceite:**

- Contas elegíveis são listadas com identificadores não ambíguos.
- Conta já vinculada a outro workspace não é vinculada silenciosamente.
- Token é criptografado e resposta da API retorna apenas metadados/fingerprint.
- Troca de token preserva histórico e registra auditoria.
- Teste prova que papéis comuns não leem a tabela/cofre de credenciais.

### US-053 — Inscrição e roteamento de webhooks — 8 pts

**Epic:** EP-03  
**Depende de:** US-052, US-021  
**História:** Como plataforma, quero inscrever a conta e rotear cada evento para o tenant correto.

**Critérios de aceite:**

- Campos necessários são inscritos e resposta é verificada.
- Evento resolve `channelAccountId/workspaceId` somente por identificador confiável.
- Conta desconhecida é registrada como evento não roteado e não executa fluxo.
- Duas contas em workspaces distintos recebem eventos isolados.
- Verificação HMAC continua ocorrendo sobre corpo bruto.

### US-054 — Saúde, reconexão e desconexão — 5 pts

**Epic:** EP-03  
**Depende de:** US-052, US-053  
**História:** Como owner/admin, quero entender e corrigir o estado da conexão.

**Critérios de aceite:**

- Health check classifica estados definidos em FR-CHN-004.
- Reconexão atualiza credencial sem duplicar canal ou contatos.
- Desconexão bloqueia novos envios/execuções e invalida localmente a credencial.
- Ações geram auditoria e mensagem acionável.
- Falha da Meta não remove conexão automaticamente.

### US-055 — Tela de conexão guiada — 5 pts

**Epic:** EP-03  
**Depende de:** US-051, US-054  
**História:** Como usuário não técnico, quero conectar e diagnosticar Instagram por uma jornada simples.

**Critérios de aceite:**

- Tela mostra CTA, conta conectada, permissões, health e ação recomendada.
- Nenhum campo pede App Secret, access token ou Verify Token.
- Estados loading, cancelado, erro, expirado e sucesso são cobertos.
- Apenas owner/admin vê ações de conectar/desconectar.

### US-056 — Pacote de evidências App Review — 3 pts

**Epic:** EP-03, EP-12  
**Depende de:** US-053, US-055, US-005  
**História:** Como responsável pelo lançamento, quero material reproduzível para revisão da Meta.

**Critérios de aceite:**

- Permissões solicitadas correspondem estritamente aos fluxos demonstrados.
- Instruções do reviewer usam conta e dados de teste sem segredo no repositório.
- Vídeo/roteiro cobre OAuth, comentário, Private Reply, resposta e inbox quando aplicável.
- Política de privacidade e URLs exigidas estão disponíveis no ambiente submetido.
- Status da submissão e pendências ficam no registro externo versionado.

**Sprint review:** conectar duas contas de teste em workspaces diferentes e receber webhooks roteados corretamente.

## Sprint 6 — Domínio genérico e migração do sorteio

**Objetivo:** criar as entidades que substituem o modelo single-campaign sem ainda remover o legado.

### US-061 — Contatos e identidades de canal — 8 pts

**Epic:** EP-06  
**Depende de:** US-041, US-053  
**História:** Como plataforma, quero separar pessoa de identidade externa para reutilizar o contato em campanhas e canais.

**Critérios de aceite:**

- `contacts` e `contact_identities` seguem ownership e uniques da data spec.
- Evento de conta/IGSID existente resolve o mesmo contato no workspace.
- Mesmo IGSID em contas de canal distintas não é mesclado indevidamente.
- Migração cria contato/identidade para usuários legados sem perder referência.
- Perfil recebido atualiza snapshot sem sobrescrever dado manual mais confiável sem regra.

### US-062 — Campos personalizados e tags — 8 pts

**Epic:** EP-06  
**Depende de:** US-061, US-033  
**História:** Como builder, quero criar dados e tags reutilizáveis pelo CRM e pelos fluxos.

**Critérios de aceite:**

- Tipos definidos em FR-CRM-003 possuem validação server-side.
- Chave de campo é única por workspace e permanece estável após renomear label.
- Campo/tag arquivado preserva histórico e não aparece para nova configuração.
- Aplicar tag/campo registra origem manual ou execução.
- Papéis sem permissão não criam definições.

### US-063 — Fluxos, drafts e versões imutáveis — 8 pts

**Epic:** EP-04  
**Depende de:** US-042, US-043  
**História:** Como builder, quero editar um rascunho sem afetar a versão publicada.

**Critérios de aceite:**

- Fluxo novo possui draft e revision.
- Atualização usa optimistic concurrency e rejeita revisão obsoleta com payload recuperável.
- Publicação persiste snapshot/hash/autor e incrementa número.
- Update/delete de versão publicada é rejeitado.
- Edição após publicação altera somente draft.

### US-064 — Campanhas, triggers e inscrições — 8 pts

**Epic:** EP-08  
**Depende de:** US-061, US-063  
**História:** Como gestor, quero separar contatos de participações em campanhas recorrentes.

**Critérios de aceite:**

- Campanha possui ciclo de vida, vigência e política de reentrada.
- Trigger ativo aponta para versão publicada válida.
- Enrollment usa `entry_key` e impede duplicidade segundo a política.
- O mesmo contato pode participar de campanhas distintas.
- Pausar campanha bloqueia novas entradas sem apagar execuções/histórico.

### US-065 — Sorteio atual como template/fluxo — 8 pts

**Epic:** EP-04, EP-08  
**Depende de:** US-061, US-062, US-063, US-064  
**História:** Como produto, quero representar o fluxo atual no novo domínio para provar que o motor genérico cobre o caso existente.

**Critérios de aceite:**

- Mensagens e sequência atuais são convertidas em grafo V1.
- Campos de nome, telefone, cidade, bairro e presenteado têm mapeamento explícito.
- Campanha inicial e trigger preservam a operação configurada.
- Migração é repetível e reconciliada por contagem/amostra.
- O legado permanece disponível atrás de flag até o gate do motor.

### US-066 — Consentimento, opt-out e bloqueio — 5 pts

**Epic:** EP-06, EP-11  
**Depende de:** US-061, US-062, US-044  
**História:** Como operador, quero registrar origem/permissão e impedir contato quando houver opt-out ou bloqueio aplicável.

**Critérios de aceite:**

- Contato mantém estado de comunicação por canal, origem, finalidade, data e evidência opcional permitida.
- Opt-out ou bloqueio é aplicado no servidor antes da outbox, inclusive em campanha/retry.
- Reativação exige ação autorizada e fundamento/origem rastreável; evento inbound não reativa silenciosamente.
- Importação não sobrescreve um bloqueio mais restritivo sem confirmação explícita.
- Timeline e auditoria mostram mudança sem expor evidência sensível a papel indevido.

**Sprint review:** visualizar contatos migrados, campanha inicial e versão imutável do sorteio.

## Sprint 7 — Motor de fluxos I

**Objetivo:** executar início, mensagem e pergunta usando o grafo publicado.

### US-071 — Schemas de nós e validador estrutural — 8 pts

**Epic:** EP-04  
**Depende de:** US-063, US-062  
**História:** Como builder, quero saber se um grafo é executável antes de publicá-lo.

**Critérios de aceite:**

- Schemas discriminados existem para `start`, `message`, `question` e `end`.
- Validador detecta IDs duplicados, entry ausente, aresta inválida, nó inalcançável e saída ausente.
- Erros retornam código, mensagem e node/edge ID.
- Config desconhecida bloqueia publicação.
- Fixtures válidas e inválidas cobrem cada regra.

### US-072 — Lifecycle de execução e ledger — 8 pts

**Epic:** EP-04  
**Depende de:** US-064, US-071, US-021  
**História:** Como operação, quero uma execução durável e explicável para cada entrada no fluxo.

**Critérios de aceite:**

- Trigger cria execução fixada a `flow_version_id` e contato.
- Estados seguem a máquina definida na system spec.
- Cada transição incrementa sequência append-only.
- Idempotency key impede aplicar o mesmo evento/nó duas vezes.
- Execução de teste é marcada desde a criação.

### US-073 — Runtime de mensagem e end — 5 pts

**Epic:** EP-04  
**Depende de:** US-072, US-022  
**História:** Como participante, quero receber mensagens definidas no fluxo e chegar ao encerramento previsto.

**Critérios de aceite:**

- Nó message renderiza variáveis válidas e cria outbox.
- Variável ausente segue erro configurado e não envia template corrompido.
- Após confirmação lógica do passo, execução avança uma vez.
- Nó end conclui com motivo e timestamp.
- Retry de worker não duplica logical message.

### US-074 — Runtime de pergunta e input — 8 pts

**Epic:** EP-04  
**Depende de:** US-072, US-073, US-012  
**História:** Como participante, quero responder perguntas com validação e salvar meus dados no campo correto.

**Critérios de aceite:**

- Question envia prompt e muda execução para `waiting_input`.
- Próxima mensagem elegível é validada pelo tipo configurado.
- Resposta válida salva em escopo/field definido e avança.
- Resposta inválida mantém o nó e envia mensagem configurada uma vez por evento.
- Imagem/outro tipo inesperado não pula a pergunta.

### US-075 — Resolução tipada de variáveis — 5 pts

**Epic:** EP-04  
**Depende de:** US-062, US-072  
**História:** Como builder, quero usar dados de contato, campanha e execução com comportamento previsível.

**Critérios de aceite:**

- Scopes `system/contact/campaign/execution/event` são resolvidos conforme spec.
- Validador de publicação recusa referência inexistente.
- Valores são formatados por tipo/locale sem executar HTML/JS.
- Logs de renderização não expõem campo marcado sensível.

### US-076 — Harness de integração do motor — 5 pts

**Epic:** EP-04  
**Depende de:** US-071, US-072, US-073, US-074, US-075  
**História:** Como equipe, quero executar fluxos completos em teste sem chamar a Meta real.

**Critérios de aceite:**

- Adapter fake captura outbox e permite simular sucesso/falha.
- Teste inicia trigger, percorre mensagem/pergunta e conclui.
- Harness permite avançar fila/tempo determinístico.
- Estado final, ledger, fields e outbox são afirmados.

**Sprint review:** executar um fluxo simples a partir de evento fake e inspecionar todo o ledger.

## Sprint 8 — Motor de fluxos II

**Objetivo:** completar os blocos mínimos e deixar o runtime pronto para o builder da V1.

### US-081 — Choice e condition — 8 pts

**Epic:** EP-04  
**Depende de:** US-074, US-075  
**História:** Como builder, quero direcionar contatos por escolha e condição.

**Critérios de aceite:**

- Choice mapeia cada opção a uma porta/aresta estável.
- Input não reconhecido segue mensagem/caminho configurado.
- Condition suporta operadores mínimos e combinação any/all.
- Normalização de string é explícita e testada.
- Todo caminho escolhido aparece no ledger.

### US-082 — Actions de campos e tags — 5 pts

**Epic:** EP-04  
**Depende de:** US-062, US-072  
**História:** Como builder, quero alterar dados do contato durante a automação.

**Critérios de aceite:**

- Ações set/unset field e add/remove tag são idempotentes.
- Tipo inválido falha antes de mutar parcialmente.
- Origem da alteração aponta para execução/nó.
- Mudança e avanço ocorrem na mesma transação lógica.

### US-083 — Delay e wake durável — 8 pts

**Epic:** EP-04  
**Depende de:** US-021, US-072  
**História:** Como builder, quero esperar sem manter servidor ligado e retomar no horário correto.

**Critérios de aceite:**

- Delay relativo/absoluto cria job com dedupe key.
- Execução fica `waiting_time` e não consome compute durante espera.
- Scheduler vencido retoma exatamente uma vez.
- Timezone e horário de verão possuem testes.
- Elegibilidade do canal é reavaliada antes de gerar envio.

### US-084 — Subflow, cancel e proteção de ciclo — 8 pts

**Epic:** EP-04  
**Depende de:** US-071, US-072  
**História:** Como builder, quero reutilizar fluxos sem criar recursão destrutiva.

**Critérios de aceite:**

- Publicação detecta subfluxo ausente e recursão direta/indireta.
- Profundidade máxima é aplicada.
- Subfluxo recebe apenas variáveis explicitamente mapeadas.
- Cancelar impede futuros wakes/outbox ainda não enviados quando seguro.
- Ledger mostra relação parent/child ou chamada equivalente.

### US-085 — Handoff humano — 5 pts

**Epic:** EP-04, EP-07  
**Depende de:** US-072  
**História:** Como builder, quero interromper a automação e enviar o caso para atendimento.

**Critérios de aceite:**

- Nó muda execução para `human_handoff` e conversa para fila aberta.
- Novos inputs são registrados sem avançar automação automaticamente.
- Motivo/fila configurados ficam visíveis.
- Retomar/concluir exige comando autorizado e auditado.

### US-086 — Policy engine do Instagram — 8 pts

**Epic:** EP-03, EP-04  
**Depende de:** US-054, US-073, US-083  
**História:** Como plataforma, quero bloquear envios incompatíveis com a política do canal.

**Critérios de aceite:**

- Adapter retorna decisão `allowed`, `blocked`, `human_only` ou `requires_reauth` com motivo.
- Private Reply é limitada logicamente por comentário.
- Continuação automática fora da janela aplicável não é enviada.
- `HUMAN_AGENT` não é usado por automação.
- Decisão e regra/versionamento aparecem no diagnóstico sem prometer elegibilidade incorreta.

### US-087 — Nó de webhook externo protegido — 8 pts

**Epic:** EP-04, EP-11  
**Depende de:** US-071, US-072, US-075, US-021  
**História:** Como builder, quero chamar um endpoint HTTPS controlado e usar sua resposta sem expor a infraestrutura.

**Critérios de aceite:**

- Configuração aceita URL HTTPS, método permitido, headers/credencial referenciada, timeout e mapeamento tipado.
- Validação e execução bloqueiam loopback, link-local, redes privadas, DNS rebinding e redirects inseguros.
- Segredo é armazenado/referenciado sem retornar seu valor ao builder ou aos logs.
- Retry respeita idempotência configurada, limite e classificação de erro; resposta possui tamanho máximo.
- Saída sanitizada segue para portas de sucesso/falha e aparece no ledger sem corpo sensível integral.

**Sprint review:** reconstruir e executar o sorteio inteiro no motor genérico.  
**Checkpoint:** runtime liberado somente para workspaces internos por feature flag.

## Sprint 9 — Builder visual I

**Objetivo:** permitir edição segura do draft por usuários não técnicos.

### US-091 — Canvas e navegação — 8 pts

**Epic:** EP-05  
**Depende de:** US-063, US-071  
**História:** Como builder, quero organizar visualmente os blocos do meu fluxo.

**Critérios de aceite:**

- Canvas suporta criar, selecionar, mover e remover nós.
- Zoom/pan e centralização funcionam por mouse/trackpad e controles acessíveis.
- Posições são persistidas no draft.
- Remover nó com conexões exige confirmação e atualiza arestas consistentemente.
- Fluxo de 200 nós atende orçamento de interação definido.

### US-092 — Conexões e inspetor de propriedades — 8 pts

**Epic:** EP-05  
**Depende de:** US-091  
**História:** Como builder, quero conectar blocos e configurar cada um sem editar JSON.

**Critérios de aceite:**

- Portas válidas dependem do tipo do nó.
- Conexão incompatível é impedida com explicação.
- Inspetor renderiza formulário tipado para message/question/choice/condition/action/delay/end.
- Alteração inválida não corrompe draft persistido.
- Teclado permite alcançar e editar propriedades críticas.

### US-093 — Autosave e conflito de revisão — 5 pts

**Epic:** EP-05  
**Depende de:** US-063, US-091  
**História:** Como builder, quero salvar automaticamente sem sobrescrever edição concorrente.

**Critérios de aceite:**

- Mudanças são salvas com debounce e indicação de estado.
- API exige `draft_revision` esperado.
- Conflito apresenta opção de recarregar ou copiar alterações, sem last-write-wins silencioso.
- Sair com save pendente apresenta proteção apropriada.

### US-094 — Erros e warnings no canvas — 5 pts

**Epic:** EP-05  
**Depende de:** US-071, US-092  
**História:** Como builder, quero localizar rapidamente o que impede publicar.

**Critérios de aceite:**

- Validação pode ser executada sem publicar.
- Lista de erro foca o nó/aresta correspondente.
- Nós inválidos possuem indicador não dependente apenas de cor.
- Warnings e erros bloqueantes são visualmente distintos.

### US-095 — Navegador de variáveis — 5 pts

**Epic:** EP-05  
**Depende de:** US-075, US-092  
**História:** Como builder, quero inserir variáveis válidas sem memorizar sintaxe.

**Critérios de aceite:**

- Navegador agrupa scopes e mostra tipo/descrição.
- Inserção gera token sintaticamente válido.
- Campo arquivado/incompatível é sinalizado.
- Variável sensível recebe indicação de cuidado sem revelar valor real no editor.

**Sprint review:** construir visualmente fluxo com pergunta, condição e dois finais; demonstrar conflito de autosave.

## Sprint 10 — Builder visual II, publicação e templates

**Objetivo:** tornar o builder publicável, testável e reutilizável.

### US-101 — Publicação e histórico de versões — 8 pts

**Epic:** EP-05  
**Depende de:** US-093, US-094, US-063  
**História:** Como builder, quero publicar com segurança e consultar versões anteriores.

**Critérios de aceite:**

- Publicar exige validação bloqueante sem erro.
- Snapshot usa a revisão exata apresentada na confirmação.
- Histórico mostra número, autor, horário e resumo de mudança quando disponível.
- Execuções existentes continuam na versão anterior.
- Ações sem permissão são negadas server-side.

### US-102 — Rollback, duplicação e arquivamento — 5 pts

**Epic:** EP-05  
**Depende de:** US-101  
**História:** Como gestor, quero recuperar ou reutilizar fluxos sem alterar o histórico.

**Critérios de aceite:**

- Rollback copia versão antiga para novo draft/nova publicação, sem editar snapshot antigo.
- Duplicação cria IDs independentes e nenhuma execução compartilhada.
- Arquivar desativa novos triggers após confirmação.
- Execuções ativas recebem tratamento explicitamente escolhido/documentado.

### US-103 — Simulador determinístico — 8 pts

**Epic:** EP-05  
**Depende de:** US-076, US-081, US-082, US-083  
**História:** Como builder, quero percorrer caminhos do fluxo sem enviar mensagens reais.

**Critérios de aceite:**

- Simulação escolhe contato fictício e valores iniciais.
- Mensagens, perguntas, condições, fields/tags e delays são apresentados passo a passo.
- Nenhuma outbox real, contato de produção ou métrica de produção é criado.
- O usuário pode reiniciar e testar outro ramo.
- Resultado mostra caminho e erros com IDs de nó.

### US-104 — Teste real controlado — 5 pts

**Epic:** EP-05, EP-03  
**Depende de:** US-103, US-086, US-055  
**História:** Como gestor, quero testar com uma conta autorizada sem poluir relatórios.

**Critérios de aceite:**

- Apenas identidades explicitamente autorizadas podem receber teste.
- Execução e mensagens são marcadas `is_test`.
- Teste respeita políticas e janelas reais.
- Analytics de produção exclui por padrão.
- Interface mostra claramente ambiente/modo de teste.

### US-105 — Biblioteca inicial de templates — 8 pts

**Epic:** EP-05  
**Depende de:** US-101, US-103, US-065  
**História:** Como novo cliente, quero iniciar de um caso comum em vez de um canvas vazio.

**Critérios de aceite:**

- Existem templates versionados para comentário→Direct, sorteio, lead magnet, cupom e qualificação.
- Instalar cria cópia no workspace, sem vínculo mutável com o template oficial.
- Cada template passa validador e simulação automatizada.
- Preview informa dados coletados e gatilhos necessários.
- Templates não contêm contatos, IDs de posts ou links de negócio inventados.

**Sprint review:** instalar template, editar, simular, publicar v1, editar v2 e fazer rollback.

**Gate ao final:** `GATE-ALPHA`.

## Sprint 11 — CRM e dados do contato

**Objetivo:** permitir operação cotidiana e segmentação sem consultar banco.

### US-111 — Lista, busca e filtros de contatos — 8 pts

**Epic:** EP-06  
**Depende de:** US-061, US-062, US-042  
**História:** Como operador, quero localizar contatos por dados, origem e estado.

**Critérios de aceite:**

- Lista usa paginação por cursor ou estratégia equivalente estável.
- Busca cobre identidade, nome, telefone e e-mail conforme permissão.
- Filtros cobrem tag, campo, campanha, status e período.
- Query mantém isolamento e orçamento de performance.
- Estados vazio/erro/loading e limpeza de filtro são acessíveis.

### US-112 — Ficha e timeline do contato — 8 pts

**Epic:** EP-06  
**Depende de:** US-111, US-072  
**História:** Como operador, quero entender toda a relação com o contato em ordem cronológica.

**Critérios de aceite:**

- Ficha mostra identidades, dados, tags, campanhas e status.
- Timeline combina mensagens, execuções e alterações relevantes sem duplicar itens.
- Eventos possuem origem/ator e link para execução quando aplicável.
- Campos sensíveis respeitam papel e redaction.
- Timeline grande é paginada.

### US-113 — Gestão manual de campos e tags — 5 pts

**Epic:** EP-06  
**Depende de:** US-062, US-112, US-033  
**História:** Como usuário autorizado, quero corrigir e classificar contatos manualmente.

**Critérios de aceite:**

- Valores são validados pelo tipo.
- Alterações mostram ator/origem na timeline.
- Campo/tag arquivado não pode ser aplicado novamente.
- Papel sem permissão vê valor permitido, mas não edita.

### US-114 — Segmentos salvos — 5 pts

**Epic:** EP-06  
**Depende de:** US-111  
**História:** Como gestor, quero salvar filtros para reutilizar públicos operacionais.

**Critérios de aceite:**

- Segmento salva expressão validada e owner/workspace.
- Contagem é dinâmica e informa horário de cálculo.
- Campo/tag removido marca segmento como degradado, não produz resultado silenciosamente incorreto.
- Duplicar e arquivar funcionam conforme papel.

### US-115 — Importação CSV segura — 8 pts

**Epic:** EP-06, EP-11  
**Depende de:** US-061, US-062, US-021  
**História:** Como gestor, quero importar contatos com prévia e relatório, sem criar duplicidade inesperada.

**Critérios de aceite:**

- Upload valida formato, tamanho e encoding.
- Usuário mapeia colunas e escolhe regra de dedupe entre opções suportadas.
- Preview mostra válidos, inválidos, novos e atualizações antes de confirmar.
- Execução assíncrona é idempotente e gera relatório.
- CSV não pode injetar fórmula perigosa em exportações futuras.

### US-116 — Exportação assíncrona — 5 pts

**Epic:** EP-06, EP-11  
**Depende de:** US-111, US-021, US-033  
**História:** Como owner/admin, quero exportar um segmento de forma auditada.

**Critérios de aceite:**

- Exportação respeita filtros e autorização no momento da geração/download.
- Job não bloqueia request e mostra progresso/resultado.
- Arquivo é privado, sanitiza células e expira.
- Auditoria registra solicitante, escopo e resultado.
- Nenhuma linha de outro workspace aparece no teste de isolamento.

**Sprint review:** importar amostra sintética, filtrar, abrir timeline e exportar segmento.

---

## Sprint 12 — Inbox humano

**Objetivo:** permitir que a equipe assuma conversas sem perder contexto, controle ou continuidade da automação.

### US-121 — Lista de conversas e estados — 8 pts

**Epic:** EP-07  
**Depende de:** US-061, US-072, US-111  
**História:** Como atendente, quero encontrar e priorizar conversas que exigem ação humana.

**Critérios de aceite:**

- Lista mostra contato, canal, última mensagem, responsável, estado e indicador de não lida.
- Filtros cobrem `open`, `pending`, `closed`, sem responsável, responsável, tag e período.
- Ordenação por atividade é estável e atualiza sem duplicar conversas.
- Paginação e busca preservam o isolamento do workspace.
- Contagem de não lidas é reconciliada com os eventos persistidos.

### US-122 — Transcript e status de entrega — 8 pts

**Epic:** EP-07  
**Depende de:** US-121, US-022, US-024  
**História:** Como atendente, quero ler a conversa completa e saber o que foi efetivamente entregue.

**Critérios de aceite:**

- Transcript diferencia mensagens recebidas, automáticas, humanas e eventos de sistema.
- Cada mensagem exibe horário, origem e estado conhecido de envio/entrega/falha.
- Mídias privadas usam URL assinada curta e respeitam autorização no download.
- Falhas mostram causa segura e correlação operacional, sem segredo ou PII desnecessária.
- Histórico longo é paginado sem alterar a ordem conversacional.

### US-123 — Atribuição, estado e notas internas — 5 pts

**Epic:** EP-07  
**Depende de:** US-121, US-033, US-044  
**História:** Como gestor, quero distribuir conversas e registrar contexto interno.

**Critérios de aceite:**

- Usuário autorizado atribui, transfere, remove responsável e altera estado.
- Nota interna nunca é enviada ao canal nem exposta ao contato.
- Toda mudança registra ator, valor anterior, valor novo e horário na auditoria.
- Operação concorrente detecta revisão obsoleta e solicita atualização.
- Membro removido não permanece elegível para novas atribuições.

### US-124 — Resposta humana com policy check — 8 pts

**Epic:** EP-07, EP-04  
**Depende de:** US-122, US-086, US-033  
**História:** Como atendente, quero responder pelo inbox dentro das regras do canal.

**Critérios de aceite:**

- Composer aceita apenas os tipos de conteúdo suportados pela conexão/canal.
- Antes do envio, o policy engine informa permissão, bloqueio ou restrição aplicável.
- Clique repetido, retry de rede ou refresh não cria envio duplicado.
- Mensagem passa pela mesma outbox, rastreabilidade e reconciliação da automação.
- Falha recuperável oferece retry explícito; falha de política não promete envio.

### US-125 — Pausar e retomar automação — 5 pts

**Epic:** EP-07, EP-04  
**Depende de:** US-085, US-123, US-124  
**História:** Como atendente, quero controlar se a automação pode continuar enquanto converso.

**Critérios de aceite:**

- Assumir uma conversa pausa execuções configuradas para handoff.
- Estado mostra claramente por que, quando e por quem a automação foi pausada.
- Retomada exige escolha entre continuar do ponto seguro, encerrar ou iniciar fluxo permitido.
- Evento recebido durante a pausa fica registrado e não avança o fluxo indevidamente.
- Operação é auditada e idempotente.

### US-126 — Respostas rápidas compartilhadas — 5 pts

**Epic:** EP-07  
**Depende de:** US-124, US-033  
**História:** Como atendente, quero reutilizar textos aprovados sem perder a edição humana.

**Critérios de aceite:**

- Admin cria, edita, busca, ordena e arquiva respostas do workspace.
- Atendente insere a resposta no composer e pode revisá-la antes do envio.
- Variável inválida é destacada e bloqueia o envio, sem substituição silenciosa.
- Atalho ou nome duplicado é tratado por regra documentada.
- Uso respeita as mesmas políticas de canal da resposta manual.

**Sprint review:** assumir uma conversa disparada por fluxo, responder, adicionar nota, transferir e retomar ou encerrar a automação.

---

## Sprint 13 — Triggers, campanhas e beta controlado

**Objetivo:** tornar os principais pontos de entrada configuráveis e validar o produto com operações reais controladas.

### US-131 — Trigger de comentário por palavra-chave — 8 pts

**Epic:** EP-08  
**Depende de:** US-053, US-064, US-072  
**História:** Como gestor, quero iniciar um fluxo quando um comentário elegível corresponder à regra configurada.

**Critérios de aceite:**

- Regra suporta correspondência exata ou contém, normalização e lista de palavras permitidas.
- Escopo de mídia é explícito: selecionadas ou futura regra suportada pelo canal.
- O mesmo evento não cria duas inscrições nem duas execuções.
- Evento fora do escopo, comentário próprio ou payload incompleto é ignorado com motivo observável.
- Preview explica quais exemplos correspondem antes da publicação.

### US-132 — Trigger de DM e resposta padrão — 8 pts

**Epic:** EP-08  
**Depende de:** US-053, US-064, US-072, US-086  
**História:** Como gestor, quero rotear mensagens recebidas para o fluxo correto e ter um fallback controlado.

**Critérios de aceite:**

- Regras publicadas têm prioridade determinística e conflitos são sinalizados.
- Palavra-chave, catch-all e regra inativa são diferenciados.
- Contato já executando segue a política de reentrada configurada.
- Sem correspondência, a resposta padrão publicada é usada ou a conversa segue para inbox.
- Decisão fica registrada com regra, versão e motivo.

### US-133 — Postback e eventos adicionais suportados — 5 pts

**Epic:** EP-08, EP-05  
**Depende de:** US-081, US-131, US-132  
**História:** Como criador, quero usar respostas interativas e demais eventos oficialmente habilitados sem acoplar o motor à Meta.

**Critérios de aceite:**

- Postback resolve a porta correta do nó `choice` de forma idempotente.
- Adapter converte cada evento habilitado para o envelope canônico.
- Evento não habilitado ou sem permissão é classificado e não quebra o consumidor.
- Matriz de capacidades mostra o que está disponível por conexão.
- Fixture contratual cobre cada tipo efetivamente aceito.

### US-134 — Lifecycle e reentrada de campanhas — 8 pts

**Epic:** EP-08  
**Depende de:** US-064, US-101, US-131, US-132  
**História:** Como gestor, quero ativar uma campanha com versão fixa e política clara de participação.

**Critérios de aceite:**

- Campanha transita por draft, scheduled/active, paused, completed e archived conforme regras válidas.
- Ativação fixa a versão publicada do fluxo e a versão das regras.
- Reentrada suporta nunca, depois de intervalo ou por novo evento elegível.
- Pausa impede novas inscrições sem apagar execuções existentes.
- Alteração incompatível exige nova versão ou nova campanha.

### US-135 — Detalhe explicável da execução — 8 pts

**Epic:** EP-04, EP-09  
**Depende de:** US-072, US-086, US-134  
**História:** Como suporte, quero entender por que uma execução avançou, esperou, falhou ou foi bloqueada.

**Critérios de aceite:**

- Tela mostra fluxo/versão, campanha, trigger, nó atual e ledger cronológico.
- Cada transição informa evento, regra/porta escolhida e resultado sanitizado.
- Espera mostra condição e próximo horário; falha mostra retry/dead-letter quando aplicável.
- Suporte W2 pode localizar por ID de correlação sem obter acesso irrestrito ao conteúdo.
- Ação de retry/replay exige permissão e registra auditoria.

### US-136 — Programa beta e onboarding de pilotos — 5 pts

**Epic:** EP-09, EP-12  
**Depende de:** US-105, US-115, US-125, US-135, GATE-ALPHA  
**História:** Como product owner, quero ativar poucos workspaces piloto e colher evidência antes de ampliar o uso.

**Critérios de aceite:**

- Critérios de entrada, dados permitidos, owner operacional e canal de suporte são documentados.
- Feature flag libera beta por workspace e permite revogação imediata.
- Checklist cobre conexão, template, teste controlado, publicação e caminho de suporte.
- Feedback e incidente são classificados, priorizados e ligados a versão/sprint.
- Saída do beta depende de `GATE-BETA`, sem promover automaticamente produção geral.

**Sprint review:** configurar dois triggers, ativar campanha versionada, explicar uma execução e concluir onboarding de um workspace piloto sintético.

**Gate ao final:** `GATE-BETA`.

---

## Sprint 14 — Analytics, saúde e operação

**Objetivo:** medir resultado e detectar degradação antes que ela se torne perda silenciosa de conversas.

### US-141 — Modelo de eventos analíticos e agregações — 8 pts

**Epic:** EP-09  
**Depende de:** US-072, US-134  
**História:** Como product owner, quero métricas derivadas de eventos confiáveis e semanticamente versionados.

**Critérios de aceite:**

- Dicionário define cada evento, dimensão, métrica, versão e regra de dedupe.
- Emissão analítica não bloqueia o processamento conversacional.
- Reprocessamento gera o mesmo agregado sem duplicação.
- Dimensões carregam `workspace_id` e não expõem conteúdo sensível por padrão.
- Job de reconciliação detecta divergência entre ledger e agregado.

### US-142 — Dashboard de funil por fluxo e campanha — 8 pts

**Epic:** EP-09  
**Depende de:** US-141, US-114  
**História:** Como gestor, quero acompanhar entrada, avanço, conclusão e abandono por período.

**Critérios de aceite:**

- Dashboard filtra por período, campanha, fluxo e versão.
- Mostra inscrições, execuções iniciadas, concluídas, falhas e conversões definidas.
- Métrica apresenta definição, timezone, atualização e eventual atraso.
- Comparação não mistura versões de forma silenciosa.
- Segmento pequeno aplica proteção contra exposição indevida quando necessário.

### US-143 — Painel operacional de conexões e filas — 8 pts

**Epic:** EP-09  
**Depende de:** US-023, US-054, US-135  
**História:** Como operador W2, quero localizar rapidamente conexões, filas e execuções degradadas.

**Critérios de aceite:**

- Painel mostra saúde de conexão, lag, retries, dead letters e taxa de falha.
- Filtros por workspace não concedem acesso ao conteúdo sem justificativa e permissão.
- Cada alerta liga para runbook e entidade técnica correlata.
- Estado é derivado de métricas e checks, não de badge manual.
- Ações mutáveis críticas exigem confirmação, motivo e auditoria.

### US-144 — Medição de uso e custo operacional — 5 pts

**Epic:** EP-09, EP-10  
**Depende de:** US-021, US-022, US-024, US-141  
**História:** Como responsável pelo negócio, quero entender consumo por workspace para preservar a economia do low ticket.

**Critérios de aceite:**

- Medidores versionados cobrem contatos ativos, eventos, mensagens, armazenamento e jobs relevantes.
- Cada unidade tem fonte, janela, dedupe e política de correção documentadas.
- Reprocessamento técnico não cobra novamente a mesma unidade lógica.
- Painel interno compara uso com custo estimado e destaca outliers.
- Medição não promete “ilimitado” físico; suporta política comercial de uso justo.

### US-145 — Alertas e runbooks operacionais — 5 pts

**Epic:** EP-09  
**Depende de:** US-003, US-143, US-144  
**História:** Como plantonista, quero alertas acionáveis com diagnóstico inicial e procedimento seguro.

**Critérios de aceite:**

- Alertas cobrem backlog/lag, dead-letter, falha de envio, token inválido, webhook degradado e custo anômalo.
- Cada alerta define severidade, limiar, janela, owner e runbook.
- Deduplicação evita tempestade; resolução e recorrência ficam rastreáveis.
- Runbook separa diagnóstico, mitigação, rollback e escalonamento.
- Exercício simulado comprova entrega e fechamento de ao menos um alerta crítico.

**Sprint review:** acompanhar um fluxo no dashboard, induzir falha em ambiente de teste e navegar do alerta à execução e ao runbook.

---

## Sprint 15 — Billing, entitlement e prontidão comercial

**Objetivo:** permitir aquisição e gestão de assinatura sem acoplar o núcleo a um único provedor de cobrança.

### US-151 — Adapter de billing e checkout — 8 pts

**Epic:** EP-10  
**Depende de:** US-032, US-033, DEC-002  
**História:** Como owner, quero contratar um plano por checkout seguro e retornar ao workspace correto.

**Critérios de aceite:**

- Provedor é acessado por adapter com customer, price, checkout e portal mapeados internamente.
- Owner inicia checkout para o próprio workspace; demais papéis não podem contratar.
- Redirect de retorno é allowlisted e não define a assinatura como ativa sozinho.
- Idempotency key evita múltiplas sessões por ação repetida quando suportado.
- Ambiente de teste usa catálogo e credenciais separados de produção.

### US-152 — Ledger de assinatura por webhook — 8 pts

**Epic:** EP-10  
**Depende de:** US-151, US-021, US-044  
**História:** Como plataforma, quero refletir o estado de cobrança a partir de eventos autenticados e repetíveis.

**Critérios de aceite:**

- Assinatura do webhook é validada antes do processamento.
- Evento bruto mínimo e ID externo são persistidos com retenção definida.
- Eventos duplicados ou fora de ordem convergem para o estado correto.
- Mudança registra plano, status, período e origem no ledger/auditoria.
- Falha entra em retry/dead-letter sem liberar benefício indevido.

### US-153 — Entitlements, trial e grace period — 8 pts

**Epic:** EP-10  
**Depende de:** US-004, US-144, US-152, DEC-003, DEC-004  
**História:** Como plataforma, quero aplicar acesso e limites de maneira consistente com o contrato comercial.

**Critérios de aceite:**

- Entitlement é calculado no servidor por plano, estado, trial, grace e override auditado.
- UI explica bloqueio e caminho de regularização sem apagar dados ou fluxos.
- Cancelamento mantém acesso pelo período contratado quando aplicável.
- Limite atingido tem comportamento explícito: avisar, degradar ou bloquear conforme política aprovada.
- Cache de entitlement possui invalidação e nunca é a única fonte de verdade.

### US-154 — Onboarding guiado, ajuda e status — 8 pts

**Epic:** EP-12  
**Depende de:** US-055, US-105, US-136  
**História:** Como novo cliente, quero chegar ao primeiro fluxo publicado com instruções claras.

**Critérios de aceite:**

- Checklist cobre workspace, conexão, template/draft, teste e publicação.
- Progresso deriva do estado real, pode ser retomado e não se completa por clique vazio.
- Ajuda contextual liga para documentação versionada e política aplicável.
- Estado de incidente/plataforma é acessível sem depender do login quando definido.
- Usuário pode dispensar orientação não obrigatória e reabri-la depois.

### US-155 — E-mails transacionais essenciais — 5 pts

**Epic:** EP-10, EP-12  
**Depende de:** US-034, US-054, US-152, DEC-005  
**História:** Como usuário, quero receber comunicações essenciais de acesso, conexão e cobrança.

**Critérios de aceite:**

- Templates cobrem convite, conexão expirada, falha de cobrança e alteração relevante de assinatura.
- Cada envio é idempotente por evento/recipient/template/version.
- Links usam origem confiável e expiração quando aplicável.
- Preferência comercial não desativa mensagem transacional necessária.
- Bounce/falha fica observável e conteúdo evita expor dados sensíveis.

**Sprint review:** contratar em sandbox, processar webhooks repetidos/fora de ordem, alterar entitlement e concluir onboarding do primeiro fluxo.

---

## Sprint 16 — Governança, resiliência e GA

**Objetivo:** comprovar proteção de dados, recuperação operacional e liberação progressiva para produção geral.

### US-161 — Retenção e descarte automatizado — 8 pts

**Epic:** EP-11  
**Depende de:** US-024, US-116, DEC-006  
**História:** Como controlador da operação, quero aplicar os períodos aprovados de retenção e descarte.

**Critérios de aceite:**

- Matriz aprovada cobre mensagens, mídia, eventos, auditoria, exportações e backups.
- Job seleciona por workspace, categoria e prazo, com dry-run e contagem antes da execução.
- Exclusão ou anonimização é idempotente, observável e gera evidência sem reter o dado apagado.
- Legal hold ou exceção aprovada interrompe descarte somente no escopo necessário.
- Teste prova remoção no banco, storage, índices derivados e links temporários aplicáveis.

### US-162 — Exportação, exclusão e anonimização de titular — 8 pts

**Epic:** EP-11  
**Depende de:** US-061, US-112, US-116, US-161  
**História:** Como operador autorizado, quero atender solicitações de titular com verificação e rastreabilidade.

**Critérios de aceite:**

- Solicitação registra identidade verificada, escopo, fundamento, prazo e responsável.
- Preview informa entidades afetadas e conflitos de retenção/obrigação.
- Exportação é privada, estruturada, expira e exige reautorização no download.
- Exclusão/anonimização preserva apenas o mínimo obrigatório e rompe identificadores derivados.
- Aprovação adicional é exigida para ação irreversível e toda etapa é auditada.

### US-163 — Hardening e revisão de segurança — 8 pts

**Epic:** EP-11  
**Depende de:** US-045, US-051, US-086, US-124, US-151  
**História:** Como responsável técnico, quero eliminar falhas críticas antes do GA.

**Critérios de aceite:**

- Revisão cobre autenticação, autorização, RLS, OAuth, webhooks, uploads, SSRF, XSS, CSRF e supply chain.
- SAST, secret scan e dependency scan rodam no CI com política de severidade.
- Teste de tenant isolation e abuso de endpoints críticos é repetido em ambiente semelhante à produção.
- Nenhum achado crítico/alto aberto é aceito sem risco formal, owner e prazo aprovado.
- Rotação de segredo comprometido é exercitada e documentada.

### US-164 — Backup, restore, carga e recuperação — 8 pts

**Epic:** EP-09, EP-11  
**Depende de:** US-021, US-045, US-083, US-145  
**História:** Como operação, quero comprovar que a plataforma recupera dados e mantém o fluxo sob carga prevista.

**Critérios de aceite:**

- Restore é executado em ambiente isolado e validado por checks de integridade/tenant.
- RPO/RTO propostos são medidos e aprovados ou ajustados antes do GA.
- Teste de carga cobre pico de webhook, fila, runtime, outbox e inbox com dataset sintético.
- Degradação aplica backpressure sem perder eventos ou cruzar workspaces.
- Runbook de desastre define decisão, comunicação, fail-safe e retorno.

### US-165 — App Review e modo live comprovados — 5 pts

**Epic:** EP-02, EP-11  
**Depende de:** US-005, US-056, US-136  
**História:** Como product owner, quero comprovar que as permissões necessárias estão aprovadas para os cenários que serão vendidos.

**Critérios de aceite:**

- Inventário final liga feature comercial a permissão, endpoint e evidência aprovada.
- Credenciais, screencast e instruções de review usam dados sintéticos e escopo mínimo.
- Modo live é testado com conta elegível sem depender de papel de desenvolvedor.
- Feature sem aprovação permanece desabilitada e não aparece como disponível.
- Renovação/revisão futura possui owner e lembrete operacional.

### US-166 — Rollout GA, rollback e suporte — 8 pts

**Epic:** EP-12  
**Depende de:** US-145, US-153, US-154, US-155, US-161, US-162, US-163, US-164, US-165, GATE-BETA  
**História:** Como product owner, quero liberar o produto gradualmente com critérios objetivos de interrupção.

**Critérios de aceite:**

- `GATE-GA` possui todas as evidências, aprovações e exceções registradas.
- Rollout ocorre por coortes/flags com métricas de saúde e negócio antes de ampliar.
- Critérios de abortar incluem perda/duplicação, violação de tenant, falha de envio e SLO crítico.
- Rollback de app/schema compatível é ensaiado e não exige apagar dados do cliente.
- Suporte possui rota de triagem, severidades, comunicação e responsáveis da primeira semana.

**Sprint review:** executar pedido de titular sintético, restaurar backup, revisar evidências de segurança/App Review e simular rollout com rollback.

**Gate ao final:** `GATE-GA`.

---

## Resumo de capacidade e marcos

| Fase | Sprints | Escopo dominante | Marco |
|---|---:|---|---|
| Baseline confiável | 0–2 | engenharia, ordering, fila, outbox e mídia | `GATE-BASELINE` |
| Fundação SaaS | 3–6 | auth, tenant, Meta, domínio e migração | — |
| Produto automatizador | 7–10 | runtime, policy engine e builder | `GATE-ALPHA` |
| Operação do cliente | 11–13 | CRM, inbox, triggers, campanhas e pilotos | `GATE-BETA` |
| Comercialização e escala | 14–16 | analytics, billing, governança e GA | `GATE-GA` |

Os pontos são estimativas relativas para planejamento, não promessa de prazo. A capacidade real deve ser calibrada após os dois primeiros sprints. Se a equipe não concluir uma história, ela volta inteira para refinamento; não se considera pronta uma fração sem critérios verificáveis.

## Caminho crítico

```mermaid
flowchart LR
    A["S0-S2: baseline confiável"] --> B["S3-S4: identidade e tenant"]
    B --> C["S5: conexão Meta"]
    B --> D["S6: domínio genérico"]
    C --> E["S7-S8: runtime"]
    D --> E
    E --> F["S9-S10: builder e alpha"]
    F --> G["S11-S13: operação e beta"]
    G --> H["S14-S15: escala e comercial"]
    H --> I["S16: governança e GA"]
```

## Trabalho paralelizável

- Evidências e preparação de App Review começam no Sprint 0 e seguem em paralelo até o Sprint 16.
- UX research, design system e protótipos podem antecipar em um sprint, mas implementação depende dos contratos correspondentes.
- Documentação e fixtures de teste acompanham cada história dentro do mesmo sprint; não formam uma etapa posterior.
- Pricing, uso justo, retenção e fornecedores devem ser decididos nas datas-limite de `DEC-*`, sem bloquear trabalho independente anterior.
- Analytics pode instrumentar eventos desde o runtime; os dashboards consolidados permanecem no Sprint 14.

## Regra de corte de escopo

Se capacidade ou dependência externa ameaçar o marco, cortar primeiro variedade de templates, tipos adicionais de trigger, refinamentos cosméticos e comparações analíticas. Não cortar isolamento multi-tenant, idempotência, policy engine, observabilidade mínima, recuperação, autorização ou evidência de entrega.
