# 01 — Product specification

## 1. Visão

O W2 Chat será uma plataforma brasileira de automações conversacionais determinísticas para pequenos negócios, criadores e operações de marketing. O cliente conecta seus canais, configura gatilhos e constrói jornadas por blocos, sem IA generativa e sem cobrança punitiva baseada apenas no número de contatos.

### Proposta de valor da V1

> Conecte seu Instagram, transforme comentários e mensagens em contatos e vendas e personalize cada etapa da conversa, com automações previsíveis e sem IA.

## 2. Problema

Pequenos negócios precisam automatizar captação, qualificação e entrega de ofertas no Instagram, mas enfrentam uma combinação de:

- produtos internacionais complexos ou caros conforme a base cresce;
- dependência de configurações técnicas da Meta;
- fluxos difíceis de diagnosticar;
- limites comerciais que tornam campanhas bem-sucedidas mais caras;
- automações opacas ou imprevisíveis quando dependem de IA;
- pouca adaptação à operação e linguagem brasileiras.

## 3. Usuários-alvo

### Persona P1 — Proprietário operador

- administra o próprio Instagram;
- não é desenvolvedor;
- precisa colocar uma campanha no ar rapidamente;
- valoriza templates, simplicidade e preço previsível;
- acompanha leads e eventualmente responde manualmente.

### Persona P2 — Operador de atendimento

- trabalha diariamente na inbox;
- precisa localizar contatos, entender contexto e assumir conversas;
- não deve editar cobrança ou credenciais críticas;
- precisa de histórico e ações claras.

### Persona P3 — Gestor de marketing

- cria campanhas e fluxos;
- acompanha conversão e abandono;
- duplica automações bem-sucedidas;
- precisa publicar mudanças com segurança e voltar versões.

### Persona P4 — Administrador W2

- acompanha workspaces, integrações e filas;
- investiga falhas sem acessar dados além do necessário;
- suspende abusos, auxilia reconexões e acompanha custos;
- todas as ações sensíveis devem ser auditadas.

## 4. Jobs to be done

- Quando uma publicação gerar interesse, quero transformar comentários em conversas privadas sem responder manualmente um por um.
- Quando uma pessoa entrar no Direct, quero coletar dados e direcioná-la por regras previsíveis.
- Quando um fluxo falhar, quero entender onde, por quê e como recuperar.
- Quando uma conversa exigir julgamento, quero pausá-la e atender pessoalmente.
- Quando eu repetir uma campanha, quero reutilizar o fluxo e permitir novas inscrições.
- Quando minha base crescer, quero continuar usando o produto sem uma penalidade artificial por contato armazenado.

## 5. Princípios do produto

1. **Determinístico por padrão:** a mesma entrada e estado produzem a mesma decisão.
2. **Seguro para publicar:** rascunho, validação, versão imutável e rollback.
3. **Operável sem banco:** falhas, retries e integrações aparecem na interface.
4. **Simples primeiro:** o caminho comum exige poucos passos; opções avançadas ficam progressivas.
5. **Sem segredos técnicos do cliente:** a conexão de canal usa OAuth sempre que o canal permitir.
6. **Sem perda silenciosa:** eventos ignorados precisam ter motivo consultável.
7. **Tenant-first:** todo dado comercial possui workspace proprietário.
8. **Política como código:** janelas e restrições do canal são aplicadas pelo sistema.
9. **Ilimitado com sustentabilidade:** uso é medido para custo e abuso, não para surpreender o cliente.
10. **Privacidade por desenho:** coleta mínima, retenção definida e direitos operáveis.

## 6. Resultados-alvo da V1

Os números abaixo são metas propostas e precisam ser ratificados após os pilotos:

- um novo cliente conecta o Instagram e publica um template em até 15 minutos;
- um operador consegue localizar a causa de uma execução com erro sem acesso ao Supabase;
- nenhum evento aceito é perdido silenciosamente;
- toda mensagem enviada é rastreável até workspace, contato, execução e bloco;
- a plataforma suporta pelo menos dois workspaces simultâneos com isolamento comprovado antes do Alpha;
- clientes piloto concluem os principais casos de uso sem intervenção de desenvolvimento antes da V1 pública.

## 7. Escopo funcional da V1

### 7.1 Identidade, workspaces e acesso

#### FR-IAM-001 — Cadastro e autenticação

O sistema deve permitir criar conta, autenticar, encerrar sessão e recuperar acesso usando um mecanismo de autenticação suportado e seguro.

#### FR-IAM-002 — Workspace inicial

O primeiro acesso deve criar ou conduzir à criação de um workspace com nome e configurações básicas.

#### FR-IAM-003 — Memberships

Um usuário pode pertencer a um ou mais workspaces por meio de memberships.

#### FR-IAM-004 — Papéis

A V1 deve suportar `owner`, `admin`, `builder`, `operator` e `viewer`.

#### FR-IAM-005 — Convites

Owners e admins devem poder convidar, reenviar convite, alterar papel e remover membros dentro de suas permissões.

#### FR-IAM-006 — Troca de workspace

Usuários com múltiplos workspaces devem conseguir alternar o contexto ativo sem misturar dados.

#### FR-IAM-007 — Auditoria de acesso

Login, convite, alteração de papel, remoção e ações administrativas sensíveis devem gerar auditoria.

#### FR-IAM-008 — Administração da plataforma

Administradores W2 devem possuir console separado e auditado, sem serem implicitamente membros dos workspaces.

### 7.2 Conexão com Instagram

#### FR-CHN-001 — Conectar via OAuth

O cliente deve conectar uma conta profissional do Instagram sem fornecer App Secret ou Verify Token.

#### FR-CHN-002 — Seleção e vínculo da conta

Após autorização, a plataforma deve identificar as contas profissionais elegíveis e vincular a selecionada ao workspace.

#### FR-CHN-003 — Inscrição de webhooks

A plataforma deve inscrever automaticamente os campos necessários e verificar o resultado.

#### FR-CHN-004 — Saúde da conexão

O painel deve informar estado `connected`, `attention_required`, `expired`, `revoked`, `disconnected` ou `error` com ação recomendada.

#### FR-CHN-005 — Reconexão

O usuário autorizado deve conseguir renovar a autorização sem recriar contatos, campanhas ou fluxos.

#### FR-CHN-006 — Desconexão

O usuário autorizado deve conseguir desconectar o canal, interrompendo envios e novas execuções associadas.

#### FR-CHN-007 — Roteamento por conta

Cada webhook deve ser associado ao workspace correto por identificadores confiáveis do canal, nunca por entrada fornecida pelo cliente.

#### FR-CHN-008 — Restrições do canal

O produto deve impedir ou bloquear para revisão ações incompatíveis com a janela e a finalidade permitidas pela Meta.

#### FR-CHN-009 — Histórico da conexão

Conexões, desconexões, renovações, falhas e mudanças de permissão devem ser auditáveis.

### 7.3 Fluxos e publicação

#### FR-FLOW-001 — Criar fluxo

Builders, admins e owners devem criar um fluxo vazio ou a partir de template.

#### FR-FLOW-002 — Editar rascunho

Um fluxo deve possuir um rascunho editável independente da versão publicada.

#### FR-FLOW-003 — Bloco de mensagem

O builder deve permitir enviar texto com variáveis suportadas.

#### FR-FLOW-004 — Bloco de pergunta

O builder deve capturar resposta como texto, telefone, e-mail, número, data ou opção.

#### FR-FLOW-005 — Bloco de escolha

O builder deve permitir opções suportadas pelo canal e caminhos distintos por escolha.

#### FR-FLOW-006 — Bloco de condição

O builder deve criar ramificações por campo, tag, estado do contato, origem ou resultado anterior.

#### FR-FLOW-007 — Bloco de ação

O builder deve definir/remover campo, adicionar/remover tag, iniciar fluxo, pausar automação ou encerrar execução.

#### FR-FLOW-008 — Bloco de espera

O builder deve pausar a execução por duração ou até data, respeitando elegibilidade do canal ao retomar.

#### FR-FLOW-009 — Bloco de webhook

O builder deve chamar endpoint HTTPS configurado, com timeout, autenticação suportada, mapeamento de entrada/saída e política de retry.

#### FR-FLOW-010 — Handoff humano

O builder deve pausar a automação e encaminhar a conversa para a inbox.

#### FR-FLOW-011 — Subfluxo

O builder deve iniciar outro fluxo com proteção contra recursão infinita.

#### FR-FLOW-012 — Variáveis

O editor deve listar variáveis válidas por escopo e sinalizar referências inexistentes.

#### FR-FLOW-013 — Validação estrutural

Antes da publicação, o sistema deve detectar início ausente, arestas inválidas, nós inalcançáveis, saída obrigatória ausente e ciclos não permitidos.

#### FR-FLOW-014 — Preview e simulação

O usuário deve simular o fluxo com contato fictício sem enviar mensagens reais.

#### FR-FLOW-015 — Teste real controlado

O usuário deve poder iniciar um teste identificado em uma conta autorizada, sem contaminar métricas de produção.

#### FR-FLOW-016 — Publicação versionada

Publicar deve criar versão imutável e atômica do grafo validado.

#### FR-FLOW-017 — Execução fixada à versão

Execuções iniciadas devem continuar na versão original, salvo migração explícita futura.

#### FR-FLOW-018 — Rollback

O usuário deve poder republicar uma versão anterior como nova versão atual.

#### FR-FLOW-019 — Duplicação

O usuário deve duplicar fluxos e templates sem compartilhar estado de execução.

#### FR-FLOW-020 — Arquivamento

Fluxos não utilizados podem ser arquivados sem apagar histórico.

### 7.4 Gatilhos, campanhas e execução

#### FR-AUT-001 — Comentário com palavra-chave

Um fluxo pode iniciar por palavra ou frase em comentário, com modos de comparação configuráveis.

#### FR-AUT-002 — Escopo de publicação

O gatilho de comentário deve aceitar publicação específica, conjunto selecionado ou qualquer publicação elegível.

#### FR-AUT-003 — Palavra-chave no Direct

Um fluxo pode iniciar quando uma mensagem recebida satisfizer regra de palavra-chave.

#### FR-AUT-004 — Resposta padrão

Um workspace pode definir resposta padrão controlada para mensagens elegíveis sem outro gatilho.

#### FR-AUT-005 — Eventos suportados adicionais

A arquitetura deve permitir story mention/reply, postback e webhook externo sem alterar o motor central.

#### FR-AUT-006 — Campanhas

O usuário deve agrupar gatilhos, fluxos, período e métricas em campanhas reutilizáveis.

#### FR-AUT-007 — Reentrada

Cada campanha deve definir se e quando o mesmo contato pode entrar novamente.

#### FR-AUT-008 — Execução durável

Uma execução deve sobreviver a deploy, timeout, retry e indisponibilidade temporária.

#### FR-AUT-009 — Ordenação por contato

Eventos do mesmo contato/canal devem produzir transições serializadas segundo timestamp e regras de desempate documentadas.

#### FR-AUT-010 — Idempotência

O mesmo evento do provedor não pode aplicar a mesma transição ou envio lógico duas vezes.

#### FR-AUT-011 — Retry

Falhas temporárias devem gerar retry automático com backoff e limite; falhas permanentes devem encerrar ou pausar com motivo acionável.

#### FR-AUT-012 — Dead letter e replay

Operadores autorizados devem visualizar eventos esgotados e solicitar replay seguro após correção.

#### FR-AUT-013 — Cancelamento

O usuário autorizado deve cancelar execução ativa, impedindo novos passos e envios.

#### FR-AUT-014 — Histórico explicável

Cada execução deve mostrar gatilho, versão, blocos, entradas, saídas sanitizadas, retries, pausas e motivo final.

### 7.5 Contatos e dados personalizados

#### FR-CRM-001 — Contato por workspace

Um contato representa uma pessoa dentro de um workspace e pode possuir múltiplas identidades de canal.

#### FR-CRM-002 — Identidade de canal

Identificadores externos devem ser únicos dentro do canal conectado e associados ao contato correto.

#### FR-CRM-003 — Campos personalizados

Owners, admins e builders devem criar campos `text`, `number`, `boolean`, `date`, `datetime`, `phone`, `email` e `url`.

#### FR-CRM-004 — Tags

Usuários autorizados e fluxos devem adicionar e remover tags.

#### FR-CRM-005 — Linha do tempo

A ficha do contato deve reunir mensagens, execuções, campos, tags, campanhas, notas e mudanças relevantes.

#### FR-CRM-006 — Busca e filtros

O usuário deve buscar e filtrar contatos por identidade, dados principais, campos, tags, campanha, estado e período.

#### FR-CRM-007 — Segmentos salvos

O usuário deve salvar combinações de filtros para reutilização.

#### FR-CRM-008 — Importação

Importação CSV deve validar, apresentar prévia, deduplicar por regra explícita e gerar relatório.

#### FR-CRM-009 — Exportação

Exportações devem ser assíncronas, auditadas e acessíveis apenas a papéis permitidos.

#### FR-CRM-010 — Opt-out e bloqueio

O sistema deve registrar opt-out/bloqueio e impedir novos envios não permitidos.

#### FR-CRM-011 — Exclusão/anomização

O sistema deve executar a política aprovada de exclusão ou anonimização sem corromper métricas agregadas.

### 7.6 Inbox e atendimento

#### FR-INB-001 — Lista de conversas

Operadores devem visualizar conversas por estado, canal, responsável, tag e período.

#### FR-INB-002 — Histórico de mensagens

Mensagens recebidas e enviadas devem aparecer em ordem cronológica com estado de entrega conhecido.

#### FR-INB-003 — Atribuição

Conversas podem ser atribuídas, transferidas e liberadas, com auditoria.

#### FR-INB-004 — Resposta humana

Operadores podem responder dentro das permissões do canal, com indicação clara de elegibilidade.

#### FR-INB-005 — Pausar automação

Assumir uma conversa deve poder pausar execuções automáticas conflitantes.

#### FR-INB-006 — Retomar ou iniciar fluxo

Após atendimento, o operador pode retomar uma execução compatível ou iniciar fluxo permitido.

#### FR-INB-007 — Notas internas

Notas internas nunca podem ser enviadas ao contato.

#### FR-INB-008 — Respostas rápidas

Admins podem manter respostas rápidas compartilhadas por workspace.

### 7.7 Analytics e operação

#### FR-ANL-001 — Funil por fluxo

O sistema deve apresentar iniciados, concluídos, cancelados, falhos e abandono por bloco.

#### FR-ANL-002 — Campanha e origem

Métricas devem ser segmentáveis por campanha, gatilho, publicação, período e versão.

#### FR-ANL-003 — Entrega de mensagens

O painel deve apresentar envios, sucessos, falhas, retries e rejeições do canal.

#### FR-ANL-004 — Métricas sem teste

Execuções de teste e simulação devem ser excluídas por padrão das métricas de produção.

#### FR-OPS-001 — Saúde operacional

Administradores W2 devem visualizar atraso de fila, dead letters, taxa de erro, conexões degradadas e uso por workspace.

#### FR-OPS-002 — Replay auditado

Replays operacionais devem exigir motivo, confirmação, autorização e auditoria.

#### FR-OPS-003 — Uso interno

A plataforma deve medir contatos, eventos, execuções, mensagens, armazenamento e chamadas externas por workspace.

### 7.8 Comercial e governança

#### FR-BIL-001 — Plano e assinatura

O workspace deve possuir estado de assinatura, plano e entitlements independentes da contagem comercial de contatos.

#### FR-BIL-002 — Checkout e webhooks

Cobrança deve usar provedor externo, com confirmação por webhook idempotente.

#### FR-BIL-003 — Ciclo de cobrança

O sistema deve tratar trial, ativo, inadimplente, cancelamento, grace period e reativação.

#### FR-BIL-004 — Política de uso justo

Abuso deve gerar alerta, limitação protetiva ou revisão, nunca cobrança surpresa não especificada.

#### FR-GOV-001 — Retenção

O produto deve implementar política aprovada de retenção por classe de dado.

#### FR-GOV-002 — Solicitação do titular

Deve existir processo rastreável para acesso, correção, exportação e exclusão quando aplicável.

#### FR-GOV-003 — Consentimento e opt-in

Quando necessário ao caso de uso, origem, finalidade e evidência de opt-in devem ser registráveis.

#### FR-GOV-004 — Auditoria

Ações sensíveis devem registrar ator, workspace, ação, alvo, resultado, timestamp e metadados sanitizados.

#### FR-GOV-005 — Administração de segredos

Segredos devem ser criptografados, nunca retornados integralmente à interface e passíveis de rotação/revogação.

## 8. Jornadas críticas

### J1 — Primeiro valor

1. Usuário cria conta.
2. Cria workspace.
3. Conecta Instagram.
4. Escolhe template “Comentário para Direct”.
5. Seleciona publicação e palavra-chave.
6. Personaliza mensagens.
7. Executa validação e teste.
8. Publica.
9. Acompanha o primeiro contato e a execução.

### J2 — Fluxo personalizado

1. Builder cria fluxo vazio.
2. Adiciona pergunta de telefone.
3. Salva em campo personalizado.
4. Adiciona condição por cidade.
5. Configura dois caminhos e tags diferentes.
6. Simula ambos os caminhos.
7. Publica versão.
8. Edita novo rascunho sem afetar execuções ativas.

### J3 — Falha recuperável

1. Meta ou endpoint externo retorna falha temporária.
2. Passo fica em retry com próxima tentativa visível.
3. Sistema retoma automaticamente.
4. Operador vê o histórico consolidado, sem duplicidade lógica.

### J4 — Atendimento humano

1. Fluxo executa handoff.
2. Conversa entra na fila da inbox.
3. Operador assume e responde.
4. Automação permanece pausada.
5. Operador resolve, retoma ou encerra.

### J5 — Retorno em nova campanha

1. Contato já participou de campanha anterior.
2. Nova campanha permite reentrada.
3. Novo gatilho cria nova inscrição e execução.
4. Histórico anterior continua preservado.

## 9. Regras comerciais propostas

- Contatos e fluxos não serão usados como degraus artificiais de preço na proposta principal.
- O produto mantém telemetria de uso para custo, segurança e política de uso justo.
- Limites técnicos do Instagram devem ser explicados como limites do canal.
- Bloqueios protetivos devem ser graduais, auditáveis e acompanhados de orientação.
- Provedor de pagamento, preço, trial e grace period permanecem decisões abertas em `06-traceability-risks.md`.

## 10. Critérios de sucesso de produto para o Beta

- pelo menos três workspaces piloto completam J1;
- pelo menos um piloto cria fluxo sem intervenção de código;
- pelo menos um fluxo contém condição e campo personalizado;
- operadores concluem handoff e retomada;
- nenhuma falha crítica exige edição direta de tabela para recuperação;
- dados de teste não aparecem nas métricas de produção;
- feedback dos pilotos é classificado e convertido em backlog antes do Gate GA.

