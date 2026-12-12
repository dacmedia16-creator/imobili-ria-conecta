// Nota do imóvel (escala RE/MAX de avaliação de gestões) — módulo puro de cálculo.
// SPEC t_cdf9952f §3, §5-D5 e §7. Porta do objeto `NotaImovel` da maquete aprovada
// (PROTOTIPO-nota-do-imovel.html), com 3 mudanças:
//   1) T4 com comparação exata em inteiros e "nenhuma ação vencida" = 5;
//   2) entradas inválidas (negativo, feito > vencido, NaN) são normalizadas, nunca lançam erro;
//   3) origem do T1 (leads ligados × contatos dos portais, com a frase de limitação).
// Sem React, sem tela e sem cliente do banco: só recebe os fatos de `nota_imovel_dados`.

/** Uma linha de `nota_imovel_dados` (SPEC §6-F3) — só contagens e datas, nunca dado pessoal. */
export interface NotaImovelDados {
  capture_id: string;
  status: string;
  imovel: string | null;
  signed_on: string | null;
  dias_gestao: number | null;
  prazo_contrato_dias: number | null;
  leads30: number;
  contatos_portal30: number;
  contatos_portal_confirmado: boolean;
  visitas30: number;
  propostas30: number;
  plano_pontos_feitos_vencidos: number;
  plano_pontos_vencidos: number;
  plano_acoes_vencidas: number;
  plano_acoes_feitas_vencidas: number;
  plano_essenciais_atrasadas: number;
  t3_posicao_preco: number | null;
  t3_em: string | null;
  t5_posicionamento: number | null;
  t5_em: string | null;
}

/** Estudo de Mercado (fase 2, D1): competitivo = início da faixa competitiva, ideal = mercado, teto = otimista. */
export interface EstudoMercado {
  preco: number;
  competitivo: number;
  ideal: number;
  teto: number;
}

/**
 * Respostas que valem por cima das gravadas na entrada (ex.: a tela recalcula na hora depois de responder).
 * Chave ausente = usa o valor da entrada; `null` = sem resposta.
 */
export interface RespostasNota {
  t3?: number | null;
  t5?: number | null;
  estudo?: EstudoMercado | null;
}

export interface TopicoNota {
  n: number | null;
  texto: string;
  origem: string | null;
  /** Frase simples sobre a qualidade do dado (T1 com portais sem período confirmado). */
  limitacao?: string;
}

export interface TopicoPlano extends TopicoNota {
  /** Percentual exato (0–100) dos pontos feitos sobre os pontos vencidos. */
  pct: number;
  /** Percentual para mostrar ao corretor, com 1 casa decimal ("20,5%"). */
  pctTexto: string;
}

export interface FaixaNota {
  id: "alta" | "boa" | "media" | "baixa" | "baixissima";
  nome: string;
  min: number;
  max: number;
}

export interface ResultadoNota {
  t1: TopicoNota;
  t2: TopicoNota;
  t3: TopicoNota;
  t4: TopicoPlano;
  t5: TopicoNota;
  /**
   * Sem data de assinatura não há nota (SPEC §3: "Nota disponível depois da assinatura").
   * Diferente de provisória: aqui não existe selo nem faixa, e `total`/`max`/`faixa` são null.
   */
  semNota: boolean;
  /** Soma das notas + 1 por tópico que falta (o pior caso). Com nada faltando, é a nota. */
  total: number | null;
  /** Melhor caso das respostas que faltam. Igual a `total` quando nada falta. */
  max: number | null;
  /** Quantas respostas do corretor (T3/T5) faltam. */
  faltam: number;
  faixa: FaixaNota | null;
  provisoria: boolean;
  /** "9 a 16" (provisória), "16" ou "Nota disponível depois da assinatura". */
  totalTexto: string;
  /** No máximo 3, por urgência. */
  passos: string[];
}

// ---------------------------------------------------------------- normalização

/** Número inteiro ≥ 0; NaN, infinito, texto e negativo viram 0. */
function contagem(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(x) || x <= 0) return 0;
  return Math.floor(x);
}

/** Inteiro dentro de [min, max] ou null (vazio, fração, fora do intervalo, NaN). */
function escolhaValida(v: unknown, min: number, max: number): number | null {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return null;
  return v;
}

// ---------------------------------------------------------------- faixas

const FAIXAS: readonly FaixaNota[] = [
  { id: "alta", nome: "Alta", min: 21, max: 24 },
  { id: "boa", nome: "Boa", min: 16, max: 20 },
  { id: "media", nome: "Média", min: 11, max: 15 },
  { id: "baixa", nome: "Baixa", min: 6, max: 10 },
  { id: "baixissima", nome: "Baixíssima", min: 5, max: 5 },
];

export function faixaDoTotal(total: number): FaixaNota {
  const t = Number.isFinite(total) ? total : 0;
  return FAIXAS.find((f) => t >= f.min) ?? FAIXAS[FAIXAS.length - 1];
}

// ---------------------------------------------------------------- T1

export const T1_ORIGEM_LEADS = "Contatos ligados à captação";
export const T1_ORIGEM_PORTAL_CONFIRMADO =
  "Contatos dos portais (período confirmado: últimos 30 dias)";
export const T1_ORIGEM_PORTAL_NAO_CONFIRMADO =
  "Contatos dos portais (período não confirmado; última coleta)";
export const T1_LIMITACAO =
  "Os portais ainda não dizem de quando é o contato; vale como sinal, não como número exato.";

function topico1(e: NotaImovelDados): TopicoNota {
  const leads = contagem(e.leads30);
  const visitas = contagem(e.visitas30);
  const propostas = contagem(e.propostas30);
  // "Consulta": leads ligados à captação têm prioridade; sem eles, contatos dos portais do anúncio.
  const usaLeads = leads > 0;
  const consultas = usaLeads ? leads : contagem(e.contatos_portal30);
  const confirmado = e.contatos_portal_confirmado === true;
  const origem = usaLeads
    ? T1_ORIGEM_LEADS
    : confirmado
      ? T1_ORIGEM_PORTAL_CONFIRMADO
      : T1_ORIGEM_PORTAL_NAO_CONFIRMADO;
  const base: Pick<TopicoNota, "origem" | "limitacao"> =
    !usaLeads && !confirmado ? { origem, limitacao: T1_LIMITACAO } : { origem };

  if (propostas > 0) {
    return visitas >= 4
      ? { n: 5, texto: "4 ou mais visitas com proposta — preço adequado", ...base }
      : { n: 4, texto: "Visitas com proposta — preço próximo do mercado", ...base };
  }
  if (visitas >= 1) return { n: 3, texto: "Visitas sem proposta — preço um pouco alto", ...base };
  if (consultas > 0)
    return { n: 2, texto: "Consultas sem visita — preço extremamente alto", ...base };
  return { n: 1, texto: "Sem consultas — preço fora de mercado", ...base };
}

// ---------------------------------------------------------------- T2

const T2_ORIGEM = "Data da assinatura da exclusividade";

function diasDeGestao(e: NotaImovelDados): number | null {
  if (e.signed_on == null || e.dias_gestao == null) return null;
  const d = Number(e.dias_gestao);
  if (!Number.isFinite(d)) return null;
  // Assinatura no futuro (erro de data) conta como 0 dias.
  return Math.max(0, Math.floor(d));
}

function topico2(dias: number | null): TopicoNota {
  if (dias === null) return { n: null, texto: "Sem data de assinatura", origem: null };
  if (dias <= 60) return { n: 5, texto: "Até 60 dias", origem: T2_ORIGEM };
  if (dias <= 90) return { n: 4, texto: "61 a 90 dias", origem: T2_ORIGEM };
  if (dias <= 120) return { n: 3, texto: "91 a 120 dias (prazo médio RE/MAX)", origem: T2_ORIGEM };
  if (dias <= 180) return { n: 2, texto: "121 a 180 dias", origem: T2_ORIGEM };
  return { n: 1, texto: "Acima de 180 dias", origem: T2_ORIGEM };
}

// ---------------------------------------------------------------- T3

export const OPCOES_T3: readonly { n: number; texto: string }[] = [
  { n: 1, texto: "Acima do otimista" },
  { n: 2, texto: "Entre o otimista e o mercado" },
  { n: 3, texto: "No mercado" },
  { n: 4, texto: "Entre o mercado e o competitivo" },
  { n: 5, texto: "Abaixo do competitivo" },
];

const T3_ORIGEM_ESTUDO = "Estudo de Mercado MAX";
const T3_ORIGEM_CORRETOR = "Resposta do corretor";

function estudoValido(s: EstudoMercado | null | undefined): EstudoMercado | null {
  if (!s) return null;
  const ok = [s.preco, s.competitivo, s.ideal, s.teto].every(
    (v) => typeof v === "number" && Number.isFinite(v) && v > 0,
  );
  return ok ? s : null;
}

function centavos(reais: number): number {
  return Math.round(reais * 100);
}

function topico3(estudo: EstudoMercado | null, escolha: number | null): TopicoNota {
  if (estudo) {
    // Valores em reais com centavos: compara em centavos inteiros para não errar na borda
    // por causa da conta em ponto flutuante (ex.: ideal 100.002,00 → 101.002,02 e 99.001,98 = 3).
    const preco = centavos(estudo.preco);
    const competitivo = centavos(estudo.competitivo);
    const ideal = centavos(estudo.ideal);
    const teto = centavos(estudo.teto);
    let n: number;
    if (preco > teto) n = 1;
    // "No mercado" = até 1% do valor ideal (inclusive); sem divisão, só inteiros.
    else if (Math.abs(preco - ideal) * 100 <= ideal) n = 3;
    else if (preco > ideal) n = 2;
    else if (preco >= competitivo) n = 4;
    else n = 5;
    return { n, texto: OPCOES_T3[n - 1].texto, origem: T3_ORIGEM_ESTUDO };
  }
  if (escolha !== null)
    return { n: escolha, texto: OPCOES_T3[escolha - 1].texto, origem: T3_ORIGEM_CORRETOR };
  return { n: null, texto: "Falta responder", origem: null };
}

// ---------------------------------------------------------------- T4

/** Peso de uma ação do plano: `vital` (essencial) = 3, `importante` = 2, qualquer outro (complementar) = 1. */
export function pesoAcao(weight: string | null | undefined): number {
  if (weight === "vital") return 3;
  if (weight === "importante") return 2;
  return 1;
}

/** Normaliza os pontos do plano: inteiros ≥ 0 e feito nunca acima do vencido. */
function pontosPlano(feitos: unknown, vencidos: unknown): { feito: number; vencido: number } {
  const vencido = contagem(vencidos);
  const feito = Math.min(contagem(feitos), vencido);
  return { feito, vencido };
}

/** % dos pontos feitos sobre os pontos já vencidos (0–100). Nenhuma vencida = 100. */
export function percentualPlano(feitos: number, vencidos: number): number {
  const { feito, vencido } = pontosPlano(feitos, vencidos);
  if (vencido === 0) return 100;
  return (feito * 100) / vencido;
}

function formatarPct(pct: number): string {
  return `${pct.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

const T4_ORIGEM = "Plano de marketing (só ações já vencidas, peso 3/2/1)";

function topico4(e: NotaImovelDados): TopicoPlano {
  const { feito, vencido } = pontosPlano(e.plano_pontos_feitos_vencidos, e.plano_pontos_vencidos);
  const pct = percentualPlano(feito, vencido);
  const pctTexto = formatarPct(pct);
  const base = { pct, pctTexto, origem: T4_ORIGEM };
  if (vencido === 0) return { n: 5, texto: "Nada venceu ainda — plano em dia", ...base };
  // Comparação exata em inteiros, sem arredondar (20,0% = 1; 20,5% = 2).
  const f = feito * 100;
  if (f <= 20 * vencido) return { n: 1, texto: "Até 20% — aumentar muito as ações", ...base };
  // Textos seguem os cortes exatos: 20,5% fica em "acima de 20% até 40%".
  if (f <= 40 * vencido)
    return { n: 2, texto: "Acima de 20% até 40% — aumentar as ações", ...base };
  if (f <= 60 * vencido)
    return { n: 3, texto: "Acima de 40% até 60% — quase dentro do esperado", ...base };
  if (f <= 80 * vencido)
    return { n: 4, texto: "Acima de 60% até 80% — dentro do esperado", ...base };
  return { n: 5, texto: "Acima de 80% — marketing completo", ...base };
}

// ---------------------------------------------------------------- T5

export const OPCOES_T5: readonly { n: number; texto: string }[] = [
  { n: 4, texto: "Na minha área de atuação" },
  { n: 3, texto: "Bairro vizinho (área secundária)" },
  { n: 2, texto: "Outro bairro da mesma cidade" },
  { n: 1, texto: "Outra cidade" },
];

function topico5(escolha: number | null): TopicoNota {
  const o = OPCOES_T5.find((x) => x.n === escolha);
  return o
    ? { n: o.n, texto: o.texto, origem: T3_ORIGEM_CORRETOR }
    : { n: null, texto: "Falta responder", origem: null };
}

// ---------------------------------------------------------------- próximos passos

const MAX_PASSOS = 3;

function proximosPassos(
  r: Pick<ResultadoNota, "t1" | "t3" | "t4" | "t5">,
  dias: number | null,
  prazo: number | null,
  essenciaisAtrasadas: number,
): string[] {
  // Ordem = urgência: renovação > plano atrasado > preço/visitas > respostas que faltam.
  const p: string[] = [];
  if (dias !== null && dias > 180) {
    p.push("Gestão com mais de 180 dias: renovar com nova estratégia (preço, fotos, anúncio).");
  } else if (dias !== null && prazo !== null) {
    const restam = prazo - dias;
    if (restam <= 0)
      p.push("A exclusividade vence hoje ou já venceu: preparar a renovação com o proprietário.");
    else if (restam <= 30)
      p.push(
        `A exclusividade vence em ${restam} ${restam === 1 ? "dia" : "dias"}: preparar a renovação com o proprietário.`,
      );
  }
  if (r.t4.n !== null && r.t4.n <= 3) {
    p.push(
      essenciaisAtrasadas === 1
        ? "Colocar o plano em dia: 1 ação essencial atrasada."
        : `Colocar o plano em dia: ${essenciaisAtrasadas} ações essenciais atrasadas.`,
    );
  }
  if (r.t4.n !== null && r.t4.n >= 4 && r.t1.n !== null && r.t1.n <= 2)
    p.push("Plano em dia e sem visitas: rever o preço com o proprietário.");
  if (r.t1.n === 3)
    p.push(
      "Teve visita e nenhuma proposta: levar ao proprietário o retorno das visitas sobre o preço.",
    );
  if (r.t3.n !== null && r.t3.n <= 2)
    p.push("Preço acima do mercado: apresentar o Estudo de Mercado MAX ao proprietário.");
  if (r.t3.n === null)
    p.push("Responda a posição do preço (ou ligue o Estudo de Mercado) para fechar a nota.");
  if (r.t5.n === null)
    p.push("Responda onde fica o imóvel em relação à sua área para fechar a nota.");
  if (!p.length) p.push("Gestão no caminho certo: manter o plano e acompanhar as propostas.");
  return p.slice(0, MAX_PASSOS);
}

// ---------------------------------------------------------------- cálculo

export const TEXTO_SEM_NOTA = "Nota disponível depois da assinatura";

/** Maior nota possível de cada tópico (para o melhor caso da faixa provisória). */
const MAX_TOPICO = { t1: 5, t2: 5, t3: 5, t4: 5, t5: 4 } as const;

export function calcularNota(
  entrada: NotaImovelDados,
  respostas: RespostasNota = {},
): ResultadoNota {
  const escolhaT3 = escolhaValida(
    "t3" in respostas ? respostas.t3 : entrada.t3_posicao_preco,
    1,
    5,
  );
  const escolhaT5 = escolhaValida(
    "t5" in respostas ? respostas.t5 : entrada.t5_posicionamento,
    1,
    4,
  );
  const dias = diasDeGestao(entrada);
  const prazoBruto =
    entrada.prazo_contrato_dias == null ? null : Number(entrada.prazo_contrato_dias);
  const prazo =
    prazoBruto !== null && Number.isFinite(prazoBruto) && prazoBruto > 0
      ? Math.floor(prazoBruto)
      : null;

  const r = {
    t1: topico1(entrada),
    t2: topico2(dias),
    // O estudo, quando existir (fase 2), vence a escolha do corretor.
    t3: topico3(estudoValido(respostas.estudo), escolhaT3),
    t4: topico4(entrada),
    t5: topico5(escolhaT5),
  };

  if (dias === null) {
    // Sem assinatura: não há nota nem faixa provisória (a falta de T3/T5 não importa aqui).
    return {
      ...r,
      semNota: true,
      total: null,
      max: null,
      faltam: 0,
      faixa: null,
      provisoria: false,
      totalTexto: TEXTO_SEM_NOTA,
      passos: [],
    };
  }

  const chaves = ["t1", "t2", "t3", "t4", "t5"] as const;
  const faltando = chaves.filter((k) => r[k].n === null);
  const soma = chaves.reduce((a, k) => a + (r[k].n ?? 0), 0);
  // Provisória: pior caso = cada tópico que falta vale 1; melhor caso = vale o máximo do tópico.
  const total = soma + faltando.length;
  const max = soma + faltando.reduce((a, k) => a + MAX_TOPICO[k], 0);
  const provisoria = faltando.length > 0;

  return {
    ...r,
    semNota: false,
    total,
    max,
    faltam: faltando.length,
    faixa: faixaDoTotal(total),
    provisoria,
    totalTexto: provisoria ? `${total} a ${max}` : String(total),
    passos: proximosPassos(r, dias, prazo, contagem(entrada.plano_essenciais_atrasadas)),
  };
}
