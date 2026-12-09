/**
 * Textos ao corretor da aprovação automática da captação manual (SPEC t_29c5d321 §5, F2 / cartão t_e37cca2b).
 * Um só arquivo: tela e testes usam estas constantes. Decisão B de Denis (08/12/2026): só os casos a–d travam o
 * envio; os demais aprovam na hora com selo e o gestor revisa depois (pode desfazer). Por isso as frases que
 * diziam "o gestor confere antes de aprovar" viraram "aprovada com selo + revisão do gestor".
 * Só valem com a imobiliária no modo `valendo`; em `so_registrar` (padrão) a tela é a de hoje.
 */

export type ModoAuto = "desligado" | "so_registrar" | "valendo";

/** Resultado de exclusive_auto_avaliar como a tela recebe (sem hash, sem md5 de dados pessoais). */
export type AvaliacaoAuto = {
  bloqueios: string[];
  avisos: string[];
  motivos_gestor: string[];
  informativos?: string[];
  destino: "auto" | "selo" | "bloqueado";
  tem_leitura: boolean;
  data_base: string | null;
  data_fonte: "registro" | "corpo" | "corretor" | null;
  vence_em: string | null;
  /** Início da vigência lido do contrato (quando existe, o prazo conta dele). */
  data_inicio?: string | null;
};

/** Frase da data no cartão "Contrato já assinado" (valendo): diz de onde o prazo conta. */
export function textoDataLida(a: AvaliacaoAuto | null | undefined): string {
  if (!a?.data_base)
    return "A data de assinatura sai da leitura do contrato. Veja o passo de envio.";
  const base = `Data de assinatura lida do contrato: ${dataBr(a.data_base)}.`;
  return a.data_inicio
    ? `${base} A vigência começa em ${dataBr(a.data_inicio)}: o prazo e o alerta de vencimento contam a partir do início da vigência.`
    : `${base} O prazo e o alerta de vencimento contam a partir dela.`;
}

/** Resposta de exclusive_auto_tela. */
export type TelaAuto = {
  modo: ModoAuto;
  manual: boolean;
  data_travada: boolean;
  avaliacao: AvaliacaoAuto | null;
  /** Contrato assinado ATUAL (o mostrado); "A data está errada" devolve este id ao banco. */
  document_id?: string | null;
  /** Versão da leitura desse contrato (lido_em); fixada ao abrir "A data está errada". */
  leitura_em?: string | null;
};

/** AAAA-MM-DD -> DD/MM/AAAA (sem fuso: a data já é do calendário de São Paulo). */
export function dataBr(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

export const TEXTO_TUDO_CERTO = (data: string) =>
  `Tudo certo! Contrato assinado em ${data}. Toque em Enviar e a captação já fica aprovada.`;
export const TEXTO_APROVADA = "Captação aprovada! Seu Plano de Marketing começa hoje.";
export const TEXTO_SEM_DATA =
  "Não consegui ler a data de assinatura neste contrato. Digite a data que aparece no documento e toque em Continuar. Se preferir, toque em Enviar para o gestor.";
export const TEXTO_SEM_PRAZO =
  "Não achei o prazo e/ou a comissão no contrato. Veja se enviou todas as páginas e preencha o que falta. Se não tiver como, toque em Enviar para o gestor.";
export const TEXTO_VENCIDO = (data: string) =>
  `Este contrato já venceu em ${data}. Para uma exclusividade nova, anexe o contrato atual. Se acha que isso está errado, toque em Enviar para o gestor.`;
export const TEXTO_ILEGIVEL =
  "Não consegui ler este arquivo ou ele não parece ser o contrato de exclusividade. Tire outra foto com boa luz, com a página inteira, ou envie o PDF. Se não der, toque em Enviar para o gestor.";
/** Sem leitura do contrato atual (arquivo trocado ou leitura que falhou): mesma saída do (d). */
export const TEXTO_SEM_LEITURA =
  "Ainda não li este contrato. Anexe o arquivo de novo para eu ler. Se não der, toque em Enviar para o gestor.";
export const AVISO_PARTES = {
  e: "o nome ou CPF do proprietário no contrato é diferente do cadastro",
  f: "o endereço do contrato é diferente do cadastro",
  g: "não vi a assinatura do proprietário",
} as const;
export const TEXTO_AVISO = (parte: string) =>
  `Atenção: ${parte}. Você pode enviar; o gestor vai conferir.`;
export const TEXTO_DUPLICADO =
  "Já existe uma captação ativa deste imóvel com outro corretor. Pode enviar; o gestor vai decidir.";
/** G1–G7 (decisão B): aprova com selo; o gestor revisa depois. */
export const TEXTO_MOTIVO_GESTOR =
  "A captação é aprovada com um selo e o gestor vai conferir depois. Você não precisa fazer nada.";
export const BOTAO_DATA_ERRADA = "A data está errada";
/** Fatia 2 SPEC t_1877a57d §4 item 3: "A data está errada" nunca aprova (o banco deixa 'enviada'). */
export const CONFIRMA_DATA_ERRADA =
  "Vou mandar só esta captação para o gestor corrigir a data. Ela fica aguardando o gestor e não é aprovada antes disso. Pode ser?";
/** §4 item 3 (P1): leitura já contestada (G6). O Enviar principal fica desligado; só "Enviar para o gestor". */
export const TEXTO_DATA_CONTESTADA =
  "A data deste contrato foi marcada como errada. O gestor precisa corrigir antes. Toque em Enviar para o gestor.";
/** §4 item 1 (P2): confirmação SEMPRE antes do Enviar em `valendo` (window.confirm, como o caminho antigo). */
export const CONFIRMA_ENVIAR =
  "Você conferiu os dados lidos do contrato e a data de assinatura? Ao enviar, a captação é aprovada na hora e passa a contar no mês da assinatura.";
export const CONFIRMA_ENVIAR_SELO =
  "Você conferiu os dados lidos do contrato e a data de assinatura? Ao enviar, a captação é aprovada na hora com um selo e o gestor confere depois. Ela passa a contar no mês da assinatura.";
/** §4 item 2: frase fixa logo acima de "Enviar para o gestor" (o que acontece ANTES do toque). */
export const PREVIA_GESTOR_APROVA =
  "Ao tocar aqui, a captação será aprovada com selo e o gestor revisa depois.";
export const PREVIA_GESTOR_AGUARDA =
  "Ao tocar aqui, a captação vai ficar aguardando o gestor. Ela não é aprovada antes disso.";

/** P1: a leitura atual já foi contestada pelo corretor (motivo G6 = data_contestada no banco). */
export function leituraContestada(a: AvaliacaoAuto | null | undefined): boolean {
  return (a?.motivos_gestor ?? []).includes("G6");
}

/** Texto da confirmação do Enviar: com aviso (e–h) ou motivo de gestor (G1–G7) = selo; senão, o simples. */
export function textoConfirmaEnviar(a: AvaliacaoAuto | null | undefined): string {
  const aviso = (a?.avisos ?? []).some((k) => ["e", "f", "g", "h"].includes(k));
  return aviso || (a?.motivos_gestor ?? []).length > 0 ? CONFIRMA_ENVIAR_SELO : CONFIRMA_ENVIAR;
}
export const BOTAO_CONFIRMA_SIM = "Sim, enviar";
export const BOTAO_CONFIRMA_VOLTAR = "Voltar";
export const BOTAO_ENVIAR_GESTOR = "Enviar para o gestor";
export const BOTAO_CONTINUAR = "Continuar";
/** Depois de "Enviar para o gestor" com bloqueio (a–d): não aprova; aguarda o gestor. */
export const TEXTO_ENVIADO_GESTOR_AGUARDA = "Enviado! O gestor foi avisado.";
/** Não foi possível saber o modo/avaliação (falha de rede/servidor): nunca envia às cegas. */
export const TEXTO_ERRO_TELA_AUTO =
  "Não consegui conferir o contrato agora. Toque em Tentar de novo. Se continuar, avise o gestor.";
export const BOTAO_TENTAR_DE_NOVO = "Tentar de novo";
/** Modo `valendo` confirmado, mas a conferência falhou: pode tentar de novo ou mandar ao gestor (não aprova). */
export const TEXTO_ERRO_TELA_AUTO_VALENDO =
  "Não consegui conferir o contrato agora. Toque em Tentar de novo. Se não der, toque em Enviar para o gestor: ele confere e a captação não é aprovada antes disso.";
/** O contrato foi relido enquanto a confirmação de "A data está errada" estava aberta. */
export const TEXTO_CONTRATO_MUDOU =
  "O contrato foi lido de novo. Confira a data abaixo e, se ainda estiver errada, toque em A data está errada.";
/** Depois de "Enviar para o gestor" sem bloqueio (decisão B: aprova com selo, o gestor revisa e pode desfazer). */
export const TEXTO_ENVIADO_GESTOR =
  "Enviado! A captação foi aprovada com selo e o gestor foi avisado para revisar.";
/** Texto do cartão de envio no modo `valendo` (o de `so_registrar` continua TEXTO_MANUAL_ENVIO). */
export const TEXTO_MANUAL_ENVIO_VALENDO =
  "Contrato assinado anexado e lido. Ao enviar, a captação é aprovada na hora. Se algo precisar de conferência, ela recebe um selo e o gestor revisa depois.";

/** A tela nova só vale no cadastro manual com a imobiliária em `valendo`; fora disso, a tela de hoje. */
export function autoValendo(
  t: TelaAuto | "erro" | "erro_valendo" | null | undefined,
): t is TelaAuto {
  return typeof t === "object" && !!t && t.modo === "valendo" && t.manual === true;
}

export type MensagensAuto = {
  /** Mensagens de bloqueio (a–d), na ordem d, a, b, c. Com qualquer uma, o Enviar fica desligado. */
  bloqueios: { codigo: string; texto: string }[];
  /** Avisos (e/f/g/h) e a frase única dos motivos G1–G7. */
  avisos: { codigo: string; texto: string }[];
  /** Frase de "tudo certo" (só sem bloqueio, aviso ou motivo). */
  tudoCerto: string | null;
  /** O campo de data só aparece no caso (a) com leitura existente. */
  pedeData: boolean;
  podeEnviar: boolean;
  /** "A data está errada" só quando a data veio do contrato (registro/corpo). */
  mostraDataErrada: boolean;
};

/** Converte a avaliação do banco nas mensagens da tela (§5). Pura: testada sem React. */
export function mensagensAuto(a: AvaliacaoAuto | null | undefined): MensagensAuto {
  if (!a)
    return {
      bloqueios: [{ codigo: "sem_leitura", texto: TEXTO_SEM_LEITURA }],
      avisos: [],
      tudoCerto: null,
      pedeData: false,
      podeEnviar: false,
      mostraDataErrada: false,
    };
  const b = new Set(a.bloqueios ?? []);
  const bloqueios: MensagensAuto["bloqueios"] = [];
  if (!a.tem_leitura) bloqueios.push({ codigo: "sem_leitura", texto: TEXTO_SEM_LEITURA });
  else {
    if (b.has("d")) bloqueios.push({ codigo: "d", texto: TEXTO_ILEGIVEL });
    if (b.has("a")) bloqueios.push({ codigo: "a", texto: TEXTO_SEM_DATA });
  }
  if (b.has("b")) bloqueios.push({ codigo: "b", texto: TEXTO_SEM_PRAZO });
  if (b.has("c")) bloqueios.push({ codigo: "c", texto: TEXTO_VENCIDO(dataBr(a.vence_em)) });
  // P1 (Fatia 2, t_1877a57d): leitura já contestada (G6) não aprova com selo; o banco recusa o Enviar (Fatia 1).
  const contestada = leituraContestada(a);
  if (contestada) bloqueios.push({ codigo: "data_contestada", texto: TEXTO_DATA_CONTESTADA });
  const avisos: MensagensAuto["avisos"] = [];
  for (const k of ["e", "f", "g"] as const)
    if ((a.avisos ?? []).includes(k))
      avisos.push({ codigo: k, texto: TEXTO_AVISO(AVISO_PARTES[k]) });
  if ((a.avisos ?? []).includes("h")) avisos.push({ codigo: "h", texto: TEXTO_DUPLICADO });
  // Com a leitura contestada, a frase "aprovada com selo" seria falsa: vale só a frase da contestação.
  if ((a.motivos_gestor ?? []).length && !contestada)
    avisos.push({ codigo: "G", texto: TEXTO_MOTIVO_GESTOR });
  const semNada = bloqueios.length === 0 && avisos.length === 0;
  return {
    bloqueios,
    avisos,
    tudoCerto: semNada && a.data_base ? TEXTO_TUDO_CERTO(dataBr(a.data_base)) : null,
    pedeData: a.tem_leitura && b.has("a"),
    podeEnviar: bloqueios.length === 0,
    mostraDataErrada:
      !contestada && !!a.data_base && (a.data_fonte === "registro" || a.data_fonte === "corpo"),
  };
}
