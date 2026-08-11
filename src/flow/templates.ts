import type { FlowGraphV1, FlowNodeV1 } from "./graph-schema.js";

export interface FlowTemplateDefinition {
  key: string;
  version: number;
  name: string;
  description: string;
  triggerTypes: string[];
  collectedData: string[];
  graph: FlowGraphV1;
}

const start: FlowNodeV1 = { id: "start", type: "start", name: "Início", position: { x: 0, y: 0 }, config: {} };
const end = (id: string, reason: string, y = 0): FlowNodeV1 => ({ id, type: "end", name: "Fim", position: { x: 900, y }, config: { reason } });
const edge = (id: string, source: string, target: string, sourcePort = "next") => ({ id, source, sourcePort, target });
const settings = { maxInternalTransitionsPerRun: 50, onUnhandledMessage: "keep_waiting" as const };

const commentDirect: FlowGraphV1 = {
  schemaVersion: 1, entryNodeId: "start", settings,
  nodes: [start,
    { id: "welcome", type: "message", name: "Boas-vindas", position: { x: 220, y: 0 }, config: { text: "Olá! Vamos continuar por aqui.", onMissingVariable: "fail" } },
    { id: "name", type: "question", name: "Nome", position: { x: 440, y: 0 }, config: { message: "Como você gostaria de ser chamado?", answerType: "text", saveTo: "execution.name", invalidReply: "Envie seu nome em texto.", onMissingVariable: "fail" } },
    end("end", "comment_direct_completed")],
  edges: [edge("e1", "start", "welcome"), edge("e2", "welcome", "name"), edge("e3", "name", "end")],
};

const giveaway: FlowGraphV1 = {
  schemaVersion: 1, entryNodeId: "start", settings,
  nodes: [start,
    { id: "intro", type: "message", name: "Introdução", position: { x: 180, y: 0 }, config: { text: "Vamos registrar sua participação.", onMissingVariable: "fail" } },
    { id: "name", type: "question", name: "Nome", position: { x: 360, y: 0 }, config: { message: "Qual é o seu nome?", answerType: "text", saveTo: "execution.name", invalidReply: "Envie seu nome em texto.", onMissingVariable: "fail" } },
    { id: "phone", type: "question", name: "Telefone", position: { x: 540, y: 0 }, config: { message: "Qual é seu telefone com DDD?", answerType: "phone", saveTo: "execution.phone", invalidReply: "Use o formato +5511999999999.", onMissingVariable: "fail" } },
    { id: "proof", type: "question", name: "Comprovante", position: { x: 720, y: 0 }, config: { message: "Envie a imagem solicitada.", answerType: "image", saveTo: "execution.proof_media", invalidReply: "Envie uma imagem válida.", onMissingVariable: "fail" } },
    end("end", "giveaway_completed")],
  edges: [edge("e1", "start", "intro"), edge("e2", "intro", "name"), edge("e3", "name", "phone"), edge("e4", "phone", "proof"), edge("e5", "proof", "end")],
};

const leadMagnet: FlowGraphV1 = {
  schemaVersion: 1, entryNodeId: "start", settings,
  nodes: [start,
    { id: "offer", type: "message", name: "Oferta", position: { x: 220, y: 0 }, config: { text: "Vou preparar seu material.", onMissingVariable: "fail" } },
    { id: "email", type: "question", name: "E-mail", position: { x: 440, y: 0 }, config: { message: "Qual e-mail deve receber o material?", answerType: "email", saveTo: "execution.email", invalidReply: "Envie um e-mail válido.", onMissingVariable: "fail" } },
    end("end", "lead_magnet_completed")],
  edges: [edge("e1", "start", "offer"), edge("e2", "offer", "email"), edge("e3", "email", "end")],
};

const coupon: FlowGraphV1 = {
  schemaVersion: 1, entryNodeId: "start", settings,
  nodes: [start,
    { id: "phone", type: "question", name: "Contato", position: { x: 240, y: 0 }, config: { message: "Informe seu telefone com DDD.", answerType: "phone", saveTo: "execution.phone", invalidReply: "Use o formato +5511999999999.", onMissingVariable: "fail" } },
    { id: "coupon", type: "message", name: "Cupom", position: { x: 500, y: 0 }, config: { text: "Cadastro concluído. Configure aqui o cupom oficial da campanha.", onMissingVariable: "fail" } },
    end("end", "coupon_completed")],
  edges: [edge("e1", "start", "phone"), edge("e2", "phone", "coupon"), edge("e3", "coupon", "end")],
};

const qualification: FlowGraphV1 = {
  schemaVersion: 1, entryNodeId: "start", settings,
  nodes: [start,
    { id: "profile", type: "choice", name: "Perfil", position: { x: 260, y: 0 }, config: {
      message: "Qual opção representa melhor seu momento?", invalidReply: "Escolha uma das opções.",
      options: [{ id: "ready", label: "Quero começar", value: "comecar" }, { id: "research", label: "Estou pesquisando", value: "pesquisando" }],
      normalization: { caseInsensitive: true, accentInsensitive: true },
    } },
    end("end_ready", "qualified_ready", -120), end("end_research", "qualified_research", 0), end("end_unmatched", "qualification_unmatched", 120)],
  edges: [edge("e1", "start", "profile"), edge("e2", "profile", "end_ready", "ready"), edge("e3", "profile", "end_research", "research"), edge("e4", "profile", "end_unmatched", "unmatched")],
};

export const FLOW_TEMPLATES: readonly FlowTemplateDefinition[] = [
  { key: "comment_direct", version: 1, name: "Comentário para Direct", description: "Inicia uma conversa e captura o primeiro dado.", triggerTypes: ["instagram_comment_keyword"], collectedData: ["name"], graph: commentDirect },
  { key: "giveaway", version: 1, name: "Sorteio", description: "Participação com contato e comprovante.", triggerTypes: ["instagram_comment_keyword"], collectedData: ["name", "phone", "proof_media"], graph: giveaway },
  { key: "lead_magnet", version: 1, name: "Lead magnet", description: "Captura e-mail antes da entrega de material.", triggerTypes: ["instagram_message_keyword"], collectedData: ["email"], graph: leadMagnet },
  { key: "coupon", version: 1, name: "Cupom", description: "Registra contato e entrega instrução de cupom.", triggerTypes: ["instagram_comment_keyword"], collectedData: ["phone"], graph: coupon },
  { key: "qualification", version: 1, name: "Qualificação", description: "Separa intenção em caminhos determinísticos.", triggerTypes: ["instagram_message_keyword"], collectedData: ["qualification_path"], graph: qualification },
] as const;

export function getFlowTemplate(key: string, version?: number) {
  return FLOW_TEMPLATES.find((template) => template.key === key && (version === undefined || template.version === version));
}
