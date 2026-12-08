// Clicksign API v3 (envelopes, JSON:API) — cliente e regras da captação, sem dependência do Deno.
/* eslint-disable @typescript-eslint/no-explicit-any -- respostas JSON:API da Clicksign sem tipos publicados */
// Usado pelas edge functions clicksign-send/clicksign-webhook, pela tela (validação) e pelos testes.
// Autenticação: header Authorization com o token SEM prefixo "Bearer" (confirmado no teste D1,
// 18/10/2026, conta de produção da Única Escolha). Nunca logar token, segredo nem e-mail.

export const CLICKSIGN_PROD_BASE = "https://app.clicksign.com/api/v3";
/**
 * Máximo de itens por página aceito pela API v3. Acima disso a Clicksign devolve 400
 * "size exceeds maximum page size of 50" (código 118) — conferido em produção em 19/10/2026,
 * quando page[size]=100 quebrou a consulta de signatários (t_f1f6f335).
 */
export const CLICKSIGN_MAX_PAGE_SIZE = 50;
/** Teto de páginas por listagem (5 × 50 = 250 itens: 73 signatários × 2 requisitos cabem). */
export const LIST_MAX_PAGES = 5;
const JSONAPI = "application/vnd.api+json";
/** bulk_requirements usa a extensão Atomic Operations do JSON:API (validado na conta real, 18/10). */
export const JSONAPI_ATOMIC = 'application/vnd.api+json;ext="https://jsonapi.org/ext/atomic"';
export const WITNESS_COUNT = 2;
export const MAX_IMOBILIARIA_SIGNERS = 10;

/** Proprietários: proprietario_1, proprietario_2, … proprietario_N (t_58effd65, até 60). */
export type Papel = `proprietario_${number}` | "corretor" | "imobiliaria" | "testemunha";
/** Qualificação (requisito "agree") por papel. Validada na conta real no teste D2. */
export const ROLE_BY_PAPEL: Record<string, string> = {
  proprietario_1: "contractor",
  proprietario_2: "contractor",
  corretor: "real_estate_broker",
  imobiliaria: "contractee",
  testemunha: "witness",
};
const OWNER_PAPEL_RE = /^proprietario_(\d{1,2})$/;
/** Todo proprietário (1º ao N-ésimo) assina como contratante. */
export function roleByPapel(papel: string): string | undefined {
  return OWNER_PAPEL_RE.test(papel) ? "contractor" : ROLE_BY_PAPEL[papel];
}
/** Ritmo do envio: a Clicksign aceita 50 requisições por conta a cada 10 s (produção). */
export const PACE_MAX_CALLS = 40;
export const PACE_WINDOW_MS = 10_000;
/** Requisitos por chamada de bulk_requirements (2 por signatário: qualificação + código por e-mail). */
export const BULK_REQUIREMENTS_CHUNK = 20;
/** A partir de quantos signatários o envio usa lote (abaixo disso, fluxo antigo, sem mudança). */
export const BULK_MIN_SIGNERS = 9;

/**
 * Signatário a criar. `role` sobrepõe a qualificação do papel (venda); `documentation` = CPF
 * formatado de quem informou (pessoa de fora na venda). A captação usa só papel/nome/e-mail.
 */
export type SignerInput = {
  papel: string;
  nome: string;
  email: string;
  role?: string;
  documentation?: string;
};
export type PersonInput = { nome?: string | null; email?: string | null };

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
export const normEmail = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
export const normName = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ");
export const validEmail = (v: string | null | undefined) => EMAIL_RE.test(normEmail(v));
/** A Clicksign exige ao menos duas palavras no nome do signatário. */
export const validSignerName = (v: string | null | undefined) => /^\S+\s+\S+/.test(normName(v));

const LABEL: Record<string, string> = {
  corretor: "Corretor",
  imobiliaria: "Imobiliária",
  testemunha: "Testemunha",
};
/** "Proprietário N", "Corretor", "Imobiliária", "Testemunha" (sem número para os dois últimos). */
export function papelLabel(papel: string): string | undefined {
  const m = OWNER_PAPEL_RE.exec(papel);
  return m ? `Proprietário ${m[1]}` : LABEL[papel];
}
/**
 * Proprietários da captação na ordem do contrato: 1º sempre; 2º se preenchido; proprietarios_extras
 * (3º em diante) só com o 2º. Mesma regra de exclusive_owner_list (banco) e captureOwners (tela).
 */
export function captureOwnerList(form: Record<string, unknown> | null | undefined) {
  const f = (form ?? {}) as Record<string, unknown>;
  const asObj = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  const out: Record<string, string>[] = [asObj(f.proprietario_1)];
  const o2 = f.proprietario_2 as Record<string, unknown> | undefined;
  if (!ownerFilled(o2)) return out;
  out.push(asObj(o2));
  if (Array.isArray(f.proprietarios_extras))
    f.proprietarios_extras.slice(0, 58).forEach((o) => out.push(asObj(o)));
  return out;
}

function ownerFilled(o: Record<string, unknown> | null | undefined): boolean {
  if (!o || typeof o !== "object") return false;
  return Object.values(o).some((v) => typeof v === "string" && v.trim() !== "");
}

/**
 * Quem assina como Corretor marcado como ÚNICO signatário da imobiliária. `semCreci` = é o gestor/TL
 * porque o captador não tem CRECI; false = é o próprio captador (t_9e449a79).
 */
export function corretorContratoSozinhoMsg(nome?: string | null, semCreci = true): string {
  const n = (nome ?? "").trim();
  return `${n || "O corretor do contrato"} já assina como Corretor${semCreci ? " (o captador não tem CRECI)" : ""}. Escolha outra pessoa para assinar pela imobiliária.`;
}

export type BuildInput = {
  form: Record<string, unknown>;
  /**
   * Corretor como PARTE (real_estate_broker). Captador COM CRECI (t_9e449a79): o próprio captador.
   * Captador SEM CRECI (t_c0453ded): o gestor/TL do bloco corretor do contrato. Captador também
   * proprietário: null (ele já assina como proprietário).
   */
  corretor?: PersonInput | null;
  /** Signatários da Imobiliária JÁ filtrados pelo servidor (usuários da org, com e-mail do cadastro). */
  imobiliaria: PersonInput[];
  testemunhas: PersonInput[];
  /**
   * Testemunhas EXTRAS da captação (t_e0053841): assinam como testemunha depois das 2 do sistema
   * (Testemunha 3, 4, …), só com nome + e-mail (a Clicksign pede o CPF a elas na hora de assinar).
   * Ausente/vazio = envelope igual ao de antes. A venda não usa.
   */
  testemunhasExtras?: PersonInput[];
};

/** Teto de testemunhas extras por captação (t_e0053841; o banco também trava em 10). */
export const MAX_TESTEMUNHAS_EXTRAS = 10;

/** Monta e valida os signatários da captação. Retorna erros legíveis (sem e-mail na mensagem). */
export function buildCaptureSigners(input: BuildInput): {
  signers: SignerInput[];
  errors: string[];
} {
  const errors: string[] = [];
  const signers: SignerInput[] = [];
  const push = (papel: Papel, p: PersonInput, label: string) => {
    const nome = normName(p.nome);
    const email = normEmail(p.email);
    if (!validSignerName(nome)) errors.push(`${label}: informe nome e sobrenome`);
    if (!validEmail(email)) errors.push(`${label}: e-mail ausente ou inválido`);
    signers.push({ papel, nome, email });
  };
  // Todos os proprietários assinam (t_58effd65). O 2º vazio continua fora, como antes.
  captureOwnerList(input.form).forEach((o, i) => {
    if (i > 1 && !ownerFilled(o)) {
      errors.push(`Proprietário ${i + 1}: preencha os dados ou remova o proprietário`);
      return;
    }
    push(
      `proprietario_${i + 1}`,
      { nome: o.nome_completo, email: o.email },
      `Proprietário ${i + 1}`,
    );
  });
  if (input.corretor) push("corretor", input.corretor, `${LABEL.corretor} (cadastro do usuário)`);
  if (input.imobiliaria.length < 1)
    errors.push("Escolha ao menos 1 pessoa para assinar pela imobiliária");
  if (input.imobiliaria.length > MAX_IMOBILIARIA_SIGNERS)
    errors.push("Signatários da imobiliária demais");
  input.imobiliaria.forEach((p, i) => push("imobiliaria", p, `${LABEL.imobiliaria} ${i + 1}`));
  if (input.testemunhas.length !== WITNESS_COUNT) {
    errors.push(`Informe exatamente ${WITNESS_COUNT} testemunhas`);
  }
  input.testemunhas
    .slice(0, WITNESS_COUNT)
    .forEach((p, i) => push("testemunha", p, `${LABEL.testemunha} ${i + 1}`));
  const extras = input.testemunhasExtras ?? [];
  if (extras.length > MAX_TESTEMUNHAS_EXTRAS)
    errors.push(`No máximo ${MAX_TESTEMUNHAS_EXTRAS} testemunhas extras`);
  extras
    .slice(0, MAX_TESTEMUNHAS_EXTRAS)
    .forEach((p, i) => push("testemunha", p, `${LABEL.testemunha} ${WITNESS_COUNT + i + 1}`));
  const seen = new Map<string, string>();
  signers.forEach((s, i) => {
    if (!s.email) return;
    const prev = seen.get(s.email);
    if (prev !== undefined) {
      errors.push(
        `A mesma pessoa não pode assinar duas vezes (${prev} e ${signerLabel(signers, i)})`,
      );
    } else seen.set(s.email, signerLabel(signers, i));
  });
  return { signers, errors: [...new Set(errors)] };
}

function signerLabel(list: SignerInput[], i: number): string {
  const s = list[i];
  if (s.papel === "imobiliaria" || s.papel === "testemunha") {
    const n = list.slice(0, i + 1).filter((x) => x.papel === s.papel).length;
    return `${LABEL[s.papel]} ${n}`;
  }
  return papelLabel(s.papel) ?? s.papel;
}

// ---------- hashing / HMAC (WebCrypto: Deno e Node 20+) ----------
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}
export async function hmacSha256Hex(secret: string, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, body as BufferSource));
}
export function constantTimeEqual(a: string, b: string): boolean {
  const l = enc.encode(a);
  const r = enc.encode(b);
  let diff = l.length ^ r.length;
  for (let i = 0; i < Math.max(l.length, r.length); i += 1) diff |= (l[i] ?? 0) ^ (r[i] ?? 0);
  return diff === 0;
}
/** Content-Hmac: sha256=<hex> = HMAC-SHA256(corpo BRUTO, segredo do webhook da org). */
export async function verifyContentHmac(
  raw: Uint8Array,
  header: string | null,
  secret: string,
): Promise<boolean> {
  const m = /^sha256=([0-9a-f]{64})$/i.exec((header ?? "").trim());
  if (!m || !secret) return false;
  return constantTimeEqual(m[1].toLowerCase(), await hmacSha256Hex(secret, raw));
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

// ---------- cliente HTTP ----------
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class ClicksignError extends Error {
  step: string;
  status: number;
  detail: string;
  constructor(step: string, status: number, detail: string) {
    super(`Clicksign ${step}: HTTP ${status}`);
    this.step = step;
    this.status = status;
    this.detail = detail;
  }
}

/** Remove e-mails de qualquer texto antes de guardar/registrar (detalhe de erro da API). */
export const scrubEmails = (s: string) =>
  s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");

/** Limite da Clicksign por arquivo (docs.clicksign: 10 MB por arquivo, 100 MB por envelope). */
export const MAX_CLICKSIGN_FILE_BYTES = 10 * 1024 * 1024;
export const fileTooBigMessage = (bytes: number, what = "O arquivo") =>
  `${what} tem ${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB e a Clicksign aceita no ` +
  "máximo 10 MB por arquivo. Reduza o arquivo (ex.: PDF comprimido) ou use o fluxo manual.";

/**
 * Detalhe da recusa da Clicksign para GRAVAR no banco (clicksign_envelopes.error_detail): sem
 * e-mail, sem CPF/CNPJ/telefone (qualquer sequência longa de dígitos) e sem os nomes dos signatários
 * (nome inteiro e cada palavra com 3+ letras). Até 120 caracteres.
 */
export function sanitizeErrorDetail(detail: string, names: string[] = []): string {
  let s = scrubEmails(detail ?? "");
  s = s.replace(/\d[\d.\-/ ]{8,}\d/g, "<doc>");
  const tokens = new Set<string>();
  for (const n of names) {
    const full = normName(n);
    if (full) tokens.add(full);
    for (const w of full.split(" ")) if (w.length >= 3) tokens.add(w);
  }
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const t of [...tokens].sort((a, b) => b.length - a.length)) {
    s = s.replace(new RegExp(`(?<![\\p{L}\\d])${esc(t)}(?![\\p{L}\\d])`, "giu"), "<nome>");
  }
  s = s
    .replace(/(<nome>[\s,]*)+<nome>/g, "<nome>")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, 120);
}

/** Espera máxima por um 429 (a janela da Clicksign é de 10 s). Acima disso, não repete. */
export const RATE_LIMIT_MAX_WAIT_MS = 10_000;
/** Soma máxima de esperas por 429 num mesmo envio (cabe folgado no tempo da edge function). */
export const RATE_LIMIT_BUDGET_MS = 20_000;
const RATE_LIMIT_FALLBACK_MS = 3_000;

/**
 * Quanto esperar antes da única nova tentativa após HTTP 429, pelo X-Rate-Limit-Reset (Unix time
 * em segundos, UTC). Sem header válido = 3 s. Acima do teto = null (não repete).
 */
export function rateLimitWaitMs(
  reset: string | null,
  nowMs: number,
  cap = RATE_LIMIT_MAX_WAIT_MS,
): number | null {
  const sec = Number(reset);
  if (!reset || !Number.isFinite(sec) || sec <= 0) return RATE_LIMIT_FALLBACK_MS;
  const wait = Math.max(sec * 1000 - nowMs, 0) + 250;
  return wait > cap ? null : Math.max(wait, 500);
}

export type ClientOptions = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Teste: muda o ritmo máximo por janela de 10 s (padrão PACE_MAX_CALLS). */
  paceMaxCalls?: number;
};
/** Teto do orçamento de espera por 429 num envio grande (cabe no tempo da edge function). */
export const RATE_LIMIT_BUDGET_MAX_MS = 60_000;

export class ClicksignClient {
  private token: string;
  private fetchImpl: FetchLike;
  private base: string;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private retryBudgetMs = RATE_LIMIT_BUDGET_MS;
  /** Horários (ms) das últimas chamadas, para o ritmo de PACE_MAX_CALLS por PACE_WINDOW_MS. */
  private sent: number[] = [];
  private paceMax = PACE_MAX_CALLS;
  constructor(
    token: string,
    fetchImpl: FetchLike = fetch,
    base = CLICKSIGN_PROD_BASE,
    opts: ClientOptions = {},
  ) {
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.base = base;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? (() => Date.now());
    if (opts.paceMaxCalls) this.paceMax = opts.paceMaxCalls;
  }

  /**
   * Orçamento total de espera por 429 deste envio. Envelope grande (30+ proprietários) ganha mais
   * tempo, proporcional ao número de signatários, sem passar de RATE_LIMIT_BUDGET_MAX_MS.
   */
  setRetryBudget(ms: number) {
    this.retryBudgetMs = Math.max(0, Math.min(ms, RATE_LIMIT_BUDGET_MAX_MS));
  }

  /** Espera o necessário para não passar de paceMax chamadas na janela de 10 s. */
  private async pace() {
    const now = this.now();
    this.sent = this.sent.filter((t) => now - t < PACE_WINDOW_MS);
    if (this.sent.length >= this.paceMax) {
      const wait = PACE_WINDOW_MS - (now - this.sent[0]) + 50;
      if (wait > 0) await this.sleep(wait);
      const after = this.now();
      this.sent = this.sent.filter((t) => after - t < PACE_WINDOW_MS);
    }
    this.sent.push(this.now());
  }

  /**
   * Uma chamada à API. Repete UMA vez só quando a resposta é HTTP 429: o limitador da Clicksign
   * rejeita a requisição antes de processá-la ("rejeitará as requisições adicionais até o reinício",
   * docs.clicksign: Limite de requisições), então nada foi criado e repetir não duplica envelope,
   * documento, signatário nem aviso. Timeout, erro de rede e 5xx NUNCA são repetidos (estado incerto).
   */
  async call(
    step: string,
    method: string,
    path: string,
    body?: unknown,
    contentType = JSONAPI,
  ): Promise<any> {
    const headers: Record<string, string> = {
      Authorization: this.token,
      Accept: contentType,
    };
    if (body !== undefined) headers["Content-Type"] = contentType;
    const init = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    };
    await this.pace();
    let res = await this.fetchImpl(this.base + path, init);
    if (res.status === 429) {
      const wait = rateLimitWaitMs(res.headers?.get?.("X-Rate-Limit-Reset") ?? null, this.now());
      if (wait !== null && wait <= this.retryBudgetMs) {
        this.retryBudgetMs -= wait;
        await res.text().catch(() => "");
        await this.sleep(wait);
        await this.pace();
        res = await this.fetchImpl(this.base + path, init);
      }
    }
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 300);
      try {
        const j = JSON.parse(text);
        detail = (j.errors ?? [])
          .map((e: any) => [e.source?.pointer, e.detail ?? e.title].filter(Boolean).join(" "))
          .join("; ");
      } catch {
        /* corpo não-JSON */
      }
      throw new ClicksignError(step, res.status, scrubEmails(detail).slice(0, 300));
    }
    return text ? JSON.parse(text) : null;
  }

  createEnvelope(attrs: Record<string, unknown>) {
    return this.call("envelope", "POST", "/envelopes", {
      data: { type: "envelopes", attributes: attrs },
    });
  }
  uploadDocument(
    envelopeId: string,
    filename: string,
    pdf: Uint8Array,
    metadata: object,
    mime = "application/pdf",
  ) {
    return this.call("document", "POST", `/envelopes/${envelopeId}/documents`, {
      data: {
        type: "documents",
        attributes: {
          filename,
          content_base64: `data:${mime};base64,${toBase64(pdf)}`,
          metadata,
        },
      },
    });
  }
  createSigner(envelopeId: string, s: SignerInput) {
    const attributes: Record<string, unknown> = { name: s.nome, email: s.email };
    if (s.documentation) {
      attributes.has_documentation = true;
      attributes.documentation = s.documentation;
    }
    return this.call("signer", "POST", `/envelopes/${envelopeId}/signers`, {
      data: { type: "signers", attributes },
    });
  }
  createRequirement(envelopeId: string, documentId: string, signerId: string, attrs: object) {
    return this.call("requirement", "POST", `/envelopes/${envelopeId}/requirements`, {
      data: {
        type: "requirements",
        attributes: attrs,
        relationships: {
          document: { data: { type: "documents", id: documentId } },
          signer: { data: { type: "signers", id: signerId } },
        },
      },
    });
  }
  activate(envelopeId: string) {
    return this.call("activate", "PATCH", `/envelopes/${envelopeId}`, {
      data: { id: envelopeId, type: "envelopes", attributes: { status: "running" } },
    });
  }
  /**
   * Avisa todos os signatários por e-mail (passo separado da ativação na v3: ativar NÃO envia
   * e-mail). Sem `message`, a Clicksign usa a mensagem padrão do envelope.
   */
  notify(envelopeId: string) {
    return this.call("notify", "POST", `/envelopes/${envelopeId}/notifications`, {
      data: { type: "notifications", attributes: {} },
    });
  }
  getEnvelope(envelopeId: string) {
    return this.call("get_envelope", "GET", `/envelopes/${envelopeId}`);
  }
  getDocument(envelopeId: string, documentId: string) {
    return this.call("get_document", "GET", `/envelopes/${envelopeId}/documents/${documentId}`);
  }
  deleteEnvelope(envelopeId: string) {
    return this.call("delete", "DELETE", `/envelopes/${envelopeId}`);
  }
  /**
   * Lê todas as páginas (page[number]) até vir uma página incompleta. Captação com 30+ proprietários
   * passa de 50 signatários/requisitos (t_58effd65). Devolve { data: [...todas] }.
   */
  async listAll(step: string, path: string, maxPages = LIST_MAX_PAGES): Promise<any> {
    const sep = path.includes("?") ? "&" : "?";
    const all: any[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await this.call(
        step,
        "GET",
        `${path}${sep}page[size]=${CLICKSIGN_MAX_PAGE_SIZE}&page[number]=${page}`,
      );
      const data = Array.isArray(r?.data) ? r.data : [];
      all.push(...data);
      if (data.length < CLICKSIGN_MAX_PAGE_SIZE) break;
    }
    return { data: all };
  }
  listSigners(envelopeId: string) {
    return this.listAll("list_signers", `/envelopes/${envelopeId}/signers`);
  }
  /**
   * Sem `include=signer,document` a v3 devolve os requisitos SEM `relationships` (conferido na API
   * real em 07/11, t_02897a3b): aí requirementIdsFor não acha nada e "Editar signatário" falha.
   */
  listRequirements(envelopeId: string) {
    return this.listAll(
      "list_requirements",
      `/envelopes/${envelopeId}/requirements?include=signer,document`,
    );
  }
  /**
   * Eventos do envelope filtrados por nome. "signature_started" = o signatário abriu o contrato e
   * começou a assinar (docs.clicksign: Confirmação de visualização das notificações).
   */
  listEnvelopeEvents(envelopeId: string, name: string) {
    return this.call(
      "list_envelope_events",
      "GET",
      `/envelopes/${envelopeId}/events?filter[name]=${encodeURIComponent(name)}&page[size]=${CLICKSIGN_MAX_PAGE_SIZE}`,
    );
  }
  /** Cancela o documento em assinatura (só documento "running"; docs.clicksign: Editar Documento). */
  cancelDocument(envelopeId: string, documentId: string) {
    return this.call("cancel", "PATCH", `/envelopes/${envelopeId}/documents/${documentId}`, {
      data: { id: documentId, type: "documents", attributes: { status: "canceled" } },
    });
  }
  listDocumentEvents(envelopeId: string, documentId: string) {
    return this.call(
      "list_events",
      "GET",
      `/envelopes/${envelopeId}/documents/${documentId}/events?page[size]=${CLICKSIGN_MAX_PAGE_SIZE}`,
    );
  }
  /** POST /signers não aceita "group" (400 "group não é permitido", teste real 18/10). */
  addSigner(envelopeId: string, s: { nome: string; email: string }) {
    return this.call("signer", "POST", `/envelopes/${envelopeId}/signers`, {
      data: {
        type: "signers",
        attributes: {
          name: s.nome,
          email: s.email,
          has_documentation: true,
          refusable: false,
          communicate_events: {
            document_signed: "email",
            signature_request: "email",
            signature_reminder: "email",
          },
        },
      },
    });
  }
  bulkRequirements(envelopeId: string, operations: object[]) {
    return this.call(
      "bulk_requirements",
      "POST",
      `/envelopes/${envelopeId}/bulk_requirements`,
      { "atomic:operations": operations },
      JSONAPI_ATOMIC,
    );
  }
  deleteSigner(envelopeId: string, signerId: string) {
    return this.call("delete_signer", "DELETE", `/envelopes/${envelopeId}/signers/${signerId}`);
  }
}

export type EnvelopePlan = {
  name: string;
  deadlineAt: string;
  filename: string;
  pdf: Uint8Array;
  /** Tipo do arquivo (padrão PDF). A venda aceita também .doc/.docx do jurídico. */
  mime?: string;
  metadata: Record<string, string>;
  signers: SignerInput[];
  /** Captação (t_58effd65): envelope grande cria requisitos em lote. Venda não usa (sem mudança). */
  bulkLargeEnvelope?: boolean;
};

export type EnvelopeResult = { envelopeId: string; documentId: string; activated: boolean };

/**
 * A ativação falhou E o rascunho não pôde ser excluído: não dá para saber se o envelope está
 * rodando (e-mails enviados, documento consumido). Quem chama deve bloquear o reenvio.
 */
export class ClicksignActivationUnknownError extends ClicksignError {
  constructor(cause: unknown) {
    const st = cause instanceof ClicksignError ? cause.status : 0;
    super("activate_unknown", st, "ativação sem confirmação e rascunho não excluído");
  }
}

/**
 * Monta o envelope completo: envelope → documento → signatários → requisitos (qualificação por papel
 * + autenticação por código no e-mail) e, se `activate`, ativa (todos assinam ao mesmo tempo).
 * Se algo falhar ANTES da ativação, o rascunho é excluído (rascunho não envia e-mail nem cobra).
 * `onEnvelopeCreated`/`onDocumentCreated` gravam os ids ANTES da ativação (rastreio e webhook mesmo
 * se cair depois). Se a própria ativação falhar e a exclusão do rascunho também falhar, lança
 * ClicksignActivationUnknownError (estado incerto: pode ter sido enviado).
 */
export async function buildEnvelope(
  client: ClicksignClient,
  plan: EnvelopePlan,
  opts: {
    activate: boolean;
    onEnvelopeCreated?: (id: string) => Promise<void> | void;
    onDocumentCreated?: (id: string) => Promise<void> | void;
  },
): Promise<EnvelopeResult> {
  const env = await client.createEnvelope({
    name: plan.name.slice(0, 100),
    locale: "pt-BR",
    auto_close: true,
    block_after_refusal: false,
    deadline_at: plan.deadlineAt,
    // Prazo vencido com assinatura parcial: CANCELA o documento (o padrão da Clicksign é "closed",
    // que fecha com as assinaturas que tiver e seria anexado como assinado). docs.clicksign: Criar
    // Envelope, enum closed|canceled.
    deadline_partial_signature_action: "canceled",
  });
  const envelopeId: string = env?.data?.id;
  if (!envelopeId) throw new ClicksignError("envelope", 0, "resposta sem id");
  let activating = false;
  try {
    await opts.onEnvelopeCreated?.(envelopeId);
    const doc = await client.uploadDocument(
      envelopeId,
      plan.filename,
      plan.pdf,
      plan.metadata,
      plan.mime,
    );
    const documentId: string = doc?.data?.id;
    if (!documentId) throw new ClicksignError("document", 0, "resposta sem id");
    await opts.onDocumentCreated?.(documentId);
    // t_58effd65: envelope pequeno (até BULK_MIN_SIGNERS − 1 signatários: venda e captação com até
    // 4 proprietários) segue EXATAMENTE como antes (3 chamadas por signatário). Envelope grande (30+
    // proprietários) cria os requisitos em lote (bulk_requirements, Atomic Operations, validado na
    // conta real em 18/10), no ritmo de PACE_MAX_CALLS/10 s, com espera por 429 proporcional.
    const bulk = !!plan.bulkLargeEnvelope && plan.signers.length >= BULK_MIN_SIGNERS;
    if (bulk) client.setRetryBudget(RATE_LIMIT_BUDGET_MS + 1_000 * plan.signers.length);
    const ops: object[] = [];
    for (const s of plan.signers) {
      const signer = await client.createSigner(envelopeId, s);
      const signerId: string = signer?.data?.id;
      if (!signerId) throw new ClicksignError("signer", 0, "resposta sem id");
      const role = s.role ?? roleByPapel(s.papel);
      if (!bulk) {
        await client.createRequirement(envelopeId, documentId, signerId, { action: "agree", role });
        await client.createRequirement(envelopeId, documentId, signerId, {
          action: "provide_evidence",
          auth: "email",
        });
        continue;
      }
      if (!role) throw new ClicksignError("signer", 0, "papel sem qualificação");
      const relationships = {
        document: { data: { type: "documents", id: documentId } },
        signer: { data: { type: "signers", id: signerId } },
      };
      ops.push(
        {
          op: "add",
          data: { type: "requirements", attributes: { action: "agree", role }, relationships },
        },
        {
          op: "add",
          data: {
            type: "requirements",
            attributes: { action: "provide_evidence", auth: "email" },
            relationships,
          },
        },
      );
    }
    for (let i = 0; i < ops.length; i += BULK_REQUIREMENTS_CHUNK) {
      await client.bulkRequirements(envelopeId, ops.slice(i, i + BULK_REQUIREMENTS_CHUNK));
    }
    if (opts.activate) {
      activating = true;
      await client.activate(envelopeId);
    }
    return { envelopeId, documentId, activated: opts.activate };
  } catch (err) {
    // Só rascunho pode ser excluído. Se a exclusão funcionar, nada foi enviado. Se falhar logo após
    // uma tentativa de ativação (timeout/5xx já aplicado), o envelope pode estar rodando.
    const deleted = await client.deleteEnvelope(envelopeId).then(
      () => true,
      () => false,
    );
    if (activating && !deleted) throw new ClicksignActivationUnknownError(err);
    throw err;
  }
}

/**
 * Código e detalhe de uma falha do envio. Detalhe só para recusa de dados (HTTP 400 e 422):
 * `detail` = para GRAVAR (sem e-mail, CPF nem nomes dos signatários, até 120 caracteres);
 * `screen` = para a TELA de quem enviou (sem e-mail, como antes; ele já vê nomes e CPFs da venda).
 */
export function sendFailure(
  e: unknown,
  signerNames: string[],
): { code: string; detail: string | null; screen: string | null } {
  if (!(e instanceof ClicksignError)) return { code: "internal", detail: null, screen: null };
  const code = `${e.step}:${e.status}`;
  if (e.status !== 400 && e.status !== 422) return { code, detail: null, screen: null };
  const detail = sanitizeErrorDetail(e.detail, signerNames);
  const screen = scrubEmails(e.detail ?? "")
    .trim()
    .slice(0, 300);
  return { code, detail: detail || null, screen: screen || null };
}

/**
 * Notifica os signatários de um envelope JÁ ativo. Nunca lança: o envelope está rodando e nada pode
 * ser revertido. Retorna null se todos foram avisados, ou um código curto do erro (sem e-mail).
 * Resposta 2xx com algum `notified: false` no `summary` conta como falha parcial.
 */
export async function notifySigners(
  client: ClicksignClient,
  envelopeId: string,
): Promise<string | null> {
  try {
    const r = await client.notify(envelopeId);
    const summary = r?.data?.attributes?.summary;
    if (Array.isArray(summary) && summary.some((s: any) => s?.notified === false)) {
      return "notify:partial";
    }
    return null;
  } catch (e) {
    return e instanceof ClicksignError ? `${e.step}:${e.status}` : "notify:internal";
  }
}

/** Mostra só o começo do usuário e o domínio (ex.: "ed***@example.com"). Nunca vai para log. */
export function maskEmail(v: string | null | undefined): string {
  const e = normEmail(v);
  const at = e.indexOf("@");
  if (at < 1) return "";
  return `${e.slice(0, Math.min(2, at))}***${e.slice(at)}`;
}

/**
 * Signatário gravado no ADM MAX (clicksign_envelopes.signers): sem e-mail em claro. Na venda, cada
 * um leva também o rótulo da tela e a qualificação usada (role).
 */
export type StoredSigner = {
  papel: string;
  nome: string;
  email_sha256: string;
  label?: string;
  role?: string;
  /**
   * Veio do cadastro (testemunhas automáticas da captação, t_e8078685): não é editável pelo
   * envelope; corrige-se no cadastro da pessoa ou trocando a testemunha antes do envio.
   */
  cadastro?: boolean;
};
/** Situação mostrada por signatário. A API v3 não tem evento de "e-mail não entregue". */
export type SignerStatus = "enviado" | "abriu" | "assinou";
export type SignerState = {
  idx: number;
  papel: string;
  nome: string;
  /** id do signatário na Clicksign (null = não encontrado, ex.: alterado fora do ADM MAX). */
  signerId: string | null;
  emailMasked: string;
  signed: boolean;
  /** Abriu o contrato (evento signature_started). Sem evento registrado = false. */
  opened: boolean;
  status: SignerStatus;
  /**
   * A Clicksign não conseguiu entregar o convite/lembrete ao e-mail ATUAL (evento
   * tracking_notification_error, ex.: bounce). Só para quem ainda não abriu nem assinou.
   */
  undelivered: boolean;
};

/** Quem tem o evento `name` (sha256 do e-mail ou, sem e-mail, o nome) nas listas de eventos. */
async function whoHasEvent(name: string, ...lists: any[]) {
  const emails = new Set<string>();
  const names = new Set<string>();
  for (const resp of lists) {
    for (const ev of Array.isArray(resp?.data) ? resp.data : []) {
      const a = ev?.attributes ?? {};
      if (a.name !== name) continue;
      const who = a.data?.signer ?? a.data?.user ?? {};
      const em = normEmail(who.email);
      if (em) emails.add(await sha256Hex(em));
      else if (who.name) names.add(normName(who.name).toLowerCase());
    }
  }
  return { emails, names };
}

/**
 * Cruza os signatários do ADM MAX com a Clicksign pelo sha256 do e-mail e marca quem já assinou
 * (evento "sign" do documento) e quem abriu o contrato (evento "signature_started", vindo de
 * `openedResp` — GET /envelopes/{id}/events?filter[name]=signature_started — ou dos próprios
 * eventos). Na dúvida (evento sem e-mail), compara pelo nome: melhor bloquear a edição de quem
 * talvez tenha assinado do que trocar quem já assinou. Sem evento de abertura (envelope antigo ou
 * consulta que falhou), o status fica só "enviado" ou "assinou".
 * shortcut: lê até 50 signatários e 100 eventos (1 página); captação e venda ficam bem abaixo.
 */
export async function signerStates(
  stored: StoredSigner[],
  signersResp: any,
  eventsResp: any,
  openedResp: any = null,
): Promise<SignerState[]> {
  const remote = await Promise.all(
    (Array.isArray(signersResp?.data) ? signersResp.data : []).map(async (s: any) => ({
      id: String(s?.id ?? ""),
      name: normName(s?.attributes?.name),
      email: normEmail(s?.attributes?.email),
      sha: await sha256Hex(normEmail(s?.attributes?.email)),
    })),
  );
  const sign = await whoHasEvent("sign", eventsResp);
  const open = await whoHasEvent("signature_started", eventsResp, openedResp);
  // Só pelo e-mail: o erro de entrega de um e-mail antigo (já trocado) não marca o novo.
  const bounce = await whoHasEvent("tracking_notification_error", eventsResp);
  return stored.map((s, idx) => {
    const r = remote.find((x) => x.sha === s.email_sha256) ?? null;
    const nm = normName(r?.name ?? s.nome).toLowerCase();
    const signed = sign.emails.has(s.email_sha256) || sign.names.has(nm);
    const opened = signed || open.emails.has(s.email_sha256) || open.names.has(nm);
    return {
      undelivered: !opened && bounce.emails.has(s.email_sha256),
      idx,
      papel: s.papel,
      nome: s.nome,
      signerId: r?.id || null,
      emailMasked: r ? maskEmail(r.email) : "",
      signed,
      opened,
      status: signed ? "assinou" : opened ? "abriu" : "enviado",
    };
  });
}

/** Tipo do arquivo aceito no upload da Clicksign (pdf, doc, docx). null = formato recusado. */
export function mimeForFilename(name: string | null | undefined): string | null {
  const ext = (name ?? "").toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "doc") return "application/msword";
  if (ext === "docx")
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return null;
}

/** Requisitos (ids) ligados a um signatário no documento. */
export function requirementIdsFor(reqResp: any, signerId: string, documentId: string): string[] {
  return (Array.isArray(reqResp?.data) ? reqResp.data : [])
    .filter(
      (r: any) =>
        r?.relationships?.signer?.data?.id === signerId &&
        (r?.relationships?.document?.data?.id ?? documentId) === documentId,
    )
    .map((r: any) => String(r.id));
}

/** Títulos padrão dos contratos (t_33900b4d, Denis 02/12/2026). */
export const TITULO_CONTRATO_CAPTACAO = "Representação Exclusiva";
export const TITULO_CONTRATO_VENDA = "Compra e Venda";
/**
 * Quem é o "Cliente" no nome do contrato de venda. Provisório: o 1º comprador (quem compra pela
 * imobiliária). Para usar o proprietário, troque para "vendedor_1" (só este ponto muda).
 */
export const CLIENTE_VENDA_PAPEL = "comprador_1";

/** Teto do nome do envelope na Clicksign (o buildEnvelope já corta em 100). */
export const DOC_NAME_MAX = 100;

/** Limpa um trecho do nome: tira caracteres inválidos em nome de arquivo e espaços repetidos. */
function trechoNome(v: unknown): string {
  if (typeof v !== "string") return "";
  return (
    v
      // eslint-disable-next-line no-control-regex -- remove caracteres de controle de propósito
      .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      // Sem traço/ponto solto nas pontas (evita "– –" e nome terminando em ponto).
      .replace(/^[\s.\-–]+|[\s.\-–]+$/g, "")
  );
}

/**
 * Nome do documento na Clicksign (t_aa274590): "Título – trecho – trecho". Trecho vazio é omitido
 * (nunca "undefined" nem traço duplo). Devolve o nome do envelope e o do arquivo (com extensão).
 */
export function nomeDocumentoClicksign(
  titulo: string,
  trechos: unknown[],
  ext: string,
  prefixo = "",
): { name: string; filename: string } {
  const partes = [titulo, ...trechos].map(trechoNome).filter(Boolean);
  let base = prefixo + partes.join(" – ");
  if (base.length > DOC_NAME_MAX) {
    // Corta na última palavra inteira (sem "Confe…") e sem traço solto no fim.
    const corte = base.slice(0, DOC_NAME_MAX + 1);
    const esp = corte.lastIndexOf(" ");
    // Palavra enorme (sem espaço perto do fim): corte seco, para não perder o trecho inteiro.
    const limpo = esp > DOC_NAME_MAX - 30 ? corte.slice(0, esp) : corte.slice(0, DOC_NAME_MAX);
    base = limpo.replace(/[\s–-]+$/, "");
  }
  const e = (ext || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "") || "pdf";
  return { name: base, filename: `${base}.${e}` };
}

/** Data limite RFC 3339 a N dias (máx. 90 pela Clicksign). */
export function deadlineIso(days: number, now = new Date()): string {
  const d = Math.min(Math.max(Math.trunc(days) || 30, 1), 90);
  return new Date(now.getTime() + d * 86400000).toISOString();
}

/** Link do PDF assinado: só https em hosts da Clicksign/S3 (evita SSRF via payload). */
export function safeDownloadUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const url = new URL(u);
    if (url.protocol !== "https:") return null;
    const h = url.hostname.toLowerCase();
    const ok =
      h === "app.clicksign.com" || h.endsWith(".clicksign.com") || h.endsWith(".amazonaws.com");
    return ok ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Extrai o link do assinado da resposta GET do documento (v3) ou do payload do webhook. */
export function signedUrlFrom(docResponse: any, webhookDocument: any): string | null {
  const files = docResponse?.data?.links?.files ?? {};
  return (
    safeDownloadUrl(files.signed) ??
    safeDownloadUrl(webhookDocument?.downloads?.signed_file_url) ??
    null
  );
}
