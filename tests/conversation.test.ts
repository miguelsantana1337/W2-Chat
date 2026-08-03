import { describe, expect, it } from "vitest";

import {
  buildFinalInstructions,
  containsKeyword,
  validateAnswer,
} from "../src/domain/conversation.js";

describe("containsKeyword", () => {
  it("detecta a palavra-chave sem diferenciar maiúsculas", () => {
    expect(containsKeyword("Quero participar do sorteio!", "SORTEIO")).toBe(true);
  });

  it("não aceita a palavra como parte de outra", () => {
    expect(containsKeyword("meusorteiointerno", "SORTEIO")).toBe(false);
  });
});

describe("validateAnswer", () => {
  it("normaliza WhatsApp para somente dígitos", () => {
    expect(validateAnswer("whatsapp", "(11) 99999-9999")).toEqual({
      valid: true,
      value: "11999999999",
    });
  });

  it("recusa WhatsApp curto", () => {
    expect(validateAnswer("whatsapp", "1234").valid).toBe(false);
  });
});

describe("buildFinalInstructions", () => {
  it("inclui todos os perfis configurados", () => {
    const message = buildFinalInstructions(["@perfil1", "@perfil2"], "Envie o print.");
    expect(message).toContain("@perfil1, @perfil2");
    expect(message).toContain("Envie o print.");
  });
});

