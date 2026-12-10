// Integração Clicksign da CAPTAÇÃO (1ª entrega). Desligada por padrão: o botão só aparece quando a
// organização tem clicksign_org_settings.enabled = true e a chave no Vault (decidido no banco, via
// clicksign_capture_config). Aqui não há token, segredo nem chamada direta à Clicksign: o envio passa
// pela edge function clicksign-send, que valida papel, organização e status de novo no servidor.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  corretorContratoSozinhoMsg,
  fileTooBigMessage,
  MAX_CLICKSIGN_FILE_BYTES,
  normEmail,
  validEmail,
  validSignerName,
  WITNESS_COUNT,
  captureOwnerList,
  papelLabel,
  MAX_TESTEMUNHAS_EXTRAS,
} from "../../supabase/functions/_shared/clicksign.ts";
import { creciReal } from "./exclusive-captures-ocr";
import { CORRIGIR_TEXTOS } from "../../supabase/functions/_shared/clicksign-corrigir.ts";

export { WITNESS_COUNT };

export const clicksignManualInstructions =
  "Baixe o PDF para assinatura (contrato + Plano de Marketing), envie-o para assinatura e anexe aqui o PDF assinado.";

export type ClicksignEnvelopeInfo = {
  status: "sending" | "running" | "closed" | "canceled" | "error";
  is_test: boolean;
  created_at: string;
  updated_at?: string | null;
  error_code: string | null;
  /** Motivo da recusa da Clicksign (400/422), sem e-mail, CPF nem nomes. */
  error_detail?: string | null;
  signed: boolean;
  last_notified_at?: string | null;
  notify_available_at?: string | null;
};

export type ClicksignCaptureConfig =
  | { enabled: false }
  | {
      enabled: true;
      test_mode: boolean;
      can_send: boolean;
      witnesses: number;
      deadline_days: number;
      imobiliaria: Array<{ id: string; nome: string }>;
      corretor_email_ok: boolean;
      /** Tamanho do contrato gerado em bytes (null = desconhecido; o servidor confere). */
      pdf_size?: number | null;
      envelope: ClicksignEnvelopeInfo | null;
    };

export const CLICKSIGN_DISABLED: ClicksignCaptureConfig = Object.freeze({ enabled: false });

/** Lê a configuração para a tela. Qualquer falha = desligado (fail-closed, botão oculto). */
export async function clicksignCaptureConfig(
  db: SupabaseClient,
  captureId: string,
): Promise<ClicksignCaptureConfig> {
  const r = await lerClicksignCaptureConfig(db, captureId);
  return r.ok ? r.config : CLICKSIGN_DISABLED;
}

/**
 * Igual a clicksignCaptureConfig, mas separa "não deu para ler" (ok:false: rede/erro da RPC) de
 * "desligada" (ok:true, enabled:false). t_492f6aaa: com a janela de envio já aberta, uma falha de
 * leitura não pode fechar a janela nem apagar as escolhas; o envio fica travado até ler de novo.
 */
export async function lerClicksignCaptureConfig(
  db: SupabaseClient,
  captureId: string,
): Promise<{ ok: true; config: ClicksignCaptureConfig } | { ok: false }> {
  try {
    const { data, error } = await db.rpc("clicksign_capture_config", { _id: captureId });
    if (error) return { ok: false };
    return { ok: true, config: parseClicksignCaptureConfig(data) };
  } catch {
    return { ok: false };
  }
}

function parseClicksignCaptureConfig(data: unknown): ClicksignCaptureConfig {
  if (!data || typeof data !== "object") return CLICKSIGN_DISABLED;
  const c = data as Record<string, unknown>;
  if (c.enabled !== true) return CLICKSIGN_DISABLED;
  return {
    enabled: true,
    test_mode: c.test_mode !== false,
    can_send: c.can_send === true,
    witnesses: typeof c.witnesses === "number" ? c.witnesses : WITNESS_COUNT,
    deadline_days: typeof c.deadline_days === "number" ? c.deadline_days : 30,
    imobiliaria: Array.isArray(c.imobiliaria)
      ? (c.imobiliaria as Array<{ id: string; nome: string }>)
      : [],
    corretor_email_ok: c.corretor_email_ok === true,
    pdf_size: typeof c.pdf_size === "number" ? c.pdf_size : null,
    envelope: (c.envelope as ClicksignEnvelopeInfo | null) ?? null,
  };
}

export type Testemunha = { nome: string; email: string };

// ---------- testemunhas automáticas da captação (t_e8078685) ----------
// Testemunha 1 = corretor da captação; testemunha 2 = gestor da equipe dele (ou outro gestor/TL da
// mesma imobiliária escolhido pelo staff). Tudo decidido no banco (exclusive_testemunhas*); a edge
// clicksign-send monta os signatários pelo banco e ignora o que vier da tela.

export type TestemunhaPessoa = {
  id: string;
  nome: string;
  /** Só para quem gera o PDF ou envia (pode_gerir). Vazio = sem CPF válido. */
  cpf?: string;
  ok: boolean;
  falta: string[];
  /**
   * manual = testemunha digitada/avulsa (t_e75b58c5, t_9e449a79); captador = o captador como Corretor
   * do contrato (t_9e449a79).
   */
  origem?: "equipe" | "escolhido" | "manual" | "captador";
  /** Só no corretor do contrato (captador sem CRECI). */
  creci?: string;
};

/** Testemunha 2 digitada, como gravada (só para quem gere). */
export type TestemunhaManual = { nome: string; cpf: string; email: string };

export type TestemunhasCaptacao = {
  /**
   * padrao = captador com CRECI (regra de t_e8078685, inalterada).
   * sem_creci = captador sem CRECI (t_e75b58c5): o bloco corretor do contrato sai com `contrato`
   * (gestor/TL com CRECI), o captador é a testemunha 1 e a testemunha 2 (`gestor`) é digitada.
   */
  /**
   * captador_corretor = captador COM CRECI (t_9e449a79): ele assina como Corretor (`contrato`); a
   * testemunha 1 (`corretor`, nome antigo da chave) é o gestor da equipe ou o gestor/TL escolhido; a
   * testemunha 2 (`gestor`) é um gestor/TL da imobiliária ou uma pessoa avulsa (`manual`).
   * padrao = só o captador que também é proprietário (t_77132312) ou respostas antigas.
   * Ausente = padrao (respostas antigas e fixtures).
   */
  modo?: "padrao" | "sem_creci" | "captador_corretor";
  /** Quem assina como Corretor: gestor/TL (sem_creci) ou o captador (captador_corretor). */
  contrato?: TestemunhaPessoa | null;
  /** Nome do captador (vem do banco em todos os modos). */
  captadorNome?: string;
  contratoEscolhido?: boolean;
  /** Testemunha 2 digitada (modo sem_creci ou captador proprietário; só para quem gere). */
  manual?: TestemunhaManual | null;
  /**
   * Captador também é PROPRIETÁRIO (t_77132312): parte do contrato não é testemunha. As duas
   * testemunhas são digitadas: `corretor` = testemunha 1 digitada, `gestor` = testemunha 2 digitada.
   */
  captadorProprietario?: boolean;
  /** Testemunha 1 digitada (só com captador proprietário e para quem gere). */
  manual1?: TestemunhaManual | null;
  /** A imobiliária usa a Clicksign na captação: testemunhas automáticas valem. */
  aplica: boolean;
  corretor: TestemunhaPessoa;
  gestor: TestemunhaPessoa | null;
  /** Líder da equipe do corretor (padrão), mesmo quando outro foi escolhido. */
  gestorEquipe: { id: string; nome: string } | null;
  /** Por que não há gestor padrão. */
  motivo: "sem_equipe" | "corretor_e_lider" | null;
  escolhido: boolean;
  /** Mensagens prontas do banco (sem e-mail nem CPF). Vazio = testemunhas completas. */
  problemas: string[];
  ok: boolean;
  pdfGerado: boolean;
  /** O PDF gerado tem impressas as testemunhas atuais. */
  pdfOk: boolean;
  podeGerir: boolean;
  /** Impressão digital de nome+CPF das testemunhas (só para quem gere; vai de volta ao fixar). */
  dados?: string;
  /** Testemunhas extras (t_e0053841): só nome, na ordem de assinatura (Testemunha 3, 4, …). */
  extras?: TestemunhaExtra[];
  /** Teto de extras por captação (vem do banco; 10). */
  extrasMax?: number;
  /** Há envelope em envio ('sending') ou em assinatura ('running'): testemunhas travadas (t_e0053841). */
  envelopeAtivo?: boolean;
};

function pessoa(v: unknown): TestemunhaPessoa | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    id: s(o.id),
    nome: s(o.nome),
    ...(typeof o.cpf === "string" ? { cpf: o.cpf } : {}),
    ok: o.ok === true,
    falta: Array.isArray(o.falta) ? o.falta.filter((x): x is string => typeof x === "string") : [],
    ...(o.origem === "equipe" ||
    o.origem === "escolhido" ||
    o.origem === "manual" ||
    o.origem === "captador"
      ? { origem: o.origem }
      : {}),
    ...(typeof o.creci === "string" ? { creci: o.creci } : {}),
  };
}

function manualDoBanco(v: unknown): TestemunhaManual | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : "");
  return { nome: s(o.nome), cpf: s(o.cpf), email: s(o.email) };
}

/** Converte a resposta de exclusive_testemunhas. Formato inesperado = null (tela trata como falha). */
export function parseTestemunhas(raw: unknown): TestemunhasCaptacao | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const corretor = pessoa(r.corretor);
  if (!corretor) return null;
  const ge = r.gestor_equipe as Record<string, unknown> | null | undefined;
  const semCreci = r.modo === "sem_creci";
  const novo = r.modo === "captador_corretor";
  const prop = r.captador_proprietario === true;
  return {
    modo: semCreci ? "sem_creci" : novo ? "captador_corretor" : "padrao",
    contrato: semCreci || novo ? pessoa(r.contrato) : null,
    contratoEscolhido: semCreci && r.contrato_escolhido === true,
    captadorNome: typeof r.captador_nome === "string" ? r.captador_nome : "",
    manual: semCreci || novo || prop ? manualDoBanco(r.manual) : null,
    captadorProprietario: prop,
    manual1: prop ? manualDoBanco(r.manual_1) : null,
    aplica: r.aplica === true,
    corretor,
    gestor: pessoa(r.gestor),
    gestorEquipe:
      ge && typeof ge.id === "string"
        ? { id: ge.id, nome: typeof ge.nome === "string" ? ge.nome : "" }
        : null,
    motivo: r.motivo === "sem_equipe" || r.motivo === "corretor_e_lider" ? r.motivo : null,
    escolhido: r.escolhido === true,
    problemas: Array.isArray(r.problemas)
      ? r.problemas.filter((x): x is string => typeof x === "string")
      : [],
    ok: r.ok === true,
    pdfGerado: r.pdf_gerado === true,
    pdfOk: r.pdf_ok === true,
    podeGerir: r.pode_gerir === true,
    ...(typeof r.dados === "string" ? { dados: r.dados } : {}),
    extras: parseExtras(r.extras),
    extrasMax: typeof r.extras_max === "number" ? r.extras_max : MAX_TESTEMUNHAS_EXTRAS,
    envelopeAtivo: r.envelope_ativo === true,
  };
}

/** Lê as testemunhas da captação. Falha = null (a tela não deixa enviar nem gera com elas). */
export async function testemunhasCaptacao(
  db: SupabaseClient,
  captureId: string,
): Promise<TestemunhasCaptacao | null> {
  try {
    const { data, error } = await db.rpc("exclusive_testemunhas", { _id: captureId });
    if (error) return null;
    return parseTestemunhas(data);
  } catch {
    return null;
  }
}

export type CandidatoTestemunha = {
  id: string;
  nome: string;
  ok: boolean;
  falta: string | null;
  daEquipe: boolean;
};

/** Gestores/team leaders ativos da MESMA imobiliária (o banco filtra). Sem e-mail nem CPF. */
export async function candidatosTestemunha(
  db: SupabaseClient,
  captureId: string,
): Promise<CandidatoTestemunha[]> {
  const { data, error } = await db.rpc("exclusive_testemunhas_candidatos", { _id: captureId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((c) => ({
    id: String(c.id ?? ""),
    nome: typeof c.nome === "string" ? c.nome : "",
    ok: c.ok === true,
    falta: typeof c.falta === "string" ? c.falta : null,
    daEquipe: c.da_equipe === true,
  }));
}

/**
 * Escolhe o gestor/TL testemunha (null = volta para o gestor da equipe). Captador com CRECI
 * (t_9e449a79): é a testemunha 1. O banco confere tudo de novo.
 */
export async function escolherTestemunhaGestor(
  db: SupabaseClient,
  captureId: string,
  userId: string | null,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_testemunha_gestor_escolher", {
    _id: captureId,
    _user: userId,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/**
 * Captador com CRECI (t_9e449a79): testemunha 2 = gestor/TL da imobiliária (null = desfaz). Apaga a
 * avulsa. O banco confere tudo de novo.
 */
export async function escolherTestemunha2Usuario(
  db: SupabaseClient,
  captureId: string,
  userId: string | null,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_testemunha_2_usuario_escolher", {
    _id: captureId,
    _user: userId,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/** Aviso fixo na testemunha avulsa: o link da Clicksign vai para o e-mail digitado. */
export const AVISO_EMAIL_AVULSA =
  "Confira o e-mail com a própria pessoa: o link para assinar vai para ele. E-mail errado atrasa a assinatura.";

/**
 * Registra quem foi impresso no PDF gerado (o envio pela Clicksign confere). `path` = caminho do
 * arquivo que ESTA tela acabou de subir: se outro PDF foi gerado no meio, o banco recusa.
 */
export async function fixarTestemunhasPdf(
  db: SupabaseClient,
  captureId: string,
  t: TestemunhasCaptacao,
  path: string,
): Promise<void> {
  const { error } = await db.rpc("exclusive_testemunhas_fixar", {
    _id: captureId,
    // Testemunha 2 digitada não tem conta (id vazio): vai null, nunca "" (o parâmetro é uuid).
    _corretor: t.corretor.id || null,
    _gestor: t.gestor?.id || null,
    _path: path,
    _dados: t.dados ?? null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Testemunhas que vão impressas no contrato. Com as automáticas completas: nome e CPF do cadastro;
 * RG fica em branco (o cadastro não tem RG). Sem automáticas (imobiliária sem Clicksign ou cadastro
 * incompleto): as digitadas na captação, como antes.
 */
export function testemunhasParaPdf<
  F extends { testemunha_1: Record<string, unknown>; testemunha_2: Record<string, unknown> },
>(form: F, t: TestemunhasCaptacao | null): F {
  // Captador sem CRECI: captador + testemunha digitada valem mesmo sem Clicksign (o PDF só sai com
  // elas completas, ver bloqueioContratoSemCreci).
  const semCreci = !!t && t.modo === "sem_creci" && contratoSemCreciOk(t);
  // Captador proprietário (t_77132312): as duas digitadas, nunca o captador nem as do formulário.
  if (t?.captadorProprietario) {
    if (!testemunhasDigitadasOk(t) || (t.modo === "sem_creci" && !semCreci)) return form;
  } else if (!semCreci && !usarTestemunhasAuto(t)) return form;
  const w = (p: TestemunhaPessoa) => ({ nome: p.nome, rg: "", cpf: p.cpf ?? "" });
  return { ...form, testemunha_1: w(t!.corretor), testemunha_2: w(t!.gestor!) } as F;
}

/** As automáticas valem e estão completas (com CPF visível para quem gera). */
export function usarTestemunhasAuto(t: TestemunhasCaptacao | null): boolean {
  return (
    !!t &&
    t.aplica &&
    t.ok &&
    !!t.gestor &&
    cpfParaPdfOk(t.corretor) &&
    cpfParaPdfOk(t.gestor) &&
    t.corretor.id !== t.gestor.id
  );
}

/**
 * CPF pronto para o PDF. Do cadastro: obrigatório. Digitada (origem manual, t_e0053841 F4): pode ficar
 * em branco (a Clicksign pede o CPF na assinatura), mas o campo precisa ter vindo (só quem gere o vê).
 */
function cpfParaPdfOk(p: TestemunhaPessoa | null | undefined): boolean {
  if (!p) return false;
  return !!p.cpf || (p.origem === "manual" && typeof p.cpf === "string");
}

// ---------- captador que também é proprietário (t_77132312) ----------
// Parte do contrato não é testemunha: as duas testemunhas são digitadas e validadas no banco.

/** As duas testemunhas digitadas estão completas (com CPF visível para quem gera). */
export function testemunhasDigitadasOk(t: TestemunhasCaptacao | null): boolean {
  return (
    !!t && !!t.captadorProprietario && t.ok && cpfParaPdfOk(t.corretor) && cpfParaPdfOk(t.gestor)
  );
}

/**
 * Motivo para NÃO gerar o PDF quando o captador também é proprietário (null = pode). Fail-closed:
 * nunca imprime o captador-proprietário como testemunha.
 */
export function bloqueioTestemunhasProprietario(t: TestemunhasCaptacao | null): string | null {
  if (!t?.captadorProprietario || testemunhasDigitadasOk(t)) return null;
  const motivos = t.problemas.length ? t.problemas.join(" · ") : "dados incompletos";
  return `O captador também é proprietário deste imóvel e não pode ser testemunha: as duas testemunhas são digitadas. Falta: ${motivos}`;
}

// ---------- captador sem CRECI (t_e75b58c5) ----------
// O bloco "corretor" do contrato sai com um gestor/TL com CRECI (padrão: líder da equipe), o captador
// vira testemunha 1 e a testemunha 2 é digitada. Tudo decidido e validado no banco; aqui só a tela.

function contratoSemCreciOk(t: TestemunhasCaptacao): boolean {
  return (
    t.ok &&
    !!t.contrato?.ok &&
    !!t.contrato.cpf &&
    !!t.contrato.creci &&
    cpfParaPdfOk(t.gestor) &&
    cpfParaPdfOk(t.corretor)
  );
}

/**
 * Motivo para NÃO gerar o PDF de um captador sem CRECI (null = pode). Nunca gera contrato sem CRECI
 * nem sem a testemunha 2 digitada; captador com CRECI nunca é bloqueado aqui.
 */
export function bloqueioContratoSemCreci(
  t: TestemunhasCaptacao | null,
  captadorCreci: string,
): string | null {
  // CRECI só zeros (ex.: 0000000000) = sem CRECI (t_77132312), igual ao banco (creci_real).
  if (creciReal(captadorCreci)) return null;
  if (!t)
    return "O captador não tem CRECI e não foi possível conferir o corretor do contrato. Atualize a página.";
  if (t.modo !== "sem_creci")
    return "O CRECI do captador mudou: salve e atualize a página antes de gerar o contrato.";
  if (contratoSemCreciOk(t)) return null;
  const motivos = t.problemas.length ? t.problemas.join(" · ") : "dados incompletos";
  return `O captador não tem CRECI, então o contrato sai com um gestor ou team leader com CRECI e a testemunha 2 é digitada. Falta: ${motivos}`;
}

/** Bloco "corretor" impresso no contrato (NaGme/kgmf/NameGF). Com CRECI: o captador, como antes. */
export function blocoCorretorContrato(
  t: TestemunhasCaptacao | null,
  captador: { nome: string; cpf: string; creci: string },
): { broker_name: string; broker_cpf: string; broker_creci: string } {
  if (creciReal(captador.creci))
    return { broker_name: captador.nome, broker_cpf: captador.cpf, broker_creci: captador.creci };
  // Fail-closed: nunca devolve bloco corretor sem CRECI.
  const motivo = bloqueioContratoSemCreci(t, captador.creci);
  if (motivo) throw new Error(motivo);
  const c = t!.contrato!;
  return { broker_name: c.nome, broker_cpf: c.cpf ?? "", broker_creci: c.creci ?? "" };
}

export type CandidatoContrato = CandidatoTestemunha & { creci: string | null };

/** Gestores/TL ativos da MESMA imobiliária para o bloco corretor (o banco filtra). Sem e-mail/CPF. */
export async function candidatosContrato(
  db: SupabaseClient,
  captureId: string,
): Promise<CandidatoContrato[]> {
  const { data, error } = await db.rpc("exclusive_contrato_candidatos", { _id: captureId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((c) => ({
    id: String(c.id ?? ""),
    nome: typeof c.nome === "string" ? c.nome : "",
    creci: typeof c.creci === "string" ? c.creci : null,
    ok: c.ok === true,
    falta: typeof c.falta === "string" ? c.falta : null,
    daEquipe: c.da_equipe === true,
  }));
}

/** Escolhe o corretor do contrato (null = volta para o gestor da equipe). O banco confere tudo. */
export async function escolherCorretorContrato(
  db: SupabaseClient,
  captureId: string,
  userId: string | null,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_contrato_corretor_escolher", {
    _id: captureId,
    _user: userId,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/**
 * Erros de uma testemunha digitada, iguais aos do banco (o banco confere de novo). `qual` = 1 ou 2;
 * `donos` = CPFs dos proprietários (parte do contrato não é testemunha, t_77132312).
 */
export function testemunhaManualErros(
  m: TestemunhaManual,
  t: TestemunhasCaptacao | null,
  opts: { qual?: 1 | 2; donos?: string[] } = {},
): string[] {
  const qual = opts.qual ?? 2;
  const erros: string[] = [];
  const nome = m.nome.trim().replace(/\s+/g, " ");
  const cpf = m.cpf.replace(/\D/g, "");
  const so = (x?: string | null) => (x ?? "").replace(/\D/g, "");
  if (!/^\S+\s+\S+/.test(nome)) erros.push("nome com sobrenome");
  // t_e0053841 (F4): CPF não é mais pedido na testemunha digitada (a Clicksign pede ao assinar).
  if (!validEmail(m.email)) erros.push("e-mail válido");
  if (cpf && (opts.donos ?? []).some((d) => so(d) === cpf))
    erros.push("ser outra pessoa (não pode ser proprietário do imóvel)");
  if (t?.captadorProprietario) {
    // A outra testemunha digitada (a 1 para a 2 e vice-versa).
    const outra = qual === 2 ? t.corretor : t.gestor;
    if (qual === 2 && cpf && outra?.cpf && cpf === so(outra.cpf))
      erros.push("ser outra pessoa (não pode ser a testemunha 1)");
  } else if (t?.modo === "captador_corretor") {
    // t_9e449a79: avulsa não pode ser o captador (Corretor) nem a testemunha 1 (gestor).
    if (cpf && t.contrato?.cpf && cpf === so(t.contrato.cpf))
      erros.push("ser outra pessoa (não pode ser o captador, que assina como Corretor)");
    if (cpf && t.corretor.cpf && cpf === so(t.corretor.cpf))
      erros.push("ser outra pessoa (não pode ser a testemunha 1)");
    return erros;
  } else if (cpf && t?.corretor.cpf && cpf === so(t.corretor.cpf))
    erros.push("ser outra pessoa (o captador já é a testemunha 1)");
  if (cpf && t?.contrato?.cpf && cpf === so(t.contrato.cpf))
    erros.push("ser outra pessoa (não pode ser o corretor do contrato)");
  return erros;
}

/** Grava uma testemunha digitada (1 ou 2; tudo vazio = apaga). O banco valida e recusa com o motivo. */
export async function salvarTestemunhaManual(
  db: SupabaseClient,
  captureId: string,
  qual: 1 | 2,
  m: TestemunhaManual,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_testemunha_manual_salvar", {
    _id: captureId,
    _qual: qual,
    _nome: m.nome,
    _cpf: m.cpf,
    _email: m.email,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/** CPFs (só dígitos) de todos os proprietários da captação (mesma lista do servidor). */
export function cpfsProprietarios(form: Record<string, unknown> | null | undefined): string[] {
  return captureOwnerList(form)
    .map((o) => String(o.cpf ?? "").replace(/\D/g, ""))
    .filter(Boolean);
}

function validCpfDigits(d: string): boolean {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (const n of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += Number(d[i]) * (n + 1 - i);
    const check = ((sum * 10) % 11) % 10;
    if (check !== Number(d[n])) return false;
  }
  return true;
}

/** Grava a testemunha 2 digitada (tudo vazio = apaga). O banco valida e recusa com o motivo. */
export async function salvarTestemunha2Manual(
  db: SupabaseClient,
  captureId: string,
  m: TestemunhaManual,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_testemunha_2_manual_salvar", {
    _id: captureId,
    _nome: m.nome,
    _cpf: m.cpf,
    _email: m.email,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/** Texto curto de cada testemunha para a tela (sem e-mail nem CPF). */
export function rotuloTestemunha(p: TestemunhaPessoa | null, papel: string): string {
  if (!p) return `${papel}: não definida`;
  const nome = p.nome || "sem nome no cadastro";
  return p.ok ? `${papel}: ${nome}` : `${papel}: ${nome} (falta ${p.falta.join(", ")})`;
}

/** Mensagem da tela quando não há gestor padrão. */
export function avisoSemGestor(t: TestemunhasCaptacao): string | null {
  if (t.modo === "captador_corretor") {
    // t_9e449a79: o gestor da equipe é a testemunha 1.
    if (t.corretor.id) return null;
    return t.motivo === "corretor_e_lider"
      ? "O captador é o próprio líder da equipe, então não há gestor da equipe para ser a testemunha 1. Escolha um gestor ou team leader desta imobiliária."
      : "O captador não está em nenhuma equipe com líder. Escolha um gestor ou team leader desta imobiliária para ser a testemunha 1.";
  }
  if (t.gestor) return null;
  return t.motivo === "corretor_e_lider"
    ? "O corretor é o próprio líder da equipe, então não pode ser as duas testemunhas. Escolha outro gestor ou team leader desta imobiliária."
    : "O corretor não está em nenhuma equipe. Escolha um gestor ou team leader desta imobiliária para ser a testemunha 2.";
}

export type SendDialogInput = {
  form: Record<string, unknown> | null | undefined;
  imobiliariaIds: string[];
  /** Testemunhas automáticas (null = não deu para conferir: bloqueia). */
  testemunhas: TestemunhasCaptacao | null;
  /** Tamanho do PDF gerado em bytes (null/ausente = desconhecido; o servidor confere). */
  pdfSize?: number | null;
};

function ownerFilled(o: unknown): boolean {
  return (
    !!o &&
    typeof o === "object" &&
    Object.values(o as Record<string, unknown>).some(
      (v) => typeof v === "string" && v.trim() !== "",
    )
  );
}

/**
 * Alguém assina na Clicksign como Corretor (real_estate_broker), automaticamente: o gestor/TL do
 * contrato (captador sem CRECI, t_c0453ded) ou o próprio captador (com CRECI, t_9e449a79). Captador
 * também proprietário: false.
 */
export function corretorContratoAssina(t: TestemunhasCaptacao | null): boolean {
  return !!t && (t.modo === "sem_creci" || t.modo === "captador_corretor") && !!t.contrato?.id;
}

/** Aviso da janela de envio quando a testemunha mudou depois de gerar o PDF (t_492f6aaa: ganha o
 * botão "Gerar PDF de novo" ali mesmo). */
export const AVISO_PDF_TESTEMUNHAS =
  "As testemunhas impressas no PDF não são as atuais. Gere o PDF para assinatura de novo.";

/**
 * Aviso de testemunhas para quem NÃO tem o botão "Gerar PDF de novo" (t_492f6aaa): o próximo passo
 * que essa pessoa consegue dar. Não concede nada: só aponta a saída que já existe para ela.
 * - em_assinatura (troca do papel para a Clicksign): o banco não aceita PDF novo nesta etapa; a saída
 *   é devolver a captação (cartão "Conferência do gestor") para o PDF ser refeito.
 * - enviada, sem papel de gestor/TL/ADM (ex.: Jurídico, captador): quem gera é o gestor.
 */
export function orientacaoPdfSemBotao(p: { status: string; podeDevolver: boolean }): string {
  if (p.status === "em_assinatura")
    return p.podeDevolver
      ? 'Nesta etapa o PDF não pode ser gerado de novo. Feche esta janela, escreva o motivo e toque em "Devolver" no cartão "Conferência do gestor". Quando a captação voltar, gere o PDF e envie.'
      : "Nesta etapa o PDF não pode ser gerado de novo. Peça ao gestor da equipe (ou ao administrador) para devolver a captação e gerar o PDF de novo.";
  return 'Quem gera o PDF é o gestor da equipe (ou o administrador). Peça para ele gerar o PDF de novo (botão "Gerar PDF de novo" nesta janela ou "Gerar PDF para assinatura" na tela da captação). Depois volte aqui e envie.';
}

/** Falha ao reler testemunhas/Clicksign com a janela aberta (t_492f6aaa): trava o envio, sem
 * fechar a janela nem gerar outro PDF. */
export const AVISO_LEITURA_CLICKSIGN =
  'Não foi possível conferir agora as testemunhas e a Clicksign (conexão instável). Suas escolhas continuam aqui. Toque em "Conferir de novo".';

/** Complemento do aviso de leitura, SÓ quando o PDF atual está confirmado (testemunhas lidas agora
 * com pdf_ok). Revisão 3: falha de consulta não pode afirmar que o PDF está certo. */
export const AVISO_LEITURA_PDF_OK = "O PDF já está certo e não precisa ser gerado de novo.";

/** O PDF novo foi salvo, mas o banco não confirmou as testemunhas nele (atalho da janela). */
export class ErroPdfSemTestemunhas extends Error {}

/** Erro ao regerar o PDF pela janela de envio: motivo + o que fazer. `pdfSalvo`: o arquivo novo
 * chegou a ser salvo (só faltou confirmar as testemunhas); senão o PDF antigo continua. */
export const erroRegerarPdf = (motivo: string, { pdfSalvo = false }: { pdfSalvo?: boolean } = {}) =>
  `Não foi possível gerar o PDF: ${motivo.trim().replace(/\.+$/, "")}.${
    pdfSalvo ? "" : " O PDF não foi refeito: continua o anterior, com as testemunhas antigas."
  } Tente de novo. Se continuar, feche esta janela e use "Gerar PDF para assinatura" na tela da captação.`;

/**
 * Mesmas regras do servidor (buildCaptureSigners), para travar o botão com mensagem clara antes de
 * enviar. O servidor confere de novo; isto é só a experiência da tela.
 */
export function sendDialogErrors(input: SendDialogInput): string[] {
  const errors: string[] = [];
  const emails: Array<[string, string]> = [];
  if (typeof input.pdfSize === "number" && input.pdfSize > MAX_CLICKSIGN_FILE_BYTES) {
    errors.push(fileTooBigMessage(input.pdfSize, "O PDF do contrato"));
  }
  // Todos os proprietários assinam (t_58effd65): mesma lista do servidor (captureOwnerList).
  captureOwnerList(input.form).forEach((o, i) => {
    const label = `Proprietário ${i + 1}`;
    if (i > 1 && !ownerFilled(o)) {
      errors.push(`${label}: preencha os dados ou remova o proprietário`);
      return;
    }
    if (!validSignerName(o.nome_completo)) errors.push(`${label}: informe nome e sobrenome`);
    if (!validEmail(o.email)) errors.push(`${label}: e-mail ausente ou inválido no cadastro`);
    else emails.push([normEmail(o.email), label]);
  });
  if (input.imobiliariaIds.length < 1)
    errors.push("Escolha ao menos 1 pessoa para assinar pela imobiliária");
  // Testemunhas: corretor + gestor do cadastro (o e-mail delas não chega à tela; o servidor confere
  // repetição com proprietários/imobiliária).
  const t = input.testemunhas;
  if (!t) errors.push("Não foi possível conferir as testemunhas. Atualize a página.");
  else if (t.problemas.length) errors.push(...t.problemas);
  else if (!t.gestor) errors.push(avisoSemGestor(t) ?? "Testemunha 2: escolha um gestor");
  else if (input.imobiliariaIds.some((id) => !!id && (id === t.gestor!.id || id === t.corretor.id)))
    errors.push(
      "Quem já é testemunha não pode assinar também pela imobiliária. Desmarque essa pessoa ou troque a testemunha.",
    );
  else if (
    corretorContratoAssina(t) &&
    input.imobiliariaIds.length > 0 &&
    input.imobiliariaIds.every((id) => id === t.contrato!.id)
  )
    // Ele já assina como Corretor; marcado também "pela imobiliária" sai uma vez só.
    errors.push(corretorContratoSozinhoMsg(t.contrato!.nome, t.modo === "sem_creci"));
  else if (!t.pdfOk) errors.push(AVISO_PDF_TESTEMUNHAS);
  const seen = new Map<string, string>();
  for (const [email, label] of emails) {
    const prev = seen.get(email);
    if (prev) errors.push(`A mesma pessoa não pode assinar duas vezes (${prev} e ${label})`);
    else seen.set(email, label);
  }
  return errors;
}

export type SendResult = { ok: true; is_test: boolean; signers: number; warning?: string };

/** Envia pela edge function. Lança Error com a mensagem do servidor (e detalhes, se houver). */
export async function sendToClicksign(
  db: SupabaseClient,
  input: { captureId: string; imobiliariaIds: string[] },
): Promise<SendResult> {
  // Testemunhas não vão no corpo: o servidor usa as do cadastro (t_e8078685).
  const { data, error } = await db.functions.invoke("clicksign-send", {
    body: { capture_id: input.captureId, imobiliaria_ids: input.imobiliariaIds },
  });
  if (error) {
    // Sem corpo do servidor não dá para saber em que ponto falhou: não afirmar que nada foi enviado.
    let message =
      "Falha ao enviar para a Clicksign. Atualize a página e confira o status antes de tentar de novo.";
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof (ctx as Response).json === "function") {
      try {
        const body = (await (ctx as Response).json()) as { error?: string; details?: string[] };
        if (body?.error) {
          message = body.details?.length ? `${body.error}: ${body.details.join("; ")}` : body.error;
        }
      } catch {
        /* corpo não-JSON */
      }
    }
    throw new Error(message);
  }
  const d = (data ?? {}) as Record<string, unknown>;
  if (d.ok !== true) throw new Error("Resposta inesperada do envio pela Clicksign");
  return {
    ok: true,
    is_test: d.is_test === true,
    signers: Number(d.signers) || 0,
    ...(typeof d.warning === "string" && d.warning ? { warning: d.warning } : {}),
  };
}

export function envelopeStatusLabel(e: ClicksignEnvelopeInfo): string {
  const teste = e.is_test ? " (TESTE)" : "";
  switch (e.status) {
    case "sending":
      if (e.error_code === "activate_unknown") {
        return `Envio sem confirmação da Clicksign${teste}: os signatários podem ter recebido o e-mail. Não reenvie; use “Conferir na Clicksign”.`;
      }
      return `Enviando para a Clicksign${teste}…`;
    case "running":
      if (e.error_code?.startsWith("post_activate:")) {
        return `Enviado à Clicksign${teste}, mas o registro no ADM MAX ficou incompleto. Não reenvie; avise o suporte.`;
      }
      if (e.error_code?.startsWith("notify_failed:")) {
        return `Enviado${teste}, mas a notificação falhou; use “Reenviar aviso” abaixo.`;
      }
      return `Em assinatura na Clicksign${teste}. Quando todos assinarem, o PDF assinado é anexado sozinho.`;
    case "closed":
      return e.signed
        ? `Assinado na Clicksign${teste}. PDF assinado anexado; confira e aprove manualmente.`
        : `Envelope encerrado na Clicksign${teste}.`;
    case "canceled":
      return `Envelope cancelado, recusado ou vencido na Clicksign${teste}. É possível enviar de novo.`;
    case "error":
      return `O último envio falhou${teste}; nada foi enviado aos signatários. É possível tentar de novo.${
        e.error_detail?.trim() ? ` Motivo informado pela Clicksign: ${e.error_detail.trim()}` : ""
      }`;
    default:
      return "";
  }
}

/** "Conferir na Clicksign" da captação (envio sem confirmação). Mesma regra da venda. */
export async function reconcileClicksign(
  db: SupabaseClient,
  captureId: string,
): Promise<{ result: string; message: string; warning?: string }> {
  const d = await invokeManage(
    db,
    { capture_id: captureId, action: "reconcile" },
    "Não foi possível conferir na Clicksign agora. Tente de novo.",
  );
  return {
    result: String(d.result ?? ""),
    message: typeof d.message === "string" ? d.message : "Conferido.",
    ...(typeof d.warning === "string" ? { warning: d.warning } : {}),
  };
}

/** Pode (re)enviar: não há envelope em envio ou em assinatura. */
export function canStartEnvelope(e: ClicksignEnvelopeInfo | null): boolean {
  return !e || !["sending", "running"].includes(e.status);
}

// ---------- escolha Clicksign × papel na captação (t_e6f778ac) ----------

/**
 * Em em_assinatura: "clicksign" com envelope em envio/assinatura; senão é a assinatura manual
 * (papel). Fora dessa etapa: null. Mesma leitura do banco (clicksign_capture_authorize).
 */
export function modoAssinaturaCaptacao(
  status: string,
  envelope: ClicksignEnvelopeInfo | null,
): "clicksign" | "manual" | null {
  if (status !== "em_assinatura") return null;
  return canStartEnvelope(envelope) ? "manual" : "clicksign";
}

/** Cartão "Como vai ser assinado?": enviada, sem envelope ativo, e quem pode levar ao papel. */
export function mostrarEscolhaCaptacao(
  status: string,
  envelope: ClicksignEnvelopeInfo | null,
  podeManual: boolean,
): boolean {
  return status === "enviada" && podeManual && canStartEnvelope(envelope);
}

/**
 * Papel → Clicksign: em assinatura manual e sem o assinado no papel já anexado (aí é conferir e
 * aprovar). O banco confere de novo em clicksign_capture_authorize (sem envio em dobro).
 */
export function podeTrocarCaptacaoParaClicksign(
  config: ClicksignCaptureConfig,
  status: string,
  temAssinado: boolean,
): boolean {
  return (
    config.enabled &&
    config.can_send &&
    modoAssinaturaCaptacao(status, config.envelope) === "manual" &&
    !temAssinado
  );
}

/** Clicksign → papel: envelope em assinatura (running) e quem gerencia o envelope. */
export function podeTrocarCaptacaoParaPapel(
  config: ClicksignCaptureConfig,
  status: string,
): boolean {
  return status === "em_assinatura" && canManageEnvelope(config);
}

/** "Cancelar Clicksign e assinar no papel" da captação (edge clicksign-manage, cancel_papel). */
export async function cancelCaptureClicksignPapel(
  db: SupabaseClient,
  captureId: string,
): Promise<{ warning?: string }> {
  const d = await invokeManage(
    db,
    { capture_id: captureId, action: "cancel_papel" },
    "Não foi possível cancelar na Clicksign agora. Nada mudou; tente de novo.",
  );
  return typeof d.warning === "string" ? { warning: d.warning } : {};
}

// ---------- "Cancelar envio e corrigir" (SPEC t_b5013681, cartão t_56fe674e) ----------

/**
 * Mostra "Cancelar envio e corrigir": captação em assinatura com envio rodando na Clicksign e quem envia
 * (can_send) ou o corretor captador. A tela só esconde; o servidor confere papel, organização e que ninguém
 * assinou (clicksign_capture_cancel_authorize + Clicksign).
 */
export function podeCancelarCorrigir(
  config: ClicksignCaptureConfig,
  status: string,
  ehCaptador: boolean,
): boolean {
  return (
    config.enabled &&
    status === "em_assinatura" &&
    (config.envelope?.status === "running" || config.envelope?.status === "canceled") &&
    (config.can_send || ehCaptador)
  );
}

/**
 * Fatia 2 (t_56fe674e): orientação do "Devolver" quando há envio na Clicksign. null = Devolver livre.
 * Cada texto leva a uma ação que a tela de fato oferece a quem está vendo (revisão 2):
 * - sending: o banco recusa o Devolver; "Conferir na Clicksign" (só quem envia, depois de alguns minutos);
 * - running com assinatura (contrato anexado OU lista remota com alguém assinado): nada a cancelar;
 * - running sem assinatura: "Cancelar envio e corrigir" se esta pessoa pode; senão, pedir a quem enviou;
 * - canceled/closed/error: Devolver livre (nada vivo na Clicksign; o banco também não trava).
 */
export function orientacaoDevolver(p: {
  status: string;
  envelope: Pick<ClicksignEnvelopeInfo, "status"> | null | undefined;
  /** Lista remota de signatários: true = alguém assinou; null = ainda não carregou. */
  algumAssinou: boolean | null;
  temAssinado: boolean;
  podeCancelar: boolean;
  podeConferir: boolean;
}): string | null {
  if (p.status !== "em_assinatura" || !p.envelope) return null;
  const st = p.envelope.status;
  if (st === "sending")
    return p.podeConferir
      ? CORRIGIR_TEXTOS.devolverSending
      : CORRIGIR_TEXTOS.devolverSendingAguarde;
  if (st === "running") {
    if (p.temAssinado || p.algumAssinou === true) return CORRIGIR_TEXTOS.devolverAssinado;
    return p.podeCancelar
      ? CORRIGIR_TEXTOS.devolverBloqueado
      : CORRIGIR_TEXTOS.devolverPecaQuemEnviou;
  }
  // canceled/closed/error: o banco não trava o Devolver (não há envio vivo na Clicksign).
  return null;
}

/** Cancela o envio na Clicksign e devolve a captação para correção (edge clicksign-manage). */
export async function cancelarEnvioCorrigir(
  db: SupabaseClient,
  input: { captureId: string; motivo: string; envio: string },
): Promise<{ result: string; already: boolean; warning?: string }> {
  const d = await invokeManage(
    db,
    {
      capture_id: input.captureId,
      action: "cancel_corrigir",
      motivo: input.motivo.trim(),
      envio: input.envio,
    },
    "A Clicksign não confirmou o cancelamento. Nada mudou; tente de novo.",
  );
  return {
    result: String(d.result ?? ""),
    already: d.already === true,
    ...(typeof d.warning === "string" ? { warning: d.warning } : {}),
  };
}

// ---------- envelope em assinatura: quem falta, reenviar aviso, editar signatário ----------

export type ManagedSigner = {
  idx: number;
  papel: string;
  label: string;
  nome: string;
  /** Mascarado pelo servidor (ex.: "an***@example.com"). */
  email: string;
  signed: boolean;
  /** Abriu o contrato (signature_started). Ausente em respostas antigas. */
  opened?: boolean;
  status?: "enviado" | "abriu" | "assinou";
  found: boolean;
  editable: boolean;
  /** A Clicksign não conseguiu entregar o convite ao e-mail atual (tracking_notification_error). */
  undelivered?: boolean;
  /** Captação com e-mail diferente do envelope: o da captação, mascarado (t_867f464c). */
  capture_email?: string;
  /** true = falta aplicar na Clicksign o e-mail já corrigido na captação. */
  capture_differs?: boolean;
};

/** Proprietário N do papel "proprietario_N" (null = não é proprietário). */
export function ownerNumberOfPapel(papel: string): number | null {
  const m = /^proprietario_(\d+)$/.exec(papel);
  return m ? Number(m[1]) : null;
}

export const AVISO_NAO_ENTREGUE =
  "A Clicksign não conseguiu entregar o convite: e-mail possivelmente errado. Confirme com o proprietário e corrija o contato.";
export const AVISO_PECA_GESTOR =
  "O documento já foi enviado. A captação foi corrigida, mas a troca na Clicksign é do gestor: ele foi avisado para corrigir em Signatários.";

/** Telefone opcional: vazio ou 10 a 13 dígitos (mesma regra do banco). */
export function contatoErrors(email: string, telefone: string): string[] {
  const errors: string[] = [];
  if (!validEmail(email)) errors.push("E-mail ausente ou inválido");
  const t = telefone.trim();
  const d = t.replace(/\D/g, "").length;
  if (t && (d < 10 || d > 13 || !/^[0-9 ()+.-]+$/.test(t))) errors.push("Telefone inválido");
  return errors;
}

export type ContatoAssinaturaResult = {
  mudou: boolean;
  pode_aplicar: boolean;
  envelope_ativo: boolean;
  precisa_aplicar: boolean;
  avisados: number;
};

/**
 * Corrige e-mail/telefone do Proprietário N na captação em assinatura (t_867f464c). Não fala com a
 * Clicksign: quem pode aplicar chama applyCaptureContact em seguida; quem não pode, o gestor é avisado.
 */
export async function salvarContatoAssinatura(
  db: SupabaseClient,
  input: { captureId: string; owner: number; email: string; telefone: string },
): Promise<ContatoAssinaturaResult> {
  const { data, error } = await db.rpc("exclusive_contato_assinatura_salvar", {
    _id: input.captureId,
    _owner: input.owner,
    _email: input.email.trim(),
    _telefone: input.telefone.trim() || null,
  });
  if (error) throw new Error(error.message || "Não foi possível salvar o contato");
  const d = (data ?? {}) as Record<string, unknown>;
  return {
    mudou: d.mudou === true,
    pode_aplicar: d.pode_aplicar === true,
    envelope_ativo: d.envelope_ativo === true,
    precisa_aplicar: d.precisa_aplicar === true,
    avisados: typeof d.avisados === "number" ? d.avisados : 0,
  };
}

/** "Aplicar na Clicksign": troca o signatário usando o e-mail já gravado na captação. */
export async function applyCaptureContact(
  db: SupabaseClient,
  input: { captureId: string; idx: number },
): Promise<{ warning?: string }> {
  const d = await invokeManage(
    db,
    { capture_id: input.captureId, action: "edit_signer", idx: input.idx, usar_captacao: true },
    "Não foi possível aplicar na Clicksign. Atualize a página e confira antes de tentar de novo.",
  );
  return typeof d.warning === "string" ? { warning: d.warning } : {};
}

/** Pode gerenciar (reenviar/editar): gestor/jurídico/ADM com envelope rodando. */
export function canManageEnvelope(config: ClicksignCaptureConfig): boolean {
  return config.enabled && config.can_send && config.envelope?.status === "running";
}

/**
 * Pode acompanhar a lista de signatários (só leitura, t_82e51349): quem recebe a config ligada já
 * vê a captação (o banco só liga para quem gerencia ou tem exclusive_can_view) e o envelope está
 * rodando. Editar/Reenviar continuam em canManageEnvelope.
 */
export function canFollowEnvelope(config: ClicksignCaptureConfig): boolean {
  return config.enabled && config.envelope?.status === "running";
}

/**
 * Minutos que faltam para liberar "Reenviar aviso" (0 = liberado). O servidor confere de novo;
 * aqui só evita o clique inútil.
 */
export function notifyWaitMinutes(e: ClicksignEnvelopeInfo | null, now = Date.now()): number {
  const at = e?.notify_available_at ? Date.parse(e.notify_available_at) : NaN;
  if (!Number.isFinite(at) || at <= now) return 0;
  return Math.ceil((at - now) / 60000);
}

/** Mesmas regras do servidor (nome com sobrenome, e-mail válido) para travar o botão Salvar. */
export function editSignerErrors(nome: string, email: string): string[] {
  const errors: string[] = [];
  if (!validSignerName(nome)) errors.push("Informe nome e sobrenome");
  if (!validEmail(email)) errors.push("E-mail ausente ou inválido");
  return errors;
}

async function invokeManage(
  db: SupabaseClient,
  body: Record<string, unknown>,
  fallback: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await db.functions.invoke("clicksign-manage", { body });
  if (error) {
    let message = fallback;
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof (ctx as Response).json === "function") {
      try {
        const b = (await (ctx as Response).json()) as { error?: string; details?: string[] };
        if (b?.error) message = b.details?.length ? `${b.error}: ${b.details.join("; ")}` : b.error;
      } catch {
        /* corpo não-JSON */
      }
    }
    throw new Error(message);
  }
  const d = (data ?? {}) as Record<string, unknown>;
  if (d.ok !== true) throw new Error(fallback);
  return d;
}

export async function clicksignSignersStatus(
  db: SupabaseClient,
  captureId: string,
): Promise<ManagedSigner[]> {
  const d = await invokeManage(
    db,
    { capture_id: captureId, action: "status" },
    "Não foi possível consultar a Clicksign agora.",
  );
  return Array.isArray(d.signers) ? (d.signers as ManagedSigner[]) : [];
}

export async function resendClicksignNotice(
  db: SupabaseClient,
  captureId: string,
): Promise<{ warning?: string }> {
  const d = await invokeManage(
    db,
    { capture_id: captureId, action: "notify" },
    "Não foi possível reenviar o aviso. Atualize a página e tente de novo.",
  );
  return typeof d.warning === "string" ? { warning: d.warning } : {};
}

export async function editClicksignSigner(
  db: SupabaseClient,
  input: { captureId: string; idx: number; nome: string; email: string },
): Promise<{ warning?: string }> {
  const d = await invokeManage(
    db,
    {
      capture_id: input.captureId,
      action: "edit_signer",
      idx: input.idx,
      nome: input.nome.trim(),
      email: input.email.trim(),
    },
    "Não foi possível alterar o signatário. Atualize a página e confira antes de tentar de novo.",
  );
  return typeof d.warning === "string" ? { warning: d.warning } : {};
}

// ---------- passo "Documento assinado" ----------

export type ClicksignSignedInfo = {
  is_test: boolean;
  closed_at: string;
  signers: Array<{ papel: string; nome: string }>;
};

/** Nome fixo do PDF anexado pelo webhook (clicksign-webhook/core.ts). */
export const CLICKSIGN_SIGNED_FILE = "contrato-assinado-clicksign.pdf";

/**
 * Quem assinou pela Clicksign (sem e-mail). null = o assinado atual não veio da Clicksign;
 * "unknown" = não deu para consultar (a tela usa o nome do arquivo como pista).
 */
export async function clicksignCaptureSigned(
  db: SupabaseClient,
  captureId: string,
  signedDocId?: string | null,
): Promise<ClicksignSignedInfo | null | "unknown"> {
  try {
    const { data, error } = await db.rpc("clicksign_capture_signed", { _id: captureId });
    if (error) return "unknown";
    if (!data || typeof data !== "object") return null;
    const d = data as Record<string, unknown>;
    // O envelope assinado é de outro documento (ex.: upload manual por cima): origem manual.
    if (signedDocId && typeof d.document_id === "string" && d.document_id !== signedDocId) {
      return null;
    }
    return {
      is_test: d.is_test === true,
      closed_at: typeof d.closed_at === "string" ? d.closed_at : "",
      signers: Array.isArray(d.signers) ? (d.signers as ClicksignSignedInfo["signers"]) : [],
    };
  } catch {
    return "unknown";
  }
}

const PAPEL_LABEL: Record<string, string> = {
  corretor: "Corretor",
  imobiliaria: "Imobiliária",
  testemunha: "Testemunha",
};
/** "Proprietário 1", "Imobiliária 2", "Testemunha 1"… na ordem gravada. */
export function signedSignerLabels(list: ClicksignSignedInfo["signers"]): string[] {
  const count: Record<string, number> = {};
  const total: Record<string, number> = {};
  list.forEach((s) => (total[s.papel] = (total[s.papel] ?? 0) + 1));
  return list.map((s) => {
    count[s.papel] = (count[s.papel] ?? 0) + 1;
    const base = papelLabel(s.papel) ?? PAPEL_LABEL[s.papel] ?? s.papel;
    const n = ["imobiliaria", "testemunha"].includes(s.papel) && total[s.papel] > 1;
    return `${base}${n ? ` ${count[s.papel]}` : ""}: ${s.nome}`;
  });
}

type StepDoc = { kind: string; created_at?: string | null };
const docTime = (d: StepDoc) => (d.created_at ? Date.parse(d.created_at) || 0 : 0);
const newest = <T extends StepDoc>(list: T[]): T | null =>
  list.reduce<T | null>((best, d) => (!best || docTime(d) > docTime(best) ? d : best), null);

/**
 * Contrato assinado que vale para a captação, com a mesma regra do banco (exclusive_capture_action
 * 'aprovar'): o assinado precisa ter sido anexado depois (>=) do PDF gerado. Sem gerado, só vale
 * em captação já aprovada (antigas). Quando uma aprovada é devolvida, o banco mantém o assinado
 * velho como histórico e apaga só o gerado; esse assinado velho não conta.
 */
export function currentSignedDoc<T extends StepDoc>(
  manual: boolean,
  status: string | null | undefined,
  docs: T[],
): T | null {
  if (manual) return null;
  const signed = newest(docs.filter((d) => d.kind === "assinado"));
  if (!signed) return null;
  const gerado = newest(docs.filter((d) => d.kind === "gerado"));
  if (!gerado) return status === "aprovada" ? signed : null;
  return docTime(signed) >= docTime(gerado) ? signed : null;
}

/**
 * Qual passo final a captação usa: o passo 5 "Documento assinado" aparece quando há contrato
 * assinado válido (Clicksign ou upload manual) numa captação normal — ver currentSignedDoc.
 * Captações sem assinado válido continuam com 4 passos; o cadastro manual tem fluxo próprio.
 */
export function hasSignedStep(manual: boolean, docs: StepDoc[], status?: string | null): boolean {
  return currentSignedDoc(manual, status, docs) !== null;
}

/** Origem do assinado mostrada no passo 5. */
export function signedOrigin(
  info: ClicksignSignedInfo | null | "unknown",
  fileName?: string | null,
): string {
  if (info === "unknown") {
    return fileName === CLICKSIGN_SIGNED_FILE
      ? "Clicksign, anexado automaticamente"
      : "Upload manual (anexado no ADM MAX)";
  }
  if (!info) return "Upload manual (anexado no ADM MAX)";
  return `Clicksign${info.is_test ? " (TESTE)" : ""}, anexado automaticamente`;
}

// ---------- testemunhas extras da captação (t_e0053841) ----------
// Além das testemunhas 1 e 2, quem gere a captação pode pôr mais testemunhas (teto 10), em todos os
// modos: pessoa do sistema (usuário da mesma imobiliária) ou digitada (só nome completo + e-mail; a
// Clicksign pede o CPF à testemunha na hora de assinar). Não saem no PDF: assinam no envelope.
// A tela nunca recebe o e-mail delas; o banco (exclusive_testemunha_extra_*) confere tudo.

export { MAX_TESTEMUNHAS_EXTRAS };

export type TestemunhaExtra = {
  id: string;
  nome: string;
  origem: "usuario" | "manual";
  ok: boolean;
  falta: string[];
};

function parseExtras(v: unknown): TestemunhaExtra[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((o) => ({
      id: typeof o.id === "string" ? o.id : "",
      nome: typeof o.nome === "string" ? o.nome : "",
      origem: o.origem === "usuario" ? ("usuario" as const) : ("manual" as const),
      ok: o.ok === true,
      falta: Array.isArray(o.falta)
        ? o.falta.filter((f): f is string => typeof f === "string")
        : [],
    }))
    .filter((x) => !!x.id);
}

/** Pessoas do sistema que podem ser testemunha extra (só quem gere; sem e-mail nem CPF). */
export type CandidatoExtra = { id: string; nome: string; ok: boolean; falta: string | null };

export async function candidatosExtra(
  db: SupabaseClient,
  captureId: string,
): Promise<CandidatoExtra[]> {
  const { data, error } = await db.rpc("exclusive_testemunha_candidatos_extra", { _id: captureId });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []).map((c) => ({
    id: String(c.id ?? ""),
    nome: typeof c.nome === "string" ? c.nome : "",
    ok: c.ok === true,
    falta: typeof c.falta === "string" ? c.falta : null,
  }));
}

/**
 * Adiciona uma testemunha extra: pessoa do sistema (`{ userId }`) OU digitada (`{ nome, email }`).
 * Só a chave do caminho escolhido vai no payload (a outra fica de fora, não como null).
 */
export async function adicionarTestemunhaExtra(
  db: SupabaseClient,
  captureId: string,
  p: { userId: string } | { nome: string; email: string },
): Promise<TestemunhasCaptacao | null> {
  const args =
    "userId" in p
      ? { _id: captureId, _user: p.userId }
      : { _id: captureId, _nome: p.nome, _email: p.email };
  const { data, error } = await db.rpc("exclusive_testemunha_extra_adicionar", args);
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

export async function removerTestemunhaExtra(
  db: SupabaseClient,
  captureId: string,
  extraId: string,
): Promise<TestemunhasCaptacao | null> {
  const { data, error } = await db.rpc("exclusive_testemunha_extra_remover", {
    _id: captureId,
    _extra: extraId,
  });
  if (error) throw new Error(error.message);
  return parseTestemunhas(data);
}

/** Erros da testemunha extra digitada, iguais aos do banco (o banco confere de novo). */
export function testemunhaExtraErros(m: { nome: string; email: string }): string[] {
  const erros: string[] = [];
  if (!validSignerName(m.nome)) erros.push("nome completo (nome e sobrenome)");
  if (!validEmail(m.email)) erros.push("e-mail válido");
  return erros;
}

/** Texto do resumo do envio: "" sem extras; senão " + N testemunha(s) extra(s)". */
export function resumoExtras(t: TestemunhasCaptacao | null): string {
  const n = t?.extras?.length ?? 0;
  if (!n) return "";
  return n === 1 ? " + 1 testemunha extra" : ` + ${n} testemunhas extras`;
}

/** Extras com problema (conflito novo depois de salvar): bloqueia o envio na tela, com o que fazer. */
export function extrasProblemas(t: TestemunhasCaptacao | null): string[] {
  return (t?.extras ?? [])
    .filter((x) => !x.ok)
    .map(
      (x) =>
        `Testemunha extra ${x.nome || "sem nome"}: falta ${x.falta.join(", ") || "dados"}. Remova e adicione outra pessoa.`,
    );
}

/**
 * Pode mexer nas testemunhas (1, 2 e extras) na tela da captação (t_e0053841)? Antes da assinatura,
 * não arquivada e SEM envelope em envio/assinatura — inclusive durante o 'sending', quando a captação
 * ainda está "enviada". O envelope vem de duas fontes (resposta das testemunhas e config da Clicksign);
 * qualquer uma ativa trava. Envelope cancelado/erro libera de novo. O banco confere tudo outra vez.
 */
export function podeTrocarTestemunhas(p: {
  archived: boolean;
  status: string;
  testemunhas: TestemunhasCaptacao | null;
  envelopeAtivo: boolean;
}): boolean {
  return (
    !p.archived &&
    ["rascunho", "devolvida", "enviada"].includes(p.status) &&
    !p.envelopeAtivo &&
    p.testemunhas?.envelopeAtivo !== true
  );
}
