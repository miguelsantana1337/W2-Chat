import type { RuntimeVariableContext } from "./variables.js";

export interface ConditionRule {
  left: string;
  operator: string;
  value?: unknown;
  secondValue?: unknown;
}

export interface ConditionNormalization {
  caseInsensitive: boolean;
  accentInsensitive: boolean;
}

export function normalizeChoice(value: string, normalization: ConditionNormalization) {
  let output = value.trim();
  if (normalization.accentInsensitive) output = output.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (normalization.caseInsensitive) output = output.toLocaleLowerCase("pt-BR");
  return output;
}

function resolve(path: string, variables: RuntimeVariableContext) {
  const [scope, key] = path.split(".");
  return scope && key ? variables[scope]?.[key]?.value : undefined;
}

function comparable(value: unknown, normalization: ConditionNormalization) {
  return typeof value === "string" ? normalizeChoice(value, normalization) : value;
}

export function evaluateConditionRule(
  rule: ConditionRule,
  variables: RuntimeVariableContext,
  normalization: ConditionNormalization,
) {
  const left = resolve(rule.left, variables);
  const expected = comparable(rule.value, normalization);
  const actual = comparable(left, normalization);
  switch (rule.operator) {
    case "exists": return left !== undefined && left !== null && left !== "";
    case "not_exists": return left === undefined || left === null || left === "";
    case "equals": return actual === expected;
    case "not_equals": return actual !== expected;
    case "contains": return typeof actual === "string" && typeof expected === "string" && actual.includes(expected);
    case "not_contains": return typeof actual === "string" && typeof expected === "string" && !actual.includes(expected);
    case "starts_with": return typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected);
    case "ends_with": return typeof actual === "string" && typeof expected === "string" && actual.endsWith(expected);
    case "greater_than": return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "less_than": return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "between": return typeof actual === "number" && typeof expected === "number"
      && typeof rule.secondValue === "number" && actual >= expected && actual <= rule.secondValue;
    case "before": return typeof actual === "string" && typeof expected === "string"
      && !Number.isNaN(Date.parse(actual)) && !Number.isNaN(Date.parse(expected))
      && Date.parse(actual) < Date.parse(expected);
    case "after": return typeof actual === "string" && typeof expected === "string"
      && !Number.isNaN(Date.parse(actual)) && !Number.isNaN(Date.parse(expected))
      && Date.parse(actual) > Date.parse(expected);
    case "has_tag": return Array.isArray(left) && left.includes(rule.value);
    case "not_has_tag": return !Array.isArray(left) || !left.includes(rule.value);
    default: return false;
  }
}

export function evaluateConditions(input: {
  mode: "all" | "any";
  rules: ConditionRule[];
  variables: RuntimeVariableContext;
  normalization: ConditionNormalization;
}) {
  const results = input.rules.map((rule) => evaluateConditionRule(rule, input.variables, input.normalization));
  return {
    matched: input.mode === "all" ? results.every(Boolean) : results.some(Boolean),
    results,
  };
}
