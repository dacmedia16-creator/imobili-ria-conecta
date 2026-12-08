// Gestão de um envelope JÁ em assinatura (status running) na Clicksign, sem Deno (testável com mock).
// Ações: "status" (Enviado / Abriu o contrato / Assinou), "notify" (reenviar aviso a quem falta) e
// "edit_signer" (trocar nome/e-mail de quem ainda não assinou); só na captação, "cancel_papel"
// (cancelar na Clicksign e seguir na assinatura manual, t_e6f778ac). Serve à CAPTAÇÃO (capture_id) e à
// VENDA (sale_id, pela edge function clicksign-sale). A regra de quem pode e de qual envelope fica
// no banco (authorize, chamada com o JWT do usuário). Nunca devolve nem registra e-mail em claro:
// só mascarado na tela e sha256 no banco.
import {
  ClicksignClient,
  ClicksignError,
  maskEmail,
  normEmail,
  normName,
  notifySigners,
  requirementIdsFor,
  papelLabel,
  roleByPapel,
  sha256Hex,
  signerStates,
  validEmail,
  validSignerName,
  type FetchLike,
  type StoredSigner,
} from "../_shared/clicksign.ts";
import { SALE_EDITABLE_PAPEIS } from "../_shared/clicksign-venda.ts";
import { CORRIGIR_TEXTOS, motivoCorrigirErro } from "../_shared/clicksign-corrigir.ts";
import { mesmoEnvio } from "./cancel-adapter.ts";

/** Espera mínima entre dois "Reenviar aviso" do mesmo envelope (o banco aplica; aqui é o texto). */
export const NOTIFY_COOLDOWN_MIN = 10;
/**
 * Papéis editáveis na captação. Corretor vem do cadastro do usuário (gestor/TL sem CRECI) e a Imobiliária da lista
 * autorizada da org: trocar o e-mail deles por aqui furaria essas regras (corrige-se no cadastro).
 */
/** Todos os proprietários (1..60, t_58effd65) e as testemunhas. */
export const EDITABLE_PAPEIS: ReadonlySet<string> = new Set([
  ...Array.from({ length: 60 }, (_, i) => `proprietario_${i + 1}`),
  "testemunha",
]);

export type ManageKind = "captacao" | "venda";
const ID_FIELD: Record<ManageKind, "capture_id" | "sale_id"> = {
  captacao: "capture_id",
  venda: "sale_id",
};
const EDITABLE: Record<ManageKind, ReadonlySet<string>> = {
  captacao: EDITABLE_PAPEIS,
  venda: SALE_EDITABLE_PAPEIS,
};

const LABEL: Record<string, string> = {
  corretor: "Corretor",
  imobiliaria: "Imobiliária",
  testemunha: "Testemunha",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ManageContext = {
  envelopeRow: string;
  envelopeKey: string;
  documentKey: string;
  isTest: boolean;
  signers: StoredSigner[];
  testMode: boolean;
  allowlistSha256: string[];
  token: string | null;
  /**
   * Só captação (t_867f464c): e-mail de cada proprietário como está na captação (form_data), por
   * número (1 = Proprietário 1). Nunca sai em claro na resposta: só o sha256 é comparado e o
   * mascarado é mostrado. Ausente = não compara (venda, contexto antigo).
   */
  ownerEmails?: string[];
};

export type ManageDeps = {
  /** RPC de autorização com o JWT do usuário; lança Error com mensagem clara. */
  authorize(id: string): Promise<{ org: string; envelope: string }>;
  /**
   * Só a ação "status" (t_82e51349): leitura para quem já vê a captação/venda (corretor dono), com o
   * JWT do usuário. canManage = false deixa todos os signatários não editáveis. Ausente = usa
   * authorize (só quem gerencia), como antes.
   */
  authorizeView?(id: string): Promise<{ org: string; envelope: string; canManage: boolean }>;
  loadContext(org: string, envelopeRow: string): Promise<ManageContext>;
  /** Trava curta contra duplo clique/duas abas; "cooldown" = aviso reenviado há menos de 10 min. */
  lock(envelopeRow: string, kind: "notify" | "edit"): Promise<"ok" | "busy" | "cooldown">;
  /** Solta a trava, grava signatários/aviso e registra no histórico (action null = só solta). */
  done(
    envelopeRow: string,
    p: {
      action: "clicksign_aviso" | "clicksign_signatario" | null;
      detail?: string;
      signers?: StoredSigner[];
      notified?: boolean;
    },
  ): Promise<void>;
  /**
   * Captação, ação cancel_papel (t_e6f778ac): clicksign_capture_canceled_papel (service_role) depois
   * de cancelar na Clicksign. A captação segue em em_assinatura pelo fluxo manual. Retorna
   * canceled | already.
   */
  markCanceledPapel?(envelopeRow: string): Promise<string>;
  /**
   * Captação (t_867f464c): depois que a troca valeu na Clicksign e foi gravada no envelope, copia o
   * e-mail novo para o proprietário na captação (clicksign_capture_signer_sync, service_role).
   * Ausente = não sincroniza (venda).
   */
  syncCaptureSigner?(envelopeRow: string, idx: number, email: string): Promise<string>;
  /**
   * Captação, ação cancel_corrigir (t_56fe674e): clicksign_capture_cancel_authorize com o JWT do usuário
   * (gestor/TL/jurídico/ADM que envia ou o corretor captador). already = este cancelamento já valeu (2ª aba).
   */
  authorizeCancel?(id: string): Promise<{
    org: string;
    envelope: string;
    created_at: string;
    already?: boolean;
    recover?: boolean;
  }>;
  /**
   * Captação, ação cancel_corrigir: clicksign_capture_canceled_corrigir (service_role) DEPOIS que a Clicksign
   * confirmou o cancelamento. A captação volta para devolvida. Retorna canceled | already.
   */
  markCanceledCorrigir?(envelopeRow: string, motivo: string): Promise<string>;
  actorId: string;
  fetch: FetchLike;
  clicksignBase?: string;
};

export type CoreResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): CoreResult => ({
  status,
  body: { error, ...extra },
});

/** Rótulo da tela: o gravado (venda) ou o calculado pelo papel (captação). */
export function labelOf(list: StoredSigner[], idx: number): string {
  const s = list[idx];
  if (s.label) return s.label;
  if (s.papel === "testemunha" || s.papel === "imobiliaria") {
    const n = list.slice(0, idx + 1).filter((x) => x.papel === s.papel).length;
    return `${LABEL[s.papel]} ${n}`;
  }
  return papelLabel(s.papel) ?? s.papel;
}

/**
 * Lê signatários, eventos do documento e quem abriu (signature_started). A consulta de abertura é
 * opcional: se falhar, o status cai para "Enviado"/"Assinou", sem erro na tela.
 */
export async function readStates(client: ClicksignClient, ctx: ManageContext) {
  const [signers, events, opened] = await Promise.all([
    client.listSigners(ctx.envelopeKey),
    client.listDocumentEvents(ctx.envelopeKey, ctx.documentKey),
    client.listEnvelopeEvents(ctx.envelopeKey, "signature_started").catch(() => null),
  ]);
  return signerStates(ctx.signers, signers, events, opened);
}

/**
 * Captação (t_867f464c): proprietários cujo e-mail na captação é diferente do que está no envelope.
 * idx do signatário → e-mail da captação MASCARADO (o claro nunca sai do servidor).
 */
export async function captureDiffs(ctx: ManageContext): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!ctx.ownerEmails) return out;
  for (let i = 0; i < ctx.signers.length; i++) {
    const m = /^proprietario_(\d+)$/.exec(ctx.signers[i].papel);
    if (!m) continue;
    const email = normEmail(ctx.ownerEmails[Number(m[1]) - 1]);
    if (!validEmail(email)) continue;
    if ((await sha256Hex(email)) !== ctx.signers[i].email_sha256) out.set(i, maskEmail(email));
  }
  return out;
}

/** E-mail do proprietário na captação para o signatário idx (null = não é proprietário/sem e-mail). */
function captureEmailOf(ctx: ManageContext, idx: number): string | null {
  const m = /^proprietario_(\d+)$/.exec(ctx.signers[idx]?.papel ?? "");
  if (!m || !ctx.ownerEmails) return null;
  const email = normEmail(ctx.ownerEmails[Number(m[1]) - 1]);
  return validEmail(email) ? email : null;
}

function notEditableMsg(kind: ManageKind, papel: string): string {
  if (papel === "corretor") {
    return kind === "captacao"
      ? "O e-mail do corretor vem do cadastro do usuário (captador ou gestor/TL do contrato): corrija lá."
      : "O e-mail do corretor vem do cadastro do usuário: corrija lá.";
  }
  if (papel === "extra_sistema")
    return "Esta parte veio do cadastro do sistema: corrija o e-mail no cadastro dela.";
  return "Quem assina pela imobiliária vem da lista autorizada: peça ao administrador.";
}

export async function handleManage(
  deps: ManageDeps,
  body: unknown,
  kind: ManageKind = "captacao",
): Promise<CoreResult> {
  const b = (body ?? {}) as Record<string, unknown>;
  const field = ID_FIELD[kind];
  const id = typeof b[field] === "string" ? (b[field] as string) : "";
  const action = b.action;
  if (!UUID_RE.test(id))
    return fail(400, kind === "captacao" ? "Captação inválida" : "Venda inválida");
  if (
    action !== "status" &&
    action !== "notify" &&
    action !== "edit_signer" &&
    !(action === "cancel_papel" && kind === "captacao") &&
    !(action === "cancel_corrigir" && kind === "captacao")
  ) {
    return fail(400, "Ação inválida");
  }
  if (action === "cancel_papel" && !deps.markCanceledPapel) return fail(501, "Ação indisponível");
  if (action === "cancel_corrigir") return cancelCorrigir(deps, id, b.motivo, b.envio);
  const editable = EDITABLE[kind];

  // Leitura (status) aceita quem só acompanha; escrita (notify/edit/cancel) segue no authorize.
  // Se a leitura falhar (ex.: RPC nova ainda não aplicada), tenta o authorize de quem gerencia, que
  // é mais restrito: quem gerencia nunca perde a lista; quem só acompanha recebe 403.
  let auth: { org: string; envelope: string; canManage: boolean };
  try {
    const manage = async () => ({ ...(await deps.authorize(id)), canManage: true });
    auth =
      action === "status" && deps.authorizeView
        ? await deps.authorizeView(id).catch(manage)
        : await manage();
  } catch (e) {
    return fail(403, e instanceof Error ? e.message : "Ação não autorizada");
  }
  const ctx = await deps.loadContext(auth.org, auth.envelope);
  if (!ctx.token) return fail(503, "Chave da Clicksign não configurada para esta imobiliária");
  const client = new ClicksignClient(ctx.token, deps.fetch, deps.clicksignBase);

  if (action === "status") {
    try {
      const states = await readStates(client, ctx);
      const pend = await captureDiffs(ctx);
      return {
        status: 200,
        body: {
          ok: true,
          signers: states.map((s) => ({
            undelivered: s.undelivered,
            ...(pend.has(s.idx)
              ? { capture_email: pend.get(s.idx), capture_differs: !s.signed }
              : {}),
            idx: s.idx,
            papel: s.papel,
            label: labelOf(ctx.signers, s.idx),
            nome: s.nome,
            email: s.emailMasked,
            signed: s.signed,
            opened: s.opened,
            status: s.status,
            found: !!s.signerId,
            editable:
              auth.canManage &&
              !s.signed &&
              !!s.signerId &&
              editable.has(s.papel) &&
              !ctx.signers[s.idx]?.cadastro,
          })),
        },
      };
    } catch (e) {
      const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
      return fail(502, "Não foi possível consultar a Clicksign agora. Tente de novo.", { code });
    }
  }

  if (action === "notify") {
    const lock = await deps.lock(auth.envelope, "notify");
    if (lock === "cooldown") {
      return fail(
        429,
        `O aviso foi reenviado há pouco. Aguarde ${NOTIFY_COOLDOWN_MIN} minutos entre um reenvio e outro.`,
      );
    }
    if (lock === "busy") return fail(409, "Outra ação está em andamento neste envelope. Aguarde.");
    const err = await notifySigners(client, ctx.envelopeKey);
    const partial = err === "notify:partial";
    if (err && !partial) {
      await deps.done(auth.envelope, { action: null }).catch(() => undefined);
      return fail(
        502,
        "A Clicksign não confirmou o reenvio do aviso. Tente de novo em instantes.",
        {
          code: `notify_failed:${err}`,
        },
      );
    }
    await deps
      .done(auth.envelope, {
        action: "clicksign_aviso",
        detail: `Aviso reenviado pela Clicksign a quem ainda não assinou${ctx.isTest ? " (TESTE)" : ""}${partial ? "; a Clicksign não avisou todos" : ""}`,
        notified: true,
      })
      .catch(() => undefined);
    return {
      status: 200,
      body: {
        ok: true,
        ...(partial ? { warning: "A Clicksign reenviou, mas não conseguiu avisar todos." } : {}),
      },
    };
  }

  // ---------- cancel_papel (captação): cancela na Clicksign e segue no papel ----------
  if (action === "cancel_papel") {
    const lock = await deps.lock(auth.envelope, "edit");
    if (lock !== "ok") return fail(409, "Outra ação está em andamento neste envelope. Aguarde.");
    try {
      await client.cancelDocument(ctx.envelopeKey, ctx.documentKey);
    } catch (e) {
      // Pode já ter fechado/cancelado lá (ex.: duas abas). Confere antes de desistir.
      const st = await client.getDocument(ctx.envelopeKey, ctx.documentKey).then(
        (d) => (d as { data?: { attributes?: { status?: string } } })?.data?.attributes?.status,
        () => undefined,
      );
      if (typeof st !== "string" || st === "running") {
        await deps.done(auth.envelope, { action: null }).catch(() => undefined);
        const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
        return fail(502, "A Clicksign não confirmou o cancelamento. Nada mudou; tente de novo.", {
          code,
        });
      }
    }
    try {
      const res = await deps.markCanceledPapel!(auth.envelope);
      return { status: 200, body: { ok: true, result: res, reason: "papel" } };
    } catch {
      return {
        status: 200,
        body: {
          ok: true,
          reason: "papel",
          warning: "Cancelado na Clicksign, mas o registro no ADM MAX falhou. Avise o suporte.",
        },
      };
    }
  }

  // ---------- edit_signer ----------
  const idx = typeof b.idx === "number" && Number.isInteger(b.idx) ? b.idx : -1;
  const target = ctx.signers[idx];
  if (!target) return fail(422, "Signatário inválido");
  // "Aplicar na Clicksign" (t_867f464c): usa o e-mail já corrigido na captação, sem a tela conhecer
  // o endereço em claro. Nome: o do envelope, salvo se vier outro.
  const usarCaptacao = kind === "captacao" && b.usar_captacao === true;
  const capEmail = usarCaptacao ? captureEmailOf(ctx, idx) : null;
  if (usarCaptacao && !capEmail) {
    return fail(
      422,
      "A captação não tem e-mail válido para este signatário. Corrija o contato antes.",
    );
  }
  const nome = normName(
    typeof b.nome === "string" && b.nome.trim()
      ? b.nome.slice(0, 200)
      : usarCaptacao
        ? target.nome
        : "",
  );
  const email = capEmail ?? normEmail(typeof b.email === "string" ? b.email.slice(0, 200) : "");
  const label = labelOf(ctx.signers, idx);
  if (!editable.has(target.papel)) return fail(422, notEditableMsg(kind, target.papel));
  // Testemunha automática (corretor/gestor, t_e8078685): vem do cadastro, não se edita aqui.
  if (target.cadastro) {
    return fail(
      422,
      "Esta testemunha vem do cadastro (corretor ou gestor) e não se troca no envelope. Para mudar, cancele o envelope, corrija o cadastro e envie de novo.",
    );
  }
  const errors: string[] = [];
  if (!validSignerName(nome)) errors.push(`${label}: informe nome e sobrenome`);
  if (!validEmail(email)) errors.push(`${label}: e-mail ausente ou inválido`);
  if (errors.length) return fail(422, "Dados inválidos", { details: errors });
  const sha = await sha256Hex(email);
  if (sha === target.email_sha256 && nome === normName(target.nome)) {
    return fail(422, "Nada mudou: informe o nome ou o e-mail corrigido");
  }
  const dup = ctx.signers.findIndex((s, i) => i !== idx && s.email_sha256 === sha);
  if (dup >= 0) {
    return fail(422, "Dados inválidos", {
      details: [
        `A mesma pessoa não pode assinar duas vezes (${labelOf(ctx.signers, dup)} e ${label})`,
      ],
    });
  }
  if (ctx.testMode && !ctx.allowlistSha256.includes(sha)) {
    return fail(422, "Modo teste: o e-mail novo está fora da lista autorizada de teste", {
      details: ["No modo teste só e-mails da allowlist da imobiliária podem receber"],
    });
  }

  const lock = await deps.lock(auth.envelope, "edit");
  if (lock !== "ok") return fail(409, "Outra ação está em andamento neste envelope. Aguarde.");
  const release = () => deps.done(auth.envelope, { action: null }).catch(() => undefined);

  // 1) Confere na Clicksign: o signatário existe e ainda não assinou.
  let oldId: string;
  let oldReqs: string[];
  try {
    const states = await readStates(client, ctx);
    const st = states[idx];
    if (st.signed) {
      await release();
      return fail(409, `${label} já assinou: não é possível alterar.`);
    }
    if (!st.signerId) {
      await release();
      return fail(
        409,
        `${label} não foi encontrado no envelope da Clicksign (pode ter sido alterado lá). Confira na Clicksign.`,
      );
    }
    oldId = st.signerId;
    oldReqs = requirementIdsFor(
      await client.listRequirements(ctx.envelopeKey),
      oldId,
      ctx.documentKey,
    );
    if (!oldReqs.length) {
      await release();
      return fail(409, `${label}: requisitos não encontrados na Clicksign. Confira na Clicksign.`);
    }
  } catch (e) {
    await release();
    const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
    return fail(502, "Não foi possível consultar a Clicksign. Nada foi alterado.", { code });
  }

  // 2) Cria o signatário novo e troca os requisitos numa operação atômica (bulk_requirements).
  let newId: string;
  try {
    const created = await client.addSigner(ctx.envelopeKey, { nome, email });
    newId = String(created?.data?.id ?? "");
    if (!newId) throw new ClicksignError("signer", 0, "resposta sem id");
  } catch (e) {
    await release();
    const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
    const detail = e instanceof ClicksignError && e.status === 422 ? e.detail : undefined;
    return fail(502, "A Clicksign recusou o signatário novo. Nada foi alterado.", {
      code,
      ...(detail ? { details: [detail] } : {}),
    });
  }
  const rel = {
    document: { data: { type: "documents", id: ctx.documentKey } },
    signer: { data: { type: "signers", id: newId } },
  };
  // Venda grava a qualificação usada; captação segue a tabela fixa por papel.
  const role = target.role ?? roleByPapel(target.papel);
  try {
    await client.bulkRequirements(ctx.envelopeKey, [
      ...oldReqs.map((rid) => ({ op: "remove", ref: { type: "requirements", id: rid } })),
      {
        op: "add",
        data: {
          type: "requirements",
          attributes: { action: "agree", role },
          relationships: rel,
        },
      },
      {
        op: "add",
        data: {
          type: "requirements",
          attributes: { action: "provide_evidence", auth: "email" },
          relationships: rel,
        },
      },
    ]);
  } catch (e) {
    // Operação atômica falhou: o antigo continua valendo. Remove o novo (sem requisitos) e sai.
    await client.deleteSigner(ctx.envelopeKey, newId).catch(() => undefined);
    await release();
    const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
    return fail(502, "A Clicksign não aceitou a troca. Nada foi alterado.", { code });
  }

  // 3) Daqui em diante a troca JÁ valeu na Clicksign: nada é revertido; falhas viram aviso.
  const warnings: string[] = [];
  const oldDeleted = await client.deleteSigner(ctx.envelopeKey, oldId).then(
    () => true,
    () => false,
  );
  if (!oldDeleted) {
    warnings.push(
      "O signatário antigo ficou no envelope sem poder assinar; remova-o na Clicksign se aparecer.",
    );
  }
  const notifyErr = await notifySigners(client, ctx.envelopeKey);
  const notified = !notifyErr || notifyErr === "notify:partial";
  if (!notified) warnings.push("Não foi possível avisar o novo signatário: use “Reenviar aviso”.");

  const nextSigners = ctx.signers.map((s, i) =>
    i === idx ? { ...s, nome, email_sha256: sha } : s,
  );
  const mudou = [
    normName(target.nome) !== nome ? `nome: ${normName(target.nome)} → ${nome}` : null,
    sha !== target.email_sha256 ? "e-mail corrigido" : null,
  ]
    .filter(Boolean)
    .join("; ");
  let recorded = true;
  try {
    await deps.done(auth.envelope, {
      action: "clicksign_signatario",
      detail: `${label} alterado na Clicksign (${mudou})${ctx.isTest ? " (TESTE)" : ""}${notified ? "; aviso enviado" : "; aviso NÃO enviado"}`,
      signers: nextSigners,
      notified,
    });
  } catch {
    recorded = false;
    warnings.push(
      "A troca foi feita na Clicksign, mas o registro no ADM MAX falhou. Avise o suporte.",
    );
  }
  // Captação: a captação passa a ter o mesmo e-mail do envelope (só se o envelope já registrou).
  if (recorded && deps.syncCaptureSigner && sha !== target.email_sha256) {
    try {
      await deps.syncCaptureSigner(auth.envelope, idx, email);
    } catch {
      warnings.push(
        "A troca valeu na Clicksign, mas o e-mail da captação não foi atualizado. Corrija o contato na captação.",
      );
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      email: maskEmail(email),
      ...(warnings.length ? { warning: warnings.join(" ") } : {}),
    },
  };
}

/** Status do documento na Clicksign (running | closed | canceled …); undefined = sem status na resposta. */
async function documentStatus(client: ClicksignClient, ctx: ManageContext) {
  const d = await client.getDocument(ctx.envelopeKey, ctx.documentKey);
  const st = (d as { data?: { attributes?: { status?: unknown } } })?.data?.attributes?.status;
  return typeof st === "string" ? st : undefined;
}

/** Lê TODOS os eventos do documento. Lista ausente/truncada não prova ausência de assinatura. */
async function unsignedDocument(client: ClicksignClient, ctx: ManageContext): Promise<boolean> {
  const path = `/envelopes/${ctx.envelopeKey}/documents/${ctx.documentKey}/events`;
  for (let page = 1; page <= 5; page++) {
    const resp = await client.call(
      "list_events",
      "GET",
      `${path}?page[size]=50&page[number]=${page}`,
    );
    if (
      !Array.isArray(resp?.data) ||
      resp.data.some(
        (event: { attributes?: { name?: unknown } }) => typeof event?.attributes?.name !== "string",
      )
    )
      throw new Error("events_incomplete");
    if (
      resp.data.some(
        (event: { attributes?: { name?: string } }) => event?.attributes?.name === "sign",
      )
    )
      return false; // inclusive assinatura sem signatário correspondente no cadastro local
    if (resp.data.length < 50) {
      if (resp?.links?.next) throw new Error("events_incomplete");
      return true;
    }
  }
  throw new Error("events_truncated");
}

/**
 * "Cancelar envio e corrigir" da captação (SPEC t_b5013681, cartão t_56fe674e). Ordem (R1, R7, R8):
 * motivo → autorização (JWT) → trava → confere na Clicksign que ninguém assinou e o documento segue
 * rodando → cancela na Clicksign → SÓ ENTÃO grava no banco (captação volta para devolvida). Falha antes
 * do cancelamento = nada muda e a trava é solta. Nunca devolve nem registra e-mail.
 */
async function cancelCorrigir(
  deps: ManageDeps,
  id: string,
  rawMotivo: unknown,
  envio: unknown,
): Promise<CoreResult> {
  if (typeof envio !== "string" || !Number.isFinite(Date.parse(envio)))
    return fail(400, "Envio inválido");
  const motivoErr = motivoCorrigirErro(rawMotivo);
  if (motivoErr) return fail(422, motivoErr);
  const motivo = (rawMotivo as string).trim();
  if (!deps.authorizeCancel || !deps.markCanceledCorrigir) return fail(501, "Ação indisponível");

  let auth: {
    org: string;
    envelope: string;
    created_at: string;
    already?: boolean;
    recover?: boolean;
  };
  try {
    auth = await deps.authorizeCancel(id);
  } catch (e) {
    return fail(403, e instanceof Error ? e.message : "Ação não autorizada");
  }
  if (!mesmoEnvio(auth.created_at, envio))
    return fail(409, "Este envio mudou. Atualize a página antes de continuar.");
  if (auth.already) {
    return {
      status: 200,
      body: { ok: true, result: "already", already: true, message: CORRIGIR_TEXTOS.ja },
    };
  }
  const ctx = await deps.loadContext(auth.org, auth.envelope);
  if (!ctx.token) return fail(503, "Chave da Clicksign não configurada para esta imobiliária");
  const client = new ClicksignClient(ctx.token, deps.fetch, deps.clicksignBase);

  // O webhook pode ter gravado canceled ANTES da RPC. Nesse caso não há lock running;
  // o envio é ligado pelo created_at e o banco revalida o ID sob FOR UPDATE.
  const locked = !auth.recover;
  if (locked) {
    const lock = await deps.lock(auth.envelope, "edit").catch(() => "busy" as const);
    if (lock !== "ok")
      return fail(409, "Outra ação está em andamento neste envio. Aguarde e atualize a página.");
  }
  const release = () =>
    locked ? deps.done(auth.envelope, { action: null }).catch(() => undefined) : Promise.resolve();

  // R1: ninguém assinou e o documento ainda está rodando (ou já cancelado lá: duas abas / webhook).
  let docSt: string | undefined;
  try {
    if (!(await unsignedDocument(client, ctx))) {
      await release();
      return fail(409, CORRIGIR_TEXTOS.jaAssinou);
    }
    const states = await readStates(client, ctx);
    if (states.some((s) => s.signed)) {
      await release();
      return fail(409, CORRIGIR_TEXTOS.jaAssinou);
    }
    docSt = await documentStatus(client, ctx);
  } catch (e) {
    await release();
    const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
    return fail(502, CORRIGIR_TEXTOS.falhaConsulta, { code });
  }
  if (docSt !== "canceled" && docSt !== "running") {
    await release();
    return fail(409, CORRIGIR_TEXTOS.jaAssinou, { code: `document:${docSt ?? "?"}` });
  }

  if (auth.recover && docSt !== "canceled") {
    return fail(502, CORRIGIR_TEXTOS.falhaClicksign);
  }
  if (docSt === "running") {
    try {
      await client.cancelDocument(ctx.envelopeKey, ctx.documentKey);
      // Um PATCH 2xx não é confirmação de mudança de estado (a API pode devolver running).
      if ((await documentStatus(client, ctx)) !== "canceled") {
        await release();
        return fail(502, CORRIGIR_TEXTOS.falhaClicksign);
      }
    } catch (e) {
      // Pode ter sido cancelado agora por outra aba: confere antes de desistir (R7/R8).
      const st = await documentStatus(client, ctx).catch(() => undefined);
      if (st !== "canceled") {
        await release();
        const code = e instanceof ClicksignError ? `${e.step}:${e.status}` : "internal";
        return fail(502, CORRIGIR_TEXTOS.falhaClicksign, { code });
      }
    }
  }

  // Daqui em diante o envio JÁ está cancelado na Clicksign: falha do banco vira aviso.
  try {
    const res = await deps.markCanceledCorrigir(auth.envelope, motivo);
    // 'canceled' já soltou a trava no banco; 'already' (outra aba gravou antes) solta aqui.
    if (res !== "canceled") await release();
    return {
      status: 200,
      body: {
        ok: true,
        result: res,
        ...(res === "already" ? { already: true, message: CORRIGIR_TEXTOS.ja } : {}),
      },
    };
  } catch {
    await release();
    return {
      status: 200,
      body: { ok: true, result: "unrecorded", warning: CORRIGIR_TEXTOS.registroFalhou },
    };
  }
}
