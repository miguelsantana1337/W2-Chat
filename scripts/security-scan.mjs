import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const tracked=execFileSync("git",["ls-files","--cached","--others","--exclude-standard"],{encoding:"utf8"}).trim().split("\n").filter(Boolean)
  .filter(path=>path!=="scripts/security-scan.mjs"&&!path.startsWith("pnpm-lock")&&!path.startsWith("public/assets/")&&!path.startsWith("dist/")&&!path.includes("fixtures/"));
const secretPatterns=[
  ["private-key",/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["aws-access-key",/AKIA[0-9A-Z]{16}/],
  ["github-token",/gh[opsu]_[A-Za-z0-9_]{30,}/],
  ["openai-key",/sk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ["stripe-live-key",/(?:sk|rk)_live_[A-Za-z0-9]{20,}/],
  ["meta-secret-assignment",/META_APP_SECRET\s*=\s*[^\s<#][^\s#]{7,}/],
  ["service-role-assignment",/SUPABASE_SERVICE_ROLE_KEY\s*=\s*eyJ[A-Za-z0-9._-]{20,}/],
];
const sastPatterns=[
  ["dynamic-eval",/\beval\s*\(/],
  ["dynamic-function",/new\s+Function\s*\(/],
  ["unsafe-html",/dangerouslySetInnerHTML/],
  ["shell-exec",/child_process(?:\/promises)?["']?\)?\s*\.\s*exec\s*\(/],
];
const findings=[];
for(const path of tracked){let source;try{source=readFileSync(path,"utf8");}catch{continue;}
  for(const [rule,pattern] of [...secretPatterns,...sastPatterns]){const match=pattern.exec(source);if(match){const line=source.slice(0,match.index).split("\n").length;findings.push(`${rule}: ${path}:${line}`);}}
}
if(findings.length){process.stderr.write(`Security scan falhou:\n${findings.join("\n")}\n`);process.exit(1);}
process.stdout.write(`Security scan aprovado em ${tracked.length} arquivos rastreados.\n`);
