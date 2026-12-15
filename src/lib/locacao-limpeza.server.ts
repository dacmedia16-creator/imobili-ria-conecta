import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * F2 · Limpeza privada dos arquivos de uma ficha de Locação excluída (SPEC t_1931a294 §68, README do kit F1).
 *
 * Consumidor INTERNO: só roda com o cliente service_role, nunca a partir do navegador nem de server function.
 * Não há rota, cron ou botão ligado a ele nesta fatia: a porta `limpeza` da F1 continua desligada.
 *
 * Contrato F1 (`locacao_ciclo_servico`):
 *  - `limpar` (id e chave nulos) reserva uma tarefa já confirmada (após o commit da exclusão) e devolve
 *    `{reserva, prefixo}` com prefixo exato `locacao-documentos/<org UUID>/<locação UUID>/`, ou null;
 *  - `concluida` / `falhou` com a reserva atual encerram a tentativa; reserva vencida recebe 42501;
 *  - tarefa `em_curso` é retomada após 30 min.
 *
 * Regras:
 *  - Só a API do Storage, nunca SQL no Storage. Recusa (falha fechada) qualquer prefixo fora do formato exato.
 *  - Lista TODAS as páginas e subpastas (`pre-*`, minutas, finais, arquivos sem registro) antes de remover.
 *  - Uma URL de envio assinada vale 2 h e um envio iniciado pode terminar depois. Por isso a primeira passada
 *    grava um marcador dentro do próprio prefixo (horário do Storage, sempre posterior ao commit da exclusão)
 *    e deixa a tarefa `em_curso`. Só conclui numa passada feita após VALIDADE + MARGEM desde o marcador que
 *    não encontre nada além dele; então remove o marcador e confirma o prefixo vazio por nova listagem.
 *  - Envio tardio encontrado: remove e NÃO conclui (exige outra passada limpa).
 *  - Falha parcial: marca `falhou` (retomável) e registra alerta; nunca declara concluída sem prova de vazio.
 *  - Log estruturado sem dado pessoal: operação, correlação, organização, resultado/código e duração.
 */

export const BUCKET_LOCACAO = "locacao-documentos";
/** Validade de `createSignedUploadUrl` (storage-js: 2 horas). */
export const VALIDADE_UPLOAD_MS = 2 * 60 * 60 * 1000;
/** Margem para envios iniciados antes do vencimento e relógios diferentes. */
export const MARGEM_TRANSFERENCIA_MS = 60 * 60 * 1000;
export const MARCADOR = ".limpeza-f2";
export const PAGINA = 100;
const LOTE_REMOCAO = 100;
const MAX_OBJETOS = 20_000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PREFIXO_RE = new RegExp(`^${BUCKET_LOCACAO}/(${UUID})/(${UUID})/$`);

export type ResultadoLimpeza =
  | { resultado: "vazia" }
  | { resultado: "negado" }
  | { resultado: "aguardando"; removidos: number }
  | { resultado: "concluida"; removidos: number }
  | { resultado: "falhou"; codigo: string; removidos: number }
  | { resultado: "perdida"; removidos: number };

type Objeto = { name: string; id: string | null; created_at?: string | null };

class FalhaLimpeza extends Error {
  constructor(public codigo: string) {
    super(codigo);
  }
}

function log(campos: Record<string, unknown>) {
  console.info(JSON.stringify({ operacao: "locacao_limpeza", ...campos }));
}

/** Valida o prefixo devolvido pelo banco. Devolve a pasta dentro do bucket (`<org>/<loc>`) ou null. */
export function pastaDoPrefixo(prefixo: unknown): { org: string; pasta: string } | null {
  if (typeof prefixo !== "string") return null;
  const m = PREFIXO_RE.exec(prefixo);
  if (!m || m[1] === m[2]) return null;
  return { org: m[1], pasta: `${m[1]}/${m[2]}` };
}

function nomeSeguro(nome: unknown): nome is string {
  return (
    typeof nome === "string" &&
    nome.length > 0 &&
    nome.length <= 512 &&
    !nome.includes("/") &&
    nome !== "." &&
    nome !== ".." &&
    ![...nome].some((c) => c.charCodeAt(0) < 0x20)
  );
}

/** Lista recursivamente todas as páginas. Duplicatas entre páginas contam uma vez. */
async function listarTudo(admin: SupabaseClient, pasta: string): Promise<Map<string, Objeto>> {
  const achados = new Map<string, Objeto>();
  const pendentes = [pasta];
  const vistas = new Set<string>();
  while (pendentes.length) {
    const atual = pendentes.shift()!;
    if (vistas.has(atual)) continue;
    vistas.add(atual);
    for (let offset = 0; ; offset += PAGINA) {
      const { data, error } = await admin.storage
        .from(BUCKET_LOCACAO)
        .list(atual, { limit: PAGINA, offset, sortBy: { column: "name", order: "asc" } });
      if (error || !Array.isArray(data)) throw new FalhaLimpeza("listar");
      for (const o of data as Objeto[]) {
        if (!nomeSeguro(o?.name)) throw new FalhaLimpeza("nome_invalido");
        const caminho = `${atual}/${o.name}`;
        if (!caminho.startsWith(pasta + "/")) throw new FalhaLimpeza("fora_do_prefixo");
        if (o.id === null || o.id === undefined) pendentes.push(caminho);
        else achados.set(caminho, o);
        if (achados.size > MAX_OBJETOS) throw new FalhaLimpeza("excesso");
      }
      if (data.length < PAGINA) break;
    }
  }
  return achados;
}

async function remover(admin: SupabaseClient, pasta: string, caminhos: string[]): Promise<number> {
  let removidos = 0;
  for (let i = 0; i < caminhos.length; i += LOTE_REMOCAO) {
    const lote = caminhos.slice(i, i + LOTE_REMOCAO);
    if (lote.some((c) => !c.startsWith(pasta + "/"))) throw new FalhaLimpeza("fora_do_prefixo");
    const { data, error } = await admin.storage.from(BUCKET_LOCACAO).remove(lote);
    if (error) throw Object.assign(new FalhaLimpeza("remover"), { removidos });
    removidos += Array.isArray(data) ? data.length : 0;
  }
  return removidos;
}

async function servico(admin: SupabaseClient, modo: string, chave: string | null) {
  return admin.rpc("locacao_ciclo_servico", { id: null, modo, chave });
}

/**
 * Executa UMA passada de limpeza da próxima tarefa disponível. Seguro para repetir: idempotente por prefixo.
 * `agora` só é injetável para testes.
 */
export async function executarLimpezaLocacao(
  admin: SupabaseClient,
  opcoes: { agora?: () => number; correlacao?: string } = {},
): Promise<ResultadoLimpeza> {
  const agora = opcoes.agora ?? Date.now;
  const correlacao = opcoes.correlacao ?? crypto.randomUUID();
  const inicio = Date.now();
  const fim = (r: ResultadoLimpeza, org: string | null) => {
    log({ correlacao, org, ...r, ms: Date.now() - inicio });
    return r;
  };
  log({ correlacao, org: null, resultado: "inicio", ms: 0 });

  const { data: tarefa, error } = await servico(admin, "limpar", null);
  if (error) return fim({ resultado: "negado" }, null);
  if (tarefa === null || tarefa === undefined) return fim({ resultado: "vazia" }, null);
  const { reserva, prefixo } = (tarefa ?? {}) as { reserva?: unknown; prefixo?: unknown };
  if (typeof reserva !== "string" || !new RegExp(`^${UUID}$`).test(reserva)) {
    return fim({ resultado: "falhou", codigo: "reserva_invalida", removidos: 0 }, null);
  }
  const alvo = pastaDoPrefixo(prefixo);
  if (!alvo) {
    await servico(admin, "falhou", reserva);
    return fim({ resultado: "falhou", codigo: "prefixo_recusado", removidos: 0 }, null);
  }

  let removidos = 0;
  try {
    const marcadorCaminho = `${alvo.pasta}/${MARCADOR}`;
    const antes = await listarTudo(admin, alvo.pasta);
    const marcador = antes.get(marcadorCaminho);
    const outros = [...antes.keys()].filter((c) => c !== marcadorCaminho);
    removidos += await remover(admin, alvo.pasta, outros);

    const desde = marcador?.created_at ? Date.parse(marcador.created_at) : NaN;
    const janelaVencida =
      Number.isFinite(desde) && agora() - desde >= VALIDADE_UPLOAD_MS + MARGEM_TRANSFERENCIA_MS;

    if (!marcador) {
      // Primeira passada: o horário do marcador é a prova de que o commit da exclusão já ocorreu.
      const { error: e } = await admin.storage
        .from(BUCKET_LOCACAO)
        .upload(marcadorCaminho, new Blob(["1"], { type: "text/plain" }), { upsert: false });
      if (e) throw new FalhaLimpeza("marcador");
      return fim({ resultado: "aguardando", removidos }, alvo.org);
    }
    if (outros.length > 0) {
      // Envio tardio depois do marcador: a premissa da janela falhou. Reinicia a janela inteira (falha fechada).
      removidos += await remover(admin, alvo.pasta, [marcadorCaminho]);
      return fim({ resultado: "aguardando", removidos }, alvo.org);
    }
    if (!janelaVencida) {
      // Ainda dentro da validade das URLs já assinadas: outra passada limpa é exigida.
      return fim({ resultado: "aguardando", removidos }, alvo.org);
    }
    removidos += await remover(admin, alvo.pasta, [marcadorCaminho]);
    const depois = await listarTudo(admin, alvo.pasta);
    if (depois.size > 0) throw new FalhaLimpeza("residuo");
    const { error: e2 } = await servico(admin, "concluida", reserva);
    if (e2) return fim({ resultado: "perdida", removidos }, alvo.org);
    return fim({ resultado: "concluida", removidos }, alvo.org);
  } catch (e) {
    const codigo = e instanceof FalhaLimpeza ? e.codigo : "inesperado";
    const parcial = (e as { removidos?: number }).removidos ?? 0;
    removidos += parcial;
    const { error: e3 } = await servico(admin, "falhou", reserva);
    // Alerta: falha que deixa arquivos de uma ficha excluída no bucket.
    console.error(
      JSON.stringify({
        operacao: "locacao_limpeza",
        correlacao,
        org: alvo.org,
        resultado: "alerta",
        codigo,
      }),
    );
    if (e3) return fim({ resultado: "perdida", removidos }, alvo.org);
    return fim({ resultado: "falhou", codigo, removidos }, alvo.org);
  }
}
