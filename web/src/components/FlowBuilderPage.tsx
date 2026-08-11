import {
  AlertTriangle, Box, CheckCircle2, ChevronLeft, Copy, Focus, GitBranch,
  Loader2, Plus, RefreshCw, Save, Search, Variable, ZoomIn, ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError } from "../api";
import { ADDABLE_NODE_TYPES, connectNodes, createNode, NODE_LABELS, removeNode, replaceNode, starterGraph } from "../builder/model";
import type { BuilderCatalog, BuilderNodeType, FlowDraft, FlowGraph, FlowListItem, FlowNode, FlowValidation } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";
import { NodeInspector } from "./NodeInspector";

interface Props {
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
type Viewport = { x: number; y: number; scale: number };

function readConflict(error: ApiError) {
  if (error.code !== "FLOW_REVISION_CONFLICT" || typeof error.details !== "object" || !error.details) return null;
  const current = (error.details as { current?: unknown }).current;
  return current && typeof current === "object" ? current as FlowDraft : null;
}

export function FlowBuilderPage({ notify, onUnauthorized }: Props) {
  const [flows, setFlows] = useState<FlowListItem[]>([]);
  const [catalog, setCatalog] = useState<BuilderCatalog | null>(null);
  const [flow, setFlow] = useState<FlowDraft | null>(null);
  const [graph, setGraph] = useState<FlowGraph | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pilotBlocked, setPilotBlocked] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [editSequence, setEditSequence] = useState(0);
  const [validation, setValidation] = useState<FlowValidation | null>(null);
  const [conflict, setConflict] = useState<FlowDraft | null>(null);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, scale: 1 });
  const dragRef = useRef<null | { nodeId: string; clientX: number; clientY: number; x: number; y: number }>(null);
  const panRef = useRef<null | { clientX: number; clientY: number; x: number; y: number }>(null);
  const editSequenceRef = useRef(0);

  const loadIndex = useCallback(async () => {
    setLoading(true);
    try {
      const [items, nextCatalog] = await Promise.all([api.flows(), api.builderCatalog()]);
      setFlows(items);
      setCatalog(nextCatalog);
      setPilotBlocked(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onUnauthorized();
      else if (error instanceof ApiError && error.code === "FLOW_BUILDER_DISABLED") setPilotBlocked(true);
      else notify(error instanceof Error ? error.message : "Falha ao carregar builder.", "error");
    } finally { setLoading(false); }
  }, [notify, onUnauthorized]);

  useEffect(() => { void loadIndex(); }, [loadIndex]);

  const openFlow = useCallback(async (flowId: string) => {
    setLoading(true);
    try {
      const loaded = await api.flow(flowId);
      setFlow(loaded);
      setGraph(loaded.draft_graph);
      setSelectedId(loaded.draft_graph.entryNodeId);
      setValidation(null);
      setConflict(null);
      setSaveState("idle");
      setEditSequence(0);
      editSequenceRef.current = 0;
    } catch (error) {
      notify(error instanceof Error ? error.message : "Falha ao abrir fluxo.", "error");
    } finally { setLoading(false); }
  }, [notify]);

  const changeGraph = useCallback((next: FlowGraph | ((current: FlowGraph) => FlowGraph)) => {
    setGraph((current) => {
      if (!current) return current;
      return typeof next === "function" ? next(current) : next;
    });
    setEditSequence((value) => value + 1);
    editSequenceRef.current += 1;
    setSaveState("dirty");
    setValidation(null);
  }, []);

  useEffect(() => {
    if (!flow || !graph || saveState !== "dirty" || conflict) return;
    const sequence = editSequenceRef.current;
    const snapshot = graph;
    const revision = flow.draft_revision;
    const timer = window.setTimeout(async () => {
      setSaveState("saving");
      try {
        const saved = await api.saveFlowDraft(flow.id, revision, snapshot);
        setFlow((current) => current ? { ...current, ...saved } : saved);
        setSaveState((current) => editSequenceRef.current === sequence && current === "saving" ? "saved" : "dirty");
        setFlows((items) => items.map((item) => item.id === saved.id ? { ...item, draft_revision: saved.draft_revision, updated_at: saved.updated_at } : item));
      } catch (error) {
        if (error instanceof ApiError) {
          const serverFlow = readConflict(error);
          if (serverFlow) setConflict(serverFlow);
          if (error.status === 401) onUnauthorized();
        }
        setSaveState("error");
      }
    }, 750);
    return () => window.clearTimeout(timer);
  }, [conflict, editSequence, flow, graph, onUnauthorized, saveState]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (["dirty", "saving"].includes(saveState)) event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [saveState]);

  async function createFlow() {
    if (newName.trim().length < 2) return;
    setCreating(true);
    try {
      const created = await api.createFlow(newName.trim(), undefined, starterGraph());
      setFlows((items) => [{ ...created }, ...items]);
      setNewName("");
      await openFlow(created.id);
      notify("Fluxo criado.");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha ao criar fluxo.", "error"); }
    finally { setCreating(false); }
  }

  async function validate() {
    if (!flow || saveState === "dirty" || saveState === "saving") return;
    try {
      const result = await api.validateFlow(flow.id);
      setValidation(result);
      const first = result.errors[0];
      if (first?.nodeId) setSelectedId(first.nodeId);
      notify(result.valid ? "Fluxo válido para publicação." : `${result.errors.length} erro(s) encontrado(s).`, result.valid ? "success" : "error");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha na validação.", "error"); }
  }

  function addNode(type: BuilderNodeType) {
    if (!graph) return;
    const index = graph.nodes.length;
    const node = createNode(type, { x: 260 + (index % 5) * 220, y: 100 + Math.floor(index / 5) * 140 });
    changeGraph({ ...graph, nodes: [...graph.nodes, node] });
    setSelectedId(node.id);
  }

  function deleteSelected() {
    if (!graph || !selectedId) return;
    const connections = graph.edges.filter((edge) => edge.source === selectedId || edge.target === selectedId).length;
    if (connections > 0 && !window.confirm(`Remover este bloco e ${connections} conexão(ões)?`)) return;
    changeGraph(removeNode(graph, selectedId));
    setSelectedId(graph.entryNodeId);
  }

  function insertVariable(path: string) {
    if (!graph || !selectedId) return;
    const node = graph.nodes.find((item) => item.id === selectedId);
    if (!node || !["message", "question", "choice"].includes(node.type)) {
      void navigator.clipboard?.writeText(`{{${path}}}`);
      notify("Token copiado; selecione uma mensagem ou pergunta para inserir.");
      return;
    }
    const key = node.type === "message" ? "text" : "message";
    const current = typeof node.config[key] === "string" ? String(node.config[key]) : "";
    changeGraph(replaceNode(graph, { ...node, config: { ...node.config, [key]: `${current}{{${path}}}` } }));
  }

  function reloadConflict() {
    if (!conflict) return;
    setFlow(conflict);
    setGraph(conflict.draft_graph);
    setConflict(null);
    setSaveState("idle");
    setEditSequence(0);
    editSequenceRef.current = 0;
  }

  async function copyLocalChanges() {
    if (!graph) return;
    await navigator.clipboard.writeText(JSON.stringify(graph, null, 2));
    notify("Alterações locais copiadas.");
  }

  function leaveBuilder() {
    if (["dirty", "saving"].includes(saveState)
      && !window.confirm("Há alterações ainda não confirmadas no servidor. Sair mesmo assim?")) return;
    setFlow(null);
    setGraph(null);
    void loadIndex();
  }

  if (loading && !graph) return <PageLoader />;
  if (pilotBlocked) return (
    <section className="page page--narrow"><header className="page-header"><div><span className="eyebrow">Alpha controlado</span><h1>Builder visual</h1><p>O editor está pronto, mas este workspace ainda não está na lista piloto.</p></div></header><div className="notice-card"><GitBranch size={22} /><strong>Feature flag desabilitada</strong><p>Adicione o workspace a <code>flowBuilder.workspaceIds</code> em <code>FEATURE_FLAGS_JSON</code>. O runtime continua isolado pela flag própria.</p></div></section>
  );

  if (!flow || !graph || !catalog) return (
    <section className="page">
      <header className="page-header"><div><span className="eyebrow">Automações</span><h1>Fluxos</h1><p>Crie conversas determinísticas sem editar JSON.</p></div></header>
      <div className="flow-create-bar"><input aria-label="Nome do novo fluxo" placeholder="Ex.: Captura de cupom" value={newName} onChange={(event) => setNewName(event.target.value)} /><button className="button button--primary" disabled={creating || newName.trim().length < 2} onClick={() => void createFlow()}>{creating ? <Loader2 className="spin" size={16} /> : <Plus size={16} />}Novo fluxo</button></div>
      {flows.length === 0 ? <EmptyState title="Nenhum fluxo ainda" copy="Crie o primeiro fluxo para abrir o canvas." /> : (
        <div className="flow-list">{flows.map((item) => <button key={item.id} className="flow-list__item" onClick={() => void openFlow(item.id)}><span className="flow-list__icon"><GitBranch size={20} /></span><span><strong>{item.name}</strong><small>{item.description || "Sem descrição"}</small></span><span className={`flow-status flow-status--${item.status}`}>{item.status}</span><time>{formatDate(item.updated_at, true)}</time></button>)}</div>
      )}
    </section>
  );

  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null;
  const issuesByNode = new Map<string, FlowValidation["errors"]>();
  for (const issue of [...(validation?.errors ?? []), ...(validation?.warnings ?? [])]) {
    if (!issue.nodeId) continue;
    issuesByNode.set(issue.nodeId, [...(issuesByNode.get(issue.nodeId) ?? []), issue]);
  }

  return (
    <section className="builder-page">
      <header className="builder-topbar">
        <button className="icon-button" onClick={leaveBuilder} aria-label="Voltar aos fluxos"><ChevronLeft size={19} /></button>
        <div className="builder-topbar__title"><strong>{flow.name}</strong><small>Draft r{flow.draft_revision}</small></div>
        <div className={`save-indicator save-indicator--${saveState}`} aria-live="polite">{saveState === "saving" ? <Loader2 className="spin" size={14} /> : saveState === "saved" ? <CheckCircle2 size={14} /> : saveState === "error" ? <AlertTriangle size={14} /> : <Save size={14} />}{saveState === "dirty" ? "Alterações pendentes" : saveState === "saving" ? "Salvando" : saveState === "saved" ? "Salvo" : saveState === "error" ? "Não salvo" : "Sem alterações"}</div>
        <button className="button button--secondary" onClick={() => setVariablesOpen((value) => !value)}><Variable size={16} />Variáveis</button>
        <button className="button button--primary" onClick={() => void validate()} disabled={["dirty", "saving"].includes(saveState)}><Search size={16} />Validar</button>
      </header>

      {conflict ? <div className="builder-conflict" role="alert"><AlertTriangle size={18} /><div><strong>Este draft mudou em outra sessão.</strong><span>Recarregue a revisão {conflict.draft_revision} ou copie suas alterações locais.</span></div><button className="button button--secondary" onClick={reloadConflict}><RefreshCw size={15} />Recarregar</button><button className="button button--secondary" onClick={() => void copyLocalChanges()}><Copy size={15} />Copiar alterações</button></div> : null}

      <div className="builder-layout">
        <aside className="builder-palette" aria-label="Blocos disponíveis">
          <strong>Blocos</strong>
          {ADDABLE_NODE_TYPES.map((type) => <button type="button" key={type} onClick={() => addNode(type)}><Box size={15} /><span>{NODE_LABELS[type]}</span><Plus size={13} /></button>)}
        </aside>

        <div className="builder-stage-wrap">
          <div className="builder-zoom-controls"><button className="icon-button" aria-label="Diminuir zoom" onClick={() => setViewport((value) => ({ ...value, scale: Math.max(.35, value.scale - .1) }))}><ZoomOut size={17} /></button><span>{Math.round(viewport.scale * 100)}%</span><button className="icon-button" aria-label="Aumentar zoom" onClick={() => setViewport((value) => ({ ...value, scale: Math.min(1.8, value.scale + .1) }))}><ZoomIn size={17} /></button><button className="icon-button" aria-label="Centralizar fluxo" onClick={() => setViewport({ x: 60, y: 60, scale: .85 })}><Focus size={17} /></button></div>
          <div
            className="builder-stage"
            onWheel={(event) => { event.preventDefault(); setViewport((value) => ({ ...value, scale: Math.max(.35, Math.min(1.8, value.scale - event.deltaY * .001)) })); }}
            onPointerDown={(event) => { if (event.target !== event.currentTarget) return; panRef.current = { clientX: event.clientX, clientY: event.clientY, x: viewport.x, y: viewport.y }; event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerMove={(event) => { if (!panRef.current) return; setViewport((value) => ({ ...value, x: panRef.current!.x + event.clientX - panRef.current!.clientX, y: panRef.current!.y + event.clientY - panRef.current!.clientY })); }}
            onPointerUp={() => { panRef.current = null; }}
          >
            <div className="builder-world" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}>
              <svg className="builder-edges" width="2600" height="1600" aria-hidden="true">{graph.edges.map((edge) => {
                const source = graph.nodes.find((node) => node.id === edge.source);
                const target = graph.nodes.find((node) => node.id === edge.target);
                if (!source || !target) return null;
                const x1 = source.position.x + 180, y1 = source.position.y + 40, x2 = target.position.x, y2 = target.position.y + 40;
                return <path key={edge.id} d={`M ${x1} ${y1} C ${x1 + 80} ${y1}, ${x2 - 80} ${y2}, ${x2} ${y2}`} />;
              })}</svg>
              {graph.nodes.map((node) => <button
                type="button" key={node.id}
                className={`builder-node builder-node--${node.type} ${selectedId === node.id ? "builder-node--selected" : ""} ${issuesByNode.has(node.id) ? "builder-node--invalid" : ""}`}
                style={{ transform: `translate(${node.position.x}px, ${node.position.y}px)` }}
                onClick={() => setSelectedId(node.id)}
                onPointerDown={(event) => { event.stopPropagation(); dragRef.current = { nodeId: node.id, clientX: event.clientX, clientY: event.clientY, x: node.position.x, y: node.position.y }; event.currentTarget.setPointerCapture(event.pointerId); setSelectedId(node.id); }}
                onPointerMove={(event) => { const drag = dragRef.current; if (!drag || drag.nodeId !== node.id) return; const position = { x: Math.max(0, drag.x + (event.clientX - drag.clientX) / viewport.scale), y: Math.max(0, drag.y + (event.clientY - drag.clientY) / viewport.scale) }; changeGraph((current) => replaceNode(current, { ...node, position })); }}
                onPointerUp={() => { dragRef.current = null; }}
              ><span className="builder-node__type">{node.type}</span><strong>{node.name}</strong><small>{node.id}</small>{issuesByNode.has(node.id) ? <span className="builder-node__error"><AlertTriangle size={13} />Revisar</span> : null}</button>)}
            </div>
          </div>
          {validation ? <div className="builder-validation-panel"><strong>{validation.valid ? "Pronto para publicar" : `${validation.errors.length} erros`}</strong>{[...validation.errors, ...validation.warnings].map((issue, index) => <button key={`${issue.code}-${index}`} onClick={() => issue.nodeId && setSelectedId(issue.nodeId)}><span>{issue.severity === "error" ? "Erro" : "Aviso"}</span>{issue.code}: {issue.message}</button>)}</div> : null}
        </div>

        {selected ? <NodeInspector
          node={selected} nodes={graph.nodes} catalog={catalog}
          issues={issuesByNode.get(selected.id) ?? []}
          onChange={(node) => changeGraph(replaceNode(graph, node))}
          onConnect={(port, target) => { const result = connectNodes(graph, selected.id, port, target); if (!result.error) changeGraph(result.graph); return result.error; }}
          onRemove={deleteSelected}
        /> : <aside className="builder-inspector"><EmptyState title="Selecione um bloco" copy="Clique em um bloco para editar suas propriedades." /></aside>}
      </div>

      {variablesOpen ? <aside className="variable-browser" aria-label="Navegador de variáveis"><header><div><Variable size={17} /><strong>Variáveis</strong></div><button className="icon-button" onClick={() => setVariablesOpen(false)} aria-label="Fechar">×</button></header>{Object.entries(catalog.variables.reduce<Record<string, BuilderCatalog["variables"]>>((groups, variable) => ({ ...groups, [variable.scope]: [...(groups[variable.scope] ?? []), variable] }), {})).map(([scope, variables]) => <section key={scope}><strong>{scope}</strong>{variables.map((variable) => <button key={`${scope}.${variable.key}`} disabled={variable.archived} onClick={() => insertVariable(`${scope}.${variable.key}`)}><span><code>{`{{${scope}.${variable.key}}}`}</code><small>{variable.label} · {variable.type}</small></span>{variable.sensitive ? <em>Cuidado: sensível</em> : null}</button>)}</section>)}</aside> : null}
    </section>
  );
}
