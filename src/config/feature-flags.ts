import { z } from "zod";

export const FEATURE_FLAG_NAMES = [
  "platformV1",
  "metaOAuth",
  "flowRuntime",
  "flowBuilder",
  "betaProgram",
  "billingEnforcement",
  "gaRollout",
  "legacyGiveawayRuntime",
] as const;

export type FeatureFlagName = (typeof FEATURE_FLAG_NAMES)[number];

const flagSchema = z
  .object({
    globallyEnabled: z.boolean().default(false),
    workspaceIds: z.array(z.string().trim().min(1).max(128)).max(200).default([]),
  })
  .strict();

const featureFlagsSchema = z
  .object({
    platformV1: flagSchema.optional(),
    metaOAuth: flagSchema.optional(),
    flowRuntime: flagSchema.optional(),
    flowBuilder: flagSchema.optional(),
    betaProgram: flagSchema.optional(),
    billingEnforcement: flagSchema.optional(),
    gaRollout: flagSchema.optional(),
    legacyGiveawayRuntime: flagSchema.optional(),
  })
  .strict();

interface FeatureFlagDefinition {
  globallyEnabled: boolean;
  workspaceIds: ReadonlySet<string>;
}

type FeatureFlagConfig = Record<FeatureFlagName, FeatureFlagDefinition>;

const defaultFlag = (name: FeatureFlagName): FeatureFlagDefinition => ({
  globallyEnabled: name === "legacyGiveawayRuntime",
  workspaceIds: new Set(),
});

function parseJson(rawConfig: string): unknown {
  try {
    return JSON.parse(rawConfig) as unknown;
  } catch {
    throw new Error("FEATURE_FLAGS_JSON deve conter um objeto JSON válido.");
  }
}

export class FeatureFlagService {
  private readonly config: FeatureFlagConfig;

  constructor(rawConfig = "{}") {
    const parsed = featureFlagsSchema.parse(parseJson(rawConfig));
    this.config = Object.fromEntries(
      FEATURE_FLAG_NAMES.map((name) => {
        const value = parsed[name];
        return [
          name,
          value
            ? {
                globallyEnabled: value.globallyEnabled,
                workspaceIds: new Set(value.workspaceIds),
              }
            : defaultFlag(name),
        ];
      }),
    ) as FeatureFlagConfig;
  }

  isEnabled(name: FeatureFlagName, workspaceId?: string) {
    const flag = this.config[name];
    return flag.globallyEnabled || Boolean(workspaceId && flag.workspaceIds.has(workspaceId));
  }

  diagnostics(workspaceId?: string) {
    return FEATURE_FLAG_NAMES.map((name) => ({
      name,
      globallyEnabled: this.config[name].globallyEnabled,
      pilotWorkspaceCount: this.config[name].workspaceIds.size,
      ...(workspaceId ? { enabledForWorkspace: this.isEnabled(name, workspaceId) } : {}),
    }));
  }
}
