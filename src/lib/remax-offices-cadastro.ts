import type { FetchLike } from "./remax-site";
import { checkOfficeOnSite, MAX_OFFICES, type OfficeCheck } from "./remax-offices";

/**
 * Código do escritório RE/MAX no CADASTRO de imobiliária nova (Denis 29/11, tópico 6238, t_7faf9125).
 *
 * Por que não usa a RPC remax_site_offices_set: ela grava na imobiliária de QUEM ESTÁ LOGADO
 * (current_org_id + auth.uid). No convite o dono ainda não tem login; no cadastro pela plataforma quem
 * está logado é o Denis (outra imobiliária). Então o servidor grava na tabela já existente
 * remax_site_offices com service_role, DEPOIS de criar a organização e com as mesmas regras da RPC:
 * só números > 0, no máximo 20, e um escritório não pode estar em duas imobiliárias (UNIQUE no banco;
 * aqui o conflito só é pulado, nunca tira o código da outra). Nenhuma mudança de banco/RPC.
 *
 * NUNCA lança: falha aqui não pode derrubar a criação da imobiliária.
 */

export type CadastroOfficesResult = {
  /** Códigos efetivamente gravados. */
  saved: number[];
  /** O site confirmou que não existem (não gravados). */
  notFound: number[];
  /** Já pertencem a outra imobiliária (não gravados). */
  inUse: number[];
  /** Falha ao gravar (banco fora, etc.): nada gravado. */
  failed: boolean;
  /** Frase curta para mostrar a quem cadastrou (null = nada informado). */
  message: string | null;
};

type InsertDb = {
  from: (table: string) => {
    upsert: (
      rows: Record<string, unknown>[],
      opts: { onConflict: string; ignoreDuplicates: boolean },
    ) => {
      select: (cols: string) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
};

const DEPOIS = "Cadastre depois em Dados da imobiliária.";

export function cadastroOfficesMessage(r: Omit<CadastroOfficesResult, "message">): string {
  if (r.failed) return `Não foi possível salvar o código RE/MAX agora. ${DEPOIS}`;
  const partes: string[] = [];
  if (r.saved.length) partes.push(`Código RE/MAX salvo: ${r.saved.join(", ")}.`);
  if (r.notFound.length)
    partes.push(`Não encontrado no site RE/MAX (não salvo): ${r.notFound.join(", ")}.`);
  if (r.inUse.length)
    partes.push(`Já cadastrado em outra imobiliária (não salvo): ${r.inUse.join(", ")}.`);
  if (r.notFound.length || r.inUse.length) partes.push(DEPOIS);
  return partes.join(" ");
}

/**
 * Confere no site (mesma conferência do #438) e grava os códigos da imobiliária recém-criada.
 * Site fora do ar NÃO impede gravar; só "não encontrado" confirmado pelo site fica de fora.
 */
export async function saveCadastroOffices(
  admin: InsertDb,
  fetchFn: FetchLike,
  orgId: string,
  codes: number[] | null | undefined,
): Promise<CadastroOfficesResult> {
  const lista = [...new Set((codes ?? []).filter((c) => Number.isInteger(c) && c > 0))]
    .sort((a, b) => a - b)
    .slice(0, MAX_OFFICES);
  if (!lista.length) return { saved: [], notFound: [], inUse: [], failed: false, message: null };

  const done = (r: Omit<CadastroOfficesResult, "message">): CadastroOfficesResult => ({
    ...r,
    message: cadastroOfficesMessage(r),
  });

  try {
    const checks: OfficeCheck[] = [];
    // Um por vez: no máximo 2 consultas leves por escritório (igual à tela Dados da imobiliária).
    for (const office of lista) checks.push(await checkOfficeOnSite(fetchFn, office));
    const notFound = checks.filter((c) => c.status === "nao_encontrado").map((c) => c.office);
    const gravar = lista.filter((c) => !notFound.includes(c));
    if (!gravar.length) return done({ saved: [], notFound, inUse: [], failed: false });

    // ON CONFLICT (office_id) DO NOTHING: código de outra imobiliária é pulado, sem mexer nela.
    const { data, error } = await admin
      .from("remax_site_offices")
      .upsert(
        gravar.map((office_id) => ({ organization_id: orgId, office_id })),
        { onConflict: "office_id", ignoreDuplicates: true },
      )
      .select("office_id");
    if (error) return done({ saved: [], notFound, inUse: [], failed: true });
    const saved = (Array.isArray(data) ? (data as { office_id: unknown }[]) : [])
      .map((r) => Number(r.office_id))
      .filter((n) => gravar.includes(n))
      .sort((a, b) => a - b);
    const inUse = gravar.filter((c) => !saved.includes(c));
    return done({ saved, notFound, inUse, failed: false });
  } catch {
    return done({ saved: [], notFound: [], inUse: [], failed: true });
  }
}

/** Aviso do painel inicial: some ao fechar só até a próxima sessão do navegador (volta se continuar vazio). */
export const avisoRemaxKey = (userId: string) => `remax-offices-aviso-fechado:${userId}`;

export const AVISO_REMAX_TEXTO =
  "Cadastre o código do escritório RE/MAX para receber sugestões e ligar suas captações aos anúncios.";

/** Mostra só para admin, depois de carregar, com zero códigos e sem ter fechado nesta sessão. */
export function deveMostrarAvisoRemax(input: {
  isAdmin: boolean;
  codes: number[] | null;
  fechado: boolean;
}): boolean {
  return input.isAdmin && input.codes !== null && input.codes.length === 0 && !input.fechado;
}
