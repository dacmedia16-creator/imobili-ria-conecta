// Cliente das RPCs da locação (t_74426f94; migration 20261110120000, ainda fora do types.ts gerado).
// Chamadas com o login de quem está na tela: o banco confere papel, etapa, imobiliária e módulo ligado.
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { extensaoDoc, extensaoMinuta, TAMANHO_MAX_DOC, type ImovelTipo } from "@/lib/locacao";

const db = supabase as unknown as SupabaseClient;

async function rpc<T>(nome: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(nome, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ------------------------------------------------------------------ F2 · intenção da aba (x-locacao-revisao)
// A revisão vem de `ciclo.revisao` da lista/detalhe e vale só para esta ficha. Cada escrita manda o cabeçalho
// por requisição; a intenção passa a ser APENAS a `revisao_ficha` devolvida pelo banco (sem releitura). Erro
// (inclusive 42501) encerra a intenção: nada de repetir; a tela pede para atualizar a ficha e recarrega.
// Legado sem ciclo: sem revisão, a chamada vai sem cabeçalho e o JSON de retorno não muda.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const intencoes = new Map<string, string>();

/** Intenção atual da aba para a ficha (null = legado ou encerrada). */
export function revisaoDaFicha(id: string): string | null {
  return intencoes.get(id) ?? null;
}

/** Inicia a intenção com a revisão projetada na leitura (detalhe/lista). Não autoriza nada. */
export function iniciarRevisao(id: string, raw: unknown) {
  const ciclo = (raw as { ciclo?: { revisao?: unknown } } | null)?.ciclo;
  const v = ciclo?.revisao;
  if (typeof v === "string" && UUID_RE.test(v)) intencoes.set(id, v);
  else intencoes.delete(id);
}

/** Encadeia a sucessora devolvida. Se a intenção existia e o banco não devolveu outra, ela termina. */
export function encadearRevisao(id: string, sucessora: unknown) {
  if (!intencoes.has(id)) return;
  if (typeof sucessora === "string" && UUID_RE.test(sucessora)) intencoes.set(id, sucessora);
  else intencoes.delete(id);
}

/**
 * Escrita operacional da ficha `id`: cabeçalho da intenção → sucessora. Sem retry.
 * Ação independente (convite, modo, remover, troca, andamento) não devolve sucessora: depois do SUCESSO a
 * ficha é atualizada (#4239 "recarregar após sucesso"). Depois de erro nunca há releitura automática.
 */
export async function rpcFicha<T>(
  id: string,
  nome: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const rev = revisaoDaFicha(id);
  let q = db.rpc(nome, args);
  if (rev) q = q.setHeader("x-locacao-revisao", rev);
  const { data, error } = await q;
  if (error) {
    intencoes.delete(id);
    throw new Error(error.message);
  }
  const sucessora = (data as { revisao_ficha?: unknown } | null)?.revisao_ficha;
  encadearRevisao(id, sucessora);
  if (rev && sucessora === undefined) await atualizarIntencao(id);
  return data as T;
}

/** Atualiza a intenção pela leitura do detalhe — só depois de uma ação concluída com sucesso. */
async function atualizarIntencao(id: string) {
  try {
    iniciarRevisao(id, await rpc<unknown>("locacao_detalhe", { _id: id }));
  } catch {
    intencoes.delete(id);
  }
}

/** Convite público (dois tipos): emitir com a intenção da aba; depois do sucesso, a ficha é atualizada. */
export async function emitirConvite(
  id: string,
  tipo: "links" | "pre",
  parte: string,
): Promise<{ token: string; expiraEm: string }> {
  const rev = revisaoDaFicha(id);
  try {
    let r: { token: string; expiraEm: string };
    if (tipo === "links") {
      const { emitirLinkLocacao } = await import("@/lib/locacao-links.functions");
      r = await emitirLinkLocacao({
        data: {
          locacaoId: id,
          parte: parte as "locatario" | "proprietario" | "fiador",
          revisao: rev,
        },
      });
    } else {
      const { emitirLinkPreLocacao } = await import("@/lib/locacao-pre-links.functions");
      r = await emitirLinkPreLocacao({
        data: { locacaoId: id, parte: parte as "locatario" | "fiador", revisao: rev },
      });
    }
    if (rev) await atualizarIntencao(id);
    return r;
  } catch (e) {
    intencoes.delete(id);
    throw e;
  }
}

/** Modo do convite (cliente/corretor) com a intenção da aba. */
export const modoConvite = (id: string, tipo: "links" | "pre", modo: "cliente" | "corretor") =>
  rpcFicha<unknown>(id, tipo === "links" ? "locacao_links_modo" : "locacao_pre_links_modo", {
    _id: id,
    _modo: modo,
  });

/** Documento final: preparar (reserva) → upload → registrar pelo selo; reenvio com a intenção. */
export async function guardarFinal(
  locacaoId: string,
  tipo: "contrato_locacao" | "contrato_adm" | "laudo",
  arquivo: File,
) {
  const { prepararFinalLocacao, registrarFinalLocacao } =
    await import("@/lib/locacao-finais.functions");
  return viaServidor(locacaoId, async (revisao) => {
    const { path, token, selo } = await prepararFinalLocacao({
      data: { locacaoId, tipo, revisao },
    });
    await subirOuDescartar(locacaoId, path, token, selo, arquivo, "application/pdf");
    return registrarFinalLocacao({
      data: { locacaoId, tipo, selo, nome: arquivo.name.slice(0, 200) },
    });
  });
}
export async function reenviarFinal(
  locacaoId: string,
  documentoId: string,
  destinatario: "locatario" | "proprietario",
) {
  const { enviarFinalLocacao } = await import("@/lib/locacao-finais.functions");
  return viaServidor(locacaoId, (revisao) =>
    enviarFinalLocacao({ data: { documentoId, origem: "reenvio", destinatario, revisao } }),
  );
}

/** Server function da ficha: manda a intenção no corpo e encadeia `revisaoFicha` do retorno. */
async function viaServidor<T extends { revisaoFicha?: unknown }>(
  id: string,
  chamar: (revisao: string | null) => Promise<T>,
): Promise<T> {
  try {
    const r = await chamar(revisaoDaFicha(id));
    encadearRevisao(id, r?.revisaoFicha);
    return r;
  } catch (e) {
    intencoes.delete(id);
    throw e;
  }
}

/** Módulo "locacao" ligado na imobiliária atual. Falha = desligado. */
export async function locacaoEnabled(): Promise<boolean> {
  try {
    return (await rpc<boolean>("locacao_enabled")) === true;
  } catch {
    return false;
  }
}

/** Ajuda MAX (t_365484dc): Locação + chave ajuda_max_locacao ligadas na imobiliária de quem está logado. */
export async function ajudaMaxLocacaoEnabled(): Promise<boolean> {
  try {
    return (await rpc<boolean>("ajuda_max_locacao_enabled")) === true;
  } catch {
    return false;
  }
}

/** Guarda das rotas; o banco repete a checagem em cada RPC. */
export async function guardLocacaoRoute() {
  const { data } = await supabase.auth.getSession();
  if (!data.session || !(await locacaoEnabled())) throw redirect({ to: "/dashboard" });
}

export const contextoLocacao = () => rpc<unknown>("locacao_contexto");

/** Papéis internos da Locação de quem está logado (t_7f6ba4f8, só para o menu). Falha = null (menu completo). */
export async function papeisLocacaoDoUsuario(): Promise<string[] | null> {
  try {
    const raw = (await contextoLocacao()) as { papeis?: unknown } | null;
    return Array.isArray(raw?.papeis)
      ? raw.papeis.filter((p): p is string => typeof p === "string")
      : null;
  } catch {
    return null;
  }
}
export const listarLocacoes = () => rpc<unknown[]>("locacao_lista");
/** Detalhe da ficha: também (re)inicia a intenção da aba com `ciclo.revisao`. */
export const detalheLocacao = async (id: string) => {
  const raw = await rpc<unknown>("locacao_detalhe", { _id: id });
  iniciarRevisao(id, raw);
  return raw;
};
/** "Consultar imóvel" (t_241e03a9): status + corretor por código/endereço, só da imobiliária atual. */
export const consultarImovelLocacao = (termo: string) =>
  rpc<unknown[]>("locacao_consultar_imovel", { _termo: termo });
/** Abre a locação já com o tipo do imóvel (t_8f09d406): condomínio, casa de rua ou comercial. */
export const criarLocacao = (imovelTipo: ImovelTipo | null = null) =>
  rpc<{ id: string }>("locacao_criar", { _imovel_tipo: imovelTipo });
export const definirImovelTipo = (id: string, tipo: ImovelTipo) =>
  rpcFicha<{ ok: boolean; tipo: string }>(id, "locacao_imovel_tipo_definir", {
    _id: id,
    _tipo: tipo,
  });
/** Lançamento para comissão (Fernanda, papel vistoria; t_8f09d406 item 6). */
export const lerLancamento = (id: string) => rpc<unknown>("locacao_lancamento_ler", { _id: id });
export const salvarLancamento = (id: string, dados: Record<string, string | boolean | null>) =>
  rpcFicha<{ ok: boolean; novo: boolean }>(id, "locacao_lancamento_salvar", {
    _id: id,
    _dados: dados,
  });
/** Dados de pagamento do parceiro (t_756c1c63): só Financeiro da locação e gestão; os demais recebem {pode:false}. */
export const lerPagamentoParceiro = (id: string) =>
  rpc<unknown>("locacao_parceiro_pag_ler", { _id: id });
export const salvarPagamentoParceiro = (
  id: string,
  dados: Record<string, string | boolean | null>,
) =>
  rpcFicha<{ ok: boolean; novo: boolean }>(id, "locacao_parceiro_pag_salvar", {
    _id: id,
    _dados: dados,
  });
export const parceirosPagar = () => rpc<unknown>("locacao_parceiros_pagar");
/** Pessoas ativas da imobiliária para o campo "corretor captador" (t_28e583e2). */
export const corretoresLocacao = () => rpc<unknown[]>("locacao_corretores");
export const salvarPreAnalise = (id: string, dados: Record<string, unknown>) =>
  rpcFicha<unknown>(id, "locacao_salvar_pre", { _id: id, _dados: dados });
export const enviarPreAnalise = (id: string) =>
  rpcFicha<unknown>(id, "locacao_enviar_pre", { _id: id });
export const gestoraDecidir = (id: string, aprovar: boolean, motivo: string | null) =>
  rpcFicha<unknown>(id, "locacao_gestora_decidir", {
    _id: id,
    _aprovar: aprovar,
    _motivo: motivo,
  });
export const enviarDocumentacao = (id: string) =>
  rpcFicha<unknown>(id, "locacao_enviar_documentacao", { _id: id });
export const salvarContrato = (id: string, dados: Record<string, string | null>) =>
  rpcFicha<{ ok: boolean; campos: number; faltando: string[] }>(id, "locacao_contrato_salvar", {
    _id: id,
    _dados: dados,
  });
/** `fichaId` liga a remoção à intenção da aba (cabeçalho de revisão); sem ele, legado. */
export const removerDocumento = (docId: string, fichaId?: string) =>
  fichaId
    ? rpcFicha<boolean>(fichaId, "locacao_documento_remover", { _doc: docId })
    : rpc<boolean>("locacao_documento_remover", { _doc: docId });
/** "É CNH" (t_cf31351f): marcação manual, vence a leitura da IA. CNH dispensa CPF e RG; RG + CPF dispensam a CNH. */
export const marcarDocumentoCnh = (docId: string, eCnh: boolean, fichaId?: string) =>
  fichaId
    ? rpcFicha<unknown>(fichaId, "locacao_documento_marcar_cnh", { _doc: docId, _e_cnh: eCnh })
    : rpc<unknown>("locacao_documento_marcar_cnh", { _doc: docId, _e_cnh: eCnh });
export const contratosAcao = (id: string, acao: string, dados: Record<string, unknown> = {}) =>
  rpcFicha<unknown>(id, "locacao_contratos_acao", { _id: id, _acao: acao, _dados: dados });
export const lerMontagem = (id: string) => rpc<unknown>("locacao_montagem_ler", { _id: id });
/** Troca de garantia/modelo (t_4110c949): prévia só leitura, troca, pedido do corretor e histórico. */
export const lerTrocasGarantia = (id: string) => rpc<unknown>("locacao_trocas_ler", { _id: id });
export const previaTrocaGarantia = (id: string, dados: Record<string, unknown>) =>
  rpc<unknown>("locacao_trocar_garantia_previa", { _id: id, _dados: dados });
export const trocarGarantia = (
  id: string,
  dados: Record<string, unknown>,
  pedidoId: string | null,
) =>
  rpcFicha<{ ok: boolean; troca_id: string; etapa: string; devolvida: boolean }>(
    id,
    "locacao_trocar_garantia",
    {
      _id: id,
      _dados: dados,
      _pedido_id: pedidoId,
    },
  );
export const pedirTrocaGarantia = (id: string, dados: Record<string, unknown>) =>
  rpcFicha<{ ok: boolean; id: string; avisados: number }>(id, "locacao_troca_pedir", {
    _id: id,
    _dados: dados,
  });
export const cancelarPedidoTroca = (pedidoId: string, fichaId?: string) =>
  fichaId
    ? rpcFicha<unknown>(fichaId, "locacao_troca_pedido_cancelar", { _pedido: pedidoId })
    : rpc<unknown>("locacao_troca_pedido_cancelar", { _pedido: pedidoId });
export const recusarPedidoTroca = (pedidoId: string, motivo: string, fichaId?: string) =>
  fichaId
    ? rpcFicha<unknown>(fichaId, "locacao_troca_pedido_recusar", {
        _pedido: pedidoId,
        _motivo: motivo,
      })
    : rpc<unknown>("locacao_troca_pedido_recusar", { _pedido: pedidoId, _motivo: motivo });
export const salvarMontagem = (id: string, dados: Record<string, string>) =>
  rpcFicha<{ ok: boolean }>(id, "locacao_montagem_salvar", { _id: id, _dados: dados });
export const corretorMinuta = (id: string, acao: string, texto: string | null = null) =>
  rpcFicha<unknown>(id, "locacao_corretor_minuta", { _id: id, _acao: acao, _texto: texto });
/** t_c3ea1b18: agenda/reagenda a vistoria. `quando` = "YYYY-MM-DDTHH:MM" no horário de Brasília. */
export const agendarVistoria = (
  id: string,
  quando: string,
  vistoriador: string,
  acompanha: boolean,
) =>
  rpcFicha<{ ok: boolean; em: string }>(id, "locacao_vistoria_agendar", {
    _id: id,
    _quando: quando,
    _vistoriador: vistoriador,
    _acompanha: acompanha,
  });
export const posAcao = (id: string, acao: string, dados: Record<string, unknown> = {}) =>
  rpcFicha<{ ok: boolean; etapa: string; alerta?: boolean }>(id, "locacao_pos_acao", {
    _id: id,
    _acao: acao,
    _dados: dados,
  });
export const enviarProtocolo = (id: string, servico: string, protocolo: string) =>
  rpcFicha<unknown>(id, "locacao_protocolo", {
    _id: id,
    _servico: servico,
    _protocolo: protocolo,
  });
export const salvarConfigLocacao = (dados: Record<string, unknown>) =>
  rpc<unknown>("locacao_config_salvar", { _dados: dados });
export const listarPapeisLocacao = () => rpc<unknown[]>("locacao_papeis_lista");
export const definirPapelLocacao = (userId: string, papel: string, ativo: boolean) =>
  rpc<boolean>("locacao_papel_definir", { _user: userId, _papel: papel, _ativo: ativo });

/** Modelos por imobiliária: toda edição/volta grava versão nova no banco. */
export const listarModelosLocacao = () => rpc<unknown[]>("locacao_modelos_listar");
export const lerModeloLocacao = (chave: string, versao: number | null = null) =>
  rpc<unknown>("locacao_modelo_ler", { _chave: chave, _versao: versao });
export const historicoModeloLocacao = (chave: string) =>
  rpc<unknown[]>("locacao_modelo_historico", { _chave: chave });
export const salvarModeloLocacao = (
  chave: string,
  paragrafos: unknown[],
  nota: string,
  confirma: boolean,
) =>
  rpc<unknown>("locacao_modelo_salvar", {
    _chave: chave,
    _paragrafos: paragrafos,
    _nota: nota,
    _confirma: confirma,
  });
export const restaurarModeloLocacao = (chave: string, versao: number, confirma: boolean) =>
  rpc<unknown>("locacao_modelo_restaurar", { _chave: chave, _versao: versao, _confirma: confirma });

/**
 * Envia um documento: servidor confere e gera URL assinada → upload direto ao bucket → registra no banco.
 * Se o registro falhar, o arquivo fica órfão no bucket privado (ninguém lê sem registro).
 */
export async function anexarDocumento(
  locacaoId: string,
  item: string,
  arquivo: File,
): Promise<string> {
  const ext = extensaoDoc(arquivo.name);
  if (!ext) throw new Error("Envie PDF ou imagem (JPG, PNG, WEBP).");
  if (arquivo.size > TAMANHO_MAX_DOC) throw new Error("Arquivo maior que 16 MB.");
  const { prepararEnvioDocumentoLocacao } = await import("@/lib/locacao.functions");
  const reg = await enviarComSelo(
    locacaoId,
    (revisao) => prepararEnvioDocumentoLocacao({ data: { locacaoId, item, ext, revisao } }),
    arquivo,
    arquivo.type || undefined,
    { tipo: "documento", item, nome: arquivo.name.slice(0, 200) },
  );
  return reg.id ?? "";
}

type RegistroEnvio = import("@/lib/locacao-envio.functions").RegistroEnvio;

/**
 * F2: preparar (revisão da aba; o servidor reserva e sela) → upload direto ao bucket → registrar no servidor
 * pelo selo (consome, registra com a sucessora da reserva e libera). A aba segue só com a sucessora devolvida.
 * Falha em qualquer passo encerra a intenção; o servidor libera a reserva, sem repetir.
 */
async function enviarComSelo(
  locacaoId: string,
  preparar: (revisao: string | null) => Promise<{ path: string; token: string; selo: string }>,
  arquivo: Blob,
  contentType: string | undefined,
  registro: RegistroEnvio,
) {
  const { registrarEnvioLocacao } = await import("@/lib/locacao-envio.functions");
  return viaServidor(locacaoId, async (revisao) => {
    const { path, token, selo } = await preparar(revisao);
    await subirOuDescartar(locacaoId, path, token, selo, arquivo, contentType);
    return registrarEnvioLocacao({ data: { locacaoId, selo, registro } });
  });
}

/** Upload direto; se falhar, drena a reserva pelo selo (senão a ficha ficaria ocupada). */
async function subirOuDescartar(
  locacaoId: string,
  path: string,
  token: string,
  selo: string,
  arquivo: Blob,
  contentType: string | undefined,
) {
  const { error } = await supabase.storage
    .from("locacao-documentos")
    .uploadToSignedUrl(path, token, arquivo, { contentType });
  if (!error) return;
  const { descartarEnvioLocacao } = await import("@/lib/locacao-envio.functions");
  await descartarEnvioLocacao({ data: { locacaoId, selo } }).catch(() => undefined);
  throw new Error(error.message);
}

const MIME_MINUTA: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export async function anexarGarantiaLocacao(
  locacaoId: string,
  tipo: "apolice" | "loft_termos",
  arquivo: File,
  numero: string,
): Promise<void> {
  const ext = extensaoDoc(arquivo.name);
  if (!ext) throw new Error("Envie PDF ou imagem (JPG, PNG, WEBP).");
  if (arquivo.size > TAMANHO_MAX_DOC) throw new Error("Arquivo maior que 16 MB.");
  const mime: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  if (arquivo.type !== mime[ext]) throw new Error("O tipo do arquivo não confere com a extensão.");
  const { prepararEnvioAnexoLocacao } = await import("@/lib/locacao.functions");
  await enviarComSelo(
    locacaoId,
    (revisao) => prepararEnvioAnexoLocacao({ data: { locacaoId, tipo, ext, revisao } }),
    arquivo,
    mime[ext],
    { tipo: "anexo", anexo: tipo, nome: arquivo.name.slice(0, 200), numero: numero.trim() || null },
  );
}

/** Abre bytes devolvidos pelo servidor numa aba já aberta no clique (URL local, nunca assinada). */
async function abrirBytes(buscar: () => Promise<string>) {
  const aba = window.open("", "_blank");
  if (aba) aba.opener = null;
  try {
    const url = await buscar();
    if (aba) aba.location.href = url;
    else window.location.href = url;
  } catch (e) {
    aba?.close();
    throw e;
  }
}

export async function abrirAnexoLocacao(anexoId: string): Promise<void> {
  await abrirBytes(() => linkArquivoLocacao("anexo", anexoId));
}

/**
 * Guarda um arquivo de minuta (t_f8f83f9f): servidor confere o papel e gera URL assinada → upload direto ao bucket
 * privado → registra a versão (v1, v2…). origem "gerada" = PDF do modelo ("Gerar e guardar"); "anexo" = feito por fora.
 * (O comentário vale para guardarMinuta, mais abaixo; o envio do arquivo é comum às duas formas de guardar.)
 */
/** Sobe a minuta com reserva (selo) e registra no servidor conforme `registro`. */
async function enviarArquivoMinuta(
  locacaoId: string,
  arquivo: Blob,
  nome: string,
  registro: RegistroEnvio,
) {
  const ext = extensaoMinuta(nome);
  if (!ext) throw new Error("Envie a minuta em PDF ou Word (.doc/.docx).");
  if (arquivo.size > TAMANHO_MAX_DOC) throw new Error("Arquivo maior que 16 MB.");
  const { prepararEnvioMinutaLocacao } = await import("@/lib/locacao.functions");
  return enviarComSelo(
    locacaoId,
    (revisao) => prepararEnvioMinutaLocacao({ data: { locacaoId, ext, revisao } }),
    arquivo,
    MIME_MINUTA[ext],
    registro,
  );
}

// Texto do contrato editável na tela (t_adc476cc; migration 20270211120000). Vale só para esta locação: nenhuma
// destas chamadas grava no modelo (locacao_modelos).
export type DadosTextoRpc = {
  conteudo: unknown;
  revisaoBase: number;
  modeloChave: string;
  modeloVersao: number;
  hash: string;
  dados: Record<string, string>;
};
export const lerTextoContrato = (id: string, texto: string | null = null) =>
  rpc<unknown>("locacao_texto_ler", { _id: id, _texto: texto });
export const salvarRascunhoTexto = (id: string, x: DadosTextoRpc, novosDados = false) =>
  rpcFicha<{ revisao: number; campos_travados_alterados: boolean }>(
    id,
    "locacao_texto_rascunho_salvar",
    {
      _id: id,
      _conteudo: x.conteudo,
      _revisao_base: x.revisaoBase,
      _modelo_chave: x.modeloChave,
      _modelo_versao: x.modeloVersao,
      _hash: x.hash,
      _dados: x.dados,
      _novos_dados: novosDados,
    },
  );
export const regerarTextoContrato = (id: string, x: DadosTextoRpc) =>
  rpcFicha<{ revisao: number }>(id, "locacao_texto_regerar", {
    _id: id,
    _conteudo: x.conteudo,
    _revisao_base: x.revisaoBase,
    _modelo_chave: x.modeloChave,
    _modelo_versao: x.modeloVersao,
    _hash: x.hash,
    _dados: x.dados,
  });
/** "Guardar como minuta" do texto editado: sobe o PDF e o banco registra a minuta com origem 'editada'. */
export async function guardarTextoComoMinuta(
  locacaoId: string,
  pdf: Blob,
  nome: string,
  x: {
    revisaoBase: number;
    hashAtual: string;
    dadosAtuais: Record<string, string>;
    confirmaTrava: boolean;
    conferiDados: boolean;
  },
): Promise<{ versao: number; revisao: number }> {
  const reg = await enviarArquivoMinuta(locacaoId, pdf, nome, {
    tipo: "texto_guardar",
    nome: nome.slice(0, 200),
    revisaoBase: x.revisaoBase,
    hashAtual: x.hashAtual,
    dadosAtuais: x.dadosAtuais,
    confirmaTrava: x.confirmaTrava,
    conferiDados: x.conferiDados,
  });
  return { versao: reg.versao ?? 0, revisao: reg.revisao ?? 0 };
}

export async function guardarMinuta(
  locacaoId: string,
  arquivo: Blob,
  nome: string,
  origem: "anexo" | "gerada",
  modelo?: { chave: string; versao: number },
): Promise<number> {
  const reg = await enviarArquivoMinuta(locacaoId, arquivo, nome, {
    tipo: "minuta",
    nome: nome.slice(0, 200),
    origem,
    modelo: modelo ?? null,
  });
  return reg.versao ?? 0;
}

/**
 * "Gerar e guardar" sem editor (t_adc476cc): mesma minuta 'gerada' de sempre, mas o banco guarda junto o texto que
 * gerou o PDF (e os dados usados), para o histórico de versões ter a v1 gerada REAL.
 */
export async function guardarMinutaGerada(
  locacaoId: string,
  pdf: Blob,
  nome: string,
  modelo: { chave: string; versao: number },
  texto: { conteudo: unknown; hash: string; dados: Record<string, string> },
): Promise<number> {
  const reg = await enviarArquivoMinuta(locacaoId, pdf, nome, {
    tipo: "texto_guardar_gerada",
    nome: nome.slice(0, 200),
    modelo,
    conteudo: texto.conteudo,
    hash: texto.hash,
    dados: texto.dados,
  });
  return reg.versao ?? 0;
}

export const registrarAndamento = (id: string, texto: string, aguardando: string | null) =>
  rpcFicha<{ id: string }>(id, "locacao_andamento_registrar", {
    _id: id,
    _texto: texto,
    _aguardando: aguardando,
  });
export const resolverAndamento = (
  andamentoId: string,
  texto: string | null = null,
  fichaId?: string,
) =>
  fichaId
    ? rpcFicha<boolean>(fichaId, "locacao_andamento_resolver", {
        _andamento: andamentoId,
        _texto: texto,
      })
    : rpc<boolean>("locacao_andamento_resolver", { _andamento: andamentoId, _texto: texto });

/**
 * Leitura por IA de um documento (t_127811ca). Nunca lança por falha da IA: devolve o selo.
 * F2: com `fichaId`, manda a intenção da aba e segue com a sucessora devolvida (preparar → IA → gravar).
 */
export async function lerDocumentoIa(documentoId: string, fichaId?: string) {
  const { lerDocumentoLocacao } = await import("@/lib/locacao-ia.functions");
  if (!fichaId) return lerDocumentoLocacao({ data: { documentoId } });
  return viaServidor(fichaId, (revisao) => lerDocumentoLocacao({ data: { documentoId, revisao } }));
}

/**
 * Bytes de um documento, anexo, versão da minuta ou final; o banco confere quem pode ver (inclusive arquivada).
 * F2: devolve uma URL LOCAL (blob:) feita dos bytes no navegador; nenhuma URL assinada reutilizável sai do servidor.
 */
export async function linkArquivoLocacao(
  tipo: "documento" | "anexo" | "minuta" | "final",
  id: string,
  paraBaixar = false,
): Promise<string> {
  return (await bytesArquivoLocacao(tipo, id, paraBaixar)).url;
}

/** Bytes → URL local (blob:) + nome sugerido pelo servidor (minuta/final). Revogada após 60 s. */
export async function bytesArquivoLocacao(
  tipo: "documento" | "anexo" | "minuta" | "final",
  id: string,
  paraBaixar = false,
): Promise<{ url: string; nome: string | null }> {
  let r: { base64: string; tipo: string; nome?: string };
  if (tipo === "final") {
    const { linkFinalLocacao } = await import("@/lib/locacao-finais.functions");
    r = await linkFinalLocacao({ data: { documentoId: id, baixar: paraBaixar } });
  } else {
    const { linkDocumentoLocacao, linkAnexoLocacao, linkMinutaLocacao } =
      await import("@/lib/locacao.functions");
    r =
      tipo === "documento"
        ? await linkDocumentoLocacao({ data: { documentoId: id } })
        : tipo === "anexo"
          ? await linkAnexoLocacao({ data: { anexoId: id } })
          : await linkMinutaLocacao({ data: { minutaId: id, baixar: paraBaixar } });
  }
  const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: r.tipo || undefined }));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { url, nome: r.nome ?? null };
}

/** Ficha de moradores (t_40cff7e4): só corretor da locação, gerência e gestora leem; só o corretor grava. */
export async function lerMoradores(id: string) {
  const { lerMoradoresRpc } = await import("@/lib/locacao-moradores");
  return lerMoradoresRpc(await rpc<unknown>("locacao_moradores_ler", { _id: id }));
}
/** t_b6bfb842: "O locatário vai morar no imóvel?" (Sim = true). O banco confere o acesso. */
export const definirLocatarioMora = (id: string, mora: boolean) =>
  rpcFicha<{ ok: boolean; mora: boolean }>(id, "locacao_locatario_mora_definir", {
    _id: id,
    _mora: mora,
  });
export const salvarMoradores = (id: string, pessoas: unknown[]) =>
  rpcFicha<{ ok: boolean; rgs: string[] }>(id, "locacao_moradores_salvar", {
    _id: id,
    _pessoas: pessoas,
  });

/** Pacote para a administradora: o servidor monta o PDF, o banco registra quem baixou; o navegador só salva o arquivo. */
export async function baixarPacote(locacaoId: string): Promise<void> {
  const { baixarPacoteAdministradora } = await import("@/lib/locacao.functions");
  const { nome, base64 } = await baixarPacoteAdministradora({ data: { locacaoId } });
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function abrirDocumento(documentoId: string): Promise<void> {
  // Abre a aba ainda no clique (senão o navegador bloqueia como pop-up) e só depois põe a URL local.
  await abrirBytes(() => linkArquivoLocacao("documento", documentoId));
}

// t_d4dc2208 · dados bancários do proprietário (item do checklist que vira formulário).
/** Dados salvos da locação (null = ainda não preenchidos). Quem não vê a ficha recebe erro, nunca dados. */
export const lerDadosBancarios = (id: string) =>
  rpc<Record<string, unknown> | null>("locacao_dados_bancarios_ver", { _loc: id });

export const salvarDadosBancarios = (id: string, dados: Record<string, string>) =>
  rpcFicha<{ ok: boolean }>(id, "locacao_dados_bancarios_salvar", { _loc: id, _dados: dados });
