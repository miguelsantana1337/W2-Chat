import { Router } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";

const onboardingHelp = {
  version: 1,
  policy: "O progresso é calculado no servidor a partir do estado persistido; dispensar a ajuda não altera a operação.",
  sections: [
    { key: "workspace", title: "Workspace", guidance: "Confirme nome, timezone, locale e membros autorizados." },
    { key: "connection", title: "Conexão", guidance: "Conecte uma conta profissional elegível pelo OAuth guiado e valide a saúde do webhook." },
    { key: "draft", title: "Draft", guidance: "Parta de um template ou crie um fluxo com início, mensagens, decisões e fim." },
    { key: "controlled_test", title: "Teste controlado", guidance: "Simule primeiro e use apenas destinatário sintético/allowlisted no teste real." },
    { key: "publication", title: "Publicação", guidance: "Corrija validações bloqueantes e publique uma versão imutável." },
    { key: "activation", title: "Ativação", guidance: "Associe trigger e campanha à versão aprovada e monitore saúde e execução." },
  ],
};

export function statusRouter(db: SupabaseClient) {
  const router = Router();
  router.get("/", async (_req, res, next) => {
    try {
      const incidents = await db.from("public_status_incidents")
        .select("incident_key,title,public_summary,status,severity,started_at,resolved_at,updated_at")
        .order("started_at", { ascending: false }).limit(20);
      if (incidents.error) throw incidents.error;
      const rows = incidents.data ?? [];
      res.json({ status: rows.some((item) => item.status !== "resolved") ? "degraded" : "operational",
        updatedAt: new Date().toISOString(), incidents: rows });
    } catch (error) { next(error); }
  });
  router.get("/docs/onboarding-v1", (_req, res) => res.json(onboardingHelp));
  return router;
}
