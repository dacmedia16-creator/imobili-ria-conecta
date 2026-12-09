// Módulo Oportunidades (maquete aprovada por Denis em 14/10/2026, cards t_d8385376 / t_a23144bb).
// Lógica pura, sem imports: é usada pela tela, pelos alertas e pelo script de ingestão da VPS
// (scripts/oportunidades-ingest.ts roda este arquivo direto no Node).

export type OpportunityKind = "procura" | "oferta" | "outros";
export type Finalidade = "Venda" | "Locação";
export type TipoImovel = "Apartamento" | "Casa" | "Terreno" | "Comercial" | "Rural";

/** Post já limpo e estruturado, do jeito que é gravado em opportunity_posts. */
export type OpportunityPost = {
  id: string;
  kind: OpportunityKind;
  tipo: TipoImovel | null;
  finalidade: Finalidade | null;
  bairro: string | null;
  valor_min: number | null;
  valor_max: number | null;
  valor: number | null;
  corretor: string;
  texto: string;
  posted_at: string;
  /** Cadastro do autor, ligado pelo telefone na ingestão (null = não identificado). Só o servidor lê. */
  author_profile_id?: string | null;
};

/** Captação aprovada da equipe, só com o que o encaixe precisa (sem endereço nem proprietário). */
export type CaptureCandidate = {
  id: string;
  captor_id: string;
  captor_nome: string;
  tipo: TipoImovel | null;
  finalidade: Finalidade;
  bairro: string | null;
  municipio: string | null;
  valor: number | null;
  /** Quartos da ficha da captação (null = não informado). */
  quartos?: number | null;
};

/** Validade de um cartão no mural (dias). */
export const VALIDADE_DIAS = 7;
/** Margem aceita acima do teto do cliente (10%). Também é a folga abaixo do mínimo informado. */
export const MARGEM_TETO = 0.1;
/**
 * Procura só com teto ("até R$ 800 mil"): o imóvel precisa valer ao menos esta fração do teto
 * (0,7 = 70%). Abaixo disso o cliente não quer (t_e0d21a44, Denis 22/11). Ajuste aqui.
 */
export const PISO_FRACAO_TETO = 0.7;
/**
 * "Mesma procura" para não repetir aviso (t_b832cf00, Denis 22/11): mesmo corretor, mesmo tipo,
 * mesma finalidade e teto com até esta diferença (0,1 = 10%), dentro de JANELA_MESMA_PROCURA_DIAS.
 */
export const DIFERENCA_TETO_MESMA_PROCURA = 0.1;
export const JANELA_MESMA_PROCURA_DIAS = 30;
/** No máximo N alertas por corretor por dia; o resto fica só no mural. */
export const LIMITE_DIARIO_ALERTAS = 3;
/** A captação do ADM não registra venda/locação: por ora todas contam como VENDA (decisão do card). */
export const FINALIDADE_CAPTACAO: Finalidade = "Venda";

// ---------------------------------------------------------------------------------------------
// Limpeza (nunca guardar telefone, e-mail, link, senha ou menção)
// ---------------------------------------------------------------------------------------------

/** Remove do texto tudo que não pode ir para o ADM. Mesmo filtro de senha do leitor do WhatsApp. */
export function sanitizeText(raw: string): string {
  return (
    raw
      .replace(/\b(senhas?|password|passwd|pass|pwd|pin|token)(\s*[:=]\s*)\S+/gi, "")
      .replace(/https?:\/\/\S+|www\.\S+|\b[\w.-]+\.(?:com|net|org)(?:\.br)?\/\S*/gi, "")
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "")
      .replace(
        /\[(?:número oculto|e-mail oculto|senha oculta|imagem|vídeo|video|áudio|audio|documento|figurinha)\]/gi,
        "",
      )
      .replace(/\S*oculto\]\S*/gi, "")
      .replace(/@\S+/g, "")
      // telefone: 8+ dígitos com separadores comuns, com ou sem DDI/DDD
      .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\s*\d{4}[\s.-]?\d{4}\b/g, (m) =>
        m.replace(/\D/g, "").length >= 8 ? "" : m,
      )
      .replace(/~[^~\n]*~/g, "") // preço riscado ("~De R$ 2.950.000~")
      .replace(/\*+/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .replace(/\n{2,}/g, "\n")
      .trim()
  );
}

/** Nome do corretor como aparece no grupo, sem cargo, empresa nem pedaço de telefone. */
export function sanitizeName(raw: string): string {
  const first = (raw ?? "")
    .split(/\n|\||•| - | – /)[0]
    .replace(/[*_~]/g, "")
    .trim();
  if (!first || /\d|••|^contato$/i.test(first)) return "Corretor(a) do grupo";
  return (
    first
      .replace(/^(corretora?|eng\.?)\s+/i, "")
      .replace(/[.\s]+(corretora?|imóveis|imoveis|i)\b.*$/i, "")
      .trim() || "Corretor(a) do grupo"
  );
}

// ---------------------------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------------------------

const sem = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const PROCURA =
  /\b(procur\w*|busc[ao]\w*|demanda|cliente (precisa|quer|busca|procura)|tenho (um |uma )?cliente|preciso de|necessito|interessad[oa]s? em|algu[eé]m (com|tem|teria|possui|posicionad|lembra|sabe)|quem tem|tem algu[eé]m com)\b/i;
const OFERTA =
  /(\b(a|à) venda\b|\bvendo\b|\bvende-se\b|\bpara loca[cç][aã]o\b|\bloca[cç][aã]o\b|\balugo\b|\baluga-se\b|\boportunidade\b|\bdispon[ií]vel\b|\bparceria\b|\bexclusiv[ao]\b)/i;
const CARACTERISTICA =
  /\b(dorm\w*|quartos?|su[ií]tes?|vagas?|m²|m2|banheiros?|lavabo|churrasqueira|condom[ií]nio)\b/i;

const TIPOS: [TipoImovel, RegExp][] = [
  [
    "Comercial",
    /\b(sala comercial|salas comerciais|sala para|galpao|barracao|ponto comercial|loja|predio comercial|casa comercial|imovel comercial|consultorio)\b/,
  ],
  ["Apartamento", /\b(apartamentos?|aptos?|apart|ap|cobertura|studio|kitnet|flat|duplex)\b/],
  ["Casa", /\b(casas?|sobrado|terrea|edicula)\b/],
  ["Terreno", /\b(terrenos?|lotes?)\b/],
  ["Rural", /\b(chacaras?|sitios?|fazenda|rancho)\b/],
];

/** Tipo citado primeiro no texto (empate: comercial antes de casa, para "casa comercial"). */
export function classifyTipo(text: string): TipoImovel | null {
  const t = sem(text);
  let best: [TipoImovel, number] | null = null;
  for (const [tipo, re] of TIPOS) {
    const i = t.search(re);
    if (i >= 0 && (!best || i < best[1])) best = [tipo, i];
  }
  return best?.[0] ?? null;
}

/** Converte "730.000,00", "5,500", "318.000", "1,2" (com a unidade ao lado) para número. */
function toNumber(num: string, unit: string): number | null {
  let s = num.trim();
  const u = sem(unit);
  if (/^(mil|k)$/.test(u)) {
    const n = Number(s.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n * 1000 : null;
  }
  if (/^(mi|milhao|milhoes|mm)$/.test(u)) {
    const n = Number(s.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n * 1_000_000 : null;
  }
  if (/,\d{2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/,\d{3}$/.test(s)) s = s.replace(/[.,]/g, "");
  else s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const VALOR =
  /(r\$\s*|\$\s*)?(\d{1,3}(?:[.,]\d{3})+(?:,\d{2})?|\d+(?:,\d+)?)\s*(mil\b|k\b|mi\b|milh[aã]o\b|milh[oõ]es\b|reais\b)?(?!\d|[.,]\d|\s*(?:m²|m2|mt|metros|m\b|%))/gi;

/** Valores em reais citados no texto (ignora metragem, condomínio e IPTU). */
export function extractValues(text: string): number[] {
  const clean = text
    .replace(/~[^~\n]*~/g, "")
    .replace(/(condom[ií]nio|cond\.?|iptu|taxa)\s*:?\s*(de\s*)?r\$\s*[\d.,]+/gi, "");
  const out: number[] = [];
  for (const m of clean.matchAll(VALOR)) {
    const [, rs, num, unit = ""] = m;
    // número solto (quartos, andar) só conta com separador de milhar: "até 500.000"
    if (!rs && !unit && !/^\d{1,3}(?:\.\d{3})+(?:,\d{2})?$/.test(num)) continue;
    const n = toNumber(num, unit.toLowerCase() === "reais" ? "" : unit);
    if (n && n >= 300 && n <= 200_000_000) out.push(n);
  }
  return out;
}

const MUNICIPIOS = [
  "Sorocaba",
  "Votorantim",
  "Itu",
  "Salto",
  "Araçoiaba da Serra",
  "Iperó",
  "Porto Feliz",
  "Boituva",
  "Piedade",
  "Salto de Pirapora",
  "Mairinque",
  "Alumínio",
  "São Roque",
  "Itapetininga",
  "Tatuí",
  "Santo André",
  "São Paulo",
];

const PREFIXO_BAIRRO =
  "(?:Jardim|Jd\\.?|Vila|Vl\\.?|Parque|Pq\\.?|Residencial|Condom[ií]nio|Cond\\.?|Alto|Bairro|Chácara|Chacara|Recanto|Portal|Village|Villa|Wanel|Horto|Centro|Campolim|Éden|Eden|Zona)";
const BAIRRO_RE = new RegExp(
  `\\b${PREFIXO_BAIRRO}(?:[ \\t]+(?:d[aoe]s?|[A-ZÀ-Ú][\\wÀ-ú']*|\\d+)){0,4}`,
  "g",
);

/** Bairro/região citado (heurística; o texto original continua no cartão). */
export function extractBairro(text: string): string | null {
  const t = text.replace(/\*/g, "");
  if (/\bqualquer (bairro|regi[aã]o)\b/i.test(t)) return "Qualquer região";
  const zona = t.match(/\bzona\s+(norte|sul|leste|oeste)\b/i);
  const achados = [...t.matchAll(BAIRRO_RE)]
    .map((m) => m[0].replace(/\s+(d[aoe]s?)$/i, "").trim())
    .filter((b) => b.split(/\s+/).length >= 2 || /^(Campolim|Centro|Éden|Eden)$/i.test(b))
    .filter((b) => !/^(condom[ií]nio|cond\.?)\s*$/i.test(b));
  if (achados.length)
    return achados[0].replace(
      /^Zona\s+(\w+)/i,
      (_, z) => `Zona ${z[0].toUpperCase()}${z.slice(1).toLowerCase()}`,
    );
  if (zona) return `Zona ${zona[1][0].toUpperCase()}${zona[1].slice(1).toLowerCase()}`;
  const cidade = MUNICIPIOS.find((c) => new RegExp(`\\b${c}\\b`, "i").test(t));
  return cidade ?? null;
}

export type Classified = Omit<OpportunityPost, "id" | "corretor" | "texto" | "posted_at">;

/** Separa procura × oferta × outros e extrai tipo, finalidade, bairro e valores. */
export function classifyPost(text: string): Classified {
  const t = text.trim();
  const tipo = classifyTipo(t);
  const valores = extractValues(t);
  const cabeca = t.slice(0, 140);
  // Anúncio começa dizendo o que é ("CASA À VENDA", "LOCAÇÃO |", "Oportunidade:"); pedido costuma ser pergunta.
  const anuncio =
    OFERTA.test(t.slice(0, 70)) &&
    !/\?/.test(cabeca) &&
    !/\b(demanda|cliente|procuro|busco)\b/i.test(t.slice(0, 70));
  const pergunta =
    /^(alguma?|algu[eé]m|quem|tem algu|to precisando|estou precisando|precisando)\b/i.test(
      t.replace(/^(ol[aá]|oi+|bom dia|boa tarde|boa noite|pessoal|time|parceiros)[!,. ]*/gi, ""),
    ) ||
    (t.length < 200 && /\?\s*$/.test(t));
  const pedeNaFrente = PROCURA.test(cabeca) || /\bprecisando\b/i.test(cabeca);
  let kind: OpportunityKind = "outros";
  if (t.length >= 25 && (pergunta || (pedeNaFrente && !anuncio)))
    kind = tipo || pedeNaFrente ? "procura" : "outros";
  else if (t.length >= 40 && tipo && (OFERTA.test(t) || CARACTERISTICA.test(t) || valores.length))
    kind = "oferta";
  else if (t.length >= 25 && PROCURA.test(t)) kind = "procura";

  const loc = /\b(loca[cç][aã]o|alug\w*|aluguel|locar)\b/i.test(t);
  const venda =
    /\b(venda|vend\w*|compra\w*|financ\w*|[aà] vista|caixa aprov\w*|investi\w*)\b/i.test(t);
  let finalidade: Finalidade | null = loc && !venda ? "Locação" : venda && !loc ? "Venda" : null;
  if (!finalidade && loc && venda)
    finalidade = /\b(pacote|aluguel)\b/i.test(t) ? "Locação" : "Venda";
  const maior = valores.length ? Math.max(...valores) : null;
  if (!finalidade && maior) finalidade = maior <= 20_000 ? "Locação" : "Venda";

  let valor_min: number | null = null;
  let valor_max: number | null = null;
  let valor: number | null = null;
  if (kind === "procura" && valores.length) {
    const faixa = t.match(
      /\bde\s*(?:r\$\s*)?([\d.,]+)\s*(mil|k)?\s*(?:a|at[eé])\s*(?:r\$\s*)?([\d.,]+)\s*(mil|k|mi|milh[aã]o)?/i,
    );
    const unit = faixa ? (faixa[4] ?? faixa[2] ?? "") : "";
    const fMin = faixa ? toNumber(faixa[1], faixa[2] ?? unit) : null;
    const fMax = faixa ? toNumber(faixa[3], unit) : null;
    if (fMin && fMax && fMin >= 300 && fMax >= fMin && valores.includes(fMax)) {
      valor_min = fMin;
      valor_max = fMax;
    } else valor_max = maior;
  } else if (kind === "oferta" && valores.length)
    valor = valores[valores.length > 1 && /\bpara\b/i.test(t) ? valores.length - 1 : 0];

  return {
    kind,
    tipo,
    finalidade,
    bairro: kind === "outros" ? null : extractBairro(t),
    valor_min,
    valor_max,
    valor,
  };
}

/** Mensagens do leitor que não viram cartão (só link/imagem, resposta curta, resumo automático). */
export function isNoise(text: string): boolean {
  return (
    !text || /cronjob response|job_id:/i.test(text) || text.replace(/[^\p{L}]/gu, "").length < 15
  );
}

// ---------------------------------------------------------------------------------------------
// Idade e cor do cartão
// ---------------------------------------------------------------------------------------------

/** Dias corridos (horário de São Paulo) entre a postagem e hoje. */
export function ageDays(postedAt: string, now: Date = new Date()): number {
  const d = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const a = Date.parse(`${d(new Date(postedAt))}T00:00:00Z`);
  const b = Date.parse(`${d(now)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export type AgeTone = "hoje" | "recente" | "meio" | "vencendo";
export function ageTone(age: number): AgeTone {
  if (age <= 0) return "hoje";
  if (age <= 2) return "recente";
  if (age <= 5) return "meio";
  return "vencendo";
}
export function ageLabel(age: number): string {
  if (age <= 0) return "hoje";
  if (age === 1) return "ontem";
  return age >= 6 ? `${age} dias · vence em ${Math.max(0, VALIDADE_DIAS - age)}d` : `${age} dias`;
}
export function isExpired(postedAt: string, now: Date = new Date()): boolean {
  return ageDays(postedAt, now) > VALIDADE_DIAS;
}

// ---------------------------------------------------------------------------------------------
// Encaixe
// ---------------------------------------------------------------------------------------------

const GENERICO =
  /\b(jardim|jd|vila|vl|parque|pq|residencial|condominio|cond|bairro|regiao|de|da|do|das|dos)\b\.?/g;
const normBairro = (s: string) =>
  sem(s)
    .replace(GENERICO, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Procura sem bairro, "qualquer região" ou só a cidade casa com qualquer bairro. */
function isWildcard(bairro: string | null): boolean {
  if (!bairro) return true;
  const n = sem(bairro);
  return n.startsWith("qualquer") || MUNICIPIOS.some((c) => sem(c) === n);
}

/** Bairros "batem" se algum pedaço da procura (separado por / , e ou) contém ou está contido no outro. */
export function bairroCasa(
  procura: string | null,
  oferta: string | null,
  municipio?: string | null,
): boolean {
  if (isWildcard(procura)) {
    if (!procura || sem(procura).startsWith("qualquer")) return Boolean(oferta || municipio);
    const cidade = sem(procura);
    return (
      !municipio || sem(municipio) === cidade || (oferta ? sem(oferta).includes(cidade) : false)
    );
  }
  const alvos = [oferta, municipio].filter(Boolean).map((x) => normBairro(x as string));
  if (!alvos.length) return false;
  return procura!
    .split(/\/|,|\s+e\s+|\s+ou\s+/i)
    .map(normBairro)
    .filter((p) => p.length >= 3)
    .some((p) => alvos.some((a) => a.length >= 3 && (a.includes(p) || p.includes(a))));
}

/**
 * Zona/região genérica ("Zona Sul", "Zona Centro Oeste", "Região Norte" → depois de normBairro:
 * "zona sul", "zona centro oeste", "norte"). Zona com qualquer número de palavras não é bairro.
 */
const REGIAO_GENERICA =
  /^(?:zona(?: \w+)*|norte|sul|leste|oeste|centro (?:norte|sul|leste|oeste))$/;
const semCidade = (s: string) =>
  MUNICIPIOS.reduce((acc, c) => acc.replace(new RegExp(`\\b${sem(c)}\\b`, "g"), " "), s)
    .replace(/\s+/g, " ")
    .trim();
/** Pedaços de bairro ESPECÍFICO: sem cidade, sem zona/região genérica, com 3+ letras. */
const bairrosEspecificos = (s: string | null): string[] =>
  !s || isWildcard(s)
    ? []
    : s
        .split(/\/|,|\s+e\s+|\s+ou\s+/i)
        .map((p) => semCidade(normBairro(p)))
        .filter((p) => p.length >= 3 && !REGIAO_GENERICA.test(p));

/**
 * Bairro para o encaixe PARCIAL (D2, SPEC §3.3): os DOIS lados precisam de bairro específico e
 * pelo menos um pedaço precisa coincidir. Município nunca substitui bairro ("Centro de Sorocaba"
 * não casa com captação no Jardim Europa nem sem bairro) e zona genérica ("Zona Sul") não é
 * bairro. Não vale para o completo, que segue em bairroCasa.
 */
export function bairroEspecificoCasa(procura: string | null, oferta: string | null): boolean {
  const alvos = bairrosEspecificos(oferta);
  if (!alvos.length) return false;
  return bairrosEspecificos(procura).some((p) =>
    alvos.some((a) => a === p || a.includes(p) || p.includes(a)),
  );
}

const NUM_EXTENSO: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
};
const QTD = String.raw`(?:\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis)`;
// "2 ou 3", "2/3/4", "2 a 3", "3+", "2 ou mais" + dorm/quarto/qto/suíte
const QUARTOS_RE = new RegExp(
  String.raw`\b(${QTD}(?:(?:\s+(?:a|ou|e)\s+|\s*[/,-]\s*)${QTD})*)\s*(?:\+|ou mais)?\s*(dorm\w*|quartos?|qtos?|suites?)\b`,
  "g",
);
/** "até 3 quartos" / "no máximo 2 dorm" é teto, não mínimo: não barra ninguém. */
const TETO_QUARTOS = /(?:\bate|\bmaximo|\bmax\.?)\s*(?:de\s*)?$/;
const qtd = (s: string) => NUM_EXTENSO[s] ?? Number(s);
/**
 * Rótulo de outro campo colado antes do número ("bloco 8/2 quartos" → o 8 é do bloco).
 * "Apto"/"Ap" ficam de fora: no grupo são o TIPO do imóvel ("Apto 2 quartos" = 2 quartos).
 */
const ROTULO_CAMPO = /\b(?:bloco|bl|torre|andar|lote|quadra|qd|unidade|n|no|numero|vagas?)\.?\s*$/;

/**
 * Mínimo de quartos pedido no texto da procura ("3 dormitórios", "2 ou 3 quartos" = 2,
 * "três suítes"). Suíte também é quarto: só vale se o texto não falar em quartos/dormitórios.
 * null = não informado. shortcut: lê só número colado à palavra (não entende "quartos: 3").
 */
export function quartosPedidos(texto: string | null | undefined): number | null {
  let quartos: number | null = null;
  let suites: number | null = null;
  const t = sem(texto ?? "");
  for (const m of t.matchAll(QUARTOS_RE)) {
    if (TETO_QUARTOS.test(t.slice(Math.max(0, m.index - 15), m.index))) continue;
    const n = Math.min(...m[1].split(/\s+(?:a|ou|e)\s+|\s*[/,-]\s*/).map(qtd));
    if (!(n >= 1 && n <= 10)) continue;
    if (m[2].startsWith("suite")) suites = Math.max(suites ?? 0, n);
    else quartos = Math.max(quartos ?? 0, n);
  }
  return quartos ?? suites;
}

/**
 * Quartos que a OFERTA do grupo tem (F1, t_628585d9, SPEC t_041fa6ab §3.2):
 * - só dormitório/quarto conta ("dorm*", "quarto(s)", "qto(s)"); suíte sozinha não (1 suíte pode
 *   estar numa casa de 4 quartos → sem número = passa);
 * - "até 3 quartos" é teto: ignora;
 * - "2/3 dorms", "2 ou 3 quartos" = o imóvel tem opções de 2 e de 3 → usa o MAIOR (decisão D1);
 * - várias menções → a maior. null = não informado.
 * Contraste: a procura (quartosPedidos) usa o MÍNIMO.
 */
export function quartosOfertados(texto: string | null | undefined): number | null {
  let quartos: number | null = null;
  const t = sem(texto ?? "");
  for (const m of t.matchAll(QUARTOS_RE)) {
    if (m[2].startsWith("suite")) continue;
    if (TETO_QUARTOS.test(t.slice(Math.max(0, m.index - 15), m.index))) continue;
    // Só "/", "ou", "a", "e" ligam ALTERNATIVAS de quartos ("2/3", "2 ou 3"). Vírgula e hífen
    // separam campos do anúncio ("Bloco 8, 2 quartos", "Torre 4 - 2 dorms"): vale o número colado
    // à palavra. E número logo depois de bloco/torre/andar/lote/nº nunca é quarto.
    const campos = m[1].split(/\s*[,-]\s*/);
    const alternativas = campos.at(-1)!.split(/\s+(?:a|ou|e)\s+|\s*\/\s*/);
    // O rótulo (bloco/torre…) só é dono do PRIMEIRO número da captura. Se vírgula/hífen já
    // separou esse número ("Bloco 8, 3/2 quartos"), as alternativas restantes valem inteiras.
    const antes = t.slice(Math.max(0, m.index - 12), m.index);
    if (campos.length === 1 && ROTULO_CAMPO.test(antes)) alternativas.shift(); // "Bloco 8/2 quartos"
    if (!alternativas.length) continue;
    const n = Math.max(...alternativas.map(qtd));
    if (!(n >= 1 && n <= 10)) continue;
    quartos = Math.max(quartos ?? 0, n);
  }
  return quartos;
}

/** Quartos da ficha da captação ("3", "02"); vazio, 0 ou valor absurdo (> 20) = não informado. */
export function quartosCaptacao(
  ficha: string | null | undefined,
  tipoImovel?: string | null,
): number | null {
  const n = Number((ficha ?? "").trim());
  if (Number.isInteger(n) && n >= 1 && n <= 20) return n;
  return quartosPedidos(tipoImovel); // "APARTAMENTO 2 QUARTOS"
}

/** Procura e captação com quartos informados: a captação precisa ter pelo menos o pedido. */
export function quartosCasa(pedido: number | null, oferta: number | null | undefined): boolean {
  return !pedido || !oferta || oferta >= pedido;
}

/**
 * Valor da oferta dentro da faixa da procura: até o teto + 10%; por baixo, o mínimo do cliente
 * com 10% de folga ou, sem mínimo, PISO_FRACAO_TETO do teto.
 */
export function valorCasa(
  procura: Pick<OpportunityPost, "valor_min" | "valor_max">,
  valor: number | null,
): boolean {
  if (!valor || !procura.valor_max) return false;
  const piso = procura.valor_min
    ? procura.valor_min * (1 - MARGEM_TETO)
    : procura.valor_max * PISO_FRACAO_TETO;
  return valor <= procura.valor_max * (1 + MARGEM_TETO) && valor >= piso;
}

type Ofertavel = {
  tipo: TipoImovel | null;
  finalidade: Finalidade | null;
  bairro: string | null;
  municipio?: string | null;
  valor: number | null;
  /** Captação: quartos da ficha. Oferta do grupo: quartosOfertados(texto). null = não barra. */
  quartos?: number | null;
};

/**
 * Nível do encaixe (SPEC t_041fa6ab §3.1):
 * - "completo": tipo, finalidade, bairro, quartos e valor casam (regras de sempre) → 🤝/⭐, e só
 *   ele pode virar alerta de WhatsApp;
 * - "sem_valor": a procura NÃO tem teto (valor_max), mas tipo, finalidade, bairro ESPECÍFICO
 *   (não vale sem bairro, "Qualquer região" nem só a cidade — D2) e quartos casam → 💡 só no mural.
 * Procura com teto cuja oferta fica fora da faixa continua sem encaixe (não vira parcial).
 */
export type Nivel = "completo" | "sem_valor";

/** Ordem dentro do cartão: completo antes de sem valor (§3.4). */
export const ORDEM_NIVEL: Record<Nivel, number> = { completo: 0, sem_valor: 1 };

export function encaixeNivel(procura: OpportunityPost, oferta: Ofertavel): Nivel | null {
  if (procura.kind !== "procura" || !procura.tipo || procura.tipo !== oferta.tipo) return null;
  if (!procura.finalidade || procura.finalidade !== oferta.finalidade) return null;
  if (!bairroCasa(procura.bairro, oferta.bairro, oferta.municipio)) return null;
  if (!quartosCasa(quartosPedidos(procura.texto), oferta.quartos)) return null;
  if (procura.valor_max) return valorCasa(procura, oferta.valor) ? "completo" : null;
  return bairroEspecificoCasa(procura.bairro, oferta.bairro) ? "sem_valor" : null;
}

/**
 * Encaixe COMPLETO (decisão D-A): é o único que os alertas usam (captureMatches/planAlerts).
 * Por isso o parcial "sem_valor" nunca gera WhatsApp.
 */
export function encaixa(procura: OpportunityPost, oferta: Ofertavel): boolean {
  return encaixeNivel(procura, oferta) === "completo";
}

const mesmoNome = (a: string, b: string) => {
  const x = sem(a).split(/\s+/)[0];
  const y = sem(b).split(/\s+/)[0];
  return x.length >= 3 && x === y && sem(a).split(/\s+/)[1] === sem(b).split(/\s+/)[1];
};

export const pairKey = (postId: string, targetId: string) => `${postId}|${targetId}`;

/**
 * Duas procuras são a "mesma procura" (repostagem com outro texto): mesmo corretor (cadastro
 * ligado ou, sem cadastro nos dois, o mesmo nome), mesmo tipo, mesma finalidade e teto até
 * DIFERENCA_TETO_MESMA_PROCURA de diferença (sem teto nos dois também conta). Bairro não entra:
 * o aviso é sobre o MESMO imóvel, e ele já foi mostrado a esse corretor.
 */
const nomeNorm = (s: string) => sem(s).replace(/\s+/g, " ").trim();

export function mesmaProcura(
  a: Pick<OpportunityPost, "corretor" | "author_profile_id" | "tipo" | "finalidade" | "valor_max">,
  b: Pick<OpportunityPost, "corretor" | "author_profile_id" | "tipo" | "finalidade" | "valor_max">,
): boolean {
  const autor =
    a.author_profile_id && b.author_profile_id
      ? a.author_profile_id === b.author_profile_id
      : nomeNorm(a.corretor) === nomeNorm(b.corretor);
  if (!autor || a.tipo !== b.tipo || a.finalidade !== b.finalidade) return false;
  if (!a.valor_max || !b.valor_max) return !a.valor_max && !b.valor_max;
  const [x, y] = [Math.min(a.valor_max, b.valor_max), Math.max(a.valor_max, b.valor_max)];
  return y - x <= y * DIFERENCA_TETO_MESMA_PROCURA;
}

/** Mesmo autor identificado nos dois lados (não é encaixe). */
const mesmoAutor = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a) && a === b;

/** Par do grupo com o nível do encaixe. */
export type ParGrupo = { post: OpportunityPost; nivel: Nivel };

/** Completo antes de sem valor; empate: postagem mais recente primeiro (§3.4). */
const porNivelEData = (a: ParGrupo, b: ParGrupo) =>
  ORDEM_NIVEL[a.nivel] - ORDEM_NIVEL[b.nivel] || b.post.posted_at.localeCompare(a.post.posted_at);

/**
 * Procura × oferta do grupo (autores diferentes, sem vencidos, sem pares "não encaixa"), com o
 * nível de cada par, já na ordem do cartão. A oferta é lida com os quartos do texto
 * (quartosOfertados, §3.2). Só para o mural: ofertas do grupo nunca geram alerta.
 */
export function paresGrupo(
  posts: OpportunityPost[],
  hidden: Set<string>,
  now = new Date(),
): Map<string, ParGrupo[]> {
  const vivos = posts.filter((p) => !isExpired(p.posted_at, now));
  const out = new Map<string, ParGrupo[]>();
  const add = (k: string, p: ParGrupo) => out.set(k, [...(out.get(k) ?? []), p]);
  for (const pr of vivos.filter((p) => p.kind === "procura"))
    for (const of of vivos.filter(
      (p) =>
        p.kind === "oferta" &&
        p.corretor !== pr.corretor &&
        !mesmoAutor(p.author_profile_id, pr.author_profile_id),
    )) {
      if (hidden.has(pairKey(pr.id, of.id))) continue;
      const nivel = encaixeNivel(pr, { ...of, quartos: quartosOfertados(of.texto) });
      if (!nivel) continue;
      add(pr.id, { post: of, nivel });
      add(of.id, { post: pr, nivel });
    }
  for (const lista of out.values()) lista.sort(porNivelEData);
  return out;
}

/** Procura × oferta do grupo só com encaixe COMPLETO (🤝). */
export function groupMatches(
  posts: OpportunityPost[],
  hidden: Set<string>,
  now = new Date(),
): Map<string, OpportunityPost[]> {
  const out = new Map<string, OpportunityPost[]>();
  for (const [id, pares] of paresGrupo(posts, hidden, now)) {
    const completos = pares.filter((p) => p.nivel === "completo").map((p) => p.post);
    if (completos.length) out.set(id, completos);
  }
  return out;
}

/** Procura × captação aprovada da equipe. Quem postou a procura não recebe da própria captação. */
export function captureMatches(
  posts: OpportunityPost[],
  captures: CaptureCandidate[],
  hidden: Set<string>,
  now = new Date(),
): { post: OpportunityPost; capture: CaptureCandidate }[] {
  const out: { post: OpportunityPost; capture: CaptureCandidate }[] = [];
  for (const pr of posts)
    if (pr.kind === "procura" && !isExpired(pr.posted_at, now))
      for (const c of captures)
        if (
          !hidden.has(pairKey(pr.id, c.id)) &&
          !mesmoNome(pr.corretor, c.captor_nome) &&
          !mesmoAutor(pr.author_profile_id, c.captor_id) &&
          encaixa(pr, c)
        )
          out.push({ post: pr, capture: c });
  return out;
}

/**
 * Igual a captureMatches, mas também com o parcial "sem_valor" e o nível de cada par.
 * SÓ PARA O MURAL: os alertas usam captureMatches (só completo), nunca esta função.
 */
export function paresCaptacao(
  posts: OpportunityPost[],
  captures: CaptureCandidate[],
  hidden: Set<string>,
  now = new Date(),
): { post: OpportunityPost; capture: CaptureCandidate; nivel: Nivel }[] {
  const out: { post: OpportunityPost; capture: CaptureCandidate; nivel: Nivel }[] = [];
  for (const pr of posts)
    if (pr.kind === "procura" && !isExpired(pr.posted_at, now))
      for (const c of captures) {
        if (
          hidden.has(pairKey(pr.id, c.id)) ||
          mesmoNome(pr.corretor, c.captor_nome) ||
          mesmoAutor(pr.author_profile_id, c.captor_id)
        )
          continue;
        const nivel = encaixeNivel(pr, c);
        if (nivel) out.push({ post: pr, capture: c, nivel });
      }
  return out;
}

/**
 * Quem está olhando o mural. Staff = gestor, administrador, administrador principal, staff,
 * team leader ou coordenador (decidido no banco por opportunity_is_staff).
 */
export type MuralViewer = { userId: string; isStaff: boolean };

/** Captação devolvida ao mural: só o que o selo mostra (sem captor_id). */
export type EncaixeCaptacao = Pick<
  CaptureCandidate,
  "id" | "captor_nome" | "bairro" | "municipio" | "valor"
>;

/**
 * Encaixes que ESTE usuário pode ver, por id de post (serializável: vai do servidor para a tela).
 * Cada lista já vem na ordem do cartão: completo → sem valor; empate pela postagem mais recente.
 */
export type EncaixesVisiveis = {
  grupo: Record<string, { id: string; nivel: Nivel }[]>;
  equipe: Record<string, (EncaixeCaptacao & { nivel: Nivel })[]>;
};

/**
 * Filtro de envolvimento (t_6dd4a31b, pedido de Denis):
 * - ⭐ procura × captação: o dono da captação e o autor da procura;
 * - 🤝 procura × oferta: os autores dos dois posts;
 * - staff vê todos. Post sem autor identificado não dá acesso a corretor nenhum.
 * Roda no servidor, que é quem tem as captações de todos e o autor de cada post.
 */
export function encaixesVisiveis(
  posts: OpportunityPost[],
  captures: CaptureCandidate[],
  hidden: Set<string>,
  viewer: MuralViewer,
  now = new Date(),
): EncaixesVisiveis {
  const meu = (p: OpportunityPost) =>
    Boolean(viewer.userId) && p.author_profile_id === viewer.userId;
  const grupo: EncaixesVisiveis["grupo"] = {};
  for (const [id, pares] of paresGrupo(posts, hidden, now)) {
    const post = posts.find((p) => p.id === id);
    const lista = pares
      .filter((o) => viewer.isStaff || (post && (meu(post) || meu(o.post))))
      .map((o) => ({ id: o.post.id, nivel: o.nivel }));
    if (lista.length) grupo[id] = lista;
  }
  const equipe: EncaixesVisiveis["equipe"] = {};
  for (const { post, capture: c, nivel } of paresCaptacao(posts, captures, hidden, now)) {
    if (!viewer.isStaff && !meu(post) && c.captor_id !== viewer.userId) continue;
    (equipe[post.id] ??= []).push({
      id: c.id,
      captor_nome: c.captor_nome,
      bairro: c.bairro,
      municipio: c.municipio,
      valor: c.valor,
      nivel,
    });
  }
  // Captação não tem data de postagem: completo antes de sem valor, mantendo a ordem de chegada.
  for (const lista of Object.values(equipe))
    lista.sort((a, b) => ORDEM_NIVEL[a.nivel] - ORDEM_NIVEL[b.nivel]);
  return { grupo, equipe };
}

/** Converte a captação (form_data) em candidato ao encaixe. */
export function captureCandidate(row: {
  id: string;
  captor_id: string;
  captor_nome: string | null;
  tipo_imovel: string | null;
  bairro: string | null;
  municipio: string | null;
  valor_imovel: string | null;
  /** form_data->ficha->>quartos (opcional: quem não lê fica sem filtro de quartos). */
  quartos?: string | null;
}): CaptureCandidate {
  const v = extractValues(`R$ ${row.valor_imovel ?? ""}`);
  return {
    id: row.id,
    captor_id: row.captor_id,
    captor_nome: row.captor_nome ?? "Captador",
    tipo: classifyTipo(row.tipo_imovel ?? ""),
    finalidade: FINALIDADE_CAPTACAO,
    bairro: row.bairro?.trim() || null,
    municipio: row.municipio?.trim() || null,
    valor: v[0] ?? null,
    quartos: quartosCaptacao(row.quartos, row.tipo_imovel),
  };
}

// ---------------------------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------------------------

export function brl(v: number): string {
  if (v >= 1e6) return `R$ ${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi`;
  if (v >= 1e4) return `R$ ${Math.round(v / 1000)} mil`;
  return `R$ ${v.toLocaleString("pt-BR")}`;
}

export function faixaTexto(
  p: Pick<OpportunityPost, "kind" | "valor" | "valor_min" | "valor_max">,
): string {
  if (p.kind === "oferta") return p.valor ? brl(p.valor) : "Sem valor";
  if (p.kind === "procura")
    return p.valor_max
      ? p.valor_min
        ? `${brl(p.valor_min)} a ${brl(p.valor_max)}`
        : `até ${brl(p.valor_max)}`
      : "Sem teto informado";
  return "—";
}

/** Texto do alerta de WhatsApp (procura do grupo × captação da equipe). */
export function alertMessage(post: OpportunityPost, c: CaptureCandidate, appUrl: string): string {
  const acima =
    post.valor_max && c.valor && c.valor > post.valor_max
      ? ` (${Math.round((c.valor / post.valor_max - 1) * 100)}% acima do teto, dentro da margem)`
      : "";
  const faixa = faixaTexto(post);
  return [
    `🔔 Oportunidade: ${post.corretor} tem cliente procurando ${(post.tipo ?? "imóvel").toLowerCase()} para ${(post.finalidade ?? "").toLowerCase()} em ${post.bairro ?? "qualquer região"}${faixa === "Sem teto informado" ? "" : ` ${faixa}`}.`,
    `Sua captação ${c.bairro ? `no ${c.bairro}` : ""}${c.valor ? ` (${brl(c.valor)})` : ""}${acima} parece encaixar.`,
    `Veja: ${appUrl.replace(/\/$/, "")}/oportunidades`,
  ].join("\n");
}

/** Chave estável do post para não duplicar repostagens (mesmo autor + mesmo texto). */
export function sourceKeyInput(corretor: string, texto: string): string {
  return `${sem(corretor)}|${sem(texto).replace(/\s+/g, " ").slice(0, 400)}`;
}
