// Troca de garantia/modelo com o contrato já montado + pedido de troca do corretor (t_4110c949; spec aprovada por Denis
// em 04/12/2026, tópico 6238, parte (a)). Regras puras (sem banco). O banco (migration 20270210120000) repete toda
// checagem de papel, etapa e trava e é quem grava; a tela mostra a prévia que vem de locacao_trocar_garantia_previa.
import { listaComComprovante, temAnexoEquivalente } from "./locacao-comprovante-ec";
import type { EtapaLocacao, Garantia } from "@/lib/locacao";
import { GARANTIA_LABEL } from "@/lib/locacao";
import { CAMPOS_GARANTIA } from "@/lib/locacao-montagem";
import type { ChaveModelo, ChaveModeloBase } from "@/lib/locacao-modelos";

export type Seguradora = "porto" | "pottencial" | "tokio" | "almada";
export type CaucaoTipo = "dinheiro" | "imovel";
export type TipoLocacao = "residencial" | "comercial";
export type ParteLink = "locatario" | "proprietario" | "fiador";

/** Combinação que define o contrato: garantia + modelo dentro dela + tipo + administração. */
export type Combinacao = {
  garantia: Garantia;
  seguradora?: Seguradora | null;
  cauTipo?: CaucaoTipo | null;
  tipo: TipoLocacao;
  semAdministracao: boolean;
};

export const SEGURADORA_LABEL: Record<Seguradora, string> = {
  porto: "Porto",
  pottencial: "Pottencial",
  tokio: "Tokio Marine",
  almada: "Almada",
};
export const SEGURADORAS_TROCA = Object.keys(SEGURADORA_LABEL) as Seguradora[];
export const CAUCAO_LABEL: Record<CaucaoTipo, string> = { dinheiro: "dinheiro", imovel: "imóvel" };

/** Etapas em que o setor de contratos troca (assinatura só antes do envio registrado). Espelho de locacao_troca_exige. */
export const ETAPAS_TROCA: EtapaLocacao[] = ["conferencia", "minuta", "assinatura"];
/** Etapas em que o corretor pede a troca (inclui Documentação). Espelho de locacao_troca_pedir. */
export const ETAPAS_PEDIDO: EtapaLocacao[] = [
  "documentacao",
  "conferencia",
  "minuta",
  "assinatura",
];

export const MOTIVO_MIN = 5;
export const MOTIVO_MAX = 500;

export const MSG_ENVIO_REGISTRADO =
  "Envio para assinatura já registrado. Cancele o envelope (manual, DocuSign) e peça ao Denis para reabrir.";
export const MSG_SO_CONTRATOS =
  'Só o setor de contratos troca a garantia. O corretor pede pelo botão "Pedir troca de garantia/modelo".';
export const MSG_NADA_MUDOU = "Nada mudou: escolha uma garantia, tipo ou modelo diferente.";
export const MSG_SEM_MODELO =
  "Sem modelo no sistema para esta garantia: anexe a minuta feita por fora.";
export const MSG_TIPO_ADAPTADO =
  "Texto residencial adaptado: o mesmo modelo serve aos dois tipos (troca o bloco de destinação). Faça a conferência jurídica.";

type Situacao = {
  etapa: EtapaLocacao;
  situacao: "ativa" | "encerrada" | string;
  /** assinatura.enviado_em */
  envioRegistrado: boolean;
};
export type Resultado = { ok: true } | { ok: false; motivo: string };

/** R1: só setor de contratos/admin, nas etapas permitidas, locação ativa e sem envio para assinatura registrado. */
export function podeTrocar(
  s: Situacao,
  quem: { papeis: readonly string[]; admin: boolean },
): Resultado {
  if (s.situacao !== "ativa") return { ok: false, motivo: "Locação encerrada." };
  if (!quem.admin && !quem.papeis.includes("contratos"))
    return { ok: false, motivo: MSG_SO_CONTRATOS };
  if (!ETAPAS_TROCA.includes(s.etapa))
    return {
      ok: false,
      motivo: "Troca de garantia só nas etapas Conferência, Minuta e Assinatura (antes do envio).",
    };
  if (s.etapa === "assinatura" && s.envioRegistrado)
    return { ok: false, motivo: MSG_ENVIO_REGISTRADO };
  return { ok: true };
}

/** Item 6 (Denis): o corretor da locação não troca, pede. Gestora/vistoria/contratos não veem o botão. */
export function podePedirTroca(s: Situacao, quem: { souCorretorDaLocacao: boolean }): Resultado {
  if (s.situacao !== "ativa") return { ok: false, motivo: "Locação encerrada." };
  if (!quem.souCorretorDaLocacao)
    return { ok: false, motivo: "Só o corretor da locação pede troca de garantia." };
  if (!ETAPAS_PEDIDO.includes(s.etapa))
    return {
      ok: false,
      motivo:
        "Pedido de troca só nas etapas Documentação, Conferência, Minuta e Assinatura (antes do envio).",
    };
  if (s.etapa === "assinatura" && s.envioRegistrado)
    return { ok: false, motivo: MSG_ENVIO_REGISTRADO };
  return { ok: true };
}

export function motivoValido(motivo: string): boolean {
  const t = motivo.trim();
  return t.length >= MOTIVO_MIN && t.length <= MOTIVO_MAX;
}

/** Modelo (sem _intermediacao) da combinação. Espelho de chaveModeloLocacao / locacao_troca_modelo. */
export function modeloDaCombinacao(c: Combinacao): ChaveModeloBase | null {
  if (c.garantia === "fiador") return "fiador";
  if (c.garantia === "loft") return "loft";
  if (c.garantia === "outras") return c.cauTipo === "imovel" ? "caucao_imovel" : null;
  if (c.garantia === "caucao") {
    if (c.cauTipo === "dinheiro") return "caucao_dinheiro";
    if (c.cauTipo === "imovel") return "caucao_imovel";
    return null;
  }
  if (c.garantia === "seguro_fianca" && c.seguradora && c.seguradora in SEGURADORA_LABEL)
    return `seguro_${c.seguradora}` as ChaveModeloBase;
  return null;
}

/** Chave completa do modelo (com _intermediacao quando sem administração). */
export function chaveModeloDaCombinacao(c: Combinacao): ChaveModelo | null {
  const base = modeloDaCombinacao(c);
  if (!base) return null;
  return c.semAdministracao ? (`${base}_intermediacao` as ChaveModelo) : base;
}

/** "Seguro-fiança (Porto)", "Caução (imóvel)", "Fiador". Espelho de locacao_troca_rotulo. */
export function rotuloCombinacao(
  c: Pick<Combinacao, "garantia" | "seguradora" | "cauTipo">,
): string {
  const g = GARANTIA_LABEL[c.garantia] ?? c.garantia;
  if (c.garantia === "seguro_fianca" && c.seguradora)
    return `${g} (${SEGURADORA_LABEL[c.seguradora]})`;
  if ((c.garantia === "caucao" || c.garantia === "outras") && c.cauTipo)
    return `${g} (${CAUCAO_LABEL[c.cauTipo]})`;
  return g;
}

const norm = (c: Combinacao) => ({
  garantia: c.garantia,
  seguradora: c.garantia === "seguro_fianca" ? (c.seguradora ?? null) : null,
  cauTipo: c.garantia === "caucao" || c.garantia === "outras" ? (c.cauTipo ?? null) : null,
  tipo: c.tipo,
  semAdministracao: c.semAdministracao,
});

/** R2: mesma garantia + modelo + tipo + administração = nada mudou. */
export function trocaSemMudanca(de: Combinacao, para: Combinacao): boolean {
  const a = norm(de);
  const b = norm(para);
  return (
    a.garantia === b.garantia &&
    a.seguradora === b.seguradora &&
    a.cauTipo === b.cauTipo &&
    a.tipo === b.tipo &&
    a.semAdministracao === b.semAdministracao
  );
}

/** Pedido do corretor: recusa garantia igual à atual (seguradora/caução opcionais; vazio = "a que estiver"). */
export function pedidoSemMudanca(
  atual: Combinacao,
  pedido: { garantia: Garantia; seguradora?: Seguradora | null; cauTipo?: CaucaoTipo | null },
): boolean {
  if (pedido.garantia !== atual.garantia) return false;
  if (pedido.seguradora && pedido.seguradora !== (atual.seguradora ?? null)) return false;
  if (pedido.cauTipo && pedido.cauTipo !== (atual.cauTipo ?? null)) return false;
  return true;
}

/** R5: sem administração = taxa 0; voltando para "com" sem taxa informada, 10% (igual a locacao_salvar_pre). */
export function taxaDepois(
  de: { semAdministracao: boolean; taxaAdm: number },
  paraSem: boolean,
): number {
  if (paraSem) return 0;
  return de.semAdministracao ? 10 : de.taxaAdm;
}

// --------------------------------------------------------------------------------------------------------------
// Campos da Montagem (T4): os d_* da garantia antiga saem de `campos` e ficam na cópia do histórico.

/** Campos d_* de uma combinação (caução sem tipo: os dois grupos). Espelho de locacao_troca_campos_grupo. */
export function camposDaGarantia(
  c: Pick<Combinacao, "garantia" | "seguradora" | "cauTipo">,
): string[] {
  const g = c.garantia;
  let k: string[] = [];
  if (g === "fiador") k = CAMPOS_GARANTIA.fiador;
  else if (g === "seguro_fianca") k = CAMPOS_GARANTIA.seguro;
  else if (g === "loft") k = CAMPOS_GARANTIA.loft;
  else if (g === "caucao" || g === "outras") {
    const m = modeloDaCombinacao({ ...c, tipo: "residencial", semAdministracao: false });
    k = [
      ...(m !== "caucao_imovel" ? CAMPOS_GARANTIA.caucao_dinheiro : []),
      ...(m !== "caucao_dinheiro" ? CAMPOS_GARANTIA.caucao_imovel : []),
    ];
  }
  return [...new Set(k.map((x) => `d_${x}`))].sort();
}

/** Separa os campos da Montagem: o que fica (comuns + garantia nova) e o que é arquivado (garantia antiga). */
export function camposAposTroca(
  campos: Record<string, string>,
  de: Combinacao,
  para: Combinacao,
  /** Campos arquivados na última saída da garantia nova (voltar à garantia original reativa). */
  arquivadosDaGarantiaNova: Record<string, string> = {},
): { campos: Record<string, string>; arquivados: Record<string, string> } {
  const sai = new Set(camposDaGarantia(de));
  const nova = new Set(camposDaGarantia(para));
  // Mudou o modelo dentro da mesma garantia (Porto → Pottencial, caução dinheiro → imóvel): todos os campos do
  // modelo antigo saem (nº da apólice, dados do caucionante…). Espelho de locacao_troca_plano.
  const mudouModelo = modeloDaCombinacao(de) !== modeloDaCombinacao(para);
  const arquivados: Record<string, string> = {};
  const fica: Record<string, string> = {};
  for (const [k, v] of Object.entries(campos)) {
    if (sai.has(k) && (!nova.has(k) || mudouModelo)) arquivados[k] = v;
    else fica[k] = v;
  }
  for (const [k, v] of Object.entries(arquivadosDaGarantiaNova)) {
    if (nova.has(k) && !(k in fica)) fica[k] = v;
  }
  if (para.garantia === "seguro_fianca" && para.seguradora) fica.d_seg_seguradora = para.seguradora;
  if ((para.garantia === "caucao" || para.garantia === "outras") && para.cauTipo)
    fica.d_cau_tipo = para.cauTipo;
  return { campos: fica, arquivados };
}

// --------------------------------------------------------------------------------------------------------------
// Documentos e impacto (T2, T5, T6, T8).

/** Lista da Documentação de uma garantia: locatário + garantia (seguro-fiança não pede) + proprietário. */
export function checklistDaGarantia(
  documentos: Record<string, string[]>,
  garantia: Garantia,
  pessoas: { locatario?: "pf" | "pj"; proprietario?: "pf" | "pj"; fiador?: "pf" | "pj" } = {},
): string[] {
  const grupo = (g: string, pj: boolean) =>
    listaComComprovante(
      pj ? `${g}_pj` : g,
      pj && documentos[`${g}_pj`]?.length ? documentos[`${g}_pj`] : pj ? [] : (documentos[g] ?? []),
    );
  const loc = grupo("locatario", pessoas.locatario === "pj");
  const gar =
    garantia === "seguro_fianca"
      ? []
      : grupo(garantia, garantia === "fiador" && pessoas.fiador === "pj");
  const prop = grupo("proprietario", pessoas.proprietario === "pj");
  return [...new Set([...loc, ...gar, ...prop])];
}

const opcional = (item: string) => /\(opcional\)\s*$/i.test(item);

export type Impacto = {
  de: Combinacao;
  para: Combinacao;
  rotuloDe: string;
  rotuloPara: string;
  modeloPara: ChaveModelo | null;
  /** Itens obrigatórios da lista nova sem arquivo (contam os arquivados que voltam a valer). */
  faltam: string[];
  /** Itens já entregues que saem da lista (ficam em "Garantia anterior (arquivado)"). */
  docsArquivar: string[];
  /** Itens arquivados antes que voltam a valer. */
  docsReativar: string[];
  anexosArquivar: string[];
  anexosReativar: string[];
  linksInvalidar: ParteLink[];
  linksOferecer: ParteLink[];
  apolicePendente: boolean;
  minutasHistorico: number[];
  camposArquivar: string[];
  etapaDepois: EtapaLocacao;
  devolvida: boolean;
  /** Estava em Assinatura (sem envio) e volta para Minuta. */
  voltaParaMinuta: boolean;
  taxaAdm: number;
  avisos: string[];
  quemAvisado: string;
};

export type EntradaImpacto = {
  de: Combinacao & { taxaAdm: number };
  para: Combinacao;
  etapa: EtapaLocacao;
  documentos: Record<string, string[]>;
  pessoas?: { locatario?: "pf" | "pj"; proprietario?: "pf" | "pj"; fiador?: "pf" | "pj" };
  /** Arquivos enviados (item + se está arquivado de troca anterior). */
  entregues: { item: string; arquivado: boolean }[];
  /** modelo: modelo em que o anexo valia (arquivado: o da troca que o arquivou; ativo: omitir = modelo atual). */
  anexos: {
    tipo: "apolice" | "loft_termos" | string;
    arquivado: boolean;
    modelo?: string | null;
  }[];
  linksAtivos: ParteLink[];
  minutas: number[];
  campos: Record<string, string>;
};

/**
 * Anexo vale depois da troca? Apólice: seguro-fiança E o mesmo modelo (seguradora) em que foi anexada — Porto →
 * Pottencial arquiva a apólice Porto e a entrega das chaves volta a pedir apólice. Termos da Loft: garantia Loft.
 * Espelho de locacao_troca_anexo_vale.
 */
export function anexoVale(
  tipo: string,
  modeloDoAnexo: string | null | undefined,
  para: Pick<Combinacao, "garantia" | "seguradora" | "cauTipo">,
): boolean {
  if (tipo === "apolice")
    return (
      para.garantia === "seguro_fianca" &&
      (modeloDoAnexo ?? null) ===
        modeloDaCombinacao({ ...para, tipo: "residencial", semAdministracao: false })
    );
  return tipo === "loft_termos" && para.garantia === "loft";
}

/** Resumo do que a troca faz, antes de gravar (maquete §A2). Espelho de locacao_troca_plano + locacao_trocar_garantia. */
export function impactoDaTroca(e: EntradaImpacto): Impacto {
  const ckA = checklistDaGarantia(e.documentos, e.de.garantia, e.pessoas);
  const ckN = checklistDaGarantia(e.documentos, e.para.garantia, e.pessoas);
  const temArquivo = new Set(e.entregues.map((x) => x.item));
  const faltam = ckN.filter((i) => !opcional(i) && !temAnexoEquivalente(i, temArquivo));
  const docsArquivar = [
    ...new Set(
      e.entregues
        .filter((x) => !x.arquivado && ckA.includes(x.item) && !ckN.includes(x.item))
        .map((x) => x.item),
    ),
  ];
  const docsReativar = [
    ...new Set(e.entregues.filter((x) => x.arquivado && ckN.includes(x.item)).map((x) => x.item)),
  ];
  const modeloDe = modeloDaCombinacao(e.de);
  const vale = (a: EntradaImpacto["anexos"][number]) =>
    anexoVale(a.tipo, a.arquivado ? (a.modelo ?? null) : (a.modelo ?? modeloDe), e.para);
  const anexosArquivar = e.anexos.filter((a) => !a.arquivado && !vale(a)).map((a) => a.tipo);
  const anexosReativar = e.anexos.filter((a) => a.arquivado && vale(a)).map((a) => a.tipo);
  const apoliceValendo = e.anexos.some((a) => a.tipo === "apolice" && vale(a));
  const devolvida = faltam.length > 0;
  const etapaDepois: EtapaLocacao = devolvida
    ? "documentacao"
    : e.etapa === "assinatura"
      ? "minuta"
      : e.etapa;
  const { arquivados } = camposAposTroca(e.campos, e.de, e.para);
  const modeloPara = chaveModeloDaCombinacao(e.para);
  const avisos: string[] = [];
  if (e.de.tipo !== e.para.tipo) avisos.push(MSG_TIPO_ADAPTADO);
  if (!modeloPara) avisos.push(MSG_SEM_MODELO);
  const apolicePendente = e.para.garantia === "seguro_fianca" && !apoliceValendo;
  return {
    de: e.de,
    para: e.para,
    rotuloDe: rotuloCombinacao(e.de),
    rotuloPara: rotuloCombinacao(e.para),
    modeloPara,
    faltam,
    docsArquivar,
    docsReativar,
    anexosArquivar,
    anexosReativar,
    linksInvalidar:
      e.para.garantia !== "fiador" && e.linksAtivos.includes("fiador") ? ["fiador"] : [],
    linksOferecer: e.para.garantia === "fiador" && e.de.garantia !== "fiador" ? ["fiador"] : [],
    apolicePendente,
    minutasHistorico: [...e.minutas].sort((a, b) => a - b),
    camposArquivar: Object.keys(arquivados).sort(),
    etapaDepois,
    devolvida,
    voltaParaMinuta: !devolvida && e.etapa === "assinatura",
    taxaAdm: taxaDepois(e.de, e.para.semAdministracao),
    avisos,
    quemAvisado: devolvida
      ? 'O corretor recebe o aviso de "documentação devolvida" (WhatsApp, se ligado).'
      : "Ninguém por WhatsApp: fica o registro no histórico para o corretor ver.",
  };
}

/** Motivo automático da devolução (vai no aviso "devolvida" ao corretor). Espelho do texto do banco. */
export function motivoDevolucaoTroca(
  i: Pick<Impacto, "rotuloDe" | "rotuloPara" | "faltam">,
): string {
  return `Garantia trocada de ${i.rotuloDe} para ${i.rotuloPara}; faltam: ${i.faltam.join("; ")}`.slice(
    0,
    500,
  );
}

/** Linhas do resumo de impacto, na ordem da maquete. */
export function linhasImpacto(i: Impacto): string[] {
  const l: string[] = [];
  l.push(
    `Modelo novo: ${i.para.tipo === "comercial" ? "Comercial" : "Residencial"} — ${i.rotuloPara}` +
      `${i.para.semAdministracao ? " (só intermediação)" : ""}. Antes: ${i.rotuloDe}.`,
  );
  const arq = [
    ...(i.docsArquivar.length
      ? [`${i.docsArquivar.length} documento(s): ${i.docsArquivar.join("; ")}`]
      : []),
    ...(i.anexosArquivar.length
      ? [i.anexosArquivar.map((t) => (t === "apolice" ? "apólice" : "termos da Loft")).join(", ")]
      : []),
    ...(i.camposArquivar.length
      ? [`${i.camposArquivar.length} campo(s) da garantia anterior`]
      : []),
  ];
  l.push(arq.length ? `Arquivados (não apagados): ${arq.join(" · ")}.` : "Nada a arquivar.");
  if (i.docsReativar.length || i.anexosReativar.length)
    l.push(
      `Voltam a valer (estavam arquivados): ${[...i.docsReativar, ...i.anexosReativar.map((t) => (t === "apolice" ? "apólice" : "termos da Loft"))].join("; ")}.`,
    );
  l.push(
    i.faltam.length ? `Passam a faltar: ${i.faltam.join("; ")}.` : "Nenhum documento novo a pedir.",
  );
  if (i.linksInvalidar.length)
    l.push(`Links do cliente invalidados (não apagados): ${i.linksInvalidar.join(", ")}.`);
  if (i.linksOferecer.length)
    l.push("O link do fiador será oferecido ao corretor (não é enviado sozinho).");
  if (i.apolicePendente) l.push("Apólice pendente: anexe a apólice do seguro-fiança.");
  if (i.minutasHistorico.length) {
    const prox = Math.max(...i.minutasHistorico) + 1;
    l.push(
      `Minuta(s) v${i.minutasHistorico.join(", v")} ficam no histórico como "gerada com a garantia anterior" e deixam de valer: gere e envie a v${prox}.`,
    );
  }
  l.push(
    i.devolvida
      ? "Etapa: a locação volta para Documentação (devolvida ao corretor) porque faltam documentos."
      : i.voltaParaMinuta
        ? "Etapa: volta para Minuta (gerar e enviar a versão nova antes da assinatura)."
        : "Etapa: continua a atual.",
  );
  l.push(i.quemAvisado);
  for (const a of i.avisos) l.push(a);
  l.push("Mantidos: partes, imóvel, prazo, aluguel e moradores.");
  return l;
}

// --------------------------------------------------------------------------------------------------------------
// Leitura fechada do JSON das RPCs.
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const sn = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strs = (v: unknown) => arr(v).filter((x): x is string => typeof x === "string");
const GARANTIAS = new Set(Object.keys(GARANTIA_LABEL));

function lerCombinacao(raw: unknown): Combinacao & { taxaAdm: number } {
  const o = obj(raw);
  const g = s(o.garantia);
  const seg = s(o.seguradora);
  const cau = s(o.cau_tipo);
  return {
    garantia: (GARANTIAS.has(g) ? g : "fiador") as Garantia,
    seguradora: seg in SEGURADORA_LABEL ? (seg as Seguradora) : null,
    cauTipo: cau === "dinheiro" || cau === "imovel" ? cau : null,
    tipo: s(o.tipo) === "comercial" ? "comercial" : "residencial",
    semAdministracao: o.sem_administracao === true,
    taxaAdm: typeof o.taxa_adm === "number" ? o.taxa_adm : Number(o.taxa_adm) || 0,
  };
}

/** Prévia do banco (locacao_trocar_garantia_previa) → mesmo formato do impacto puro. */
export function lerPrevia(raw: unknown): Impacto {
  const o = obj(raw);
  const de = lerCombinacao(o.de);
  const para = lerCombinacao(o.para);
  const ckA = strs(o.checklist_atual);
  const ckN = strs(o.checklist_novo);
  const entregues = arr(o.entregues).map((x) => ({
    item: s(obj(x).item),
    arquivado: obj(x).arquivado === true,
  }));
  // vale_depois vem do banco (locacao_troca_anexo_vale, que conhece o modelo de cada apólice arquivada).
  const anexos = arr(o.anexos).map((x) => ({
    tipo: s(obj(x).tipo),
    arquivado: obj(x).arquivado === true,
    vale: obj(x).vale_depois === true,
  }));
  const links = strs(o.links_ativos) as ParteLink[];
  const faltam = strs(o.faltam);
  const devolvida = o.devolvida === true;
  const etapaDepois = (s(o.etapa_depois) || s(o.etapa)) as EtapaLocacao;
  const modeloPara = chaveModeloDaCombinacao(para);
  const avisos: string[] = [];
  if (de.tipo !== para.tipo) avisos.push(MSG_TIPO_ADAPTADO);
  if (!modeloPara) avisos.push(MSG_SEM_MODELO);
  const apoliceValendo = anexos.some((a) => a.tipo === "apolice" && a.vale);
  return {
    de,
    para,
    rotuloDe: s(obj(o.de).rotulo) || rotuloCombinacao(de),
    rotuloPara: s(obj(o.para).rotulo) || rotuloCombinacao(para),
    modeloPara,
    faltam,
    docsArquivar: [
      ...new Set(
        entregues
          .filter((x) => !x.arquivado && ckA.includes(x.item) && !ckN.includes(x.item))
          .map((x) => x.item),
      ),
    ],
    docsReativar: [
      ...new Set(entregues.filter((x) => x.arquivado && ckN.includes(x.item)).map((x) => x.item)),
    ],
    anexosArquivar: anexos.filter((a) => !a.arquivado && !a.vale).map((a) => a.tipo),
    anexosReativar: anexos.filter((a) => a.arquivado && a.vale).map((a) => a.tipo),
    linksInvalidar: para.garantia !== "fiador" && links.includes("fiador") ? ["fiador"] : [],
    linksOferecer: para.garantia === "fiador" && de.garantia !== "fiador" ? ["fiador"] : [],
    apolicePendente: para.garantia === "seguro_fianca" && !apoliceValendo,
    minutasHistorico: arr(o.minutas)
      .filter((x): x is number => typeof x === "number")
      .sort((a, b) => a - b),
    camposArquivar: strs(o.campos_arquivar),
    etapaDepois,
    devolvida,
    voltaParaMinuta: !devolvida && s(o.etapa) === "assinatura",
    taxaAdm: para.taxaAdm,
    avisos,
    quemAvisado: devolvida
      ? 'O corretor recebe o aviso de "documentação devolvida" (WhatsApp, se ligado).'
      : "Ninguém por WhatsApp: fica o registro no histórico para o corretor ver.",
  };
}

export type PedidoAberto = {
  id: string;
  paraGarantia: Garantia;
  paraSeguradora: Seguradora | null;
  paraCauTipo: CaucaoTipo | null;
  motivo: string;
  rotulo: string;
  pedidoEm: string;
  pedidoPorNome: string | null;
  meu: boolean;
};
export type TrocaHistorico = {
  id: string;
  deRotulo: string;
  paraRotulo: string;
  deTipo: string;
  paraTipo: string;
  motivo: string;
  feitoEm: string;
  feitoPorNome: string | null;
  minutasHistorico: number[];
};
export type Arquivado = {
  id: string;
  nome: string;
  detalhe: string;
  enviadoEm: string;
  tipo: "doc" | "anexo";
};
export type EstadoTrocas = {
  atual: Combinacao & { taxaAdm: number; imovelTipo: string | null };
  trocas: TrocaHistorico[];
  pedidoAberto: PedidoAberto | null;
  arquivados: Arquivado[];
  /** versão → garantia da geração (etiqueta "gerada com a garantia anterior"). */
  garantiaDaMinuta: Record<number, string | null>;
  versaoMinima: number | null;
};

export function lerTrocas(raw: unknown): EstadoTrocas {
  const o = obj(raw);
  const at = obj(o.atual);
  const p = o.pedido_aberto ? obj(o.pedido_aberto) : null;
  const pm = obj(p?.para_modelo);
  const pg = s(p?.para_garantia);
  const garantiaDaMinuta: Record<number, string | null> = {};
  for (const m of arr(o.minutas)) {
    const x = obj(m);
    if (typeof x.versao === "number") garantiaDaMinuta[x.versao] = sn(x.garantia_na_geracao);
  }
  return {
    atual: { ...lerCombinacao(at), imovelTipo: sn(at.imovel_tipo) },
    trocas: arr(o.trocas).map((t) => {
      const x = obj(t);
      return {
        id: s(x.id),
        deRotulo: s(x.de_rotulo),
        paraRotulo: s(x.para_rotulo),
        deTipo: s(x.de_tipo),
        paraTipo: s(x.para_tipo),
        motivo: s(x.motivo),
        feitoEm: s(x.feito_em),
        feitoPorNome: sn(x.feito_por_nome),
        minutasHistorico: arr(x.minutas_historico).filter(
          (v): v is number => typeof v === "number",
        ),
      };
    }),
    pedidoAberto:
      p && s(p.id) && GARANTIAS.has(pg)
        ? {
            id: s(p.id),
            paraGarantia: pg as Garantia,
            paraSeguradora:
              s(pm.seguradora) in SEGURADORA_LABEL ? (s(pm.seguradora) as Seguradora) : null,
            paraCauTipo:
              s(pm.cau_tipo) === "dinheiro" || s(pm.cau_tipo) === "imovel"
                ? (s(pm.cau_tipo) as CaucaoTipo)
                : null,
            motivo: s(p.motivo),
            rotulo: s(p.rotulo),
            pedidoEm: s(p.pedido_em),
            pedidoPorNome: sn(p.pedido_por_nome),
            meu: p.meu === true,
          }
        : null,
    arquivados: [
      ...arr(o.docs_arquivados).map((d) => {
        const x = obj(d);
        return {
          id: s(x.id),
          nome: s(x.nome_arquivo),
          detalhe: s(x.item),
          enviadoEm: s(x.enviado_em),
          tipo: "doc" as const,
        };
      }),
      ...arr(o.anexos_arquivados).map((d) => {
        const x = obj(d);
        return {
          id: s(x.id),
          nome: s(x.nome_arquivo),
          detalhe:
            s(x.tipo) === "apolice"
              ? `Apólice${x.numero ? ` nº ${s(x.numero)}` : ""}`
              : "Termos da Loft",
          enviadoEm: s(x.enviado_em),
          tipo: "anexo" as const,
        };
      }),
    ],
    garantiaDaMinuta,
    versaoMinima: typeof o.versao_minima === "number" ? o.versao_minima : null,
  };
}

/**
 * Etiqueta da versão da minuta gerada antes de uma troca (T7/§3.2). Fonte principal: `combinacaoAnterior`, a
 * combinação gravada na troca que pôs a versão no histórico (cobre troca só de seguradora, de tipo de caução, de tipo
 * ou de administração). Reserva: garantia da geração diferente da atual.
 */
export function etiquetaMinutaAnterior(
  v: { combinacaoAnterior?: string | null; garantiaNaGeracao?: string | null },
  garantiaAtual: Garantia,
): string | null {
  if (v.combinacaoAnterior) return `gerada com a garantia anterior (${v.combinacaoAnterior})`;
  const g0 = v.garantiaNaGeracao;
  if (!g0 || g0 === garantiaAtual) return null;
  return `gerada com a garantia anterior (${GARANTIA_LABEL[g0 as Garantia] ?? g0})`;
}

/** Dados enviados à RPC de troca (só o que mudou de forma relevante + motivo/confirmação). */
export function dadosTroca(
  para: Combinacao & { imovelTipo?: string | null },
  motivo: string,
  entendi: boolean,
): Record<string, unknown> {
  return {
    garantia: para.garantia,
    ...(para.garantia === "seguro_fianca" && para.seguradora
      ? { seguradora: para.seguradora }
      : {}),
    ...((para.garantia === "caucao" || para.garantia === "outras") && para.cauTipo
      ? { cau_tipo: para.cauTipo }
      : {}),
    tipo: para.tipo,
    ...(para.imovelTipo ? { imovel_tipo: para.imovelTipo } : {}),
    sem_administracao: para.semAdministracao,
    ...(motivo ? { motivo: motivo.trim() } : {}),
    ...(entendi ? { entendi: true } : {}),
  };
}
