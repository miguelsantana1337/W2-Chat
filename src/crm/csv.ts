import { createHash } from "node:crypto";

import { AppError } from "../lib/app-error.js";

export type ContactImportField = "display_name" | "email" | "phone" | "external_id" | "ignore";
export type ContactImportMapping = Record<string, ContactImportField>;
export type ContactDedupeRule = "email" | "phone" | "external_id";

export interface ParsedContactRow {
  rowNumber: number;
  data: Record<string, string>;
  errors: string[];
}

export function sanitizeCsvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function encodeCsv(rows: unknown[][]) {
  return rows.map((row) => row.map((value) => {
    const safe = sanitizeCsvCell(value).replaceAll('"', '""');
    return /[",\r\n]/.test(safe) ? `"${safe}"` : safe;
  }).join(",")).join("\r\n");
}

function parseMatrix(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index]!;
    if (quoted && char === '"' && csv[index + 1] === '"') { cell += '"'; index += 1; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (!quoted && char === ",") { row.push(cell); cell = ""; continue; }
    if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(cell); rows.push(row); row = []; cell = ""; continue;
    }
    cell += char;
  }
  if (quoted) throw new AppError("CSV contém aspas não encerradas.", 400, "CSV_MALFORMED");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseContactCsv(input: {
  csv: string;
  mapping: ContactImportMapping;
  dedupeRule: ContactDedupeRule;
}) {
  if (Buffer.byteLength(input.csv, "utf8") > 2 * 1024 * 1024) {
    throw new AppError("CSV excede 2 MB.", 413, "CSV_TOO_LARGE");
  }
  if (input.csv.includes("\uFFFD")) throw new AppError("CSV não está em UTF-8 válido.", 400, "CSV_ENCODING_INVALID");
  const matrix = parseMatrix(input.csv.replace(/^\uFEFF/, ""));
  const headers = matrix.shift()?.map((header) => header.trim()) ?? [];
  if (headers.length === 0 || new Set(headers).size !== headers.length) {
    throw new AppError("Cabeçalhos CSV ausentes ou duplicados.", 400, "CSV_HEADERS_INVALID");
  }
  for (const column of Object.keys(input.mapping)) {
    if (!headers.includes(column)) throw new AppError(`Coluna ${column} não existe.`, 400, "CSV_MAPPING_INVALID");
  }
  if (!Object.values(input.mapping).includes(input.dedupeRule)) {
    throw new AppError("A coluna de dedupe precisa estar mapeada.", 400, "CSV_DEDUPE_MAPPING_REQUIRED");
  }
  if (matrix.length > 5_000) throw new AppError("CSV excede 5.000 linhas.", 413, "CSV_ROW_LIMIT");

  const rows: ParsedContactRow[] = matrix.map((values, index) => {
    const data: Record<string, string> = {};
    const errors: string[] = [];
    for (const [column, field] of Object.entries(input.mapping)) {
      if (field === "ignore") continue;
      data[field] = (values[headers.indexOf(column)] ?? "").trim();
    }
    if (!data[input.dedupeRule]) errors.push(`dedupe_${input.dedupeRule}_missing`);
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.push("email_invalid");
    if (data.phone && !/^\+[1-9]\d{7,14}$/.test(data.phone)) errors.push("phone_invalid");
    return { rowNumber: index + 2, data, errors };
  });
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.data[input.dedupeRule]?.toLocaleLowerCase("pt-BR");
    if (key && seen.has(key)) row.errors.push("duplicate_in_file");
    if (key) seen.add(key);
  }
  return {
    sourceHash: createHash("sha256").update(input.csv).digest("hex"), headers, rows,
    summary: {
      total: rows.length,
      valid: rows.filter((row) => row.errors.length === 0).length,
      invalid: rows.filter((row) => row.errors.length > 0).length,
    },
  };
}
