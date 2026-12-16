// Retorno ZionTalk -> ADM: a Nicole responde quando o cliente escreve no WhatsApp. Card t_6f688b4b.
//
// Contrato de entrada: a doc oficial da ZionTalk (https://ziontalk.com.br/docs) só descreve o ENVIO. O formato
// do webhook segue o adaptador já em uso na VPS (relay ZionTalk -> MAX) e a skill max-configurar-numero-ziontalk:
// JSON ou formulário, com contato.telefone / mensagem.texto / mensagem.tipo / mensagem.arquivo_url / evento /
// id (com alternativas comuns). A ZionTalk não assina o corpo: a origem é provada pelo token secreto na URL
// (/api/leads/ziontalk/<token>); o banco guarda só o hash. Confirmar o formato real no 1º teste autorizado.
//
// Fluxo: POST -> token (formato) -> corpo limitado -> normaliza -> RPC lead_ia_retorno_receber (o BANCO confere
// token, IA ligada, canal, dedup pelo id, lista de liberados, lead da imobiliária, SAIR, limites) -> responde
// 200 rápido -> em segundo plano: espera curta "humana" -> IA (OpenRouter/Gemini/regras) -> lead_ia_aplicar ->
// envia as mensagens pendentes pela ZionTalk (só com LEADS_IA_ENVIO_REAL=on + chave própria).
// LGPD: nunca registrar em log telefone, texto, token ou corpo. Só códigos de resultado.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  escolherCanal,
  linkAnuncioDoLead,
  primeiraComLinkProibido,
  type CanalIa,
} from "./leads-ia-canal";
import { aquecerUmaRodada, canalDoChip, type DepsAquecer } from "./leads-aquecer";
import { aplicarModoEquipe } from "./leads-ia-equipe";
import {
  imoveisSegurosPiloto,
  argsBusca,
  argsNome,
  type FiltroNome,
  argsCaracteristica,
  argsParecidos,
  normalizarCaracteristica,
  normalizarParecidos,
  type FiltroCaracteristicaBusca,
  type ResultadoCaracteristica,
  type FiltroBusca,
  finalizarResposta,
  proximaResposta,
  regiaoDaConversa,
  respostaMidia,
  respostaAutomatica,
  semBairroRua,
  type ContextoIa,
  type FiltroParecido,
  type ImovelEncontrado,
  type ResultadoParecidos,
} from "./leads-ia";
import { montarExtrator, type EscolhaModelo, type UsoModelo } from "./leads-ia-modelo";
import { textoToque15 } from "./leads-ia-toque15";
import { avisosVezRodada, lembretesVistoriaRodada } from "./locacao-avisos.server";
import {
  AVISO_SEM_RESPOSTA,
  falasSemResposta,
  historicoDb,
  modoValidadorDb,
  mostradosDe,
  redacaoLigadaDb,
  redigirResposta,
  type FalaHistorico,
  type ModoValidador,
} from "./leads-ia-redacao";

export const RETORNO_MAX_BYTES = 50_000;
export const RETORNO_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;
/** Espera antes de responder (parece gente, não robô instantâneo). Curta para caber no tempo do Worker. */
export const ESPERA_HUMANA_MS = { min: 2_000, max: 6_000 } as const;
/** Mensagens pendentes enviadas por evento (resposta + eventual aviso do sistema). */
const MAX_ENVIOS_POR_EVENTO = 3;

export type MensagemZion = {
  id: string;
  telefone: string;
  texto: string;
  tipo: "texto" | "midia";
  grupo: boolean;
  status: boolean;
  proprio: boolean;
  /** t_d775be06: parece resposta automática de empresa (marcado pelo servidor, decidido pelo banco). */
  auto?: "forte" | "apresentacao";
};

type Obj = Record<string, unknown>;
function valor(o: unknown, caminho: string): unknown {
  let v: unknown = o;
  for (const p of caminho.split(".")) {
    if (!v || typeof v !== "object") return undefined;
    v = (v as Obj)[p];
  }
  return v;
}
function primeiro(o: unknown, caminhos: string[]): string {
  for (const c of caminhos) {
    const v = valor(o, c);
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}
const verdade = (v: unknown) => v === true || v === "true" || v === 1 || v === "1";

/** Normaliza o payload da ZionTalk (só aqui dentro existe o formato do provedor). */
export function normalizarZionTalk(p: unknown, corpoBruto: string): MensagemZion | null {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const jid = primeiro(p, [
    "key.remoteJid",
    "data.key.remoteJid",
    "remoteJid",
    "chat.id",
    "data.chat_id",
    "chat_id",
  ]);
  const telBruto = primeiro(p, [
    "contato.telefone",
    "contato.celular",
    "contact.phone",
    "contact.mobile_phone",
    "sender.phone",
    "sender.mobile_phone",
    "data.sender.phone",
    "data.contact.phone",
    "data.chat.phone",
    "mobile_phone",
    "phone",
    "from",
    "remoteJid",
    "key.remoteJid",
    "data.key.remoteJid",
  ]);
  const telefone = telBruto.replace(/@.*$/, "").replace(/\D/g, "");
  const texto = primeiro(p, [
    "mensagem.texto",
    "mensagem.conteudo",
    "mensagem.legenda",
    "message.text",
    "message.body",
    "message.caption",
    "data.message.text",
    "data.message.body",
    "data.text",
    "text",
    "body",
    "msg",
  ]);
  const tipoBruto = primeiro(p, [
    "mensagem.tipo",
    "message.type",
    "data.message.type",
    "message_type",
    "type",
  ]).toLowerCase();
  const arquivo = primeiro(p, [
    "mensagem.arquivo_url",
    "mensagem.url",
    "message.mediaUrl",
    "message.media_url",
    "mediaUrl",
    "media_url",
  ]);
  const evento = primeiro(p, ["evento", "event", "event_type"]).toLowerCase();
  const ehMidia =
    !!arquivo ||
    /(audio|ptt|voice|imag|video|document|arquivo|sticker|figurinha|file)/.test(tipoBruto);
  // Só campos que são, sem dúvida, id da MENSAGEM. O "id" solto na raiz fica de fora até confirmar o formato
  // real da ZionTalk: se fosse o id do contato, toda mensagem depois da 1ª viraria "duplicado".
  const id = primeiro(p, [
    "mensagem.id",
    "mensagem.message_id",
    "message.id",
    "data.message.id",
    "data.message_id",
    "key.id",
    "data.key.id",
    "message_id",
    "messageId",
  ]);
  return {
    // Sem id do provedor: id determinístico pelo corpo (reenvio idêntico = mesmo id). Nunca só horário.
    id: id || `h:${corpoBruto.length}:${hashSimples(corpoBruto)}`,
    telefone,
    texto: texto.slice(0, 1000),
    tipo: ehMidia && !texto ? "midia" : "texto",
    grupo:
      /@g\.us$/.test(jid) ||
      /@g\.us$/.test(telBruto) ||
      verdade(valor(p, "grupo")) ||
      verdade(valor(p, "is_group")) ||
      verdade(valor(p, "isGroup")) ||
      verdade(valor(p, "mensagem.grupo")) ||
      verdade(valor(p, "chat.isGroup")),
    status:
      /status@broadcast/.test(jid) ||
      /status@broadcast/.test(telBruto) ||
      /(status|ack|entreg|lid[ao]|read|delivered|sent|enviad)/.test(evento),
    proprio:
      verdade(valor(p, "fromMe")) ||
      verdade(valor(p, "from_me")) ||
      verdade(valor(p, "key.fromMe")) ||
      verdade(valor(p, "data.fromMe")) ||
      verdade(valor(p, "data.key.fromMe")) ||
      /^(saida|enviada|outgoing|out)$/.test(
        primeiro(p, ["mensagem.direcao", "direcao", "direction"]).toLowerCase(),
      ),
  };
}

/** FNV-1a 64 bits em hex: só para gerar um id estável quando a ZionTalk não manda id. */
function hashSimples(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16);
}

export type ResultadoRetorno =
  | "ok"
  | "duplicado"
  | "ignorado"
  | "fora_lista"
  | "desconhecido"
  | "token"
  | "desligada"
  | "invalido"
  | "corretor";

/** Código HTTP. 2xx = a ZionTalk não precisa reenviar. Erro nosso = 503 (reenvio é seguro: há dedup). */
export const STATUS_RETORNO: Record<ResultadoRetorno, number> = {
  ok: 200,
  corretor: 200,
  duplicado: 200,
  ignorado: 200,
  fora_lista: 200,
  desconhecido: 200,
  token: 401,
  desligada: 403,
  invalido: 400,
};

export type RespostaBanco = {
  r: ResultadoRetorno;
  responder?: boolean;
  lead_id?: string;
  tipo?: "texto" | "midia";
  organization_id?: string;
  ia_modelo_provedor?: "gemini" | "openrouter";
  ia_modelo?: string | null;
  ctx?: ContextoIa;
  /** t_63c55cee: resposta curta ao corretor (aceite pelo WhatsApp) ou a um número desconhecido que pediu aceite. */
  resposta_id?: string | null;
  resposta?: string | null;
};

/** O que o handler precisa do mundo de fora (o teste troca por simulações). */
export type DepsRetorno = {
  receber: (
    token: string,
    msg: MensagemZion,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
  aplicar: (
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
  reservar: (leadId: string) => Promise<{ data: unknown; error: { code?: string } | null }>;
  resultado: (msgId: string, ok: boolean) => Promise<unknown>;
  /** Link do anúncio do imóvel do lead no XML da própria imobiliária (trava da 1ª mensagem). Sem = nenhum link. */
  linkAnuncio?: (leadId: string) => Promise<string | null>;
  registrarUso: (orgId: string, conversaId: string, u: UsoModelo) => Promise<unknown>;
  /** Imóvel pelo código do anúncio que o cliente informou (lead_ia_imovel_por_codigo). Opcional. */
  buscarImovel?: (conversaId: string, codigo: string) => Promise<ImovelEncontrado | null>;
  /** Imóvel parecido do XML da própria imobiliária (lead_ia_imoveis_parecidos, t_232e13cb). Opcional. */
  buscarParecidos?: (
    conversaId: string,
    filtro: FiltroParecido,
  ) => Promise<ResultadoParecidos | null>;
  /** Busca nova no XML da própria imobiliária (lead_ia_imoveis_busca, t_5b493bc9). Opcional. */
  buscarImoveis?: (conversaId: string, filtro: FiltroBusca) => Promise<ResultadoParecidos | null>;
  /** Busca por característica (suítes, quartos, vagas...) no XML da própria imobiliária (t_a9f1b447). Opcional. */
  buscarCaracteristica?: (
    conversaId: string,
    filtro: FiltroCaracteristicaBusca,
  ) => Promise<ResultadoCaracteristica | null>;
  /** t_228659f0: busca pelo nome do condomínio (lead_ia_imoveis_nome). Erro (migration não aplicada) = null. */
  buscarNome?: (conversaId: string, filtro: FiltroNome) => Promise<ResultadoParecidos | null>;
  /** Chave da imobiliária: o modelo escreve a resposta (lead_config.ia_redige, padrão desligado, t_7b59589c). */
  redacaoLigada?: (orgId: string) => Promise<boolean>;
  /** Modo do validador da imobiliária (lead_config.ia_validador_modo, t_3a4bf078). Sem ele ou com erro = "bloquear". */
  modoValidador?: (orgId: string) => Promise<ModoValidador>;
  /** Modo observar: o modelo falhou 2 vezes. Grava o aviso "Sem resposta da IA" na conversa (não vai ao cliente). */
  avisoSemResposta?: (orgId: string, conversaId: string) => Promise<unknown>;
  /** Últimas falas da conversa (para o modelo; mascaradas antes de sair do servidor). */
  historico?: (conversaId: string) => Promise<FalaHistorico[]>;
  env: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  esperar?: (ms: number) => Promise<void>;
  rand?: () => number;
  /** Cloudflare: request.waitUntil. Sem ele (testes), o trabalho é aguardado antes de responder. */
  emSegundoPlano?: (p: Promise<unknown>) => void;
  /** t_ccaa41c0: aviso por WhatsApp ao corretor quando a IA passa o cliente. Opcional. */
  avisos?: {
    avisosReservar: (
      leadId: string | null,
    ) => Promise<{ data: unknown; error: { code?: string } | null }>;
    avisoResultado: (avisoId: string, ok: boolean) => Promise<unknown>;
  };
  /** t_63c55cee: marca se a resposta ao corretor saiu (lead_aceite_whats_resultado). Opcional. */
  aceiteResultado?: (respostaId: string, ok: boolean) => Promise<unknown>;
  /** t_99359490: lead_config.ia_permuta_fluxo da imobiliária. Opcional; erro = desligada. */
  permutaFluxo?: (orgId: string) => Promise<boolean>;
  /** t_45d0f5aa: lead_config.ia_modo_equipe (Piloto C2S: sem prometer corretor/visita/prazo). Erro = desligada. */
  modoEquipe?: (orgId: string) => Promise<boolean>;
  /**
   * t_a2cae373: por qual chip saem as mensagens do lead (lead_aquecer_chip_do_lead). Lead retomado pelo aquecimento
   * nunca sai pelo chip de atendimento, e o chip do aquecimento só envia para esses leads. Sem ela = atendimento.
   */
  chipDoLead?: (leadId: string) => Promise<ChipDoLead>;
  /** t_a2cae373: canal do chip do aquecimento (rota /api/leads/aquecer). Sem ele = chip de atendimento. */
  canalAquecer?: CanalIa;
  /** t_a2cae373: erro de envio pelo chip do aquecimento (lead_aquecer_falha_canal: 401/403/404/410 pausam o chip). */
  falhaCanal?: (erro: string) => Promise<unknown>;
};

export type ChipDoLead = "atendimento" | "aquecer" | "aquecer_teste" | "bloqueado";

/** t_a2cae373: lê o chip do lead. Função ausente (migration não aplicada) = atendimento; outro erro = bloqueado. */
export async function chipDoLeadDb(db: SupabaseClient, leadId: string): Promise<ChipDoLead> {
  const { data, error } = await db.rpc("lead_aquecer_chip_do_lead", { _lead: leadId });
  if (error)
    return error.code === "PGRST202" || error.code === "42883" ? "atendimento" : "bloqueado";
  return data === "aquecer" || data === "aquecer_teste" ? data : "atendimento";
}

/** t_99359490: chave lead_config.ia_permuta_fluxo. Coluna ausente (migration não aplicada) ou erro = desligada. */
export async function permutaFluxoDb(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_permuta_fluxo")
    .eq("organization_id", orgId)
    .maybeSingle();
  return !error && (data as { ia_permuta_fluxo?: boolean } | null)?.ia_permuta_fluxo === true;
}

/** t_45d0f5aa: chave lead_config.ia_modo_equipe. Coluna ausente (migration não aplicada) ou erro = desligada. */
export async function modoEquipeDb(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_modo_equipe")
    .eq("organization_id", orgId)
    .maybeSingle();
  return !error && (data as { ia_modo_equipe?: boolean } | null)?.ia_modo_equipe === true;
}

const json = (status: number, r: string) =>
  new Response(JSON.stringify({ r }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

// shortcut: limite por instância do Worker (memória local), só contra excesso de token inválido.
const falhas = new Map<string, { n: number; desde: number }>();
export function _zerarFalhasRetorno() {
  falhas.clear();
}
function bloqueado(ip: string | null, agora = Date.now()) {
  const f = ip ? falhas.get(ip) : undefined;
  return !!f && agora - f.desde < 60_000 && f.n >= 30;
}
function falhou(ip: string | null, agora = Date.now()) {
  if (!ip) return;
  if (falhas.size > 5_000) falhas.clear();
  const f = falhas.get(ip);
  if (!f || agora - f.desde >= 60_000) falhas.set(ip, { n: 1, desde: agora });
  else f.n++;
}

/** Lê o corpo cortando no limite (não confia no content-length nem carrega tudo na memória). */
async function lerCorpo(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? "0") > RETORNO_MAX_BYTES) return null;
  if (!request.body) return "";
  const leitor = request.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > RETORNO_MAX_BYTES) {
      await leitor.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  const buf = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    buf.set(p, pos);
    pos += p.byteLength;
  }
  return new TextDecoder().decode(buf);
}

const CHAVE_PROIBIDA = new Set(["__proto__", "constructor", "prototype"]);

function parse(texto: string, ct: string): unknown {
  if (ct.includes("application/x-www-form-urlencoded")) {
    // Objetos sem protótipo e chaves perigosas recusadas: o payload nunca altera Object.prototype.
    const o: Obj = Object.create(null) as Obj;
    for (const [k, v] of new URLSearchParams(texto)) {
      // "contato[telefone]" ou "contato.telefone" -> {contato:{telefone}}
      const partes = k.replace(/\]/g, "").split(/[[.]/).slice(0, 4);
      if (partes.some((p) => !p || CHAVE_PROIBIDA.has(p))) continue;
      let alvo = o;
      partes.forEach((p, i) => {
        if (i === partes.length - 1) {
          alvo[p] = v;
          return;
        }
        const prox = Object.prototype.hasOwnProperty.call(alvo, p) ? alvo[p] : undefined;
        if (!prox || typeof prox !== "object") alvo[p] = Object.create(null) as Obj;
        alvo = alvo[p] as Obj;
      });
    }
    return o;
  }
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

export async function receberRetornoZionTalk(
  request: Request,
  token: string,
  deps: DepsRetorno,
): Promise<Response> {
  if (request.method !== "POST") return json(405, "metodo");
  const ip = request.headers.get("cf-connecting-ip");
  if (bloqueado(ip)) return json(429, "limite");
  if (!RETORNO_TOKEN_RE.test(token)) {
    falhou(ip);
    return json(401, "token");
  }
  const corpo = await lerCorpo(request).catch(() => null);
  if (corpo === null) return json(413, "grande");
  const msg = normalizarZionTalk(
    parse(corpo, String(request.headers.get("content-type") ?? "")),
    corpo,
  );
  // Corpo ilegível (ex.: teste do painel): 202 sem gravar, mas o token ainda é conferido no banco abaixo.
  const alvo: MensagemZion = msg ?? {
    id: "",
    telefone: "",
    texto: "",
    tipo: "texto",
    grupo: false,
    status: false,
    proprio: false,
  };

  let banco: RespostaBanco;
  try {
    // t_d775be06: o banco decide (só antes da 1ª fala humana do cliente); aqui só marca o tipo de texto.
    const auto = alvo.tipo === "texto" ? respostaAutomatica(alvo.texto) : null;
    const r = await deps.receber(token, auto ? { ...alvo, auto } : alvo);
    if (r.error) {
      console.error("leads ia retorno: falha no banco", r.error.code ?? "sem_codigo");
      return json(503, "erro");
    }
    banco = r.data as RespostaBanco;
  } catch {
    console.error("leads ia retorno: falha inesperada");
    return json(503, "erro");
  }
  const status = banco?.r ? STATUS_RETORNO[banco.r] : undefined;
  if (!status) {
    console.error("leads ia retorno: resposta inesperada do banco");
    return json(503, "erro");
  }
  if (banco.r === "token") falhou(ip);
  if (banco.r === "invalido" && !msg) return json(202, "ignorado");
  // t_63c55cee: corretor (ou número desconhecido pedindo aceite). Nunca vai para a IA; só a resposta curta do banco.
  if (
    (banco.r === "corretor" || banco.r === "desconhecido") &&
    banco.resposta_id &&
    banco.resposta
  ) {
    const trabalho = responderCorretor(
      alvo.telefone,
      banco.resposta_id,
      banco.resposta,
      deps,
    ).catch(() => {
      console.error("leads ia aceite whats: falha ao responder");
    });
    if (deps.emSegundoPlano) deps.emSegundoPlano(trabalho);
    else await trabalho;
  }
  if (banco.r === "ok" && banco.lead_id) {
    const trabalho = responderEEnviar(banco, alvo, deps).catch(() => {
      console.error("leads ia retorno: falha ao responder");
    });
    if (deps.emSegundoPlano) deps.emSegundoPlano(trabalho);
    else await trabalho;
  }
  return json(status, banco.r);
}

/**
 * t_63c55cee: envia ao corretor a resposta do aceite pelo WhatsApp (mesmo número da IA). Uma vez só (o banco já
 * deduplicou a mensagem); falhou = fica "falhou", nunca repete. Log só com o código do erro.
 */
export async function responderCorretor(
  telefone: string,
  respostaId: string,
  texto: string,
  deps: Pick<DepsRetorno, "env" | "fetchFn" | "aceiteResultado">,
): Promise<boolean> {
  const canal = escolherCanal(deps.env, deps.fetchFn);
  if (canal.nome !== "ziontalk") return false; // envio real desligado: nada sai
  const r = await canal.enviar(telefone, texto);
  await deps.aceiteResultado?.(respostaId, r.status === "enviada").catch(() => undefined);
  if (r.status !== "enviada")
    console.error("leads ia aceite whats: envio falhou", r.status === "falhou" ? r.erro : r.status);
  return r.status === "enviada";
}

/** Gera a resposta (se for o caso) e envia as mensagens pendentes do lead. */
export async function responderEEnviar(banco: RespostaBanco, msg: MensagemZion, deps: DepsRetorno) {
  const leadId = banco.lead_id!;
  if (banco.responder && banco.ctx && banco.ctx.estado === "ativa") {
    const espera = deps.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
    const rand = deps.rand ?? Math.random;
    await espera(
      Math.round(ESPERA_HUMANA_MS.min + rand() * (ESPERA_HUMANA_MS.max - ESPERA_HUMANA_MS.min)),
    );
    const c = banco.ctx;
    // t_99359490: chave da imobiliária (permuta com detalhes, sem repetição, ortografia). Erro = desligada.
    const permutaFluxo = deps.permutaFluxo
      ? await deps.permutaFluxo(banco.organization_id!).catch(() => false)
      : false;
    // Leitura única da chave; sem coluna/migration ou erro, tudo segue como antes (inclusive ZZ).
    const modoEquipe = deps.modoEquipe
      ? await deps.modoEquipe(banco.organization_id!).catch(() => false)
      : false;
    const ctx: ContextoIa = { ...c, dados: c.dados ?? {}, permuta_fluxo: permutaFluxo };
    const escolha: EscolhaModelo = {
      provedor: banco.ia_modelo_provedor === "openrouter" ? "openrouter" : "gemini",
      modelo: banco.ia_modelo ?? null,
    };
    const usos: UsoModelo[] = [];
    let semResposta = false;
    const seguro = (r: ResultadoParecidos | null, negocio: "venda" | "locacao") =>
      modoEquipe && r ? { ...r, itens: imoveisSegurosPiloto(r.itens, negocio) } : r;
    const buscarParecidos = deps.buscarParecidos
      ? async (f: FiltroParecido) =>
          seguro(await deps.buscarParecidos!(c.conversa_id, f), f.negocio)
      : undefined;
    // t_37cf21e3: histórico lido 1 vez; as falas do cliente que chegaram juntas (sem resposta) dizem de qual busca ele fala.
    const historico =
      banco.tipo !== "midia" && deps.historico
        ? await deps.historico(c.conversa_id).catch(() => [])
        : [];
    let r =
      banco.tipo === "midia"
        ? respostaMidia(ctx)
        : await proximaResposta(
            ctx,
            msg.texto,
            montarExtrator(escolha, deps.env, (u) => usos.push(u), deps.fetchFn),
            {
              buscarImovel: deps.buscarImovel
                ? (cod) => deps.buscarImovel!(c.conversa_id, cod)
                : undefined,
              buscarParecidos,
              buscarImoveis: deps.buscarImoveis
                ? async (f) => seguro(await deps.buscarImoveis!(c.conversa_id, f), f.negocio)
                : undefined,
              buscarCaracteristica: deps.buscarCaracteristica
                ? async (f) => {
                    const r = await deps.buscarCaracteristica!(c.conversa_id, f);
                    return modoEquipe && r
                      ? {
                          itens: imoveisSegurosPiloto(r.itens, f.negocio),
                          proximo: r.proximo
                            ? (imoveisSegurosPiloto([r.proximo], f.negocio)[0] ?? null)
                            : null,
                        }
                      : r;
                  }
                : undefined,
              falasAntes: falasSemResposta(historico, msg.texto),
              regiaoConversa: modoEquipe ? regiaoDaConversa(historico) : null,
              pedidoSeguro: modoEquipe,
            },
          );
    // t_7b59589c: com a chave da imobiliária ligada, o modelo escreve; o roteiro acima é o plano B.
    if (
      banco.tipo !== "midia" &&
      deps.redacaoLigada &&
      (await deps.redacaoLigada(banco.organization_id!).catch(() => false))
    ) {
      const modo: ModoValidador = deps.modoValidador
        ? await deps.modoValidador(banco.organization_id!).catch(() => "bloquear" as const)
        : "bloquear";
      const buscarNome = deps.buscarNome
        ? (f: FiltroNome) => deps.buscarNome!(c.conversa_id, f)
        : undefined;
      const red = await redigirResposta(ctx, msg.texto, r, {
        escolha,
        env: deps.env,
        historico,
        buscarParecidos,
        buscarNome,
        registrar: (u) => usos.push(u),
        fetchFn: deps.fetchFn,
        modo,
        pedidoSeguro: modoEquipe,
      });
      semResposta = !!red.sem_resposta;
      r = red;
    }
    // t_99359490: sem resposta repetida (vira passagem ao corretor) e ortografia, só com a chave da imobiliária.
    if (banco.tipo !== "midia" && ctx.permuta_fluxo && !semResposta)
      r = finalizarResposta(
        r,
        msg.texto,
        historico.filter((f) => f.autor === "ia").map((f) => f.texto),
        ctx,
      );
    // t_45d0f5aa: modo equipe (só com a chave da imobiliária): sem corretor, visita marcada nem prazo.
    if (banco.tipo !== "midia" && !semResposta && modoEquipe)
      r = aplicarModoEquipe(r, msg.texto, {
        // t_58a9a47d: a frase da equipe não se repete na mesma conversa.
        ultimasIa: historico.filter((f) => f.autor === "ia").map((f) => f.texto),
      });
    // t_d5d81a01 regra 4: rua no campo bairro nunca sai como \"bairro X\" no texto final (roteiro ou modelo).
    if (banco.tipo !== "midia" && !semResposta) {
      const bairros = [
        ctx.ficha?.bairro,
        ...[...mostradosDe(ctx.dados), ...mostradosDe(r.dados), ...(r.busca?.itens ?? [])].map(
          (x) => x.bairro,
        ),
      ];
      r = {
        ...r,
        resposta: semBairroRua(r.resposta, bairros),
        resposta_falha: r.resposta_falha
          ? semBairroRua(r.resposta_falha, bairros)
          : r.resposta_falha,
      };
    }
    for (const u of usos)
      await deps.registrarUso(banco.organization_id!, c.conversa_id, u).catch(() => undefined);
    // _resposta_falha: o banco só diz "encaminhei" se gravou o registro e o aviso (t_fc4d9b27).
    const { error } = await deps.aplicar({
      _conversa: c.conversa_id,
      _versao: c.versao,
      _passo: r.passo,
      _dados: r.dados,
      _resposta: r.resposta,
      _fim: r.fim,
      _resumo: r.resumo,
      _resposta_falha: r.resposta_falha,
    });
    if (error)
      console.error("leads ia retorno: lead_ia_aplicar falhou", error.code ?? "sem_codigo");
    else if (semResposta && deps.avisoSemResposta)
      await deps.avisoSemResposta(banco.organization_id!, c.conversa_id).catch(() => {
        console.error("leads ia retorno: aviso sem resposta falhou");
      });
  }
  await enviarPendentes(leadId, deps);
  // t_ccaa41c0: se a IA passou o cliente agora, o aviso ao corretor sai logo depois da última mensagem ao cliente.
  if (deps.avisos) await enviarAvisosCorretor(leadId, { ...deps, ...deps.avisos }).catch(() => 0);
}

/** Envia o que estiver pendente para o lead (o banco confere lista de liberados, opt-out, limites). */
export async function enviarPendentes(
  leadId: string,
  deps: Pick<
    DepsRetorno,
    | "reservar"
    | "resultado"
    | "env"
    | "fetchFn"
    | "linkAnuncio"
    | "chipDoLead"
    | "canalAquecer"
    | "falhaCanal"
  >,
): Promise<number> {
  // t_a2cae373: cada chip só envia para os seus leads (sem fallback entre o chip de atendimento e o do aquecimento).
  const canal = deps.canalAquecer ?? escolherCanal(deps.env, deps.fetchFn);
  if (canal.nome !== "ziontalk") return 0; // envio real desligado: fica "aguardando envio"
  const chip: ChipDoLead = deps.chipDoLead
    ? await deps.chipDoLead(leadId).catch(() => "bloqueado" as const)
    : "atendimento";
  if (chip !== (deps.canalAquecer ? "aquecer" : "atendimento")) return 0;
  let enviadas = 0;
  for (let i = 0; i < MAX_ENVIOS_POR_EVENTO; i++) {
    const { data, error } = await deps.reservar(leadId);
    if (error) {
      console.error("leads ia retorno: reservar falhou", error.code ?? "sem_codigo");
      break;
    }
    const m = (
      data as Array<{ msg_id: string; telefone: string; texto: string; primeira: boolean }> | null
    )?.[0];
    if (!m) break;
    // Só o link do anúncio do próprio imóvel no XML da imobiliária (t_25fe1197).
    const link = m.primeira
      ? await (deps.linkAnuncio?.(leadId) ?? Promise.resolve(null)).catch(() => null)
      : null;
    if (m.primeira && primeiraComLinkProibido(m.texto, link)) {
      await deps.resultado(m.msg_id, false);
      break;
    }
    const r = await canal.enviar(m.telefone, m.texto);
    await deps.resultado(m.msg_id, r.status === "enviada");
    if (r.status !== "enviada") {
      console.error(
        "leads ia retorno: envio ZionTalk falhou",
        r.status === "falhou" ? r.erro : r.status,
      );
      if (r.status === "falhou" && deps.falhaCanal)
        await deps.falhaCanal(r.erro).catch(() => undefined);
      break; // nunca repete sozinho
    }
    enviadas++;
  }
  return enviadas;
}

// --- Reengajamento em 2 toques (t_fc4d9b27) ----------------------------------------------------------
// DESLIGADO por padrão (lead_config.ia_reengajar = false) e SEM agendamento nesta entrega: ligar = outro "sim"
// de Denis (agendar a chamada a cada ~5 min). Cada chamada prepara NO MÁXIMO 1 toque (o banco escolhe,
// respeitando lista de liberados, opt-out, limite diário, horário comercial e intervalo aleatório) e envia
// pelo mesmo caminho das respostas (enviarPendentes, que exige LEADS_IA_ENVIO_REAL=on + chave própria).
export const ENV_REENGAJAR_SEGREDO = "LEADS_IA_REENGAJAR_SEGREDO";

export type DepsReengajar = Pick<
  DepsRetorno,
  "reservar" | "resultado" | "env" | "fetchFn" | "linkAnuncio"
> & {
  reengajarReservar: () => Promise<{ data: unknown; error: { code?: string } | null }>;
  /** Lembrete de 15 min (t_b3f753a5). Sem estas funções (ou com a migration ausente) o toque não roda. */
  toque15?: DepsToque15;
  /** t_ccaa41c0: 1ª mensagem automática e aviso ao corretor. Sem elas (ou com a migration ausente), não rodam. */
  primeiraProximo?: DepsPrimeiraAuto["primeiraProximo"];
  avisos?: Pick<DepsAvisoCorretor, "avisosReservar" | "avisoResultado">;
  /** t_a2cae373: aquecimento de leads parados (chip próprio). Sem ele (ou com a migration ausente), não roda. */
  aquecer?: Omit<DepsAquecer, "env" | "fetchFn">;
  /** t_c3ea1b18: lembretes da vistoria da Locação (véspera e ~2 h antes). Sem ele (ou com a trava
   * LOCACAO_AVISOS_WHATSAPP desligada / migration ausente), não roda. Erro nele não muda a resposta. */
  locacaoVistoria?: () => Promise<unknown>;
  /** F2A (t_cb2d39b9): avisos de mudança de vez da Locação (correção P3 e reenvio). Mesma trava e rodada. */
  locacaoAvisosVez?: () => Promise<unknown>;
};

// --- Lembrete rápido de 15 min (t_b3f753a5) ------------------------------------------------------------------
// Roda na MESMA chamada do reengajamento (rota /api/leads/reengajar, que o pg_cron já chama a cada 5 min): não há
// agendador novo. O banco escolhe as conversas e confere tudo de novo ao gravar (chave ia_toque15 desligada por
// padrão, horário comercial, 1 vez por conversa, lista de liberados, opt-out, limite diário e intervalo do chip).
// O envio é o mesmo das respostas (enviarPendentes). No máximo 1 toque por chamada (intervalo do chip).
export type CandidataToque15 = {
  conversa_id: string;
  lead_id: string;
  organization_id: string;
  ultima_id: string;
  cliente: string;
  ia_nome: string;
  org_nome: string;
  redige: boolean;
  provedor: "gemini" | "openrouter";
  modelo: string | null;
};
export type DepsToque15 = {
  candidatas: () => Promise<{ data: unknown; error: { code?: string } | null }>;
  gravar: (
    conversaId: string,
    ultimaId: string,
    texto: string,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
  historico: (conversaId: string) => Promise<FalaHistorico[]>;
  registrarUso: (orgId: string, conversaId: string, u: UsoModelo) => Promise<unknown>;
  /** t_99359490: lead_config.ia_permuta_fluxo (lembrete coerente). Sem ela ou com erro = desligado. */
  coerente?: (orgId: string) => Promise<boolean>;
};

export async function toque15UmaVez(
  deps: Pick<DepsReengajar, "reservar" | "resultado" | "env" | "fetchFn" | "linkAnuncio"> & {
    toque15: DepsToque15;
  },
): Promise<{ r: "nada" | "erro" | "preparado"; enviadas?: number; origem?: "modelo" | "fixo" }> {
  const t = deps.toque15;
  const { data, error } = await t.candidatas();
  if (error) {
    console.error("leads ia toque15: candidatas falhou", error.code ?? "sem_codigo");
    return { r: "erro" };
  }
  // O banco já manda no máximo 1 por imobiliária (e só quem tem limite no dia); aqui no máximo 2 tentativas por
  // chamada, para caber no tempo da rota mesmo com o modelo lento (2 x 10 s).
  for (const c of ((data as CandidataToque15[] | null) ?? []).slice(0, 2)) {
    const historico = await t.historico(c.conversa_id).catch(() => [] as FalaHistorico[]);
    if (!historico.length || historico[historico.length - 1].autor !== "ia") continue; // mudou desde a lista
    const usos: UsoModelo[] = [];
    const txt = await textoToque15({
      ia_nome: c.ia_nome,
      org_nome: c.org_nome,
      cliente: c.cliente,
      historico,
      redige: c.redige === true,
      coerente: t.coerente ? await t.coerente(c.organization_id).catch(() => false) : false,
      escolha: {
        provedor: c.provedor === "openrouter" ? "openrouter" : "gemini",
        modelo: c.modelo ?? null,
      },
      env: deps.env,
      registrar: (u) => usos.push(u),
      fetchFn: deps.fetchFn,
    });
    for (const u of usos)
      await t.registrarUso(c.organization_id, c.conversa_id, u).catch(() => undefined);
    const g = await t.gravar(c.conversa_id, c.ultima_id, txt.texto);
    if (g.error) {
      console.error("leads ia toque15: gravar falhou", g.error.code ?? "sem_codigo");
      continue;
    }
    const lead = typeof g.data === "string" ? g.data : null;
    if (!lead) continue; // o banco recusou (cliente respondeu, corretor assumiu, limite, intervalo...)
    const enviadas = await enviarPendentes(lead, deps);
    return { r: "preparado", enviadas, origem: txt.origem };
  }
  return { r: "nada" };
}

/** Prepara e envia no máximo 1 toque. Devolve o que aconteceu (sem telefone nem texto). */
export async function reengajarUmaVez(
  deps: DepsReengajar,
): Promise<{ r: "nada" | "erro" | "preparado"; enviadas?: number; toque?: number }> {
  const { data, error } = await deps.reengajarReservar();
  if (error) {
    console.error("leads ia reengajar: reservar falhou", error.code ?? "sem_codigo");
    return { r: "erro" };
  }
  const t = (data as Array<{ lead_id: string; toque: number }> | null)?.[0];
  if (!t) return { r: "nada" };
  const enviadas = await enviarPendentes(t.lead_id, deps);
  return { r: "preparado", enviadas, toque: t.toque };
}

// --- 1ª mensagem automática e aviso ao corretor (t_ccaa41c0) ---------------------------------------------------
// Ligados por imobiliária (lead_config.ia_primeira_auto / ia_aviso_corretor_whats; nascem desligados). Rodam na
// MESMA chamada do pg_cron (rota /api/leads/reengajar, a cada 5 min). O banco escolhe 1 lead por chamada e confere
// tudo (modo/lista, leads só de ia_envio_desde em diante, opt-out, limite do dia, horário); o envio é o de sempre.
export type DepsAvisoCorretor = Pick<DepsRetorno, "env" | "fetchFn"> & {
  avisosReservar: (
    leadId: string | null,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
  avisoResultado: (avisoId: string, ok: boolean) => Promise<unknown>;
};

/** Envia os avisos pendentes ao corretor (WhatsApp, mesmo número da IA). Falhou = fica "falhou"; nunca repete. */
export async function enviarAvisosCorretor(
  leadId: string | null,
  deps: DepsAvisoCorretor,
): Promise<number> {
  const canal = escolherCanal(deps.env, deps.fetchFn);
  if (canal.nome !== "ziontalk") return 0; // envio real desligado: o aviso fica pendente (o sino já foi)
  const { data, error } = await deps.avisosReservar(leadId);
  if (error) {
    console.error("leads ia aviso corretor: reservar falhou", error.code ?? "sem_codigo");
    return 0;
  }
  let enviados = 0;
  for (const a of (data as Array<{ aviso_id: string; telefone: string; texto: string }> | null) ??
    []) {
    const r = await canal.enviar(a.telefone, a.texto);
    await deps.avisoResultado(a.aviso_id, r.status === "enviada");
    if (r.status === "enviada") enviados++;
    else
      console.error(
        "leads ia aviso corretor: envio falhou",
        r.status === "falhou" ? r.erro : r.status,
      );
  }
  return enviados;
}

export type DepsPrimeiraAuto = Pick<
  DepsRetorno,
  "reservar" | "resultado" | "env" | "fetchFn" | "linkAnuncio"
> & {
  primeiraProximo: () => Promise<{ data: unknown; error: { code?: string } | null }>;
};

/** 1ª mensagem automática: no máximo 1 lead por chamada (intervalo natural de 5 min entre clientes). */
export async function primeiraAutoUmaVez(
  deps: DepsPrimeiraAuto,
): Promise<{ r: "nada" | "erro" | "enviada" | "nao_enviada" }> {
  if (escolherCanal(deps.env, deps.fetchFn).nome !== "ziontalk") return { r: "nada" };
  const { data, error } = await deps.primeiraProximo();
  if (error) {
    console.error("leads ia primeira auto: falhou", error.code ?? "sem_codigo");
    return { r: "erro" };
  }
  const l = (data as Array<{ lead_id: string }> | null)?.[0];
  if (!l) return { r: "nada" };
  const enviadas = await enviarPendentes(l.lead_id, deps);
  return { r: enviadas > 0 ? "enviada" : "nao_enviada" };
}

// --- Resposta de espera depois do repasse (t_82c89141 item 6b) ---------------------------------------------
// O banco (lead_ia_espera_preparar) escolhe as conversas já passadas ao corretor em que o cliente escreveu e
// ninguém da equipe respondeu em lead_config.ia_espera_min (padrão 10; 0 = desligado), no máximo 1 a cada 2 h,
// grava a resposta curta (pendente) e avisa o corretor de novo pelo sininho. Aqui só envia pelo MESMO caminho
// das respostas (enviarPendentes: lista de liberados, opt-out e LEADS_IA_ENVIO_REAL=on). Fila e WhatsApp dos
// corretores não mudam.
export type DepsEspera = Pick<
  DepsRetorno,
  "reservar" | "resultado" | "env" | "fetchFn" | "linkAnuncio" | "chipDoLead"
> & {
  esperaPreparar: () => Promise<{ data: unknown; error: { code?: string } | null }>;
};

export async function esperaUmaRodada(
  deps: DepsEspera,
): Promise<{ r: "nada" | "erro" | "preparado"; leads?: number; enviadas?: number }> {
  const { data, error } = await deps.esperaPreparar();
  if (error) {
    console.error("leads ia espera: preparar falhou", error.code ?? "sem_codigo");
    return { r: "erro" };
  }
  const leads = [
    ...new Set(((data as Array<{ lead_id: string }> | null) ?? []).map((x) => x.lead_id)),
  ];
  if (!leads.length) return { r: "nada" };
  let enviadas = 0;
  for (const l of leads) enviadas += await enviarPendentes(l, deps).catch(() => 0);
  return { r: "preparado", leads: leads.length, enviadas };
}

/** Dependências reais da espera (service_role). */
export async function depsEsperaReais(): Promise<DepsEspera> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  return {
    reservar: async (leadId) => await db.rpc("lead_ia_envio_reservar", { _lead: leadId }),
    resultado: async (msgId, ok) =>
      await db.rpc("lead_ia_envio_resultado", { _msg: msgId, _ok: ok }),
    linkAnuncio: (leadId) => linkAnuncioDoLead(db, leadId),
    chipDoLead: (leadId) => chipDoLeadDb(db, leadId),
    env: process.env as Record<string, string | undefined>,
    esperaPreparar: async () => await db.rpc("lead_ia_espera_preparar"),
  };
}

/** Comparação em tempo constante (não vaza o segredo pelo tempo de resposta). */
export function segredoConfere(recebido: string | null, esperado: string | undefined): boolean {
  if (!esperado || esperado.length < 32 || !recebido) return false;
  let dif = recebido.length ^ esperado.length;
  for (let i = 0; i < esperado.length; i++)
    dif |= (recebido.charCodeAt(i) || 0) ^ esperado.charCodeAt(i);
  return dif === 0;
}

export async function receberReengajar(request: Request, deps: DepsReengajar): Promise<Response> {
  if (request.method !== "POST") return json(405, "metodo");
  // Sem segredo configurado no servidor = rota desligada.
  if (
    !segredoConfere(
      request.headers.get("x-leads-ia-segredo"),
      deps.env[ENV_REENGAJAR_SEGREDO]?.trim(),
    )
  )
    return json(404, "desligado");
  const r = await reengajarUmaVez(deps).catch(() => ({ r: "erro" as const }));
  // t_b3f753a5: o lembrete de 15 min vem depois, na mesma chamada. Erro nele não muda a resposta do reengajamento.
  if (deps.toque15)
    await toque15UmaVez({ ...deps, toque15: deps.toque15 }).catch(() => ({ r: "erro" as const }));
  // t_ccaa41c0: 1ª mensagem automática e avisos pendentes ao corretor. Erro neles não muda a resposta.
  if (deps.primeiraProximo)
    await primeiraAutoUmaVez({ ...deps, primeiraProximo: deps.primeiraProximo }).catch(() => ({
      r: "erro" as const,
    }));
  if (deps.avisos) await enviarAvisosCorretor(null, { ...deps, ...deps.avisos }).catch(() => 0);
  // t_a2cae373: aquecimento de leads parados, pelo chip próprio. Erro nele não muda a resposta.
  if (deps.aquecer)
    await aquecerUmaRodada({ ...deps.aquecer, env: deps.env, fetchFn: deps.fetchFn }).catch(() => ({
      r: "erro" as const,
    }));
  if (deps.locacaoVistoria) await deps.locacaoVistoria().catch(() => null);
  if (deps.locacaoAvisosVez)
    await deps.locacaoAvisosVez().catch(() => {
      console.error(JSON.stringify({ operacao: "locacao_avisos_vez.rodada", resultado: "erro" }));
    });
  return json(r.r === "erro" ? 503 : 200, r.r);
}

/**
 * t_a2cae373: retorno do chip do AQUECIMENTO (POST /api/leads/aquecer/<token>). Mesmo handler e mesma Nicole do
 * retorno de atendimento; o banco (lead_aquecer_retorno_receber) põe a mensagem na MESMA conversa do lead e as
 * respostas saem pelo chip do aquecimento (nunca pelo de atendimento).
 */
export async function depsRetornoAquecerReais(
  request: Request,
  token: string,
): Promise<DepsRetorno> {
  const base = await depsReais(request);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  // t_879234c7: cada link de retorno é de UM chip; as respostas saem pela chave DESSE chip (sem chave = nada sai).
  const dono = RETORNO_TOKEN_RE.test(token)
    ? await db.rpc("lead_aquecer_token_chip", { _token: token }).then(
        (r) => (r.error ? null : ((r.data as string | null) ?? null)),
        () => null,
      )
    : null;
  const { canal, chip } = canalDoChip(base.env, dono, base.fetchFn);
  return {
    ...base,
    ...depsEnvioAquecer(db, chip),
    receber: async (token, msg) =>
      await db.rpc("lead_aquecer_retorno_receber", { _token: token, _msg: msg }),
    canalAquecer: canal,
    avisos: undefined, // aviso ao corretor sai na rodada do pg_cron, pelo chip de atendimento (não é o cliente)
  };
}

/**
 * t_a2cae373: reserva própria do chip do aquecimento (lead_aquecer_envio_reservar confere no banco: lead retomado
 * pelo aquecimento real, mesmo chip, aquecimento ligado e sem pausa, opt-out) e freio em erro de canal.
 */
export function depsEnvioAquecer(
  db: SupabaseClient,
  chip: string | null,
): Pick<DepsRetorno, "reservar" | "falhaCanal"> {
  return {
    reservar: async (leadId) =>
      chip
        ? await db.rpc("lead_aquecer_envio_reservar", { _lead: leadId, _chip: chip })
        : { data: [], error: null },
    falhaCanal: async (erro) =>
      chip ? await db.rpc("lead_aquecer_falha_canal", { _chip: chip, _erro: erro }) : null,
  };
}

/**
 * RPCs do executor do aquecimento (service_role): preparo → [6238 F2: autorização única] → adaptador →
 * [conciliação] → resultado. Sem a migration 20270503120000, lead_reativo_saida falha e nenhum envio real sai.
 */
export function depsAquecerRpc(
  db: SupabaseClient,
): Pick<
  DepsAquecer,
  "preparar" | "resultado" | "pendentes" | "saida" | "conciliar" | "preparoFalhou" | "preparoOk"
> {
  return {
    preparar: async (chips) => await db.rpc("lead_aquecer_preparar_chips", { _chips: chips }),
    resultado: async (envioId, status, erro) =>
      await db.rpc("lead_aquecer_resultado", { _envio: envioId, _status: status, _erro: erro }),
    pendentes: async (chip) => await db.rpc("lead_aquecer_pendentes", { _chip: chip }),
    saida: async (envioId) => await db.rpc("lead_reativo_saida", { _envio: envioId }),
    conciliar: async (envioId, resposta, provedorId, em) =>
      await db.rpc("lead_reativo_conciliar", {
        _envio: envioId,
        _resposta: resposta,
        _provedor_id: provedorId,
        _em: em,
      }),
    preparoFalhou: async (codigo, chips) =>
      await db.rpc("lead_reativo_preparo_falhou", { _codigo: codigo, _chips: chips }),
    preparoOk: async (chips) => await db.rpc("lead_reativo_preparo_ok", { _chips: chips }),
  };
}

export async function depsReengajarReais(request: Request): Promise<DepsReengajar> {
  const base = await depsReais(request);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  return {
    ...base,
    reengajarReservar: async () => await db.rpc("lead_ia_reengajar_reservar"),
    // Migration 20261028190000: enquanto não for aplicada, a RPC falha e o toque só registra "erro" (nada sai).
    toque15: {
      candidatas: async () => await db.rpc("lead_ia_toque15_candidatas"),
      gravar: async (conversaId, ultimaId, texto) =>
        await db.rpc("lead_ia_toque15_gravar", {
          _conversa: conversaId,
          _ultima: ultimaId,
          _texto: texto,
        }),
      historico: (conversaId) => historicoDb(db, conversaId),
      registrarUso: base.registrarUso,
      // Migration 20261031200000 (t_99359490): sem a coluna, erro = desligado (lembrete de antes).
      coerente: (orgId) => permutaFluxoDb(db, orgId),
    },
    // Migration 20261030220000: enquanto não for aplicada, as RPCs falham e nada sai (só registra "erro").
    primeiraProximo: async () => await db.rpc("lead_ia_primeira_auto_proximo"),
    avisos: base.avisos,
    // Migration 20261125120000 (t_a2cae373): enquanto não for aplicada, as RPCs falham e nada sai (só registra "erro").
    aquecer: {
      ...depsAquecerRpc(db),
      enviarPendentesLead: (leadId, canal, chip) =>
        enviarPendentes(leadId, { ...base, ...depsEnvioAquecer(db, chip), canalAquecer: canal }),
    },
    // t_c3ea1b18: mesma rodada do pg_cron, sem agendador novo. Usa a trava e a chave dos avisos da Locação.
    locacaoVistoria: () =>
      lembretesVistoriaRodada({ rpc: (fn, args) => db.rpc(fn, args), env: base.env }),
    // F2A (t_cb2d39b9): consumidor interno dos avisos de vez, pelo contrato F1 (fila só service_role).
    locacaoAvisosVez: () => avisosVezRodada({ rpc: (fn, args) => db.rpc(fn, args), env: base.env }),
  };
}

/**
 * t_ccaa41c0: 1ª mensagem automática NA HORA em que o lead chega (qualquer horário, decisão de Denis 30/10). Chamada
 * pelo webhook do portal depois de gravar o lead; roda em segundo plano (waitUntil) e nunca muda a resposta ao portal.
 * O banco decide tudo (imobiliária com ia_primeira_auto, lead liberado, limite do dia); o pg_cron repesca o que sobrar.
 */
export async function dispararPrimeiraAuto(request: Request): Promise<void> {
  const base = await depsReais(request);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  const trabalho = primeiraAutoUmaVez({
    ...base,
    primeiraProximo: async () => await db.rpc("lead_ia_primeira_auto_proximo"),
  })
    .then(() => undefined)
    .catch(() => {
      console.error("leads ia primeira auto: falha inesperada");
    });
  if (base.emSegundoPlano) base.emSegundoPlano(trabalho);
  else await trabalho;
}

/** Dependências reais (service_role). Só o servidor importa este arquivo. */
export async function depsReais(request: Request): Promise<DepsRetorno> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  const wu = (request as Request & { waitUntil?: (p: Promise<unknown>) => void }).waitUntil;
  return {
    receber: async (token, msg) =>
      await db.rpc("lead_ia_retorno_receber", { _token: token, _msg: msg }),
    aplicar: async (args) => await db.rpc("lead_ia_aplicar", args),
    reservar: async (leadId) => await db.rpc("lead_ia_envio_reservar", { _lead: leadId }),
    resultado: async (msgId, ok) =>
      await db.rpc("lead_ia_envio_resultado", { _msg: msgId, _ok: ok }),
    linkAnuncio: (leadId) => linkAnuncioDoLead(db, leadId),
    registrarUso: async (orgId, conversaId, u) =>
      await db
        .from("lead_ia_uso")
        .insert({ organization_id: orgId, conversa_id: conversaId, ...u }),
    buscarImovel: async (conversaId, codigo) => {
      const { data, error } = await db.rpc("lead_ia_imovel_por_codigo", {
        _conversa: conversaId,
        _codigo: codigo,
      });
      return error ? null : ((data as ImovelEncontrado | null) ?? null);
    },
    buscarParecidos: async (conversaId, filtro) => {
      const { data, error } = await db.rpc(
        "lead_ia_imoveis_parecidos",
        argsParecidos(conversaId, filtro),
      );
      return error ? null : normalizarParecidos(data);
    },
    // Função nova (migration 20261027110000): enquanto não for aplicada, o erro vira "vou procurar" + passagem.
    buscarImoveis: async (conversaId, filtro) => {
      const { data, error } = await db.rpc("lead_ia_imoveis_busca", argsBusca(conversaId, filtro));
      return error ? null : normalizarParecidos(data);
    },
    // Função nova (migration 20261027140000): enquanto não for aplicada, o erro vira "vou procurar com 3 suítes".
    buscarCaracteristica: async (conversaId, filtro) => {
      const { data, error } = await db.rpc(
        "lead_ia_imoveis_caracteristica",
        argsCaracteristica(conversaId, filtro),
      );
      return error ? null : normalizarCaracteristica(data);
    },
    // Função nova (migration 20261028100000, ainda não aplicada): enquanto isso, o erro vira null e a Nicole diz
    // que o corretor confirma se há unidade no condomínio (nunca \"não temos\").
    buscarNome: async (conversaId, filtro) => {
      const { data, error } = await db.rpc("lead_ia_imoveis_nome", argsNome(conversaId, filtro));
      return error ? null : normalizarParecidos(data);
    },
    redacaoLigada: (orgId) => redacaoLigadaDb(db, orgId),
    modoValidador: (orgId) => modoValidadorDb(db, orgId),
    avisoSemResposta: async (orgId, conversaId) => {
      const { error } = await db.from("lead_mensagens").insert({
        organization_id: orgId,
        conversa_id: conversaId,
        autor: "sistema",
        texto: AVISO_SEM_RESPOSTA,
        status: "nao_enviada",
      });
      if (error) throw new Error(error.code ?? "erro");
    },
    historico: (conversaId) => historicoDb(db, conversaId),
    // Migration 20261030220000: enquanto não for aplicada, a RPC falha e nenhum aviso sai.
    avisos: {
      avisosReservar: async (leadId) =>
        await db.rpc("lead_avisos_corretor_reservar", { _lead: leadId }),
      avisoResultado: async (avisoId, ok) =>
        await db.rpc("lead_avisos_corretor_resultado", { _aviso: avisoId, _ok: ok }),
    },
    // Migration 20261031030000 (t_63c55cee).
    aceiteResultado: async (respostaId, ok) =>
      await db.rpc("lead_aceite_whats_resultado", { _id: respostaId, _ok: ok }),
    permutaFluxo: (orgId) => permutaFluxoDb(db, orgId),
    modoEquipe: (orgId) => modoEquipeDb(db, orgId),
    chipDoLead: (leadId) => chipDoLeadDb(db, leadId),
    env: process.env as Record<string, string | undefined>,
    emSegundoPlano: typeof wu === "function" ? (p) => wu.call(request, p) : undefined,
  };
}
