import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { nodePorts } from "../builder/model";
import type { BuilderCatalog, FlowNode, FlowValidationIssue } from "../types";

interface Props {
  node: FlowNode;
  nodes: FlowNode[];
  catalog: BuilderCatalog;
  issues: FlowValidationIssue[];
  onChange: (node: FlowNode) => void;
  onConnect: (port: string, targetId: string) => string | null;
  onRemove: () => void;
}

function text(value: unknown) { return typeof value === "string" ? value : ""; }
function number(value: unknown, fallback = 0) { return typeof value === "number" ? value : fallback; }
function array<T>(value: unknown) { return Array.isArray(value) ? value as T[] : []; }

export function NodeInspector({ node, nodes, catalog, issues, onChange, onConnect, onRemove }: Props) {
  const ports = useMemo(() => nodePorts(node), [node]);
  const [port, setPort] = useState(ports[0] ?? "next");
  const [target, setTarget] = useState("");
  const [connectionError, setConnectionError] = useState("");

  function updateConfig(patch: Record<string, unknown>) {
    onChange({ ...node, config: { ...node.config, ...patch } });
  }

  function connect() {
    const error = onConnect(port, target);
    setConnectionError(error ?? "");
    if (!error) setTarget("");
  }

  const activeFields = catalog.fields.filter((field) => !field.is_archived);
  const activeTags = catalog.tags.filter((tag) => !tag.archived_at);
  const variablePaths = catalog.variables.filter((variable) => !variable.archived)
    .map((variable) => `${variable.scope}.${variable.key}`);

  return (
    <aside className="builder-inspector" aria-label={`Propriedades de ${node.name}`}>
      <div className="builder-inspector__header">
        <div><small>{node.type}</small><strong>{node.name}</strong></div>
        {node.type !== "start" ? (
          <button className="icon-button icon-button--danger" type="button" onClick={onRemove} aria-label="Remover nó">
            <Trash2 size={17} />
          </button>
        ) : null}
      </div>

      {issues.length > 0 ? (
        <div className="builder-node-issues" role="alert">
          {issues.map((issue, index) => <span key={`${issue.code}-${index}`}>{issue.code}: {issue.message}</span>)}
        </div>
      ) : null}

      <label className="field"><span>Nome do bloco</span><input value={node.name} maxLength={100} onChange={(event) => onChange({ ...node, name: event.target.value })} /></label>

      {node.type === "message" ? <>
        <label className="field"><span>Mensagem</span><textarea value={text(node.config.text)} onChange={(event) => updateConfig({ text: event.target.value })} /></label>
        <MissingVariableSelect value={text(node.config.onMissingVariable)} onChange={(value) => updateConfig({ onMissingVariable: value })} />
      </> : null}

      {node.type === "question" ? <>
        <label className="field"><span>Pergunta</span><textarea value={text(node.config.message)} onChange={(event) => updateConfig({ message: event.target.value })} /></label>
        <label className="field"><span>Tipo de resposta</span><select value={text(node.config.answerType)} onChange={(event) => updateConfig({ answerType: event.target.value })}>
          {["text","number","boolean","date","datetime","phone","email","url","image"].map((type) => <option key={type} value={type}>{type}</option>)}
        </select></label>
        <label className="field"><span>Salvar em</span><select value={text(node.config.saveTo)} onChange={(event) => updateConfig({ saveTo: event.target.value })}>
          <option value="execution.answer">execution.answer</option>
          <option value="execution.proof_media">execution.proof_media</option>
          {activeFields.map((field) => <option key={field.id} value={`contact.${field.key}`}>contact.{field.key} · {field.label}</option>)}
        </select></label>
        <label className="field"><span>Resposta inválida</span><textarea value={text(node.config.invalidReply)} onChange={(event) => updateConfig({ invalidReply: event.target.value })} /></label>
      </> : null}

      {node.type === "choice" ? (
        <ChoiceEditor node={node} updateConfig={updateConfig} />
      ) : null}

      {node.type === "condition" ? (
        <ConditionEditor node={node} variables={variablePaths} updateConfig={updateConfig} />
      ) : null}

      {node.type === "action" ? (
        <ActionEditor node={node} fields={activeFields} tags={activeTags} updateConfig={updateConfig} />
      ) : null}

      {node.type === "delay" ? <>
        <label className="field"><span>Modo</span><select value={text(node.config.mode)} onChange={(event) => updateConfig(event.target.value === "relative" ? { mode: "relative", seconds: 3600 } : { mode: "absolute", at: new Date(Date.now() + 3600000).toISOString(), timezone: "America/Sao_Paulo" })}>
          <option value="relative">Duração</option><option value="absolute">Data absoluta</option>
        </select></label>
        {node.config.mode === "relative" ? (
          <label className="field"><span>Segundos</span><input type="number" min={1} max={31536000} value={number(node.config.seconds, 3600)} onChange={(event) => updateConfig({ seconds: Number(event.target.value) })} /></label>
        ) : <>
          <label className="field"><span>Data ISO com offset</span><input value={text(node.config.at)} onChange={(event) => updateConfig({ at: event.target.value })} /></label>
          <label className="field"><span>Timezone</span><input value={text(node.config.timezone)} onChange={(event) => updateConfig({ timezone: event.target.value })} /></label>
        </>}
      </> : null}

      {node.type === "webhook" ? <>
        <label className="field"><span>URL HTTPS</span><input type="url" value={text(node.config.url)} onChange={(event) => updateConfig({ url: event.target.value })} /></label>
        <label className="field"><span>Método</span><select value={text(node.config.method)} onChange={(event) => updateConfig({ method: event.target.value })}>{["GET","POST","PUT","PATCH"].map((method) => <option key={method}>{method}</option>)}</select></label>
        <label className="field"><span>Timeout (ms)</span><input type="number" min={100} max={10000} value={number(node.config.timeoutMs, 5000)} onChange={(event) => updateConfig({ timeoutMs: Number(event.target.value) })} /></label>
        <p className="field-help">Headers secretos são escolhidos pelo ID da credencial e nunca aparecem aqui.</p>
      </> : null}

      {node.type === "subflow" ? (
        <label className="field"><span>Versão publicada</span><select value={text(node.config.flowVersionId)} onChange={(event) => updateConfig({ flowVersionId: event.target.value })}>
          <option value="">Selecione…</option>
          {catalog.subflowVersions.map((version) => <option key={version.id} value={version.id}>{version.flowId.slice(0, 8)} · v{version.versionNumber}</option>)}
        </select></label>
      ) : null}

      {node.type === "human_handoff" ? <>
        <label className="field"><span>Motivo</span><textarea value={text(node.config.reason)} onChange={(event) => updateConfig({ reason: event.target.value })} /></label>
        <label className="field"><span>Fila</span><input value={text(node.config.queue)} onChange={(event) => updateConfig({ queue: event.target.value })} /></label>
      </> : null}

      {node.type === "end" ? (
        <label className="field"><span>Motivo de conclusão</span><input value={text(node.config.reason)} onChange={(event) => updateConfig({ reason: event.target.value })} /></label>
      ) : null}

      {ports.length > 0 ? (
        <section className="builder-connect-panel">
          <strong>Conectar saída</strong>
          <label className="field"><span>Porta</span><select value={ports.includes(port) ? port : ports[0]} onChange={(event) => setPort(event.target.value)}>{ports.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="field"><span>Destino</span><select value={target} onChange={(event) => setTarget(event.target.value)}><option value="">Selecione…</option>{nodes.filter((item) => item.id !== node.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {connectionError ? <p className="form-error">{connectionError}</p> : null}
          <button className="button button--secondary" type="button" onClick={connect} disabled={!target}>Conectar</button>
        </section>
      ) : null}
    </aside>
  );
}

function MissingVariableSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="field"><span>Se faltar variável</span><select value={value || "fail"} onChange={(event) => onChange(event.target.value)}><option value="fail">Bloquear envio</option><option value="empty">Usar vazio</option></select></label>;
}

function ChoiceEditor({ node, updateConfig }: { node: FlowNode; updateConfig: (patch: Record<string, unknown>) => void }) {
  const options = array<{ id: string; label: string; value: string }>(node.config.options);
  const update = (index: number, patch: Partial<(typeof options)[number]>) => updateConfig({ options: options.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
  return <>
    <label className="field"><span>Mensagem</span><textarea value={text(node.config.message)} onChange={(event) => updateConfig({ message: event.target.value })} /></label>
    <span className="field-label">Opções</span>
    {options.map((option, index) => <div className="builder-inline-row" key={option.id}>
      <input aria-label={`Label da opção ${index + 1}`} value={option.label} onChange={(event) => update(index, { label: event.target.value })} />
      <input aria-label={`Valor da opção ${index + 1}`} value={option.value} onChange={(event) => update(index, { value: event.target.value })} />
      <button type="button" className="icon-button" aria-label="Remover opção" disabled={options.length <= 2} onClick={() => updateConfig({ options: options.filter((_, itemIndex) => itemIndex !== index) })}><Trash2 size={15} /></button>
    </div>)}
    <button type="button" className="text-button" onClick={() => updateConfig({ options: [...options, { id: `option_${options.length + 1}`, label: `Opção ${options.length + 1}`, value: `option_${options.length + 1}` }] })}><Plus size={14} />Adicionar opção</button>
    <label className="field"><span>Resposta não reconhecida</span><textarea value={text(node.config.invalidReply)} onChange={(event) => updateConfig({ invalidReply: event.target.value })} /></label>
  </>;
}

function ConditionEditor({ node, variables, updateConfig }: { node: FlowNode; variables: string[]; updateConfig: (patch: Record<string, unknown>) => void }) {
  const rules = array<{ id: string; left: string; operator: string; value?: unknown }>(node.config.rules);
  const update = (index: number, patch: Partial<(typeof rules)[number]>) => updateConfig({ rules: rules.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
  return <>
    <label className="field"><span>Combinação</span><select value={text(node.config.mode)} onChange={(event) => updateConfig({ mode: event.target.value })}><option value="all">Todas</option><option value="any">Qualquer</option></select></label>
    {rules.map((rule, index) => <div className="builder-rule" key={rule.id}>
      <select aria-label="Variável" value={rule.left} onChange={(event) => update(index, { left: event.target.value })}>{variables.map((value) => <option key={value}>{value}</option>)}</select>
      <select aria-label="Operador" value={rule.operator} onChange={(event) => update(index, { operator: event.target.value })}>{["equals","not_equals","contains","not_contains","starts_with","ends_with","greater_than","less_than","between","exists","not_exists","before","after","has_tag","not_has_tag"].map((value) => <option key={value}>{value}</option>)}</select>
      {!rule.operator.includes("exists") ? <input aria-label="Valor" value={text(rule.value)} onChange={(event) => update(index, { value: event.target.value })} /> : null}
    </div>)}
    <button type="button" className="text-button" onClick={() => updateConfig({ rules: [...rules, { id: `rule_${rules.length + 1}`, left: variables[0] ?? "execution.answer", operator: "exists" }] })}><Plus size={14} />Adicionar regra</button>
  </>;
}

function ActionEditor({ node, fields, tags, updateConfig }: { node: FlowNode; fields: BuilderCatalog["fields"]; tags: BuilderCatalog["tags"]; updateConfig: (patch: Record<string, unknown>) => void }) {
  const operations = array<Record<string, unknown>>(node.config.operations);
  const update = (index: number, patch: Record<string, unknown>) => updateConfig({ operations: operations.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
  return <>
    {operations.map((operation, index) => <div className="builder-rule" key={index}>
      <select aria-label="Tipo de ação" value={text(operation.type)} onChange={(event) => update(index, event.target.value.includes("tag") ? { type: event.target.value, tagId: tags[0]?.id ?? "" } : { type: event.target.value, fieldKey: fields[0]?.key ?? "" })}>{["set_field","unset_field","add_tag","remove_tag"].map((value) => <option key={value}>{value}</option>)}</select>
      {text(operation.type).includes("field") ? <select aria-label="Campo" value={text(operation.fieldKey)} onChange={(event) => update(index, { fieldKey: event.target.value })}>{fields.map((field) => <option key={field.id} value={field.key}>{field.label}</option>)}</select> : <select aria-label="Tag" value={text(operation.tagId)} onChange={(event) => update(index, { tagId: event.target.value })}>{tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select>}
      {operation.type === "set_field" ? <input aria-label="Valor" value={text(operation.value)} onChange={(event) => update(index, { value: event.target.value })} /> : null}
    </div>)}
    <button type="button" className="text-button" onClick={() => updateConfig({ operations: [...operations, { type: "set_field", fieldKey: fields[0]?.key ?? "", value: "" }] })}><Plus size={14} />Adicionar ação</button>
  </>;
}
