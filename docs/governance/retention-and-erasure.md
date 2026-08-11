# Retenção, legal hold e descarte

## Regra de ativação

A matriz inicial da spec continua sendo proposta. Nenhum prazo entra em vigor
até `DEC-006` estar `approved` e existir uma versão aprovada por categoria. A
plataforma mantém versões antigas imutáveis; mudanças geram nova versão.

Categorias cobertas: mensagens, mídia, eventos, auditoria, exportações, logs
técnicos e backups. Exportações abrangem tanto CSVs do CRM quanto JSONs de
solicitações de titular. Logs e backups exigem executor/evidência do provedor
externo; o aplicativo não finge apagar o que não controla.

## Fluxo do job

1. Owner/admin solicita dry-run com chave idempotente.
2. `create_retention_preview` seleciona a política efetiva, fixa o cutoff e
   grava somente a contagem elegível.
3. Outro owner/admin aprova; o próprio solicitante não pode aprovar.
4. Legal hold ativo muda o job para `blocked`.
5. O worker remove objetos privados e depois aplica anonimização/exclusão no
   banco.
6. `retention_evidence` registra contagens, invalidação de links e checksum,
   nunca o conteúdo descartado.

Um hold só pode ser criado por `super_admin` com aprovador distinto. A API
recusa criar hold no mesmo escopo enquanto descarte ou solicitação de titular
está processando, fechando a janela entre remoção do storage e confirmação no
banco.

## Exclusão de workspace

O owner precisa reautenticar com senha, escrever o motivo e confirmar a ação.
O período de segurança vem de `DEC-006.parameters.workspaceDeletionCoolingDays`;
sem esse parâmetro aprovado a solicitação é rejeitada.

Após o prazo, um `super_admin` diferente do solicitante aprova. A plataforma
congela o workspace, cancela execuções/jobs/envios e cria descarte integral para
todas as categorias. Backups/logs permanecem bloqueados até evidência externa.
Assinatura ativa também bloqueia a aprovação até o cancelamento ser confirmado
pelo provider; a aplicação não presume que desligar o workspace cancelou cobrança.
Somente quando todos os jobs terminam o banco rompe identificadores, redige
conteúdo, desabilita memberships e mantém um tombstone auditável do workspace.

## Ensaio obrigatório

Use dois workspaces sintéticos, registros antes/depois do cutoff e ao menos um
legal hold. Verifique banco, bucket privado, índices/filas derivados e falha da
URL assinada antiga. Anexe contagens e checksum ao gate; nunca screenshot com
dado pessoal.
