import { describe, expect, it } from "vitest";

import { FeatureFlagService } from "../src/config/feature-flags.js";

describe("FeatureFlagService", () => {
  it("mantém features novas desligadas e preserva o runtime legado por padrão", () => {
    const flags = new FeatureFlagService();

    expect(flags.diagnostics()).toEqual([
      { name: "platformV1", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "metaOAuth", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "flowRuntime", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "flowBuilder", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "betaProgram", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "billingEnforcement", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "gaRollout", globallyEnabled: false, pilotWorkspaceCount: 0 },
      { name: "legacyGiveawayRuntime", globallyEnabled: true, pilotWorkspaceCount: 0 },
    ]);
  });

  it("habilita globalmente ou somente para workspace piloto", () => {
    const flags = new FeatureFlagService(
      JSON.stringify({
        platformV1: { workspaceIds: ["workspace-pilot"] },
        metaOAuth: { globallyEnabled: true },
      }),
    );

    expect(flags.isEnabled("platformV1", "workspace-pilot")).toBe(true);
    expect(flags.isEnabled("platformV1", "workspace-other")).toBe(false);
    expect(flags.isEnabled("metaOAuth", "workspace-other")).toBe(true);
    expect(flags.diagnostics("workspace-pilot")[0]).toMatchObject({
      pilotWorkspaceCount: 1,
      enabledForWorkspace: true,
    });
  });

  it("rejeita flag desconhecida e configuração malformada", () => {
    expect(() => new FeatureFlagService('{"unknown":{"globallyEnabled":true}}')).toThrow();
    expect(() => new FeatureFlagService("not-json")).toThrow(/JSON válido/);
  });
});
