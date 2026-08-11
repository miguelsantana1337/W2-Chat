import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const workspace = process.cwd();
const specRoot = resolve(workspace, "specs", "platform-v1");
const errors = [];

function markdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(target));
    else if (entry.name.endsWith(".md")) files.push(target);
  }
  return files;
}

function read(file) {
  return readFileSync(file, "utf8");
}

function uniqueMatches(text, pattern) {
  return [...new Set([...text.matchAll(pattern)].map((match) => match[0]))];
}

function definitions(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match[1]);
}

function assertUnique(label, values) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) errors.push(`${label} duplicado: ${value}`);
    seen.add(value);
  }
}

const files = markdownFiles(specRoot);
const product = read(join(specRoot, "01-product-spec.md"));
const system = read(join(specRoot, "02-system-spec.md"));
const backlog = read(join(specRoot, "04-executable-backlog.md"));
const quality = read(join(specRoot, "05-quality-release-spec.md"));
const traceability = read(join(specRoot, "06-traceability-risks.md"));
const allSpecs = files.map(read).join("\n");

for (const file of files) {
  const text = read(file);
  const fences = text.match(/^```/gm)?.length ?? 0;
  if (fences % 2 !== 0) errors.push(`Bloco de código não fechado: ${relative(workspace, file)}`);

  for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const rawTarget = match[1];
    if (/^(?:https?:|mailto:|#)/.test(rawTarget)) continue;
    const localTarget = rawTarget.split("#")[0];
    if (!localTarget) continue;
    if (!existsSync(resolve(dirname(file), localTarget))) {
      errors.push(`Link quebrado: ${relative(workspace, file)} -> ${rawTarget}`);
    }
  }
}

const functionalRequirements = uniqueMatches(product, /FR-[A-Z]+-\d{3}/g);
const nonFunctionalRequirements = uniqueMatches(system, /NFR-[A-Z]+-\d{3}/g);
const stories = definitions(backlog, /^### (US-\d{3}) —/gm);
const acceptanceTests = definitions(quality, /^#### (AT-[A-Z]+-\d{3}) —/gm);
const epics = definitions(backlog, /^\| (EP-\d{2}) \|/gm);
const gates = definitions(quality, /^### (GATE-[A-Z]+) —/gm);
const decisions = definitions(traceability, /^\| `(DEC-\d{3})` \|/gm);
const risks = definitions(traceability, /^\| `(RISK-\d{3})` \|/gm);

assertUnique("História", stories);
assertUnique("Teste de aceite", acceptanceTests);
assertUnique("Épico", epics);
assertUnique("Gate", gates);
assertUnique("Decisão", decisions);
assertUnique("Risco", risks);

for (const requirement of [...functionalRequirements, ...nonFunctionalRequirements]) {
  if (!traceability.includes(requirement)) errors.push(`Requisito sem rastreabilidade: ${requirement}`);
}
for (const story of stories) {
  if (!traceability.includes(story)) errors.push(`História sem rastreabilidade: ${story}`);
}

const catalogs = [
  ["história", /US-\d{3}/g, stories],
  ["teste de aceite", /AT-[A-Z]+-\d{3}/g, acceptanceTests],
  ["épico", /EP-\d{2}/g, epics],
  ["gate", /GATE-[A-Z]+/g, gates],
  ["decisão", /DEC-\d{3}/g, decisions],
  ["risco", /RISK-\d{3}/g, risks],
];
for (const [label, pattern, catalog] of catalogs) {
  for (const reference of uniqueMatches(allSpecs, pattern)) {
    if (!catalog.includes(reference)) errors.push(`Referência de ${label} sem definição: ${reference}`);
  }
}

const sprints = definitions(backlog, /^## Sprint (\d+) —/gm).map(Number);
const expectedSprints = Array.from({ length: 17 }, (_, index) => index);
if (sprints.join(",") !== expectedSprints.join(",")) {
  errors.push(`Sequência de sprints inválida: ${sprints.join(", ")}`);
}

const points = [...backlog.matchAll(/^### US-\d{3} — .* — (\d+) pts$/gm)].reduce(
  (total, match) => total + Number(match[1]),
  0,
);

if (errors.length > 0) {
  console.error("Falha na validação spec-driven:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  [
    "Spec-driven válido:",
    `${functionalRequirements.length} FR`,
    `${nonFunctionalRequirements.length} NFR`,
    `${stories.length} histórias`,
    `${points} pontos`,
    `${acceptanceTests.length} testes de aceite`,
    `${sprints.length} sprints`,
  ].join(" "),
);
