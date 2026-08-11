import { AppError } from "../lib/app-error.js";

export interface RuntimeVariableValue {
  value: unknown;
  type?: "text" | "number" | "boolean" | "date" | "datetime" | "phone" | "email" | "url";
  sensitive?: boolean;
}

export type RuntimeVariableContext = Record<string, Record<string, RuntimeVariableValue>>;

const tokenPattern = /\{\{\s*([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)\s*\}\}/gi;

function formatValue(variable: RuntimeVariableValue, locale: string, timezone: string) {
  const { value, type = "text" } = variable;
  if (value === null || value === undefined) return null;
  if (type === "number" && typeof value === "number") return new Intl.NumberFormat(locale).format(value);
  if ((type === "date" || type === "datetime") && typeof value === "string") {
    const date = new Date(type === "date" ? `${value}T00:00:00.000Z` : value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      ...(type === "datetime" ? { dateStyle: "short", timeStyle: "short" } : { dateStyle: "short" }),
    }).format(date);
  }
  if (type === "boolean" && typeof value === "boolean") return value ? "Sim" : "Não";
  if (["string", "number", "boolean"].includes(typeof value)) return String(value);
  return null;
}

export function renderTemplate(input: {
  template: string;
  variables: RuntimeVariableContext;
  missing: "fail" | "empty";
  locale?: string;
  timezone?: string;
}) {
  const missingPaths: string[] = [];
  const sensitivePaths: string[] = [];
  const rendered = input.template.replace(tokenPattern, (_token, rawPath: string) => {
    const path = rawPath.toLowerCase();
    const [scope, key] = path.split(".");
    const variable = scope && key ? input.variables[scope]?.[key] : undefined;
    const value = variable ? formatValue(variable, input.locale ?? "pt-BR", input.timezone ?? "UTC") : null;
    if (variable?.sensitive) sensitivePaths.push(path);
    if (value === null) {
      missingPaths.push(path);
      return "";
    }
    return value;
  });
  if (missingPaths.length > 0 && input.missing === "fail") {
    throw new AppError(
      "O template contém variável sem valor.",
      422,
      "FLOW_VARIABLE_MISSING",
      { paths: missingPaths },
    );
  }
  return {
    text: rendered,
    diagnostics: {
      missingPaths,
      sensitivePaths,
      renderedLength: rendered.length,
    },
  };
}

export function redactedVariableSummary(variables: RuntimeVariableContext) {
  return Object.fromEntries(Object.entries(variables).map(([scope, values]) => [
    scope,
    Object.fromEntries(Object.entries(values).map(([key, variable]) => [
      key,
      variable.sensitive ? "[REDACTED]" : { type: variable.type ?? "text", present: variable.value != null },
    ])),
  ]));
}
