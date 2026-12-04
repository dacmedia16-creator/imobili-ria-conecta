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
export const detalheLocacao = (id: string) => rpc<unknown>("locacao_detalhe", { _id: id });
/** "Consultar imóvel" (t_241e03a9): status + corretor por código/endereço, só da imobiliária atual. */
export const consultarImovelLocacao = (termo: string) =>
  rpc<unknown[]>("locacao_consultar_imovel", { _termo: termo });
/** Abre a locação já com o tipo do imóvel (t_8f09d406): condomínio, casa de rua ou comercial. */
export const criarLocacao = (imovelTipo: ImovelTipo | null = null) =>
  rpc<{ id: string }>("locacao_criar", { _imovel_tipo: imovelTipo });
export const definirImovelTipo = (id: string, tipo: ImovelTipo) =>
  rpc<{ ok: boolean; tipo: string }>("locacao_imovel_tipo_definir", { _id: id, _tipo: tipo });
/** Lançamento para comissão (Fernanda, papel vistoria; t_8f09d406 item 6). */
export const lerLancamento = (id: string) => rpc<unknown>("locacao_lancamento_ler", { _id: id });
export const salvarLancamento = (id: string, dados: Record<string, string | boolean | null>) =>
  rpc<{ ok: boolean; novo: boolean }>("locacao_lancamento_salvar", { _id: id, _dados: dados });
/** Dados de pagamento do parceiro (t_756c1c63): só Financeiro da locação e gestão; os demais recebem {pode:false}. */
export const lerPagamentoParceiro = (id: string) =>
  rpc<unknown>("locacao_parceiro_pag_ler", { _id: id });
export const salvarPagamentoParceiro = (
  id: string,
  dados: Record<string, string | boolean | null>,
) => rpc<{ ok: boolean; novo: boolean }>("locacao_parceiro_pag_salvar", { _id: id, _dados: dados });
export const parceirosPagar = () => rpc<unknown>("locacao_parceiros_pagar");
/** Pessoas ativas da imobiliária para o campo "corretor captador" (t_28e583e2). */
export const corretoresLocacao = () => rpc<unknown[]>("locacao_corretores");
export const salvarPreAnalise = (id: string, dados: Record<string, unknown>) =>
  rpc<unknown>("locacao_salvar_pre", { _id: id, _dados: dados });
export const enviarPreAnalise = (id: string) => rpc<unknown>("locacao_enviar_pre", { _id: id });
export const gestoraDecidir = (id: string, aprovar: boolean, motivo: string | null) =>
  rpc<unknown>("locacao_gestora_decidir", { _id: id, _aprovar: aprovar, _motivo: motivo });
export const enviarDocumentacao = (id: string) =>
  rpc<unknown>("locacao_enviar_documentacao", { _id: id });
export const salvarContrato = (id: string, dados: Record<string, string | null>) =>
  rpc<{ ok: boolean; campos: number; faltando: string[] }>("locacao_contrato_salvar", {
    _id: id,
    _dados: dados,
  });
export const removerDocumento = (docId: string) =>
  rpc<boolean>("locacao_documento_remover", { _doc: docId });
export const contratosAcao = (id: string, acao: string, dados: Record<string, unknown> = {}) =>
  rpc<unknown>("locacao_contratos_acao", { _id: id, _acao: acao, _dados: dados });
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
  rpc<{ ok: boolean; troca_id: string; etapa: string; devolvida: boolean }>(
    "locacao_trocar_garantia",
    {
      _id: id,
      _dados: dados,
      _pedido_id: pedidoId,
    },
  );
export const pedirTrocaGarantia = (id: string, dados: Record<string, unknown>) =>
  rpc<{ ok: boolean; id: string; avisados: number }>("locacao_troca_pedir", {
    _id: id,
    _dados: dados,
  });
export const cancelarPedidoTroca = (pedidoId: string) =>
  rpc<unknown>("locacao_troca_pedido_cancelar", { _pedido: pedidoId });
export const recusarPedidoTroca = (pedidoId: string, motivo: string) =>
  rpc<unknown>("locacao_troca_pedido_recusar", { _pedido: pedidoId, _motivo: motivo });
export const salvarMontagem = (id: string, dados: Record<string, string>) =>
  rpc<{ ok: boolean }>("locacao_montagem_salvar", { _id: id, _dados: dados });
export const corretorMinuta = (id: string, acao: string, texto: string | null = null) =>
  rpc<unknown>("locacao_corretor_minuta", { _id: id, _acao: acao, _texto: texto });
/** t_c3ea1b18: agenda/reagenda a vistoria. `quando` = "YYYY-MM-DDTHH:MM" no horário de Brasília. */
export const agendarVistoria = (
  id: string,
  quando: string,
  vistoriador: string,
  acompanha: boolean,
) =>
  rpc<{ ok: boolean; em: string }>("locacao_vistoria_agendar", {
    _id: id,
    _quando: quando,
    _vistoriador: vistoriador,
    _acompanha: acompanha,
  });
export const posAcao = (id: string, acao: string, dados: Record<string, unknown> = {}) =>
  rpc<{ ok: boolean; etapa: string; alerta?: boolean }>("locacao_pos_acao", {
    _id: id,
    _acao: acao,
    _dados: dados,
  });
export const enviarProtocolo = (id: string, servico: string, protocolo: string) =>
  rpc<unknown>("locacao_protocolo", { _id: id, _servico: servico, _protocolo: protocolo });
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
  const { path, token } = await prepararEnvioDocumentoLocacao({ data: { locacaoId, item, ext } });
  const { error } = await supabase.storage
    .from("locacao-documentos")
    .uploadToSignedUrl(path, token, arquivo, { contentType: arquivo.type || undefined });
  if (error) throw new Error(error.message);
  const reg = await rpc<{ id?: unknown }>("locacao_documento_registrar", {
    _id: locacaoId,
    _item: item,
    _path: path,
    _nome: arquivo.name.slice(0, 200),
  });
  return typeof reg?.id === "string" ? reg.id : "";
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
  const { path, token } = await prepararEnvioAnexoLocacao({ data: { locacaoId, tipo, ext } });
  const { error } = await supabase.storage
    .from("locacao-documentos")
    .uploadToSignedUrl(path, token, arquivo, { contentType: mime[ext] });
  if (error) throw new Error(error.message);
  await rpc("locacao_anexo_registrar", {
    _id: locacaoId,
    _tipo: tipo,
    _path: path,
    _nome: arquivo.name.slice(0, 200),
    _numero: numero.trim() || null,
  });
}

export async function abrirAnexoLocacao(anexoId: string): Promise<void> {
  const aba = window.open("", "_blank");
  if (aba) aba.opener = null;
  try {
    const { linkAnexoLocacao } = await import("@/lib/locacao.functions");
    const { url } = await linkAnexoLocacao({ data: { anexoId } });
    if (aba) aba.location.href = url;
    else window.location.href = url;
  } catch (e) {
    aba?.close();
    throw e;
  }
}

/**
 * Guarda um arquivo de minuta (t_f8f83f9f): servidor confere o papel e gera URL assinada → upload direto ao bucket
 * privado → registra a versão (v1, v2…). origem "gerada" = PDF do modelo ("Gerar e guardar"); "anexo" = feito por fora.
 * (O comentário vale para guardarMinuta, mais abaixo; o envio do arquivo é comum às duas formas de guardar.)
 */
/** Sobe o arquivo da minuta pelo link assinado do servidor; devolve o caminho no bucket (ainda sem registro). */
async function enviarArquivoMinuta(
  locacaoId: string,
  arquivo: Blob,
  nome: string,
): Promise<string> {
  const ext = extensaoMinuta(nome);
  if (!ext) throw new Error("Envie a minuta em PDF ou Word (.doc/.docx).");
  if (arquivo.size > TAMANHO_MAX_DOC) throw new Error("Arquivo maior que 16 MB.");
  const { prepararEnvioMinutaLocacao } = await import("@/lib/locacao.functions");
  const { path, token } = await prepararEnvioMinutaLocacao({ data: { locacaoId, ext } });
  const { error } = await supabase.storage
    .from("locacao-documentos")
    .uploadToSignedUrl(path, token, arquivo, { contentType: MIME_MINUTA[ext] });
  if (error) throw new Error(error.message);
  return path;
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
  rpc<{ revisao: number; campos_travados_alterados: boolean }>("locacao_texto_rascunho_salvar", {
    _id: id,
    _conteudo: x.conteudo,
    _revisao_base: x.revisaoBase,
    _modelo_chave: x.modeloChave,
    _modelo_versao: x.modeloVersao,
    _hash: x.hash,
    _dados: x.dados,
    _novos_dados: novosDados,
  });
export const regerarTextoContrato = (id: string, x: DadosTextoRpc) =>
  rpc<{ revisao: number }>("locacao_texto_regerar", {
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
  const path = await enviarArquivoMinuta(locacaoId, pdf, nome);
  const reg = await rpc<{ versao?: unknown; revisao?: unknown }>("locacao_texto_guardar", {
    _id: locacaoId,
    _revisao_base: x.revisaoBase,
    _path: path,
    _nome: nome.slice(0, 200),
    _hash_atual: x.hashAtual,
    _dados_atuais: x.dadosAtuais,
    _confirma_trava: x.confirmaTrava,
    _conferi_dados: x.conferiDados,
  });
  return {
    versao: typeof reg?.versao === "number" ? reg.versao : 0,
    revisao: typeof reg?.revisao === "number" ? reg.revisao : 0,
  };
}

export async function guardarMinuta(
  locacaoId: string,
  arquivo: Blob,
  nome: string,
  origem: "anexo" | "gerada",
  modelo?: { chave: string; versao: number },
): Promise<number> {
  const path = await enviarArquivoMinuta(locacaoId, arquivo, nome);
  const reg = await rpc<{ versao?: unknown }>("locacao_minuta_registrar", {
    _id: locacaoId,
    _path: path,
    _nome: nome.slice(0, 200),
    _origem: origem,
    ...(modelo ? { _modelo_chave: modelo.chave, _modelo_versao: modelo.versao } : {}),
  });
  return typeof reg?.versao === "number" ? reg.versao : 0;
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
  const path = await enviarArquivoMinuta(locacaoId, pdf, nome);
  const reg = await rpc<{ versao?: unknown }>("locacao_texto_guardar_gerada", {
    _id: locacaoId,
    _path: path,
    _nome: nome.slice(0, 200),
    _modelo_chave: modelo.chave,
    _modelo_versao: modelo.versao,
    _conteudo: texto.conteudo,
    _hash: texto.hash,
    _dados: texto.dados,
  });
  return typeof reg?.versao === "number" ? reg.versao : 0;
}

export const registrarAndamento = (id: string, texto: string, aguardando: string | null) =>
  rpc<{ id: string }>("locacao_andamento_registrar", {
    _id: id,
    _texto: texto,
    _aguardando: aguardando,
  });
export const resolverAndamento = (andamentoId: string, texto: string | null = null) =>
  rpc<boolean>("locacao_andamento_resolver", { _andamento: andamentoId, _texto: texto });

/** Leitura por IA de um documento (t_127811ca). Nunca lança por falha da IA: devolve o selo. */
export async function lerDocumentoIa(documentoId: string) {
  const { lerDocumentoLocacao } = await import("@/lib/locacao-ia.functions");
  return lerDocumentoLocacao({ data: { documentoId } });
}

/**
 * URL assinada curta (5 min) de um documento, anexo ou versão da minuta; o banco confere quem pode ver.
 * Na minuta, `paraBaixar` devolve o link já como anexo, com o nome do arquivo limpo pelo servidor.
 */
export async function linkArquivoLocacao(
  tipo: "documento" | "anexo" | "minuta" | "final",
  id: string,
  paraBaixar = false,
): Promise<string> {
  if (tipo === "final") {
    const { linkFinalLocacao } = await import("@/lib/locacao-finais.functions");
    return (await linkFinalLocacao({ data: { documentoId: id, baixar: paraBaixar } })).url;
  }
  const { linkDocumentoLocacao, linkAnexoLocacao, linkMinutaLocacao } =
    await import("@/lib/locacao.functions");
  const { url } =
    tipo === "documento"
      ? await linkDocumentoLocacao({ data: { documentoId: id } })
      : tipo === "anexo"
        ? await linkAnexoLocacao({ data: { anexoId: id } })
        : await linkMinutaLocacao({ data: { minutaId: id, baixar: paraBaixar } });
  return url;
}

/** Ficha de moradores (t_40cff7e4): só corretor da locação, gerência e gestora leem; só o corretor grava. */
export async function lerMoradores(id: string) {
  const { lerMoradoresRpc } = await import("@/lib/locacao-moradores");
  return lerMoradoresRpc(await rpc<unknown>("locacao_moradores_ler", { _id: id }));
}
export const salvarMoradores = (id: string, pessoas: unknown[]) =>
  rpc<{ ok: boolean; rgs: string[] }>("locacao_moradores_salvar", { _id: id, _pessoas: pessoas });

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
  // Abre a aba ainda no clique (senão o navegador bloqueia como pop-up) e só depois põe a URL assinada.
  const aba = window.open("", "_blank");
  if (aba) aba.opener = null;
  try {
    const url = await linkArquivoLocacao("documento", documentoId);
    if (aba) aba.location.href = url;
    else window.location.href = url;
  } catch (e) {
    aba?.close();
    throw e;
  }
}
