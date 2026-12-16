// F4 da SPEC t_1931a294 (cartão t_d346878e): chamadores de Excluir, Arquivar e Reabrir da ficha de locação.
// Contrato fixo da F1 (migration 20270430120000, README locacao-ciclo §F3/F4):
//  - locacao_excluir(id, revisao, confirmar jsonb, operacao) exige o booleano JSON `true` (nunca "true"/1/"on");
//  - locacao_arquivar(id, revisao, operacao) e locacao_reabrir(id, revisao, operacao);
//  - uma `operacao` (UUID) nova por intenção; se a resposta se perder, repetir OS MESMOS parâmetros (o banco devolve
//    o mesmo recibo/resultado); nunca reaplicar com revisão nova automaticamente;
//  - 42501 = negar sem revelar existência: a tela pede para atualizar a ficha;
//  - locacao_recibo(recibo) devolve só {estado} da limpeza ao solicitante.
// A revisão vem de `ciclo.revisao` (detalhe/lista). Ela não autoriza nada: papel, etapa e prova de envio são do banco.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as unknown as SupabaseClient;

export type AcaoCiclo = "excluir" | "arquivar" | "reabrir";

/** Intenção imutável: mesma operação + mesma revisão para toda repetição após resposta perdida. */
export type IntencaoCiclo = Readonly<{
  acao: AcaoCiclo;
  id: string;
  revisao: string;
  operacao: string;
}>;

export type ResultadoCiclo =
  | { ok: true; situacao: "excluida"; recibo: string }
  | { ok: true; situacao: "arquivada" | "ativa"; revisao: string | null; reativada: boolean };

/** Por que a ação não terminou: a tela escolhe a saída (atualizar, verificar, tentar de novo). */
export type MotivoFalha = "negado" | "rede" | "ocupada" | "outro";

export class FalhaCiclo extends Error {
  constructor(
    readonly motivo: MotivoFalha,
    message: string,
  ) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function novaIntencao(acao: AcaoCiclo, id: string, revisao: string | null): IntencaoCiclo {
  if (!revisao || !UUID_RE.test(revisao) || !UUID_RE.test(id))
    throw new FalhaCiclo("negado", "Atualize a ficha antes de continuar.");
  return Object.freeze({ acao, id, revisao, operacao: uuid4() });
}

function uuid4(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function lerResultado(acao: AcaoCiclo, data: unknown): ResultadoCiclo {
  const o = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!o || o.ok !== true) throw new FalhaCiclo("outro", "Não foi possível confirmar o resultado.");
  if (acao === "excluir") {
    if (o.situacao !== "excluida" || typeof o.recibo !== "string" || !UUID_RE.test(o.recibo))
      throw new FalhaCiclo("outro", "Não foi possível confirmar o resultado.");
    return { ok: true, situacao: "excluida", recibo: o.recibo };
  }
  const esperado = acao === "arquivar" ? "arquivada" : "ativa";
  if (o.situacao !== esperado)
    throw new FalhaCiclo("outro", "Não foi possível confirmar o resultado.");
  return {
    ok: true,
    situacao: esperado,
    revisao: typeof o.revisao === "string" && UUID_RE.test(o.revisao) ? o.revisao : null,
    reativada: o.reativada === true,
  };
}

/** Executa (ou repete, com os mesmos parâmetros) a intenção. Sem retry automático. */
export async function executarCiclo(x: IntencaoCiclo): Promise<ResultadoCiclo> {
  const args =
    x.acao === "excluir"
      ? { id: x.id, revisao: x.revisao, confirmar: true, operacao: x.operacao }
      : { id: x.id, revisao: x.revisao, operacao: x.operacao };
  const nome =
    x.acao === "excluir"
      ? "locacao_excluir"
      : x.acao === "arquivar"
        ? "locacao_arquivar"
        : "locacao_reabrir";
  let resp: { data: unknown; error: { code?: string; message?: string } | null; status: number };
  try {
    resp = (await db.rpc(nome, args)) as typeof resp;
  } catch {
    throw new FalhaCiclo("rede", "Sem resposta do servidor.");
  }
  const { data, error, status } = resp;
  if (error) {
    // supabase-js devolve status 0 quando o fetch falhou (sem resposta): o efeito pode ter ocorrido.
    if (!status) throw new FalhaCiclo("rede", "Sem resposta do servidor.");
    if (error.code === "42501")
      throw new FalhaCiclo("negado", "Atualize a ficha antes de continuar.");
    if (error.code === "55000")
      throw new FalhaCiclo("ocupada", "Há um envio em curso. Tente novamente.");
    throw new FalhaCiclo("outro", "Não foi possível concluir.");
  }
  return lerResultado(x.acao, data);
}

export type EstadoLimpeza = "pendente" | "em_curso" | "falhou" | "concluida";

/** Estado da limpeza dos arquivos, só para quem pediu a exclusão. Erro = estado desconhecido (sem inventar). */
export async function lerRecibo(recibo: string): Promise<EstadoLimpeza | null> {
  try {
    const { data, error } = await db.rpc("locacao_recibo", { recibo });
    if (error) return null;
    const e = (data as { estado?: unknown } | null)?.estado;
    return e === "pendente" || e === "em_curso" || e === "falhou" || e === "concluida" ? e : null;
  } catch {
    return null;
  }
}
