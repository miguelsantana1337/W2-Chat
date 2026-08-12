import { describe, expect, it } from "vitest";

import vercelHandler, { createApp } from "../src/app.js";

describe("entrypoint Express da Vercel", () => {
  it("expõe um handler padrão e preserva a factory testável", () => {
    expect(vercelHandler).toBeTypeOf("function");
    expect(createApp).toBeTypeOf("function");
  });
});
