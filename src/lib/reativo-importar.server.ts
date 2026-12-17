// t_ce96f5bf (Fatia 2 do 6238): "Importar lote" da Reativação da Única.
// Baixa a C2S por páginas (como baixa_delta.py/importar.py dos lotes 1–5), aplica no TS os filtros do lote 6
// (lote6.py) ANTES de chamar a RPC lead_reativo_importar_pagina e segue o contrato JSON da Fatia 1:
//   registros[] (≤100) = {c2s,tel,nome,cod,cidade,aberto,arquivado,criado}; contagens = {total, <motivo>: n}.
// Os filtros que dependem do banco (opt-out, já aquecido/importado, telefone em outro lead, compra no ADM,
// janela de 6 meses e 31 dias) são do importar_gravar (Fatia 1) e entram no mesmo resumo.
// Regras: sem dado pessoal em log/erro; idempotente (a mesma página reenviada não duplica); o servidor devolve
// o progresso a cada passo (limite de tempo do Worker) e a tela chama de novo até terminar.
import { C2S_API_BASE } from "@/lib/leads-c2s.server";

// t_25f59705: a C2S ficou lenta e oscilante (timeouts de 60–120 s mesmo com 1 item; 200 em 17,8 s). Página menor
// (20) = menos para a C2S montar por chamada; UMA tentativa por página aqui, e quem insiste (5 s, 15 s, 30 s…, até
// ~5 min) é a tela, chamando o passo de novo: cada página salva continua salva e a mesma página reenviada não duplica.
// Limite do Worker: requisição HTTP recebida NÃO tem limite de wall time enquanto o cliente (a tela) estiver
// conectado; o limite é de CPU e esperar o fetch não conta (Cloudflare, developers.cloudflare.com/workers/platform/limits,
// "Wall time limits by invocation type"). Por isso o timeout é dimensionado pela latência real da C2S (medida: 1 item
// em 86,6 s; baixa_delta.py esperava 150 s e funcionava): 150 s por página. ORCAMENTO_PADRAO_MS segue limitando só
// quando COMEÇAR outra página no mesmo passo (20 s).
export const POR_PAGINA = 20;
export const ORCAMENTO_PADRAO_MS = 20_000;
export const TIMEOUT_PAGINA_MS = 150_000;
export const TENTATIVAS = 1;

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;

export type DepsImportar = {
  /** Cliente com o JWT de quem clicou (a autorização "só o titular" é do banco). */
  usuario: { rpc: Rpc };
  fetchFn: typeof fetch;
  /** C2S_API_TOKEN do servidor; ausente = não baixa. */
  token: string | undefined;
  requestId: string;
  agora?: () => number;
  orcamentoMs?: number;
  espera?: (ms: number) => Promise<void>;
};

export type CodigoErroImportar =
  | "sem_chave"
  | "sem_permissao"
  | "c2s_falhou"
  | "banco_falhou"
  | "impedimento"
  | "resposta_invalida";

export class ErroImportar extends Error {
  constructor(
    message: string,
    readonly codigo: CodigoErroImportar,
    readonly impedimento?: string,
  ) {
    super(message);
    this.name = "ErroImportar";
  }
}

export type PassoImportar = {
  concluido: boolean; // download terminou (importação "pronta"): falta gravar
  completo: boolean; // a rodada já tem 300: nada a importar
  importacao: string | null;
  pagina: number;
  baixados: number;
  pendentes: number;
  descartes: Record<string, number>;
  /** A C2S falhou (timeout/5xx) depois de salvar páginas neste passo: a tela espera um pouco e chama de novo. */
  lenta?: boolean;
};

export type ResumoGravar = {
  importacao?: string;
  baixou: number;
  descartes: Record<string, number>;
  gravou: number;
  pendentes: number;
  elegiveis_agora: number;
  repetida?: boolean;
};

// ----------------------------------------------------------------------------------- filtros (lote6.py)
const DUROS =
  /(comprou|vendid|inv[aá]lid|parceir|j[aá] (comprou|fechou|alugou)|n[uú]mero errado|engano|n[aã]o (quer|deseja) (mais )?(contato|receber)|sair|descadastr|bloque)/i;
const CELULAR = /^[1-9][0-9]9[0-9]{8}$/;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function normalizarTelefone(t: unknown): string {
  const d = str(t).replace(/\D/g, "");
  return d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
}

/** Data do arquivamento: último registro do histórico que cita "arquiv"; senão a última atualização. */
export function arquivadoEm(a: Obj): string {
  const log = Array.isArray(a.log) ? (a.log as unknown[]) : [];
  const datas = log
    .map(obj)
    .filter((g) => /arquiv/i.test(str(g.body)))
    .map((g) => str(g.created_at))
    .filter(Boolean)
    .sort();
  return datas.length ? datas[datas.length - 1] : str(a.updated_at);
}

export type Registro = {
  c2s: string;
  tel: string;
  nome: string;
  cod: string | null;
  cidade: string;
  aberto: boolean;
  arquivado: string | null;
  criado: string | null;
};

export type Classificado =
  | { tipo: "registro"; registro: Registro; motivo?: string }
  | { tipo: "descartado"; motivo: string };

/** Um lead da C2S → registro para o banco OU motivo do descarte (nunca os dois). */
export function classificarLead(lead: unknown): Classificado {
  const l = obj(lead);
  const a = obj(l.attributes);
  const id = String(l.id ?? "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { tipo: "descartado", motivo: "sem_id" };
  const cliente = obj(a.customer);
  const produto = obj(a.product);
  const tel = normalizarTelefone(cliente.phone);
  const status = str(obj(a.lead_status).alias);
  // Quem está aberto na C2S não é candidato, mas o telefone vai ao banco para "corretor_cuidando_na_c2s".
  if (status === "new" || status === "under_negotiation") {
    if (/^[0-9]{10,13}$/.test(tel))
      return {
        tipo: "registro",
        motivo: "nao_arquivado",
        registro: {
          c2s: id,
          tel,
          nome: "",
          cod: null,
          cidade: "",
          aberto: true,
          arquivado: null,
          criado: null,
        },
      };
    return { tipo: "descartado", motivo: "nao_arquivado" };
  }
  if (status !== "lost") return { tipo: "descartado", motivo: "nao_arquivado" };
  if (str(obj(produto.real_estate_detail).negotiation_name) !== "Compra")
    return { tipo: "descartado", motivo: "nao_venda" };
  if (!CELULAR.test(tel)) return { tipo: "descartado", motivo: "sem_celular_valido" };
  const motivoTexto = [str(obj(a.lost_reasons).name), str(obj(a.archive_details).archive_notes)]
    .filter(Boolean)
    .join(" ");
  if (DUROS.test(motivoTexto)) return { tipo: "descartado", motivo: "motivo_saida_ou_comprou" };
  const nome = str(cliente.name).replace(/\s+/g, " ").trim().slice(0, 120) || "Cliente C2S";
  const cod = str(produto.prop_ref).trim().slice(0, 60) || null;
  const cidade = str(produto.city).trim() || "(sem cidade)";
  return {
    tipo: "registro",
    registro: {
      c2s: id,
      tel,
      nome,
      cod,
      cidade,
      aberto: false,
      arquivado: arquivadoEm(a) || null,
      criado: str(a.created_at) || null,
    },
  };
}

/** Página inteira da C2S → o que vai ao banco (registros + contagens por motivo, com `total`). */
export function prepararPagina(leads: unknown[]): {
  registros: Registro[];
  contagens: Record<string, number>;
} {
  const contagens: Record<string, number> = { total: leads.length };
  const registros: Registro[] = [];
  const vistos = new Set<string>();
  for (const lead of leads) {
    const c = classificarLead(lead);
    if (c.tipo === "descartado") {
      contagens[c.motivo] = (contagens[c.motivo] ?? 0) + 1;
      continue;
    }
    if (c.motivo) contagens[c.motivo] = (contagens[c.motivo] ?? 0) + 1;
    if (vistos.has(c.registro.c2s)) continue; // mesma pessoa duas vezes na mesma página
    vistos.add(c.registro.c2s);
    registros.push(c.registro);
  }
  return { registros, contagens };
}

/** Janela da busca: 6 meses atrás (o banco confere a janela exata). */
export function desdeISO(agora: number): string {
  const d = new Date(agora);
  d.setUTCMonth(d.getUTCMonth() - 6);
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  // A C2S só aceita %FT%TZ: sem milissegundos (com ".000Z" responde 403).
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Fim da janela: 31 dias atrás, no começo do dia (UTC). Quem foi arquivado depois disso não pode receber (regra do
 * banco: arquivado há 31+ dias). Na C2S o `updated_at` de um lead arquivado é a data do arquivamento (300 de 300 do
 * gabarito do lote 6: diferença 0 dia), então `updated_lt` corta no servidor da C2S o que o banco descartaria.
 * Dia cheio de propósito: o valor não muda durante o dia e a paginação entre os passos não se desloca.
 */
export function ateISO(agora: number): string {
  const d = new Date(agora - 31 * 24 * 3600 * 1000);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Mensagem de erro para o log: sem chave, sem URL, sem telefone/número longo, no máximo 200 caracteres. */
export function mensagemSegura(m: unknown, token?: string): string {
  let t = typeof m === "string" ? m : m instanceof Error ? m.message : "";
  if (token) t = t.split(token).join("[chave]");
  return t
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/bearer\s+\S+/gi, "[chave]")
    .replace(/\d{8,}/g, "[n]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

// ----------------------------------------------------------------------------------- C2S + banco
const dorme = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function paginaC2s(
  d: DepsImportar,
  pagina: number,
  desde: string,
  ate: string,
  t0: number,
): Promise<unknown[]> {
  if (!d.token)
    throw new ErroImportar("A chave da C2S não está configurada no servidor.", "sem_chave");
  const url = `${C2S_API_BASE}/leads?perpage=${POR_PAGINA}&page=${pagina}&sort=-updated_at&updated_gte=${encodeURIComponent(desde)}&updated_lt=${encodeURIComponent(ate)}`;
  for (let t = 1; t <= TENTATIVAS; t++) {
    try {
      // Chamada SOLTA de propósito: `d.fetchFn(...)` passa `this` = d e o fetch do Workers recusa com
      // "Illegal invocation" (t_804a2a35: foi isso que fazia o passo voltar em <2 s sem chamar a C2S).
      const chamar = d.fetchFn;
      const r = await chamar(url, {
        headers: { authorization: `Bearer ${d.token}`, "user-agent": "max-tecnologia" },
        signal: AbortSignal.timeout(TIMEOUT_PAGINA_MS),
      });
      if (r.ok) {
        const j = obj(await r.json());
        if (!Array.isArray(j.data))
          throw new ErroImportar("Resposta da C2S fora do formato.", "resposta_invalida");
        return j.data as unknown[];
      }
      if (r.status === 401 || r.status === 403)
        throw new ErroImportar("A C2S recusou a chave do servidor.", "sem_chave");
      // Resposta que não é 200 nem recusa de chave (429/5xx...): antes ficava sem rastro. Agora o status e o início da
      // mensagem da C2S vão para o log (sem chave, URL ou número longo).
      let corpo = "";
      try {
        corpo = mensagemSegura(await r.text(), d.token);
      } catch {
        corpo = "(corpo ilegível)";
      }
      log(d, "c2s_fetch", "erro", t0, { pagina, status: r.status, mensagem: corpo });
    } catch (e) {
      if (e instanceof ErroImportar) throw e;
      // Nunca engolir em silêncio: nome do erro e mensagem já limpa (sem URL, chave nem número longo).
      log(d, "c2s_fetch", "erro", t0, {
        pagina,
        erro: e instanceof Error ? e.name : "desconhecido",
        mensagem: mensagemSegura(e, d.token),
      });
    }
    if (t < TENTATIVAS) await (d.espera ?? dorme)(500 * t);
  }
  throw new ErroImportar(
    "A C2S não respondeu agora. O que já foi baixado está salvo.",
    "c2s_falhou",
  );
}

async function rpc(d: DepsImportar, fn: string, args: Record<string, unknown>): Promise<Obj> {
  const r = await d.usuario.rpc(fn, args);
  if (r.error) {
    if (r.error.code === "42501")
      throw new ErroImportar("Só o responsável pela reativação pode importar.", "sem_permissao");
    throw new ErroImportar("Não foi possível gravar agora. Tente de novo.", "banco_falhou");
  }
  const o = obj(r.data);
  if (typeof o.impedimento === "string")
    throw new ErroImportar(textoImpedimento(o.impedimento), "impedimento", o.impedimento);
  return o;
}

export function textoImpedimento(c: string): string {
  switch (c) {
    case "importacao_invalida":
      return "Esta importação não existe mais. Comece de novo.";
    case "pagina_fora_de_ordem":
      return "O download saiu da ordem. Toque em Importar lote para continuar.";
    case "download_incompleto":
      return "O download ainda não terminou. Toque em Importar lote para continuar.";
    case "nada_para_desfazer":
      return "Não há importação para desfazer.";
    default:
      return "Não foi possível continuar a importação agora. Nada foi enviado.";
  }
}

function log(d: DepsImportar, operacao: string, resultado: string, t0: number, extra: Obj = {}) {
  // Só rótulos e números: sem nome, telefone, id da C2S ou chave.
  console.info(
    JSON.stringify({
      evento: "reativo_importar",
      operacao,
      req: d.requestId,
      resultado,
      ms: (d.agora ?? Date.now)() - t0,
      ...extra,
    }),
  );
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function somar(a: Record<string, number>, b: Record<string, number>) {
  for (const [k, v] of Object.entries(b)) if (k !== "total") a[k] = (a[k] ?? 0) + v;
}

/**
 * Um passo do download: começa (ou retoma) a importação e baixa páginas até acabar o orçamento de tempo.
 * Cada página é salva no banco antes da próxima, então cair no meio só repete a última página.
 */
export async function importarPasso(
  d: DepsImportar,
  p: { recomecar?: boolean } = {},
): Promise<PassoImportar> {
  const t0 = (d.agora ?? Date.now)();
  const agora = d.agora ?? Date.now;
  const orcamento = d.orcamentoMs ?? ORCAMENTO_PADRAO_MS;
  try {
    if (!d.token)
      throw new ErroImportar("A chave da C2S não está configurada no servidor.", "sem_chave");
    const ini = await rpc(d, "lead_reativo_importar_iniciar", { _recomecar: p.recomecar === true });
    const pendentes = num(ini.pendentes);
    if (ini.completo === true || ini.importacao == null) {
      log(d, "passo", "completo", t0);
      return {
        concluido: false,
        completo: true,
        importacao: null,
        pagina: 0,
        baixados: 0,
        pendentes,
        descartes: {},
      };
    }
    const imp = obj(ini.importacao);
    const id = str(imp.id);
    let pagina = num(imp.pagina);
    let baixados = num(imp.baixados);
    const descartes: Record<string, number> = {};
    if (imp.estado === "pronta") {
      log(d, "passo", "ja_pronta", t0, { paginas: pagina });
      return {
        concluido: true,
        completo: false,
        importacao: id,
        pagina,
        baixados,
        pendentes,
        descartes,
      };
    }
    const desde = desdeISO(agora());
    const ate = ateISO(agora());
    let concluido = false;
    const paginaInicial = pagina;
    do {
      const proxima = pagina + 1;
      let leads: unknown[];
      try {
        leads = await paginaC2s(d, proxima, desde, ate, t0);
      } catch (e) {
        // Já salvou páginas neste passo: devolve o progresso real (a tela espera e retoma) em vez de perdê-lo.
        if (e instanceof ErroImportar && e.codigo === "c2s_falhou" && pagina > paginaInicial) {
          log(d, "passo", "c2s_lenta", t0, { pagina, baixados });
          return {
            concluido: false,
            completo: false,
            importacao: id,
            pagina,
            baixados,
            pendentes,
            descartes,
            lenta: true,
          };
        }
        throw e;
      }
      const { registros, contagens } = prepararPagina(leads);
      const ultima = leads.length < POR_PAGINA;
      const r = await rpc(d, "lead_reativo_importar_pagina", {
        _importacao: id,
        _pagina: proxima,
        _registros: registros,
        _contagens: contagens,
        _ultima: ultima,
      });
      const salvo = obj(r.importacao);
      pagina = num(salvo.pagina) || proxima;
      baixados = num(salvo.baixados);
      somar(descartes, contagens);
      concluido = ultima || salvo.estado === "pronta";
    } while (!concluido && agora() - t0 < orcamento);
    log(d, "passo", concluido ? "pronta" : "continua", t0, { pagina, baixados });
    return { concluido, completo: false, importacao: id, pagina, baixados, pendentes, descartes };
  } catch (e) {
    log(d, "passo", e instanceof ErroImportar ? e.codigo : "erro", t0);
    throw e;
  }
}

/** Grava a importação pronta (o banco aplica a prova, o limite de 300 e faz o backup). Repetir devolve o mesmo resumo. */
export async function importarGravar(d: DepsImportar, importacao: string): Promise<ResumoGravar> {
  const t0 = (d.agora ?? Date.now)();
  try {
    const r = await rpc(d, "lead_reativo_importar_gravar", { _importacao: importacao });
    const descartes: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj(r.descartes))) descartes[k] = num(v);
    const resumo: ResumoGravar = {
      importacao: str(r.importacao) || importacao,
      baixou: num(r.baixou),
      descartes,
      gravou: num(r.gravou),
      pendentes: num(r.pendentes),
      elegiveis_agora: num(r.elegiveis_agora),
      repetida: r.repetida === true ? true : undefined,
    };
    log(d, "gravar", "ok", t0, { gravou: resumo.gravou, pendentes: resumo.pendentes });
    return resumo;
  } catch (e) {
    log(d, "gravar", e instanceof ErroImportar ? e.codigo : "erro", t0);
    throw e;
  }
}

export async function importarDesfazer(
  d: DepsImportar,
  importacao: string,
): Promise<{ removidos: number; mantidos_ja_usados: number }> {
  const t0 = (d.agora ?? Date.now)();
  try {
    const r = await rpc(d, "lead_reativo_importar_desfazer", { _importacao: importacao });
    log(d, "desfazer", "ok", t0, { removidos: num(r.removidos) });
    return { removidos: num(r.removidos), mantidos_ja_usados: num(r.mantidos_ja_usados) };
  } catch (e) {
    log(d, "desfazer", e instanceof ErroImportar ? e.codigo : "erro", t0);
    throw e;
  }
}
