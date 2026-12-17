import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type {
  Capture,
  CaptureDocument,
  CaptureEvent,
  CaptureForm,
  DocumentKind,
  ExclusiveUnit,
  Template,
  UnitField,
} from "./exclusive-captures";
import { normalizeForm } from "./exclusive-captures";
import { creciReal } from "./exclusive-captures-ocr";
import type { PayloadCorrecao } from "./captacao-correcao";
import { storageOrganizationPath } from "./storage-org";
import { descricaoOutroErro } from "./captacao-outros-documentos";
import { MAX_BYTES_PADRAO, prepararArquivoParaUpload } from "./upload-documento";

// Tipos das novas tabelas/RPCs são gerados pelo Supabase somente após a migration.
// Isolar o cast evita editar types.ts, que é gerado automaticamente pelo projeto.
const db = supabase as unknown as SupabaseClient;
const bucket = () => supabase.storage.from("exclusive-captures");
const check = (error: { message: string; code?: string } | null) => {
  // Mantém o código do PostgREST no erro (mesma mensagem de antes) para a tela separar
  // "não encontrada/sem acesso" de falha de rede (item 1 t_8730be75).
  if (error) throw Object.assign(new Error(error.message), { code: error.code ?? "" });
};

export async function exclusiveEnabled(): Promise<boolean> {
  const { data, error } = await db.rpc("exclusive_capture_enabled");
  if (error) return false; // a migração ainda não existe ou o serviço falhou: fechar, não abrir
  return data === true;
}
export type ProfileRegistration = { user_id: string; cpf: string | null; creci: string | null };
export async function profileRegistrations(): Promise<ProfileRegistration[]> {
  const { data, error } = await db.rpc("exclusive_profile_registration");
  check(error);
  return (data ?? []) as ProfileRegistration[];
}
export async function listCaptures(): Promise<Capture[]> {
  const { data, error } = await db
    .from("exclusive_captures")
    .select("*")
    .order("created_at", { ascending: false });
  check(error);
  return ((data ?? []) as Capture[]).map((c) => ({ ...c, form_data: normalizeForm(c.form_data) }));
}
export async function loadCapture(id: string): Promise<{
  capture: Capture;
  savedForm: Partial<CaptureForm>;
  docs: CaptureDocument[];
  history: CaptureEvent[];
}> {
  const { data, error } = await db.from("exclusive_captures").select("*").eq("id", id).single();
  check(error);
  const [{ data: docs, error: docError }, { data: history, error: histError }] = await Promise.all([
    db.from("exclusive_documents").select("*").eq("capture_id", id).order("created_at"),
    // Com o nome de quem agiu (profiles não é legível por todos via RLS); já vem do mais recente.
    db.rpc("exclusive_history_view", { _id: id }),
  ]);
  check(docError);
  check(histError);
  const capture = data as Capture;
  return {
    capture: { ...capture, form_data: normalizeForm(capture.form_data) },
    // Como está gravado (sem defaults): a tela decide o foro padrão pela unidade.
    savedForm: (capture.form_data ?? {}) as Partial<CaptureForm>,
    docs: (docs ?? []) as CaptureDocument[],
    history: (history ?? []) as CaptureEvent[],
  };
}
/** Unidades da imobiliária atual (RLS filtra pela organização). */
export async function listUnits(): Promise<ExclusiveUnit[]> {
  const { data, error } = await db.from("exclusive_units").select("*").order("nome");
  check(error);
  return (data ?? []) as ExclusiveUnit[];
}
export async function saveUnit(
  id: string | null,
  data: Pick<ExclusiveUnit, UnitField> & { ativo: boolean },
): Promise<string> {
  const { data: out, error } = await db.rpc("exclusive_unit_save", { _id: id, _data: data });
  check(error);
  if (typeof out !== "string") throw new Error("Unidade não foi salva");
  return out;
}
export async function createCapture(unitId: string): Promise<string> {
  const { data, error } = await db.rpc("exclusive_create_unit", { _unit_id: unitId });
  check(error);
  if (typeof data !== "string") throw new Error("Captação não foi criada");
  return data;
}
/** Cadastro manual de exclusividade já assinada no papel (captador = usuário logado). */
export async function createManualCapture(unitId: string): Promise<string> {
  const { data, error } = await db.rpc("exclusive_create_manual", { _unit_id: unitId });
  check(error);
  if (typeof data !== "string") throw new Error("Captação não foi criada");
  return data;
}
export async function saveCapture(id: string, form: CaptureForm, cpf: string, creci: string) {
  const { error } = await db.rpc("exclusive_save", {
    _id: id,
    _form: form,
    _broker_cpf: cpf,
    // Só zeros (ex.: 0000000000) não é CRECI: grava vazio (t_77132312).
    _broker_creci: creciReal(creci) ?? "",
  });
  check(error);
}
/**
 * "Corrigir dados" na captação aprovada (t_9f9f0c6a): o banco confere quem pode, aceita só imóvel,
 * ficha e proprietários existentes, mantém a captação aprovada e grava o histórico 'corrigida'.
 */
export async function corrigirCaptacaoAprovada(
  id: string,
  dados: PayloadCorrecao,
  /** updated_at lido pela tela: se outra pessoa salvou depois, o banco recusa. */
  lidoEm: string | null,
): Promise<{ alterados: number; venda_ativa: boolean }> {
  const { data, error } = await db.rpc("exclusive_corrigir_aprovada", {
    _id: id,
    _dados: dados,
    _lido_em: lidoEm,
  });
  check(error);
  const out = (data ?? {}) as { alterados?: number; venda_ativa?: boolean };
  return { alterados: Number(out.alterados ?? 0), venda_ativa: out.venda_ativa === true };
}
// PR3b: 'aprovar' saiu (a aprovação é automática no banco, exclusive_aprovar_auto).
export async function transitionCapture(
  id: string,
  action: "enviar" | "assinatura" | "devolver",
  detail?: string,
) {
  const { error } = await db.rpc("exclusive_transition", {
    _id: id,
    _action: action,
    _detail: detail ?? null,
  });
  check(error);
}
// Excluir: só rascunho sem contrato (some da lista). Arquivar/desarquivar: com contrato gerado.
export async function archiveCapture(id: string, action: "excluir" | "arquivar" | "desarquivar") {
  const { error } = await db.rpc("exclusive_archive", { _id: id, _action: action });
  check(error);
}
// Finalizar com motivo / reabrir (t_bea96dd2): o banco confere dono, gestão, organização e o motivo.
export async function finalizarCaptacao(id: string, motivo: string, descricao: string | null) {
  const { error } = await db.rpc("exclusive_finalizar", {
    _id: id,
    _motivo: motivo,
    _descricao: descricao,
  });
  check(error);
}
export async function reabrirCaptacao(id: string) {
  const { error } = await db.rpc("exclusive_reabrir", { _id: id });
  check(error);
}
export type AddressConflict = { broker_name: string; status: string; created_on_sp: string };
/** Outras captações ativas no mesmo endereço (sem dados de proprietário). */
export async function addressConflicts(id: string): Promise<AddressConflict[]> {
  const { data, error } = await db.rpc("exclusive_address_conflicts", { _id: id });
  check(error);
  return (data ?? []) as AddressConflict[];
}
/** Grava a coordenada do endereço (ou "não encontrado": lat/lon nulos) para o mapa. */
export async function setCaptureGeo(
  id: string,
  key: string,
  lat: number | null,
  lon: number | null,
) {
  const { error } = await db.rpc("exclusive_set_geo", { _id: id, _key: key, _lat: lat, _lon: lon });
  check(error);
}
/** Venda aberta a partir da captação ("Virou venda"). Sem dados de comprador/valor. */
export type VendaDaCaptacao = {
  id: string;
  codigo: string;
  status: string;
  situacao: "rascunho" | "em_negociacao" | "vendida";
  aberta_por: string | null;
  aberta_em: string | null;
  negociacao_desde: string | null;
  pode_abrir: boolean;
};
export async function vendaDaCaptacao(
  id: string,
): Promise<{ pode_virar: boolean; pode_abrir: boolean; venda: VendaDaCaptacao | null }> {
  const { data, error } = await db.rpc("exclusive_venda_da_captacao", { _id: id });
  if (error) return { pode_virar: false, pode_abrir: false, venda: null }; // sem acesso ou migration ausente: sem botão
  const out = (data ?? {}) as {
    pode_virar?: boolean;
    pode_abrir?: boolean;
    venda?: VendaDaCaptacao | null;
  };
  return {
    pode_virar: out.pode_virar === true,
    // Botão "Virou venda": regra própria; banco sem a migration nova cai na regra antiga.
    pode_abrir: out.pode_abrir === undefined ? out.pode_virar === true : out.pode_abrir === true,
    venda: out.venda ?? null,
  };
}
export type SituacaoVendaLista = {
  capture_id: string;
  situacao: VendaDaCaptacao["situacao"];
  negociacao_desde: string | null;
  venda_id: string;
};
/** Selos da lista: situação de venda das captações que a pessoa vê (sem migration → vazio). */
export async function situacaoVendaLista(): Promise<Map<string, SituacaoVendaLista>> {
  const { data, error } = await db.rpc("exclusive_situacao_venda_lista");
  if (error) return new Map();
  return new Map(((data ?? []) as SituacaoVendaLista[]).map((r) => [r.capture_id, r]));
}
/** Cria (ou devolve, se já existir) a venda em rascunho preenchida com a captação. */
export async function virarVenda(id: string): Promise<{ criada: boolean; venda: VendaDaCaptacao }> {
  const { data, error } = await db.rpc("exclusive_virar_venda", { _id: id });
  check(error);
  const out = data as { criada: boolean; venda: VendaDaCaptacao } | null;
  if (!out?.venda?.id) throw new Error("Venda não foi criada");
  return out;
}
export type DocumentoHerdado = {
  id: string;
  kind: string;
  owner_index: number;
  file_name: string;
  storage_path: string;
};
/** Documentos da captação vistos pela venda (sem cópia; nunca o contrato "gerado"). */
export async function documentosDaCaptacaoNaVenda(saleId: string): Promise<DocumentoHerdado[]> {
  const { data, error } = await db.rpc("venda_documentos_captacao", { _sale_id: saleId });
  if (error) return [];
  return (data ?? []) as DocumentoHerdado[];
}
export async function abrirDocumentoHerdado(doc: DocumentoHerdado): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(doc.storage_path, 300);
  check(error);
  if (!data?.signedUrl) throw new Error("Documento indisponível");
  return data.signedUrl;
}
/** RPCs novas do PR3b (20270225120000), ainda fora dos tipos gerados: chamada sem tipagem. */
const rpcSemTipo = db.rpc as unknown as (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ error: { message: string } | null }>;
/**
 * PR3b (pergunta 11): admin ou gestor/TL da equipe corrige a data de assinatura da captação APROVADA, com motivo
 * (vai para o histórico com a data anterior e a nova). A captação passa a contar no mês da data nova.
 */
export async function corrigirDataAssinatura(id: string, date: string, motivo: string) {
  const { error } = await rpcSemTipo.call(db, "exclusive_corrigir_data_assinatura", {
    _id: id,
    _date: date,
    _motivo: motivo,
  });
  check(error);
}
/**
 * Corretor (antes da aprovação) ou gestor confirma/corrige a data de assinatura sugerida pelo PDF assinado.
 * `dataPdf` = data lida do PDF (null = não lida); o banco registra no histórico se veio do PDF (t_834c16c9).
 */
export async function confirmarDataAssinatura(id: string, date: string, dataPdf: string | null) {
  // RPC nova (20261029200000) ainda fora dos tipos gerados: chamada sem tipagem.
  const rpc = db.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: { message: string } | null }>;
  const { error } = await rpc.call(db, "exclusive_confirmar_data_assinatura", {
    _id: id,
    _date: date,
    _data_pdf: dataPdf,
  });
  check(error);
}
export async function uploadCaptureDocument(
  id: string,
  kind: DocumentKind,
  owner: number,
  file: File,
  /** Cadastro manual: o contrato assinado pode ser foto (o banco confere a marca da captação). */
  opts: { manual?: boolean } = {},
) {
  // Contrato gerado/assinado (não manual) é só PDF; o resto aceita foto (HEIC vira JPG, imagem grande é reduzida).
  const soPdf = kind === "gerado" || (kind === "assinado" && !opts.manual);
  const prep = await prepararArquivoParaUpload(file, {
    maxBytes: MAX_BYTES_PADRAO,
    aceitaImagem: !soPdf,
    mensagemFormato: soPdf ? "Contrato deve ser PDF" : undefined,
  });
  const path = await storageOrganizationPath(`${id}/${crypto.randomUUID()}.${prep.ext}`);
  const { error } = await bucket().upload(path, prep.file, {
    upsert: false,
    contentType: prep.contentType,
  });
  check(error);
  const { error: registerError } = await db.rpc("exclusive_register_document", {
    _id: id,
    _kind: kind,
    _owner: owner,
    _path: path,
    _file_name: prep.file.name,
  });
  check(registerError);
  return path;
}
/**
 * B1 (t_2f8dfddf): captação normal assinada no PAPEL. Sobe o PDF e chama a porta exclusive_anexar_assinado_papel, que
 * anexa, grava a data e aprova na mesma transação (o banco confere quem pode, a etapa e a Clicksign de novo).
 */
export async function anexarAssinadoPapel(id: string, file: File, signedOn: string) {
  const prep = await prepararArquivoParaUpload(file, {
    maxBytes: MAX_BYTES_PADRAO,
    aceitaImagem: false,
    mensagemFormato: "Envie o contrato assinado em PDF de até 16 MB",
  });
  file = prep.file;
  const path = await storageOrganizationPath(`${id}/${crypto.randomUUID()}.pdf`);
  const { error } = await bucket().upload(path, file, { upsert: false, contentType: file.type });
  check(error);
  // RPC nova (20270323120000) ainda fora dos tipos gerados: chamada sem tipagem.
  const rpc = db.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: { message: string } | null }>;
  const { error: rpcError } = await rpc.call(db, "exclusive_anexar_assinado_papel", {
    _id: id,
    _path: path,
    _file_name: file.name,
    _signed_on: signedOn,
  });
  check(rpcError);
  return path;
}
/**
 * "Outros documentos" (t_33900b4d): envia o arquivo e registra com a descrição. Nunca substitui:
 * o banco põe na 1ª vaga livre (até 10) e confere quem pode (exclusive_register_outro).
 */
export async function uploadOutroDocumento(
  id: string,
  file: File,
  descricao: string,
  /** Chamado se o banco recusar o registro: o arquivo enviado ficou sem uso no bucket. */
  onRecusado?: (path: string) => Promise<unknown>,
) {
  const erro = descricaoOutroErro(descricao);
  if (erro) throw new Error(erro);
  const prep = await prepararArquivoParaUpload(file, { maxBytes: MAX_BYTES_PADRAO });
  file = prep.file;
  const path = await storageOrganizationPath(`${id}/${crypto.randomUUID()}.${prep.ext}`);
  const { error } = await bucket().upload(path, file, {
    upsert: false,
    contentType: prep.contentType,
  });
  check(error);
  // RPC nova (20270125120000) ainda fora dos tipos gerados: chamada sem tipagem.
  const rpc = db.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: { message: string } | null }>;
  const { error: registerError } = await rpc.call(db, "exclusive_register_outro", {
    _id: id,
    _path: path,
    _file_name: file.name,
    _descricao: descricao.trim(),
  });
  if (registerError && onRecusado) await onRecusado(path).catch(() => undefined);
  check(registerError);
  return path;
}
export async function signedDocument(doc: CaptureDocument): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(doc.storage_path, 300);
  check(error);
  if (!data?.signedUrl) throw new Error("Documento indisponível");
  return data.signedUrl;
}
export async function downloadCaptureTemplate(template: Template): Promise<Uint8Array> {
  if (template === "remax-padrao") {
    // Contrato-base comum a todas as imobiliárias (caminho fixo, só leitura).
    const base = await supabase.storage
      .from("exclusive-templates")
      .download("base/remax-padrao.pdf");
    check(base.error);
    if (!base.data) throw new Error("Modelo indisponível");
    return new Uint8Array(await base.data.arrayBuffer());
  }
  if (template !== "campolim" && template !== "barao-de-tatui") throw new Error("Modelo inválido");
  const prefixedPath = await storageOrganizationPath(`${template}.pdf`);
  const { data, error } = await supabase.storage.from("exclusive-templates").download(prefixedPath);
  if (data) return new Uint8Array(await data.arrayBuffer());
  // Apenas a agência histórica pode ler o modelo sem prefixo (RLS decide).
  const legacy = await supabase.storage.from("exclusive-templates").download(`${template}.pdf`);
  // Só o resultado da 2ª tentativa decide: `legacy.error ?? error` reaproveitava o "Object not
  // found" da pasta da organização mesmo com o modelo antigo baixado com sucesso.
  if (legacy.data) return new Uint8Array(await legacy.data.arrayBuffer());
  check(legacy.error ?? error);
  // Aqui legacy.data é sempre null (o caso com dados já retornou acima): sem erro, o modelo falta.
  throw new Error("Modelo indisponível");
}
export async function signedDocuments(
  docs: CaptureDocument[],
): Promise<{ file_name: string; url: string }[]> {
  return Promise.all(
    docs.map(async (doc) => ({ file_name: doc.file_name, url: await signedDocument(doc) })),
  );
}
/** `nome`: nome do arquivo baixado (padrão: o nome original). Contrato usa o nome padrão. */
export async function downloadDocument(doc: CaptureDocument, nome?: string) {
  const url = await signedDocument(doc);
  const response = await fetch(url);
  if (!response.ok) throw new Error("Falha ao baixar documento");
  const objectUrl = URL.createObjectURL(await response.blob());
  try {
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = nome || doc.file_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
