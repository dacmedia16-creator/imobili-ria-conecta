// Visitas e pesquisas do Visita MAX -> Feedback ao Proprietário (fase 1, t_d3ea95ad; só captação, t_a86cb8b7).
// Mesmo canal HMAC do cadastro: a cada rodada manda ao Visita as captações ATIVAS da imobiliária (lista da
// Nova Ficha), pede o lote pendente de cada imobiliária ligada (sync_org_map.visita_visitas), grava no ADM
// (visita_visitas_gravar: liga pela captação escolhida na lista ou por rua + número com UMA única captação
// ativa; anúncio não liga) e confirma ao Visita as versões gravadas. Idempotente nas duas pontas:
// se a confirmação falhar, a próxima rodada traz o mesmo lote e o ADM só reconfirma (versão igual não muda).
import { assinarPedido, modoEfetivo, type Ambiente, type Mapa, type Modo } from "./core.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente supabase-js da edge function
type Admin = any;

export type ResumoVisitas = {
  adm_org_id: string;
  modo: Modo;
  recebidas: number;
  gravadas: number;
  removidas: number;
  sem_ligacao: number;
  repetidas: number;
  invalidas: number;
  confirmadas: number;
  erro: string | null;
  /** Visitas antigas (ligadas a anúncio) só atualizadas, sem apagar (t_a86cb8b7). */
  historico?: number;
  /** Captações ativas enviadas ao Visita nesta rodada (null = não enviou). */
  captacoes?: number | null;
  erro_captacoes?: string | null;
};

/** Únicos campos de captação que podem sair para o Visita (nada de proprietário, CPF, telefone ou valores). */
export const CAMPOS_CAPTACAO = [
  "captacao_id",
  "adm_captor_id",
  "codigo",
  "tipo",
  "endereco",
  "bairro",
  "cidade",
] as const;

export function limparCaptacao(bruto: Record<string, unknown>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const k of CAMPOS_CAPTACAO) {
    const v = bruto?.[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  return /^[0-9a-f-]{36}$/i.test(out.captacao_id ?? "") ? out : null;
}

/** Lê as captações ativas da imobiliária (visita_captacoes_lista) e manda ao Visita. Só no modo live. */
export async function enviarCaptacoes(admin: Admin, amb: Ambiente, mapa: Mapa, modo: Modo) {
  const { data, error } = await admin.rpc("visita_captacoes_lista", { _org: mapa.adm_org_id });
  if (error) throw new Error(`lista: ${String(error.message ?? "erro").slice(0, 120)}`);
  const itens = (Array.isArray(data) ? data : [])
    .map((c: Record<string, unknown>) => limparCaptacao(c))
    .filter(Boolean);
  if (modo !== "live") return null;
  const r = await pedir(amb, {
    acao: "captacoes",
    modo,
    org_id: mapa.visita_imobiliaria_id,
    itens,
  });
  return Number(r.recebidas ?? itens.length);
}

/** Imobiliárias que trazem visitas: Visita ligado, com imobiliária no Visita, chave visita_visitas e modo != off. */
export function mapasComVisitas(mapas: Array<Mapa & { visita_visitas?: boolean }>, geral: Modo) {
  return mapas.filter(
    (m) =>
      m.visita_visitas === true &&
      m.visita_enabled &&
      !!m.visita_imobiliaria_id &&
      modoEfetivo(geral, m.mode) !== "off",
  );
}

async function pedir(amb: Ambiente, dados: Record<string, unknown>) {
  const segredo = amb.segredos.visita;
  if (!segredo || segredo.length < 32) throw new Error("visita: segredo_nao_configurado");
  const { corpo, assinatura } = await assinarPedido(segredo, dados);
  const r = await amb.enviar("visita", corpo, assinatura);
  if (r.status !== 200 || !r.json || typeof r.json.resultado !== "string") {
    throw new Error(
      `http_${r.status}_${String(r.json?.error ?? "resposta_invalida").slice(0, 60)}`,
    );
  }
  return r.json;
}

/** Uma imobiliária: busca até `limite` itens, grava e confirma. Erro vira `erro` no resumo (não lança). */
export async function sincronizarVisitasOrg(
  admin: Admin,
  amb: Ambiente,
  mapa: Mapa,
  modo: Modo,
  limite = 100,
): Promise<ResumoVisitas> {
  const base: ResumoVisitas = {
    adm_org_id: mapa.adm_org_id,
    modo,
    recebidas: 0,
    gravadas: 0,
    removidas: 0,
    sem_ligacao: 0,
    repetidas: 0,
    invalidas: 0,
    confirmadas: 0,
    erro: null,
  };
  // t_a86cb8b7: antes das visitas, manda ao Visita a lista de captações ativas (fonte única da Nova Ficha).
  // Falha aqui não impede as visitas: o Visita segue com a última lista recebida.
  try {
    base.captacoes = await enviarCaptacoes(admin, amb, mapa, modo);
  } catch (err) {
    base.erro_captacoes = String((err as Error).message ?? err).slice(0, 200);
  }
  try {
    const lote = await pedir(amb, {
      acao: "visitas_lote",
      modo,
      org_id: mapa.visita_imobiliaria_id,
      limite,
    });
    const itens: unknown[] = Array.isArray(lote.itens) ? lote.itens : [];
    base.recebidas = itens.length;
    if (!itens.length || lote.resultado === "desligado") return base;
    // dry_run: só conta o que chegou, sem gravar nem confirmar.
    if (modo !== "live") return base;
    const { data, error } = await admin.rpc("visita_visitas_gravar", {
      _org: mapa.adm_org_id,
      _itens: itens,
    });
    if (error) throw new Error(`gravar: ${String(error.message ?? "erro").slice(0, 120)}`);
    const g = (data ?? {}) as Record<string, unknown>;
    base.gravadas = Number(g.gravadas ?? 0);
    base.removidas = Number(g.removidas ?? 0);
    base.sem_ligacao = Number(g.sem_ligacao ?? 0);
    base.repetidas = Number(g.repetidas ?? 0);
    base.invalidas = Number(g.invalidas ?? 0);
    base.historico = Number(g.historico ?? 0);
    const confirmar = Array.isArray(g.confirmar) ? g.confirmar : [];
    if (confirmar.length) {
      const c = await pedir(amb, {
        acao: "visitas_confirmar",
        modo,
        org_id: mapa.visita_imobiliaria_id,
        itens: confirmar,
      });
      base.confirmadas = Number(c.confirmados ?? 0);
    }
    return base;
  } catch (err) {
    base.erro = String((err as Error).message ?? err).slice(0, 300);
    return base;
  }
}

/** Rodada completa (ação 'visitas' do sync-satelites). Registra 1 linha por imobiliária no sync_log. */
export async function processarVisitas(admin: Admin, amb: Ambiente) {
  const { data: cfg, error: e1 } = await admin
    .from("sync_config")
    .select("mode")
    .eq("id", true)
    .maybeSingle();
  if (e1) throw new Error(`config: ${e1.message ?? "erro"}`);
  const geral = modoEfetivo(cfg?.mode);
  if (geral === "off") return { visitas: [] };
  const { data: mapas, error: e2 } = await admin.from("sync_org_map").select("*");
  if (e2) throw new Error(`mapa: ${e2.message ?? "erro"}`);
  const resumos: ResumoVisitas[] = [];
  for (const m of mapasComVisitas(mapas ?? [], geral)) {
    const r = await sincronizarVisitasOrg(admin, amb, m, modoEfetivo(geral, m.mode));
    resumos.push(r);
    // Só registra quando algo aconteceu (não enche o sync_log a cada 2 minutos).
    if (r.erro || r.recebidas || r.erro_captacoes) {
      await admin.from("sync_log").insert({
        adm_user_id: null,
        adm_org_id: m.adm_org_id,
        satelite: "visita",
        acao: "visitas",
        modo: r.modo,
        resultado: r.erro ? "erro" : r.modo === "live" ? "ok" : "simulado",
        detalhe: { ...r, erro: undefined },
        erro: r.erro,
      });
    }
  }
  return { visitas: resumos };
}
