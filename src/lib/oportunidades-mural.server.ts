import type { SupabaseClient } from "@supabase/supabase-js";
import {
  VALIDADE_DIAS,
  captureCandidate,
  pairKey,
  type CaptureCandidate,
  type OpportunityPost,
} from "@/lib/oportunidades";

type PostRow = Omit<OpportunityPost, "valor_min" | "valor_max" | "valor"> & {
  valor_min: number | string | null;
  valor_max: number | string | null;
  valor: number | string | null;
};

const num = (v: number | string | null) => (v == null ? null : Number(v));

export type MuralDaOrg = {
  posts: OpportunityPost[];
  captures: CaptureCandidate[];
  hidden: Set<string>;
};

/**
 * Lê, com service_role, o que o cruzamento precisa de UMA imobiliária: posts (com o autor),
 * captações aprovadas (só os campos do encaixe) e pares "não encaixa". Usado pelo mural
 * (encaixesDoMural) e pelo botão "Falar com o corretor" (contatoDoEncaixe), para os dois
 * refazerem exatamente o mesmo filtro (SPEC t_041fa6ab §3.6). Não lê telefone.
 */
export async function lerMuralDaOrg(admin: SupabaseClient, orgId: string): Promise<MuralDaOrg> {
  const desde = new Date(Date.now() - (VALIDADE_DIAS + 2) * 86_400_000).toISOString();
  const [p, c, h] = await Promise.all([
    admin
      .from("opportunity_posts")
      .select(
        "id,kind,tipo,finalidade,bairro,valor_min,valor_max,valor,corretor,texto,posted_at,author_profile_id",
      )
      .eq("organization_id", orgId)
      .in("kind", ["procura", "oferta"])
      .gte("posted_at", desde)
      .order("posted_at", { ascending: false })
      .limit(500),
    // Só os campos do encaixe: nada de endereço, proprietário ou documentos.
    admin
      .from("exclusive_captures")
      .select(
        "id,captor_id,broker_name,tipo_imovel:form_data->imovel->>tipo_imovel,bairro:form_data->imovel->>bairro,municipio:form_data->imovel->>municipio,valor_imovel:form_data->imovel->>valor_imovel,quartos:form_data->ficha->>quartos",
      )
      .eq("organization_id", orgId)
      .eq("status", "aprovada")
      .is("archived_at", null)
      .is("discarded_at", null),
    admin.from("opportunity_hidden_pairs").select("post_id,target_id").eq("organization_id", orgId),
  ]);
  if (p.error || c.error || h.error) throw new Error("Não foi possível calcular os encaixes.");

  const capRows = (c.data ?? []) as {
    id: string;
    captor_id: string;
    broker_name: string | null;
    tipo_imovel: string | null;
    bairro: string | null;
    municipio: string | null;
    valor_imovel: string | null;
    quartos: string | null;
  }[];
  const semNome = [
    ...new Set(capRows.filter((r) => !r.broker_name?.trim()).map((r) => r.captor_id)),
  ];
  const nomes = new Map<string, string | null>();
  if (semNome.length) {
    const { data: profs } = await admin
      .from("profiles")
      .select("id,nome")
      .eq("organization_id", orgId)
      .in("id", semNome);
    for (const x of (profs ?? []) as { id: string; nome: string | null }[]) nomes.set(x.id, x.nome);
  }
  const captures = capRows.map((r) =>
    captureCandidate({
      ...r,
      captor_nome: r.broker_name?.trim() || nomes.get(r.captor_id) || null,
    }),
  );
  const posts: OpportunityPost[] = ((p.data ?? []) as PostRow[]).map((r) => ({
    ...r,
    valor_min: num(r.valor_min),
    valor_max: num(r.valor_max),
    valor: num(r.valor),
  }));
  const hidden = new Set(
    ((h.data ?? []) as { post_id: string; target_id: string }[]).map((x) =>
      pairKey(x.post_id, x.target_id),
    ),
  );
  return { posts, captures, hidden };
}
