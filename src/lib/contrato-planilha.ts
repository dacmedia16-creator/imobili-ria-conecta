/**
 * Contrato do corretor v2 — F4 (spec t_3fcef02a §7/§9): PRÉVIA da planilha de corretores, sem gravar.
 *
 * 1) `lerXlsx`: lê o .xlsx no navegador, sem dependência nova (ZIP "store" ou "deflate" via
 *    DecompressionStream). Só texto e número das células; fórmulas e estilos são ignorados.
 * 2) `extrairCorretores`: acha o cabeçalho DATA DE ENTRADA | NOME | CRECI nas colunas A–C e lê só essas
 *    três colunas. O bloco de estagiários (à direita) fica fora.
 * 3) `cruzarPlanilha`: casa cada linha com as pessoas do ADM MAX, por CRECI (só dígitos) e depois por nome
 *    (sem acento, minúsculas). Devolve só contagens e, por linha da planilha, os motivos de pendência —
 *    nunca nome, CRECI ou telefone de ninguém do ADM MAX.
 */

// ------------------------------------------------------------------------------------------------ ZIP
export const LIMITE_ARQUIVO = 10 * 1024 * 1024;
const LIMITE_DESCOMPACTADO = 40 * 1024 * 1024;

export class PlanilhaInvalida extends Error {}
export const ERRO_ARQUIVO = "Não consegui ler este arquivo. Escolha a planilha .xlsx original.";

async function inflar(dados: Uint8Array, tamanho: number): Promise<Uint8Array> {
  // Descompacta por pedaços e para assim que passar do tamanho declarado (bomba de ZIP não chega a
  // ocupar a memória inteira).
  const leitor = new Blob([dados as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const saida = new Uint8Array(tamanho);
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      if (n + value.length > tamanho) throw new PlanilhaInvalida(ERRO_ARQUIVO);
      saida.set(value, n);
      n += value.length;
    }
  } catch (e) {
    void leitor.cancel().catch(() => undefined);
    throw e instanceof PlanilhaInvalida ? e : new PlanilhaInvalida(ERRO_ARQUIVO);
  }
  if (n !== tamanho) throw new PlanilhaInvalida(ERRO_ARQUIVO);
  return saida;
}

/** Lê as entradas de um ZIP (diretório central). Só métodos 0 (store) e 8 (deflate). */
async function lerZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.length < 22 || bytes.length > LIMITE_ARQUIVO) throw new PlanilhaInvalida(ERRO_ARQUIVO);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw new PlanilhaInvalida(ERRO_ARQUIVO);
  const qtd = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const dec = new TextDecoder();
  const arquivos = new Map<string, Uint8Array>();
  let total = 0;
  for (let n = 0; n < qtd; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50)
      throw new PlanilhaInvalida(ERRO_ARQUIVO);
    const metodo = dv.getUint16(p + 10, true);
    const comp = dv.getUint32(p + 20, true);
    const tam = dv.getUint32(p + 24, true);
    const nLen = dv.getUint16(p + 28, true);
    const eLen = dv.getUint16(p + 30, true);
    const cLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nome = dec.decode(bytes.subarray(p + 46, p + 46 + nLen));
    p += 46 + nLen + eLen + cLen;
    // Só as partes que a prévia usa (desenhos, imagens e temas ficam fora).
    if (
      !/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(
        nome,
      )
    )
      continue;
    total += tam;
    if (total > LIMITE_DESCOMPACTADO) throw new PlanilhaInvalida(ERRO_ARQUIVO);
    if (local + 30 > bytes.length || dv.getUint32(local, true) !== 0x04034b50)
      throw new PlanilhaInvalida(ERRO_ARQUIVO);
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const dados = bytes.subarray(ini, ini + comp);
    if (dados.length !== comp) throw new PlanilhaInvalida(ERRO_ARQUIVO);
    if (metodo === 0) {
      if (comp !== tam) throw new PlanilhaInvalida(ERRO_ARQUIVO);
      arquivos.set(nome, dados);
    } else if (metodo === 8) arquivos.set(nome, await inflar(dados, tam));
    else throw new PlanilhaInvalida(ERRO_ARQUIVO);
  }
  return arquivos;
}

// ------------------------------------------------------------------------------------------------ XML
function textoXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    const cp = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
  });
}
const attr = (tag: string, nome: string) =>
  new RegExp(`\\s${nome}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1] ??
  new RegExp(`\\s${nome}\\s*=\\s*'([^']*)'`).exec(tag)?.[1] ??
  null;
/** Junta os <t> de um trecho (rich text), sem a transcrição fonética (<rPh>). */
const juntarT = (xml: string) =>
  Array.from(xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g))
    .map((m) => textoXml(m[1]))
    .join("");

/** Célula lida: texto (string) ou número (cru, como gravado no arquivo). */
export type Celula = { tipo: "texto"; valor: string } | { tipo: "numero"; valor: string };
export type Aba = { nome: string; celulas: Map<string, Celula> };
export type Pasta = { abas: Aba[]; data1904: boolean };

export async function lerXlsx(bytes: Uint8Array): Promise<Pasta> {
  const zip = await lerZip(bytes);
  const dec = new TextDecoder();
  const parte = (n: string) => {
    const b = zip.get(n);
    return b ? dec.decode(b) : null;
  };
  const wb = parte("xl/workbook.xml");
  const rels = parte("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new PlanilhaInvalida(ERRO_ARQUIVO);
  const pr = /<workbookPr\b[^>]*>/.exec(wb)?.[0] ?? "";
  const d1904 = attr(pr, "date1904");
  const data1904 = d1904 === "1" || d1904 === "true";
  const alvo = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const t = attr(m[0], "Target");
    if (id && t) alvo.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t}`);
  }
  const compartilhados: string[] = [];
  const ss = parte("xl/sharedStrings.xml");
  if (ss)
    for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g))
      compartilhados.push(juntarT(m[1] ?? ""));

  const abas: Aba[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = textoXml(attr(m[0], "name") ?? "");
    const rid = attr(m[0], "r:id");
    const xml = rid ? parte(alvo.get(rid) ?? "") : null;
    if (!xml) throw new PlanilhaInvalida(ERRO_ARQUIVO);
    const celulas = new Map<string, Celula>();
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = ` ${c[1]}`;
      const ref = attr(tag, "r");
      const corpo = c[2] ?? "";
      if (!ref) continue;
      const t = attr(tag, "t");
      const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
      if (t === "s") {
        const i = Number(v);
        if (Number.isInteger(i) && compartilhados[i] !== undefined)
          celulas.set(ref, { tipo: "texto", valor: compartilhados[i] });
      } else if (t === "inlineStr") {
        celulas.set(ref, { tipo: "texto", valor: juntarT(corpo) });
      } else if (t === "str" || t === "e") {
        if (v !== undefined) celulas.set(ref, { tipo: "texto", valor: textoXml(v) });
      } else if (t === "b") {
        // booleano não é usado pela prévia
      } else if (v !== undefined && v.trim() !== "") {
        celulas.set(ref, { tipo: "numero", valor: v.trim() });
      }
    }
    abas.push({ nome, celulas });
  }
  if (abas.length === 0) throw new PlanilhaInvalida(ERRO_ARQUIVO);
  return { abas, data1904 };
}

// ------------------------------------------------------------------------------------------------ normalização
/** Nome sem acento, minúsculas, espaços simples. */
export function normalizarNome(v: string | null | undefined): string {
  return (v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
/** CRECI só com dígitos; vazio ou só zeros = sem CRECI. Número do Excel "123456.0" vira "123456". */
export function normalizarCreci(v: string | null | undefined): string | null {
  let s = (v ?? "").trim();
  if (/^\d+\.0+$/.test(s)) s = s.slice(0, s.indexOf("."));
  const d = s.replace(/\D/g, "");
  return /[1-9]/.test(d) ? d : null;
}
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isoValido(v: string | null | undefined): v is string {
  const m = ISO.exec(v ?? "");
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && +m[1] >= 1900;
}
/**
 * Data de entrada → ISO, ou null se não for uma data válida. Número = serial do Excel.
 * Base 1904: serial 0 = 01/01/1904. Base 1900: serial 1 = 01/01/1900; o serial 60 é o falso
 * 29/02/1900 do Excel (data que não existe) e fica inválido; do 61 em diante conta-se a partir de
 * 30/12/1899. Conta feita em UTC, sem depender do fuso do aparelho.
 */
export function dataDaCelula(c: Celula | undefined, data1904: boolean): string | null {
  if (!c) return null;
  if (c.tipo === "numero") {
    const n = Number(c.valor);
    if (!Number.isFinite(n)) return null;
    const dias = Math.floor(n);
    let base: number;
    if (data1904) {
      if (dias < 0) return null;
      base = Date.UTC(1904, 0, 1);
    } else {
      if (dias < 1 || dias === 60) return null;
      base = dias < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
    }
    const ms = base + dias * 86_400_000;
    if (ms > Date.UTC(9999, 11, 31)) return null;
    const iso = new Date(ms).toISOString().slice(0, 10);
    return isoValido(iso) ? iso : null;
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(c.valor.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isoValido(iso) ? iso : null;
}

// ------------------------------------------------------------------------------------------------ extração
export type LinhaPlanilha = {
  linha: number;
  nome: string;
  creci: string | null;
  data: string | null;
};
export const ERRO_CABECALHO =
  "Não achei o cabeçalho DATA DE ENTRADA, NOME e CRECI nas colunas A, B e C desta aba.";

/** Lê só as colunas A–C abaixo do cabeçalho. Linha sem nome é ignorada. */
export function extrairCorretores(aba: Aba, data1904: boolean): LinhaPlanilha[] {
  const linhasNum = new Set<number>();
  for (const ref of aba.celulas.keys()) {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (m) linhasNum.add(Number(m[2]));
  }
  const ordem = [...linhasNum].sort((a, b) => a - b);
  const txt = (col: string, l: number) => {
    const c = aba.celulas.get(`${col}${l}`);
    return c ? normalizarNome(c.valor) : "";
  };
  const cab = ordem.find(
    (l) => txt("A", l) === "data de entrada" && txt("B", l) === "nome" && txt("C", l) === "creci",
  );
  if (cab === undefined) throw new PlanilhaInvalida(ERRO_CABECALHO);
  const saida: LinhaPlanilha[] = [];
  for (const l of ordem) {
    if (l <= cab) continue;
    const nomeC = aba.celulas.get(`B${l}`);
    const nome = (nomeC?.valor ?? "").replace(/\s+/g, " ").trim();
    if (!nome || nomeC?.tipo !== "texto") continue;
    saida.push({
      linha: l,
      nome: nome.slice(0, 200),
      creci: normalizarCreci(aba.celulas.get(`C${l}`)?.valor),
      data: dataDaCelula(aba.celulas.get(`A${l}`), data1904),
    });
  }
  return saida;
}

// ------------------------------------------------------------------------------------------------ cruzamento
/** Pessoa do ADM MAX com contrato possível (corretor, gestor, team leader ativos da imobiliária). */
export type PessoaAdm = {
  id: string;
  nome: string;
  creci: string | null;
  data_contrato: string | null;
};
export type Motivo =
  | "sem_data_valida"
  | "creci_repetido"
  | "nome_repetido"
  | "varios_candidatos"
  | "mesma_pessoa"
  | "sem_par";
/** Texto de cada pendência na tela. */
export const MOTIVO_TEXTO: Record<Motivo, string> = {
  sem_data_valida: "Sem data de entrada válida",
  creci_repetido: "CRECI repetido na planilha",
  nome_repetido: "Nome repetido na planilha",
  varios_candidatos: "Mais de uma pessoa do cadastro com este CRECI/nome",
  mesma_pessoa: "Outra linha aponta para a mesma pessoa do cadastro",
  sem_par: "Ninguém do cadastro com este CRECI/nome",
};
/**
 * Situação de cada linha:
 * - casa_creci / casa_nome: uma só pessoa do cadastro, e nenhuma outra linha aponta para ela;
 * - varios_candidatos: o CRECI (ou o nome) bate com mais de uma pessoa do cadastro;
 * - mesma_pessoa: bate com uma só pessoa, mas outra linha também aponta para ela;
 * - sem_par: ninguém do cadastro com aquele CRECI/nome.
 */
export type Situacao =
  "casa_creci" | "casa_nome" | "varios_candidatos" | "mesma_pessoa" | "sem_par";
export type Previa = {
  linhas_com_nome: number;
  com_data_valida: number;
  sem_data_valida: number;
  com_creci: number;
  casa_creci: number;
  casa_nome: number;
  varios_candidatos: number;
  mesma_pessoa: number;
  sem_par: number;
  creci_repetido: { valores: number; linhas: number };
  nome_repetido: { valores: number; linhas: number };
  ja_tem_data: number;
  prontas: number;
  adm_total: number;
  /** Pessoas do cadastro que nenhuma linha da planilha aponta (de fato fora da planilha). */
  adm_sem_linha: number;
  /** Pessoas do cadastro apontadas pela planilha, mas sem uma linha única (ficam para conferir). */
  adm_sem_vinculo_unico: number;
  /** Só número da linha da planilha e códigos; a tela junta o nome que ela mesma leu. */
  pendencias: { linha: number; motivos: Motivo[] }[];
};

function repetidos<T>(chaves: (T | null)[]): Set<T> {
  const n = new Map<T, number>();
  for (const k of chaves) if (k !== null) n.set(k, (n.get(k) ?? 0) + 1);
  return new Set([...n].filter(([, q]) => q > 1).map(([k]) => k));
}

export function cruzarPlanilha(linhas: LinhaPlanilha[], pessoas: PessoaAdm[]): Previa {
  const porCreci = new Map<string, PessoaAdm[]>();
  const porNome = new Map<string, PessoaAdm[]>();
  for (const p of pessoas) {
    const c = normalizarCreci(p.creci);
    if (c) porCreci.set(c, [...(porCreci.get(c) ?? []), p]);
    const n = normalizarNome(p.nome);
    if (n) porNome.set(n, [...(porNome.get(n) ?? []), p]);
  }
  const creciRep = repetidos(linhas.map((l) => normalizarCreci(l.creci)));
  const nomeRep = repetidos(linhas.map((l) => normalizarNome(l.nome) || null));

  // 1ª passada: candidato por CRECI, depois por nome.
  const casou = linhas.map((l) => {
    const c = normalizarCreci(l.creci);
    const porC = c ? (porCreci.get(c) ?? []) : [];
    if (porC.length > 0) return { via: "creci" as const, cand: porC };
    return { via: "nome" as const, cand: porNome.get(normalizarNome(l.nome)) ?? [] };
  });
  // Pessoa do cadastro que é candidata única de mais de uma linha = "mesma pessoa" nessas linhas.
  const usos = new Map<string, number>();
  for (const x of casou)
    if (x.cand.length === 1) usos.set(x.cand[0].id, (usos.get(x.cand[0].id) ?? 0) + 1);

  const r: Previa = {
    linhas_com_nome: linhas.length,
    com_data_valida: 0,
    sem_data_valida: 0,
    com_creci: 0,
    casa_creci: 0,
    casa_nome: 0,
    varios_candidatos: 0,
    mesma_pessoa: 0,
    sem_par: 0,
    creci_repetido: { valores: creciRep.size, linhas: 0 },
    nome_repetido: { valores: nomeRep.size, linhas: 0 },
    ja_tem_data: 0,
    prontas: 0,
    adm_total: pessoas.length,
    adm_sem_linha: 0,
    adm_sem_vinculo_unico: 0,
    pendencias: [],
  };
  const casados = new Set<string>();
  const apontados = new Set<string>();
  linhas.forEach((l, i) => {
    const motivos: Motivo[] = [];
    const dataOk = isoValido(l.data);
    if (dataOk) r.com_data_valida++;
    else {
      r.sem_data_valida++;
      motivos.push("sem_data_valida");
    }
    const c = normalizarCreci(l.creci);
    if (c) r.com_creci++;
    if (c && creciRep.has(c)) {
      r.creci_repetido.linhas++;
      motivos.push("creci_repetido");
    }
    if (nomeRep.has(normalizarNome(l.nome))) {
      r.nome_repetido.linhas++;
      motivos.push("nome_repetido");
    }
    const { via, cand } = casou[i];
    for (const p of cand) apontados.add(p.id);
    let sit: Situacao;
    if (cand.length === 0) sit = "sem_par";
    else if (cand.length > 1) sit = "varios_candidatos";
    else if ((usos.get(cand[0].id) ?? 0) > 1) sit = "mesma_pessoa";
    else sit = via === "creci" ? "casa_creci" : "casa_nome";
    r[sit]++;
    if (sit === "varios_candidatos" || sit === "mesma_pessoa" || sit === "sem_par")
      motivos.push(sit);
    if (sit === "casa_creci" || sit === "casa_nome") {
      const p = cand[0];
      casados.add(p.id);
      if (p.data_contrato) r.ja_tem_data++;
      else if (motivos.length === 0) r.prontas++;
    }
    if (motivos.length > 0) r.pendencias.push({ linha: l.linha, motivos });
  });
  for (const p of pessoas) {
    if (!apontados.has(p.id)) r.adm_sem_linha++;
    else if (!casados.has(p.id)) r.adm_sem_vinculo_unico++;
  }
  return r;
}
