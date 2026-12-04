// Locação — texto do contrato editável na tela (t_adc476cc; spec piloto-locacao §4, parte b).
// Regras puras (sem banco). O texto salvo é um documento estruturado por LISTA BRANCA (nunca HTML):
//   { v: 1, paragrafos: [{ tipo: "p" | "titulo", al?: "esquerda" | "justificado" | "centro", trava?: true,
//                          trechos: [{ t: "texto", n?: true /* negrito */ }] }] }
// Quebra de linha dentro do parágrafo = "\n" no texto do trecho. O banco (migration 20270211120000,
// public.locacao_texto_validar) repete a validação; os testes conferem os mesmos limites.
// Vale SÓ para o contrato daquela locação: nada aqui grava no modelo (locacao_modelos).
import { BLOCOS_MODELO, type ModeloContrato } from "./locacao-modelos";
import { CAMPOS, dadosContrato, type LocacaoBase, type Montagem } from "./locacao-montagem";

export type Alinhamento = "esquerda" | "justificado" | "centro";
export type Trecho = { t: string; n?: true };
export type ParagrafoTexto = {
  tipo: "p" | "titulo";
  al?: Alinhamento;
  trava?: true;
  trechos: Trecho[];
};
export type DocTexto = { v: 1; paragrafos: ParagrafoTexto[] };
/** O que o gerador de PDF recebe: texto simples (igual a hoje) ou parágrafo formatado. */
export type EntradaPdf = string | { trechos: Trecho[]; titulo?: boolean; al?: Alinhamento };

export const LIMITES_TEXTO = { paragrafos: 400, caracteres: 6000, bytes: 300 * 1024 } as const;
export const ALINHAMENTOS: Alinhamento[] = ["esquerda", "justificado", "centro"];
export const MSG_CONCORRENCIA = "Outra pessoa editou este texto; recarregue.";

// ---------------------------------------------------------------------------------------------------------------
// Ida e volta: lista de parágrafos (textoContrato) ↔ documento

/** Texto gerado (string[] de textoContrato) → documento. Marca com cadeado os parágrafos travados do modelo. */
export function paragrafosParaDoc(
  ps: string[],
  modelo?: Pick<ModeloContrato, "paragrafos"> | null,
): DocTexto {
  const travas = new Set((modelo?.paragrafos ?? []).filter((p) => p.trava).map((p) => p.t));
  return {
    v: 1,
    paragrafos: ps.map((t) => ({
      tipo: "p" as const,
      ...(travas.has(t) ? { trava: true as const } : {}),
      trechos: t ? [{ t }] : [],
    })),
  };
}

export const textoDoParagrafo = (p: Pick<ParagrafoTexto, "trechos">) =>
  p.trechos.map((x) => x.t).join("");

/** Documento → lista de parágrafos em texto simples (sem formatação). */
export function docParaParagrafos(doc: DocTexto): string[] {
  return doc.paragrafos.map(textoDoParagrafo);
}

/** Junta trechos vizinhos com a mesma formatação e tira trechos vazios. */
export function normalizarTrechos(ts: Trecho[]): Trecho[] {
  const out: Trecho[] = [];
  for (const x of ts) {
    if (!x.t) continue;
    const ult = out[out.length - 1];
    if (ult && Boolean(ult.n) === Boolean(x.n)) ult.t += x.t;
    else out.push(x.n ? { t: x.t, n: true } : { t: x.t });
  }
  return out;
}

/**
 * Documento → entrada do gerador de PDF. Parágrafo sem formatação nenhuma vira o MESMO texto simples de antes
 * (o PDF sai igual ao de hoje); com negrito, título ou alinhamento escolhido vira parágrafo formatado.
 */
export function docParaPdf(doc: DocTexto): EntradaPdf[] {
  return doc.paragrafos.map((p) => {
    const trechos = normalizarTrechos(p.trechos);
    if (p.tipo === "p" && !p.al && trechos.every((x) => !x.n)) return textoDoParagrafo(p);
    return {
      trechos,
      ...(p.tipo === "titulo" ? { titulo: true } : {}),
      ...(p.al ? { al: p.al } : {}),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Editor (TipTap/ProseMirror JSON) ↔ documento — só os nós e marcas da lista branca passam.

type NoEditor = {
  type?: unknown;
  text?: unknown;
  attrs?: Record<string, unknown> | null;
  marks?: { type?: unknown }[] | null;
  content?: NoEditor[] | null;
};

const alinhamentoDoEditor = (v: unknown): Alinhamento | undefined =>
  v === "justify"
    ? "justificado"
    : v === "center"
      ? "centro"
      : v === "left"
        ? "esquerda"
        : undefined;
const alinhamentoParaEditor = (a?: Alinhamento) =>
  a === "justificado" ? "justify" : a === "centro" ? "center" : a === "esquerda" ? "left" : null;

/**
 * JSON do editor → documento. Ignora (descarta) qualquer nó ou marca fora da lista branca; parágrafos que ficaram
 * sem texto são retirados (o PDF não usa parágrafo vazio). Alinhamento "esquerda" explícito é mantido.
 */
export function editorParaDoc(json: unknown): DocTexto {
  const raiz = (json && typeof json === "object" ? json : {}) as NoEditor;
  const paragrafos: ParagrafoTexto[] = [];
  for (const bloco of Array.isArray(raiz.content) ? raiz.content : []) {
    if (bloco?.type !== "paragraph" && bloco?.type !== "heading") continue;
    const trechos: Trecho[] = [];
    for (const no of Array.isArray(bloco.content) ? bloco.content : []) {
      if (no?.type === "hardBreak") trechos.push({ t: "\n" });
      else if (no?.type === "text" && typeof no.text === "string") {
        const n = (no.marks ?? []).some((m) => m?.type === "bold");
        trechos.push(n ? { t: no.text, n: true } : { t: no.text });
      }
    }
    const limpos = normalizarTrechos(trechos);
    if (!limpos.some((x) => x.t.trim())) continue;
    const al = alinhamentoDoEditor(bloco.attrs?.textAlign);
    paragrafos.push({
      tipo: bloco.type === "heading" ? "titulo" : "p",
      ...(al ? { al } : {}),
      ...(bloco.attrs?.trava === true ? { trava: true as const } : {}),
      trechos: limpos,
    });
  }
  return { v: 1, paragrafos };
}

/** Documento → JSON do editor (parágrafo/título, negrito, quebra de linha, alinhamento e cadeado). */
export function docParaEditor(doc: DocTexto) {
  return {
    type: "doc",
    content: doc.paragrafos.map((p) => {
      const content: Record<string, unknown>[] = [];
      for (const x of p.trechos) {
        x.t.split("\n").forEach((parte, i) => {
          if (i > 0) content.push({ type: "hardBreak" });
          if (parte)
            content.push({
              type: "text",
              text: parte,
              ...(x.n ? { marks: [{ type: "bold" }] } : {}),
            });
        });
      }
      return {
        type: p.tipo === "titulo" ? "heading" : "paragraph",
        attrs: {
          ...(p.tipo === "titulo" ? { level: 2 } : {}),
          textAlign: alinhamentoParaEditor(p.al),
          trava: p.trava === true,
        },
        ...(content.length ? { content } : {}),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Validação (mesma regra do banco: public.locacao_texto_validar)

const RE_HTML = /<\s*\/?\s*[a-zA-Z!][^>]*>/;
// eslint-disable-next-line no-control-regex
const RE_CONTROLE = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const objeto = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);
const soChaves = (o: Record<string, unknown>, permitidas: string[]) =>
  Object.keys(o).every((k) => permitidas.includes(k));

/** Problemas que impedem gravar o texto (lista vazia = válido). Não aceita nada fora da lista branca. */
export function validarDoc(raw: unknown): string[] {
  const erros: string[] = [];
  if (
    !objeto(raw) ||
    raw.v !== 1 ||
    !Array.isArray(raw.paragrafos) ||
    !soChaves(raw, ["v", "paragrafos"])
  )
    return ["Texto em formato inválido."];
  const ps = raw.paragrafos as unknown[];
  if (ps.length === 0) return ["Texto vazio."];
  if (ps.length > LIMITES_TEXTO.paragrafos)
    erros.push(`Texto grande demais (máx. ${LIMITES_TEXTO.paragrafos} parágrafos).`);
  if (new TextEncoder().encode(JSON.stringify(raw)).length > LIMITES_TEXTO.bytes)
    erros.push("Texto grande demais (máx. 300 KB).");
  ps.forEach((p, i) => {
    const onde = `Parágrafo ${i + 1}`;
    if (
      !objeto(p) ||
      !soChaves(p, ["tipo", "al", "trava", "trechos"]) ||
      (p.tipo !== "p" && p.tipo !== "titulo") ||
      (p.al !== undefined && !ALINHAMENTOS.includes(p.al as Alinhamento)) ||
      (p.trava !== undefined && p.trava !== true) ||
      !Array.isArray(p.trechos)
    ) {
      erros.push(`${onde}: tipo de bloco não permitido.`);
      return;
    }
    const trechos = p.trechos as unknown[];
    if (
      !trechos.every(
        (x) =>
          objeto(x) &&
          soChaves(x, ["t", "n"]) &&
          typeof x.t === "string" &&
          (x.n === undefined || x.n === true),
      )
    ) {
      erros.push(`${onde}: formatação não permitida.`);
      return;
    }
    const t = (trechos as Trecho[]).map((x) => x.t).join("");
    if (!t.trim()) erros.push(`${onde}: sem texto.`);
    if (t.length > LIMITES_TEXTO.caracteres)
      erros.push(`${onde}: longo demais (máx. 6.000 caracteres).`);
    if (RE_HTML.test(t)) erros.push(`${onde}: contém código (HTML/script), não permitido.`);
    if (RE_CONTROLE.test(t)) erros.push(`${onde}: contém caractere de controle.`);
  });
  return erros;
}

// ---------------------------------------------------------------------------------------------------------------
// Conferência para "Guardar como minuta": blocos obrigatórios e campos sem preencher

/** Como cada bloco automático aparece no texto pronto (mesmas expressões no banco). */
const MARCAS_BLOCO: Record<string, RegExp[]> = {
  LOCADOR: [/^LOCADOR(?:A|ES|AS)?:\s*\S/],
  LOCATARIO: [/^LOCATÁRI[OA]S?:\s*\S/],
  FIADOR: [/^GARANTIA LOCATÍCIA - FIADOR(?:A|ES|AS)?:\s*\S/],
  OBJETO: [/^OBJETO DA LOCAÇÃO:/],
  PRAZO: [/^PRAZO DA LOCAÇÃO:/],
  ASSINATURAS: [/^LOCADOR(?:A|ES|AS)?:$/, /^LOCATÁRI[OA]S?:$/],
};
const MARCA_ASSINATURA_FIADOR = /^FIADOR(?:A|ES|AS)?:$/;

/** Blocos obrigatórios do modelo que sumiram do texto (rótulos para a tela). */
export function blocosFaltando(chave: string, doc: DocTexto): string[] {
  const linhas = doc.paragrafos.flatMap((p) =>
    textoDoParagrafo(p)
      .split("\n")
      .map((l) => l.trim()),
  );
  const fiador = chave === "fiador" || chave === "fiador_intermediacao";
  const exigidos = [
    "LOCADOR",
    "LOCATARIO",
    ...(fiador ? ["FIADOR"] : []),
    "OBJETO",
    "PRAZO",
    "ASSINATURAS",
  ];
  const faltam: string[] = [];
  for (const b of exigidos) {
    const marcas = [
      ...MARCAS_BLOCO[b],
      ...(b === "ASSINATURAS" && fiador ? [MARCA_ASSINATURA_FIADOR] : []),
    ];
    if (!marcas.every((re) => linhas.some((l) => re.test(l))))
      faltam.push(BLOCOS_MODELO.find((x) => x.k === b)?.label ?? b);
  }
  return faltam;
}

const RE_MARCADOR = /\{\{[^}]*\}\}|\[\[[A-Z_]*\]\]|\[[A-Z_]{3,}\]/g;
/** Campos do modelo que ficaram sem preencher ({{campo}}, [CAMPO] ou [[BLOCO]]). */
export function marcadoresPendentes(doc: DocTexto): string[] {
  return [...new Set(doc.paragrafos.flatMap((p) => textoDoParagrafo(p).match(RE_MARCADOR) ?? []))];
}

/** Tudo o que impede guardar como minuta (estrutura, blocos obrigatórios e campos pendentes). */
export function problemasParaGuardar(chave: string, doc: DocTexto): string[] {
  const erros = validarDoc(doc);
  if (erros.length) return erros;
  const faltam = blocosFaltando(chave, doc);
  const pend = marcadoresPendentes(doc);
  return [
    ...(faltam.length ? [`Faltam blocos obrigatórios do contrato: ${faltam.join("; ")}.`] : []),
    ...(pend.length ? [`Campos sem preencher: ${pend.join(", ")}.`] : []),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Cláusulas travadas (texto exigido por seguradora/Loft)

/** Alguma cláusula travada do modelo foi mudada ou retirada? (o banco repete a conta ao guardar) */
export function travadasAlteradas(
  doc: DocTexto,
  modelo: Pick<ModeloContrato, "paragrafos">,
): boolean {
  // Conta as cópias: o mesmo texto travado pode aparecer mais de uma vez no modelo (ex.: Porto) e cada cópia
  // tem de continuar no texto; um conjunto deixaria a cópia intacta "cobrir" a editada.
  const presentes = new Map<string, number>();
  for (const p of doc.paragrafos) {
    const t = textoDoParagrafo(p).trim();
    presentes.set(t, (presentes.get(t) ?? 0) + 1);
  }
  return modelo.paragrafos.some((p) => {
    if (!p.trava) return false;
    const t = p.t.trim();
    const n = presentes.get(t) ?? 0;
    if (n === 0) return true;
    presentes.set(t, n - 1);
    return false;
  });
}

/** Guardar com cláusula travada alterada só depois da confirmação explícita. */
export function exigeConfirmacaoTrava(
  doc: DocTexto,
  modelo: Pick<ModeloContrato, "paragrafos">,
  confirmou: boolean,
): string | null {
  return travadasAlteradas(doc, modelo) && !confirmou
    ? "Cláusula travada (texto da seguradora/Loft) alterada: confirme antes de guardar; mudar pode invalidar a garantia."
    : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Dados usados no texto: impressão digital e o que mudou

/** Dados que alimentam o texto: dados do contrato + campos da Montagem (sem as cópias d_* e sem vazios). */
export function dadosDoTexto(
  base: LocacaoBase,
  m: Montagem,
  c: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const juntar = (o: Record<string, string>) => {
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith("d_")) continue;
      const s = String(v ?? "").trim();
      if (s) out[k] = s;
    }
  };
  juntar(dadosContrato(m, c));
  juntar(c);
  if (m.apolice) out.apolice = m.apolice;
  out.tipo = base.tipo;
  out.sem_administracao = base.semAdministracao ? "sim" : "não";
  return out;
}

/** Texto estável (chaves em ordem) — reordenar as chaves não muda o resultado. */
function estavel(dados: Record<string, string>): string {
  return JSON.stringify(
    Object.keys(dados)
      .sort()
      .map((k) => [k, dados[k]]),
  );
}

/** Impressão digital dos dados (cyrb53 duplo → 26 hex). Só compara; não é segurança. */
export function hashDados(dados: Record<string, string>): string {
  const s = estavel(dados);
  const um = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  };
  return `${um(1)}${um(2)}`.slice(0, 26);
}

const ROTULOS_DADOS: Record<string, string> = {
  aluguel: "Aluguel",
  prazo_meses: "Prazo",
  inicio: "Início",
  fim: "Término",
  dia_vencimento: "Dia de vencimento",
  data: "Data de emissão",
  numero: "Número do contrato",
  imovel_endereco: "Endereço do imóvel",
  prop_nome: "Nome do locador",
  prop_cpf: "CPF do locador",
  loc_nome: "Nome do locatário",
  loc_cpf: "CPF do locatário",
  fia_nome: "Nome do fiador",
  fia_cpf: "CPF do fiador",
  moradores: "Moradores",
  seg_seguradora: "Seguradora",
  seg_apolice: "Nº da apólice",
  apolice: "Apólice anexada",
  cau_valor: "Valor da caução",
  cau_meses: "Nº de aluguéis da caução",
  tipo: "Tipo (residencial/comercial)",
  sem_administracao: "Sem administração",
};
const rotuloDado = (k: string) => ROTULOS_DADOS[k] ?? CAMPOS[k]?.label ?? k.replaceAll("_", " ");
const dinheiro = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== ""
    ? `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : v;
};
const valorDado = (k: string, v: string | undefined) => {
  if (v === undefined || v === "") return "—";
  if (k === "aluguel" || k === "cau_valor") return dinheiro(v);
  if (k === "prazo_meses") return `${v} meses`;
  return v;
};

export type MudancaDado = { campo: string; rotulo: string; antes: string; depois: string };

/** O que mudou nos dados desde que o texto foi montado (rótulo + valor antigo/novo). */
export function camposMudaram(
  antigo: Record<string, string>,
  atual: Record<string, string>,
): MudancaDado[] {
  const chaves = [...new Set([...Object.keys(antigo), ...Object.keys(atual)])].sort();
  return chaves
    .filter((k) => (antigo[k] ?? "") !== (atual[k] ?? ""))
    .map((k) => ({
      campo: k,
      rotulo: rotuloDado(k),
      antes: valorDado(k, antigo[k]),
      depois: valorDado(k, atual[k]),
    }));
}

/** "Aluguel (R$ 2.800,00 → R$ 3.000,00), Prazo (30 meses → 36 meses)" */
export const resumoMudancas = (ms: MudancaDado[]) =>
  ms.map((x) => `${x.rotulo} (${x.antes} → ${x.depois})`).join(", ");

// ---------------------------------------------------------------------------------------------------------------
// Concorrência, comparação e versões

/** Bloqueio otimista: quem salva informa a revisão que abriu; se outra pessoa salvou antes, recusa. */
export function conferirRevisao(revisaoAtual: number, revisaoBase: number): void {
  if (revisaoAtual !== revisaoBase) throw new Error(MSG_CONCORRENCIA);
}

export type Comparacao = { alterados: number[]; removidos: string[] };
/** Parágrafos do texto atual que não existem no texto gerado (alterados/novos) e os que saíram do gerado. */
export function compararComGerado(gerado: DocTexto, atual: DocTexto): Comparacao {
  const g = docParaParagrafos(gerado);
  const a = docParaParagrafos(atual);
  const setG = new Set(g);
  const setA = new Set(a);
  const formatado = (p: ParagrafoTexto) =>
    p.tipo === "titulo" || Boolean(p.al) || p.trechos.some((x) => x.n);
  return {
    alterados: a.flatMap((t, i) => (!setG.has(t) || formatado(atual.paragrafos[i]) ? [i] : [])),
    removidos: g.filter((t) => !setA.has(t)),
  };
}

/** Os dois documentos têm o mesmo conteúdo (texto e formatação)? */
export function docsIguais(a: DocTexto, b: DocTexto): boolean {
  const norm = (d: DocTexto) =>
    JSON.stringify(
      d.paragrafos.map((p) => [
        p.tipo,
        p.al ?? "",
        normalizarTrechos(p.trechos).map((x) => [x.t, !!x.n]),
      ]),
    );
  return norm(a) === norm(b);
}

export type VersaoTexto = {
  id: string;
  versao: number | null;
  estado: "rascunho" | "guardado" | "arquivado";
  /** gerado/editado = há texto guardado; anexo/externa = minuta feita por fora (só o PDF). */
  origem: "gerado" | "editado" | "anexo" | "externa";
  modeloChave: string;
  travadaAlterada: boolean;
  minutaId: string | null;
  minutaVersao: number | null;
  criadoEm: string;
  criadoPorNome: string | null;
  /** Minuta sem texto guardado (anexada, de outra RE/MAX ou gerada antes do editor): só o PDF, nada é recriado. */
  soPdf: boolean;
};

const ORIGENS_VERSAO: VersaoTexto["origem"][] = ["gerado", "editado", "anexo", "externa"];

const strOu = (v: unknown, d = "") => (typeof v === "string" ? v : d);
/** Lê a lista de versões vinda de public.locacao_texto_ler. */
export function lerVersoes(raw: unknown): VersaoTexto[] {
  return (Array.isArray(raw) ? raw : [])
    .filter(objeto)
    .map((o) => ({
      id: strOu(o.id),
      versao: typeof o.versao === "number" ? o.versao : null,
      estado: (o.estado === "guardado" || o.estado === "arquivado"
        ? o.estado
        : "rascunho") as VersaoTexto["estado"],
      origem: (ORIGENS_VERSAO.includes(o.origem as VersaoTexto["origem"])
        ? o.origem
        : "editado") as VersaoTexto["origem"],
      modeloChave: strOu(o.modelo_chave),
      travadaAlterada: o.campos_travados_alterados === true,
      minutaId: typeof o.minuta_id === "string" ? o.minuta_id : null,
      minutaVersao: typeof o.minuta_versao === "number" ? o.minuta_versao : null,
      criadoEm: strOu(o.criado_em),
      criadoPorNome: typeof o.criado_por_nome === "string" ? o.criado_por_nome : null,
      soPdf: o.so_pdf === true,
    }))
    .filter((v) => v.id);
}

/**
 * Referência para "Comparar" no quadro somente leitura: a versão GERADA guardada mais recente anterior a `v`, do mesmo
 * modelo e com texto guardado (nunca recriada a partir dos dados atuais). Sem referência (ex.: a própria v1 gerada,
 * minuta só-PDF, garantia diferente) devolve null e o botão Comparar não aparece.
 */
export function referenciaComparacao(versoes: VersaoTexto[], v: VersaoTexto): VersaoTexto | null {
  if (v.soPdf) return null;
  const candidatas = versoes.filter(
    (r) =>
      r.id !== v.id &&
      r.origem === "gerado" &&
      r.estado === "guardado" &&
      !r.soPdf &&
      r.versao !== null &&
      r.modeloChave === v.modeloChave &&
      (v.versao === null || r.versao < v.versao),
  );
  if (!candidatas.length) return null;
  return candidatas.reduce((a, b) => ((b.versao ?? 0) > (a.versao ?? 0) ? b : a));
}

/** Lê o documento vindo do banco; documento inválido vira null (o editor parte do texto gerado). */
export function lerDoc(raw: unknown): DocTexto | null {
  return validarDoc(raw).length === 0 ? (raw as DocTexto) : null;
}

/**
 * Rascunho/texto montado com OUTRO modelo (ex.: garantia trocada) é tratado como arquivado: o editor abre a partir
 * do modelo atual e nada é apagado.
 */
export function textoValeParaModelo(
  modeloDoTexto: string | null | undefined,
  modeloAtual: string | null,
): boolean {
  return Boolean(modeloDoTexto && modeloAtual && modeloDoTexto === modeloAtual);
}

/**
 * Texto que gerou o PDF do "Gerar e guardar" (sem editor), para o histórico guardar a versão gerada REAL. Parágrafos
 * vazios (só espaçamento) não entram. Texto que não passa na lista branca devolve null: a minuta é guardada como
 * antes, só com o PDF (nunca bloqueia o fluxo atual).
 */
export function textoParaGuardar(
  paragrafos: string[],
  modelo: Pick<ModeloContrato, "paragrafos"> | null | undefined,
  dados: Record<string, string>,
): { conteudo: DocTexto; hash: string; dados: Record<string, string> } | null {
  if (!modelo) return null;
  const doc = paragrafosParaDoc(
    paragrafos.filter((p) => p.trim()),
    modelo,
  );
  if (validarDoc(doc).length) return null;
  return { conteudo: doc, hash: hashDados(dados), dados };
}

/** Quem pode editar o texto: setor de contratos (ou admin), etapa Minuta, locação ativa, com modelo, tela grande. */
export function podeEditarTexto(x: {
  contratos: boolean;
  etapa: string | undefined;
  situacao?: string;
  temModelo: boolean;
  celular?: boolean;
}): { pode: boolean; motivo: string | null } {
  if (!x.contratos)
    return { pode: false, motivo: "Só o setor de contratos edita o texto do contrato." };
  if (!x.temModelo)
    return {
      pode: false,
      motivo: "Sem modelo no sistema para esta garantia: anexe a minuta feita por fora.",
    };
  if (x.situacao && x.situacao !== "ativa")
    return { pode: false, motivo: "Locação encerrada: somente leitura." };
  if (x.etapa !== "minuta")
    return {
      pode: false,
      motivo: "Fora da etapa Minuta o texto é somente leitura (o texto assinado não muda).",
    };
  if (x.celular)
    return { pode: false, motivo: "No celular o editor é só leitura. Edite numa tela maior." };
  return { pode: true, motivo: null };
}
