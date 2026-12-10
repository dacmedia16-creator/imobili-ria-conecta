/**
 * Metas 2027 — Corretor × Imobiliária, fatia F3 (cartão t_eb423a31; SPEC t_5dadbee1 §3 R3/R4/R8/R10, §5, §9).
 * Edição + histórico. Puro (sem React): a tela só chama o que está aqui.
 *
 * - Grava pela RPC da F1 `metas_quadro_ajustar(_corretor, _ano, _campo, _valor)` (migration 20270328130000, já no ar).
 *   O payload leva SÓ corretor, ano, campo e valor: papel, organização e autor são decididos pelo servidor (D8).
 * - Quem pode: o banco decide (diretoria = qualquer corretor da imobiliária; gestor/TL = só a própria equipe; os
 *   demais = 42501, nada gravado). A tela só oferece o campo para quem ela já mostra (mesmo escopo).
 * - _valor null = apagar o ajuste (volta ao original, R4).
 * - Recálculo de VGV/VGC ao mexer em transações/ticket é feito NO SERVIDOR (decisão de Denis 09/12, regra do Meu
 *   Plano); a tela não refaz conta nenhuma: depois de salvar, ela usa o que o banco devolveu e relê os ajustes.
 * - Nenhum aviso comparando VGV com transações × ticket (mesma decisão).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import {
  COLUNAS,
  FormatoInesperado,
  PAPEL_ROTULO,
  dataHoraSP,
  formatar,
  normalizarAjustesRpc,
  type Coluna,
  type PapelAjuste,
} from "./CorretorXImobiliariaCalc";

// Tetos iguais aos do banco (R10 / CHECKs da F1).
const TETO: Record<Coluna, { max: number; inclusivo: boolean }> = {
  captacoes: { max: 1_000_000, inclusivo: true },
  transacoes: { max: 1_000_000, inclusivo: true },
  ticket: { max: 1e10, inclusivo: true },
  vgv: { max: 1e14, inclusivo: false },
  vgc: { max: 1e12, inclusivo: false },
};

export const ehQuantidade = (k: Coluna) => COLUNAS.find((c) => c.k === k)!.tipo === "qtd";

export type Leitura = { ok: true; valor: number | null } | { ok: false; motivo: string };

/**
 * Lê o número digitado no jeito brasileiro: "3.640.000", "3640000", "3.640.000,50", "R$ 450.000". Vazio = apagar o
 * ajuste (null). Ponto = milhar; vírgula = decimal. Captações e transações só aceitam número inteiro.
 */
export function lerNumeroBr(k: Coluna, texto: string): Leitura {
  // Só o campo realmente vazio apaga o ajuste. "R$" sozinho (sem número) é erro: nunca vira apagar (R4/R11).
  if (texto.trim() === "") return { ok: true, valor: null };
  const t = texto.replace(/R\$/gi, "").replace(/\s+/g, "");
  if (t === "")
    return { ok: false, motivo: "Digite o valor, ou apague tudo para voltar ao original." };
  if (t.startsWith("-")) return { ok: false, motivo: "O valor não pode ser negativo." };
  // Só dígitos, pontos de milhar e no máximo uma vírgula decimal (com 1 ou 2 casas).
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(t))
    return { ok: false, motivo: "Digite só números, como 450.000 ou 450.000,50." };
  const v = Number(t.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(v)) return { ok: false, motivo: "Digite só números." };
  if (ehQuantidade(k) && !Number.isInteger(v))
    return { ok: false, motivo: "Use um número inteiro (sem vírgula)." };
  const teto = TETO[k];
  if (teto.inclusivo ? v > teto.max : v >= teto.max)
    return { ok: false, motivo: "Valor acima do limite." };
  return { ok: true, valor: v };
}

/** Valor atual no campo, no formato brasileiro sem "R$" (ex.: 4680000 → "4.680.000"; 450000.5 → "450.000,50"). */
export function paraCampo(v: number | null): string {
  if (v == null) return "";
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(v);
}

/** Linha de ajuste que o banco devolve depois de gravar (o mesmo contrato lido por metas_quadro_ajustes_ler). */
export type AjusteGravado = Record<string, unknown> & { user_id: string };

export type ErroGravar = { code: string | null; texto: string };

/** Texto claro para o erro ao salvar. O valor digitado continua no campo (R11). */
export function textoErroGravar(code: string | null): string {
  if (code === "42501") return "Você não pode ajustar este corretor. Nada foi gravado.";
  if (code === "22023") return "Valor fora do permitido. Nada foi gravado.";
  return "Não consegui salvar agora. O valor digitado continua aqui; toque em OK para tentar de novo.";
}

/**
 * Nome de quem fez o último ajuste, a partir da resposta da F1 (R8/R11). Só diz "Você" quando ESTA chamada gravou
 * (alterado:true → updated_by = quem chamou). Com alterado:false a linha é de outra gravação: mantém o nome só se
 * for a mesma autoria já lida (mesmo updated_by e updated_at); senão fica sem nome ("Alguém da imobiliária") até a
 * releitura confirmar. Nunca atribui ao usuário atual um ajuste que ele não fez.
 */
export function nomeDaAutoria(
  resp: Record<string, unknown>,
  conhecido: { updated_by?: unknown; updated_at?: unknown; updated_by_nome?: unknown } | undefined,
): string | null {
  if (resp.alterado === true) return "Você";
  if (
    conhecido &&
    typeof resp.updated_by === "string" &&
    conhecido.updated_by === resp.updated_by &&
    typeof conhecido.updated_at === "string" &&
    typeof resp.updated_at === "string" &&
    new Date(conhecido.updated_at).getTime() === new Date(resp.updated_at).getTime() &&
    typeof conhecido.updated_by_nome === "string"
  )
    return conhecido.updated_by_nome;
  return null;
}

/**
 * Grava UM campo de UM corretor. Lança ErroGravar. Devolve a linha gravada já conferida (mesmo contrato da leitura),
 * ou null se o banco respondeu em formato inesperado (a tela relê os ajustes). `conhecido` = linha de ajuste que a
 * tela já tinha deste corretor (para não trocar a autoria por "Você" quando nada foi gravado).
 */
export async function ajustarMeta(
  db: SupabaseClient,
  corretor: string,
  campo: Coluna,
  valor: number | null,
  conhecido?: Record<string, unknown>,
): Promise<AjusteGravado | null> {
  const { data, error } = await db.rpc("metas_quadro_ajustar", {
    _corretor: corretor,
    _ano: ANO_PLANO,
    _campo: campo,
    _valor: valor,
  });
  if (error) {
    const code = (error as { code?: string }).code ?? null;
    throw { code, texto: textoErroGravar(code) } satisfies ErroGravar;
  }
  try {
    const resp = data as Record<string, unknown>;
    if (resp.alterado !== true && resp.alterado !== false) return null; // fora do contrato: relê
    const linha = { ...resp, updated_by_nome: nomeDaAutoria(resp, conhecido) };
    const m = normalizarAjustesRpc({ ajustes: [linha] });
    const a = m.get(corretor);
    return a ? (a as AjusteGravado) : null;
  } catch {
    return null;
  }
}

// --- Histórico (quem, quando, antes → depois) ------------------------------------------------------------------

export type ItemHistorico = {
  campo: Coluna;
  antes: number | null;
  depois: number | null;
  porNome: string;
  papel: PapelAjuste;
  origem: "manual" | "recalculado";
  em: string;
};

const ehObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const numOuNulo = (v: unknown): number | null | undefined => {
  if (v === null) return null;
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0)
    return Number(v);
  return undefined; // fora do contrato
};

/** Confere o contrato de metas_quadro_historico_ler ({ ano, itens: [...] }). Fora do contrato = erro (R11). */
export function normalizarHistorico(x: unknown, corretor: string): ItemHistorico[] {
  const errado = () => new FormatoInesperado("do histórico");
  if (!ehObj(x) || !Array.isArray(x.itens)) throw errado();
  return x.itens.map((i) => {
    if (!ehObj(i) || i.user_id !== corretor) throw errado();
    const campo = i.campo;
    if (!COLUNAS.some((c) => c.k === campo)) throw errado();
    const antes = numOuNulo(i.valor_antes);
    const depois = numOuNulo(i.valor_depois);
    if (antes === undefined || depois === undefined) throw errado();
    const papel = i.por_papel;
    if (papel !== "diretoria" && papel !== "gestor" && papel !== "tl") throw errado();
    if (i.origem !== "manual" && i.origem !== "recalculado") throw errado();
    if (typeof i.em !== "string" || Number.isNaN(new Date(i.em).getTime())) throw errado();
    if (i.por_nome != null && typeof i.por_nome !== "string") throw errado();
    return {
      campo: campo as Coluna,
      antes,
      depois,
      porNome: (i.por_nome as string | null)?.trim() || "Alguém da imobiliária",
      papel,
      origem: i.origem,
      em: i.em,
    };
  });
}

export async function lerHistorico(db: SupabaseClient, corretor: string): Promise<ItemHistorico[]> {
  const { data, error } = await db.rpc("metas_quadro_historico_ler", {
    _ano: ANO_PLANO,
    _corretor: corretor,
  });
  if (error) throw error;
  return normalizarHistorico(data, corretor);
}

const BRL_CENTAVOS = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "09/12 10:14 · Diretora (Diretoria) · VGV: R$ 4.680.000 → R$ 3.640.000". Vazio = "original". */
export function textoItemHistorico(i: ItemHistorico): {
  quando: string;
  quem: string;
  mudanca: string;
} {
  const rotulo = COLUNAS.find((c) => c.k === i.campo)!.rotulo;
  // R8: o antes → depois mostra o valor gravado de verdade, com centavos quando houver (100,01 → 100,02).
  const v = (x: number | null) =>
    x == null
      ? "original"
      : !ehQuantidade(i.campo) && !Number.isInteger(x)
        ? BRL_CENTAVOS.format(x)
        : formatar(i.campo, x);
  return {
    quando: dataHoraSP(i.em),
    quem: `${i.porNome} (${PAPEL_ROTULO[i.papel]})`,
    mudanca: `${rotulo}: ${v(i.antes)} → ${v(i.depois)}${i.origem === "recalculado" ? " (recalculado)" : ""}`,
  };
}
