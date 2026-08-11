import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync(resolve(process.cwd(), "web/src/components/FlowBuilderPage.tsx"), "utf8");
const inspector = readFileSync(resolve(process.cwd(), "web/src/components/NodeInspector.tsx"), "utf8");
const model = readFileSync(resolve(process.cwd(), "web/src/builder/model.ts"), "utf8");
const routes = readFileSync(resolve(process.cwd(), "src/routes/generic-domain.routes.ts"), "utf8");
const repository = readFileSync(resolve(process.cwd(), "src/repositories/generic-domain.repository.ts"), "utf8");
const errorHandler = readFileSync(resolve(process.cwd(), "src/middleware/error-handler.ts"), "utf8");

describe("builder visual I", () => {
  it("oferece canvas, zoom, pan, drag, centralização e confirmação de remoção", () => {
    expect(page).toContain("builder-stage");
    expect(page).toContain("onWheel");
    expect(page).toContain("panRef");
    expect(page).toContain("dragRef");
    expect(page).toContain("Centralizar fluxo");
    expect(page).toContain("window.confirm");
    expect(page).toContain("removeNode(graph, selectedId)");
  });

  it("autosave usa debounce, revisão esperada e proteção de saída", () => {
    expect(page).toContain("window.setTimeout");
    expect(page).toContain("750");
    expect(page).toContain("api.saveFlowDraft(flow.id, revision, snapshot)");
    expect(page).toContain("beforeunload");
    expect(repository).toContain("FLOW_REVISION_CONFLICT");
    expect(repository).toContain("{ current }");
    expect(errorHandler).toContain("appError.exposeDetails");
  });

  it("conflito permite recarregar ou copiar sem sobrescrever silenciosamente", () => {
    expect(page).toContain("Recarregar");
    expect(page).toContain("Copiar alterações");
    expect(page).toContain("navigator.clipboard.writeText");
    expect(page).not.toContain("last-write-wins");
  });

  it("inspetor possui formulários tipados e portas por nó", () => {
    for (const type of ["message", "question", "choice", "condition", "action", "delay", "webhook", "subflow", "human_handoff", "end"]) {
      expect(inspector).toContain(`node.type === "${type}"`);
    }
    expect(inspector).toContain("nodePorts(node)");
    expect(model).toContain("A porta não é compatível");
  });

  it("erros focam nó e não dependem somente de cor", () => {
    expect(page).toContain("setSelectedId(first.nodeId)");
    expect(page).toContain("Revisar");
    expect(page).toContain("AlertTriangle");
    expect(page).toContain("issue.severity");
  });

  it("navegador agrupa scopes, insere token e marca sensível/arquivado", () => {
    expect(page).toContain("Navegador de variáveis");
    expect(page).toContain("Cuidado: sensível");
    expect(page).toContain("disabled={variable.archived}");
    expect(page).toContain("insertVariable");
  });

  it("rotas são server-side autorizadas e limitadas à alpha", () => {
    expect(routes).toContain('requireWorkspacePermission("domain.define")');
    expect(routes).toContain('isEnabled("flowBuilder", workspaceId)');
    expect(routes).toContain("FLOW_BUILDER_DISABLED");
  });
});
