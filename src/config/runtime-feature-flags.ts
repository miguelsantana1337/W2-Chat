import { env } from "./env.js";
import { FeatureFlagService } from "./feature-flags.js";

export const featureFlags = new FeatureFlagService(env.FEATURE_FLAGS_JSON);
