import type { ConversationStep, QuestionKey } from "../types/domain.js";

export interface StepDefinition {
  key: QuestionKey;
  column: "full_name" | "whatsapp" | "city" | "neighborhood" | "gift_recipient";
  nextStep: ConversationStep;
  nextPrompt: string;
}

const STEP_DEFINITIONS: Record<QuestionKey, StepDefinition> = {
  name: {
    key: "name",
    column: "full_name",
    nextStep: "whatsapp",
    nextPrompt: "Ótimo! Qual é o seu WhatsApp com DDD?",
  },
  whatsapp: {
    key: "whatsapp",
    column: "whatsapp",
    nextStep: "city",
    nextPrompt: "Em qual cidade você mora?",
  },
  city: {
    key: "city",
    column: "city",
    nextStep: "neighborhood",
    nextPrompt: "E qual é o seu bairro?",
  },
  neighborhood: {
    key: "neighborhood",
    column: "neighborhood",
    nextStep: "gift_recipient",
    nextPrompt: "Para finalizar: quem você quer presentear?",
  },
  gift_recipient: {
    key: "gift_recipient",
    column: "gift_recipient",
    nextStep: "proof",
    nextPrompt: "",
  },
};

export function normalizeText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function containsKeyword(text: string, keyword: string) {
  const normalizedText = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  const normalizedKeyword = keyword
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matcher = new RegExp(`(?:^|[^A-Z0-9])${normalizedKeyword}(?:$|[^A-Z0-9])`);
  return matcher.test(normalizedText);
}

export function validateAnswer(step: QuestionKey, rawValue: string) {
  const value = normalizeText(rawValue);

  if (step === "whatsapp") {
    const digits = value.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13) {
      return {
        valid: false as const,
        message: "Não consegui validar esse número. Envie o WhatsApp com DDD, por exemplo: (11) 99999-9999.",
      };
    }
    return { valid: true as const, value: digits };
  }

  const minimumLength = step === "name" ? 2 : 2;
  if (value.length < minimumLength || value.length > 160) {
    return {
      valid: false as const,
      message: "Essa resposta parece incompleta. Pode enviar novamente?",
    };
  }

  return { valid: true as const, value };
}

export function getStepDefinition(step: ConversationStep) {
  if (step === "proof" || step === "complete") {
    return null;
  }
  return STEP_DEFINITIONS[step];
}

export function buildFinalInstructions(profiles: string[], instructions: string) {
  const profileLine = profiles.length
    ? `Siga estes perfis: ${profiles.join(", ")}.`
    : "Siga os perfis indicados no regulamento do sorteio.";
  return `Cadastro concluído! 🎉\n\n${profileLine}\n\n${instructions}`;
}

