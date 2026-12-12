// Nicole "conversando de verdade" (card t_7b59589c, "caminho 2" de Denis 27/10/2026, tópico 6238).
//
// O modelo ESCREVE a resposta ao cliente, mas com travas:
//   1) ANTES do modelo, as regras de sempre decidem (leads-ia.ts / banco): opt-out, assunto sensível, pedido de
//      pessoa, quem não é lead, recusa, permuta, mídia e "é robô?" saem com o texto fixo. Nada disso muda.
//   2) O roteiro fixo (proximaResposta) roda SEMPRE primeiro: a resposta dele é o PLANO B.
//   3) O modelo recebe só: histórico curto (telefone/e-mail mascarados), a ficha do imóvel do lead, os imóveis
//      parecidos do XML da própria imobiliária, o que já foi qualificado e as opções de visita.
//   4) DEPOIS do modelo e ANTES do envio, um validador determinístico (validarRedacao) confere cada número,
//      link e afirmação. Qualquer falha (erro, demora, JSON ruim, bloqueio) = sai o plano B.
// Ligado por imobiliária (lead_config.ia_redige, padrão DESLIGADO). Uso (tokens/custo) e bloqueios vão para
// lead_ia_uso SEM conteúdo (só o código do motivo).
import {
  mascararContato,
  MODELO_RE,
  OPENROUTER_URL,
  ENV_OPENROUTER,
  GEMINI_MODELO,
  GEMINI_PRECO_USD_M,
  opcoesOpenRouter,
  rotaDe,
  type EscolhaModelo,
  type UsoModelo,
} from "./leads-ia-modelo";
import {
  CORRETOR,
  categoriaNaoLead,
  ehPergunta,
  ehSensivel,
  falaPermuta,
  MAX_PARECIDOS,
  nomeCitado,
  type FiltroNome,
  DISSE_QUE_GOSTOU,
  ehRua,
  imovelEmFoco,
  norm,
  pediuFotos,
  quartosParecidos,
  contagemExata,
  valorFaixa,
  opcoesVisita,
  PERGUNTA_PERIODO,
  periodoDe,
  semSaudacao,
  temPeriodo,
  visitaDasFalas,
  tipoDe,
  tipoPedido,
  pediuPessoa,
  perguntouSeRobo,
  prazoConfirmacao,
  querVisitar,
  politicaVisita,
  semConviteVisita,
  temConviteVisita,
  type PoliticaVisita,
  resumoQualificacao,
  type ContextoIa,
  type DadosQualificacao,
  type FichaIa,
  type FiltroParecido,
  type ImovelParecido,
  type RespostaIa,
  type ResultadoParecidos,
} from "./leads-ia";

/** Tempo máximo do modelo para escrever (curto: depois disso sai o plano B, sem deixar o cliente esperando). */
export const REDACAO_TIMEOUT_MS = 12_000;
/** Modo observar: a 2ª tentativa tem tempo menor (o trabalho em segundo plano do Worker tem ~30 s no total). */
export const REDACAO_RETRY_TIMEOUT_MS = 6_000;
/** OpenRouter (DeepSeek sem raciocínio: média ~2 s, pior ~5 s no t_48ddeac0): 1ª chamada 8 s, 2ª 6 s e o Gemini
 * de reserva 10 s. Pior caso ≈ 24 s + espera humana (até 6 s), dentro dos ~30 s do Worker (t_3ea838d7). */
export const REDACAO_OR_TIMEOUT_MS = 8_000;
export const REDACAO_GEMINI_RESERVA_MS = 10_000;
/** Validador por imobiliária (lead_config.ia_validador_modo, t_3a4bf078): "bloquear" (padrão) troca a mensagem
 * barrada pelo plano B; "observar" envia SEMPRE a mensagem do modelo e só registra o que teria barrado. */
export type ModoValidador = "bloquear" | "observar";
/** Aviso na conversa (não vai ao cliente) quando, no modo observar, o modelo falha 2 vezes. */
export const AVISO_SEM_RESPOSTA = "Sem resposta da IA: o modelo falhou 2 vezes nesta mensagem do cliente. Responda o cliente por aqui.";
export const REDACAO_MAX_CHARS = 400;
const HISTORICO_MAX = 10;

export type FalaHistorico = { autor: "ia" | "cliente" | "sistema"; texto: string };

/** Resposta honesta, curta, quando o cliente pergunta DIRETAMENTE se é robô/IA (limite decidido com Denis). */
export function textoRobo(ctx: Pick<ContextoIa, "ia_nome" | "org_nome">): string {
  const nome = (ctx.ia_nome || "Victoria").trim();
  return `Sou a ${nome}, assistente${ctx.org_nome ? ` da ${ctx.org_nome}` : ""}, e respondo por aqui com ajuda de um sistema. Se preferir falar com um corretor, te passo agora. Quer?`;
}

// --- Dados que o modelo pode usar ------------------------------------------------------------------------

/** "R$ 420,00" -> "R$ 420"; "R$ 100,00 por mês" -> "R$ 100 por mês" (um padrão só de valor). */
export function valorCurto(s: string | undefined): string | undefined {
  return s ? s.replace(/(R\$\s*[\d.]+),00\b/g, "$1") : s;
}

/** Ficha enxuta para o modelo (sem código, sem disponibilidade, sem nada que o XML não trouxe). */
/** t_d5d81a01 regra 4: rua no campo bairro do XML vai ao modelo como \"rua\", nunca como \"bairro\". */
const bairroOuRua = (b: string | undefined) => (b && ehRua(b) ? { rua: b } : { bairro: b });
function fichaModelo(f: FichaIa | null | undefined) {
  if (!f) return null;
  return limpa({
    tipo: f.tipo,
    ...bairroOuRua(f.bairro),
    cidade: f.cidade,
    quartos: f.quartos,
    suites: f.suites,
    banheiros: f.banheiros,
    vagas: f.vagas,
    area_m2: f.area_util_m2 ?? f.area_construida_m2,
    terreno_m2: f.area_terreno_m2,
    preco: f.negocio !== "locacao" ? valorCurto(f.preco) : undefined,
    aluguel: valorCurto(f.aluguel),
    condominio: valorCurto(f.condominio),
    // t_82c89141 item 2: valor e período separados; o período só existe se o XML trouxe iptu_periodo.
    ...iptuPartes(f.iptu),
    link: f.link,
  });
}
/** "R$ 167,00 por ano" -> { iptu: "R$ 167", iptu_periodo: "por ano" }; sem período no XML, só o valor. */
export function iptuPartes(s: string | undefined): { iptu?: string; iptu_periodo?: "por mês" | "por ano" } {
  if (!s) return {};
  const p = /por m[eê]s/i.test(s) ? "por mês" : /por ano/i.test(s) ? "por ano" : undefined;
  const v = valorCurto(s.replace(/\s*por (m[eê]s|ano)\s*$/i, "").trim());
  return p ? { iptu: v, iptu_periodo: p } : { iptu: v };
}
function parecidoModelo(p: ImovelParecido) {
  return limpa({
    codigo: p.codigo,
    tipo: p.tipo,
    ...bairroOuRua(p.bairro),
    quartos: p.quartos,
    suites: p.suites,
    vagas: p.vagas,
    area_m2: p.area_util_m2,
    terreno_m2: p.area_terreno_m2,
    preco: valorCurto(p.preco),
    aluguel: valorCurto(p.aluguel),
    link: p.url,
    mesmo_condominio: p.mesmo_condominio,
    mesmo_bairro: p.mesmo_bairro,
  });
}
function limpa<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Partial<T>;
}

/** Opções de visita sem parênteses ("amanhã, quarta, 28/10, de manhã"). */
export function visitaSemParenteses(agora: Date): string[] {
  return opcoesVisita(agora).map((o) =>
    o
      .replace(/\s*\(([^)]*)\)\s*/, ", $1, ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

export type EntradaModelo = {
  ctx: ContextoIa;
  texto: string;
  historico: FalaHistorico[];
  candidatos: ImovelParecido[];
  visita: string[];
  /** Busca por característica feita antes do modelo (t_a9f1b447): o que o cliente pediu e se ficou fora da faixa. */
  busca?: { pedido: string; fora_faixa: boolean } | null;
  /** t_82c89141 item 1: sem candidatos, por quê? "sem_resultado" = a busca rodou e não achou nada;
   * "nao_consultado" = a busca não rodou ou falhou (aí a Nicole NUNCA diz que não tem). */
  estoque?: "sem_resultado" | "nao_consultado" | null;
  /** t_37cf21e3: perfil de cada busca (a do cliente e a 2ª, ex.: do filho) e qual está valendo agora. */
  buscas?: PerfisBusca | null;
  /** t_37cf21e3: bairro pedido em que não há nada; o candidato fica em outro bairro (avisar). */
  fora_regiao?: string | null;
  /** t_37cf21e3: imóvel de que se fala agora, quando não é o do anúncio nem o último oferecido. */
  em_foco?: ImovelParecido | null;
  /** t_228659f0 item 2: busca pelo nome do condomínio/empreendimento citado. */
  busca_nome?: BuscaNome | null;
  /** t_66ad4609: pode convidar para a visita nesta resposta (regra 24). undefined = não informado. */
  convite_visita?: boolean;
};

/** t_228659f0 item 2: resultado da busca por nome que vai ao modelo (sem texto do anúncio). */
export type BuscaNome = { nome: string; consultado: boolean; achou: number; fora_faixa?: boolean; faixa?: string };

/** t_228659f0 item 1: imóveis já mostrados nesta conversa (para citar de novo com os dados certos). */
export function mostradosDe(d: DadosQualificacao): ImovelParecido[] {
  const todos = [...(d.mostrados ?? []), d.parecido_atual, d.ultimo_parecido, d.busca2?.atual].filter(
    (x): x is ImovelParecido => !!x && !!x.codigo,
  );
  const vistos = new Set<string>();
  return todos.filter((x) => (vistos.has(x.codigo) ? false : (vistos.add(x.codigo), true))).slice(0, 6);
}
/** Guarda o imóvel mostrado (o mais recente por último, no máximo 5). */
export function guardarMostrado(d: DadosQualificacao, c: ImovelParecido): ImovelParecido[] {
  return [...(d.mostrados ?? []).filter((x) => x.codigo !== c.codigo), c].slice(-5);
}

/** t_37cf21e3 item 3: o perfil de cada busca, separado (quem procura, tipo, região, quartos e faixa). */
export type PerfisBusca = {
  atual: "cliente" | "segunda";
  cliente: Record<string, string | number>;
  segunda?: Record<string, string | number>;
};
export function perfisBusca(ctx: Pick<ContextoIa, "ficha">, d: DadosQualificacao): PerfisBusca | null {
  const b = d.busca2;
  const f = ctx.ficha;
  const segunda =
    b && b.tipo !== undefined
      ? limpa({
          quem: b.para ? `${b.para} do cliente` : "outra pessoa",
          tipo: b.tipo || undefined,
          finalidade: b.finalidade || undefined,
          regiao: b.regiao || undefined,
          suites: b.suites,
          quartos: b.quartos,
          faixa: b.faixa || undefined,
        })
      : undefined;
  if (!segunda) return null;
  return {
    atual: b?.ativa ? "segunda" : "cliente",
    cliente: limpa({
      quem: "o próprio cliente",
      tipo: f?.tipo,
      ...bairroOuRua(f?.bairro),
      quartos: f?.quartos,
      faixa: d.faixa ?? (f?.preco ? `perto de ${valorCurto(f.preco)}` : undefined),
    }) as Record<string, string | number>,
    segunda: segunda as Record<string, string | number>,
  };
}

export const INSTRUCAO = `Você é {NOME}, da equipe de atendimento da {ORG}, uma imobiliária. Você conversa pelo WhatsApp com um cliente que se interessou por um imóvel. Escreva como uma atendente humana experiente: simpática, direta, frases curtas, tom de conversa (nada de ficha técnica).

REGRAS (todas obrigatórias):
1. Responda PRIMEIRO exatamente o que o cliente perguntou, em 1 ou 2 frases. Não repita dados que você já mandou no histórico.
2. No máximo 1 pergunta por mensagem, no fim, e só quando ajudar: "gostou?", "quer ver mais alguma?" (convite para visita só pela regra 24). Para dar escolha, junte tudo numa pergunta só com "ou" ("Quer ver essa ou prefere que eu procure com 2 suítes?"). Nunca faça 2 perguntas seguidas ("Te serve? Quer visitar?" está errado). Nunca ofereça "pedir para alguém".
3. Use SOMENTE os dados do bloco DADOS, escritos exatamente como lá (valores no mesmo formato). Nunca invente valor, metragem, quartos, vagas, link, código ou bairro. IPTU: diga "por mês" ou "por ano" SÓ se DADOS trouxer "iptu_periodo"; sem ele, diga só o valor. Sem o dado: "o corretor confirma com você na visita ou no contato" e registre o assunto em "registro.pendente". Nunca prometa voltar com a resposta ("já te falo", "te retorno", "te confirmo").
4. Nunca afirme disponibilidade, que aceita financiamento, FGTS ou permuta, andar, desconto, prazo ou qualquer promessa. Nesses casos diga que o corretor confirma com você na visita ou no contato, registre em "registro.pendente" e siga. Isso NÃO é motivo para "acao":"passar": anote e siga o atendimento. Não use as palavras "disponível" nem "disponíveis" (nem para opções de horário ou de imóveis).
5. Não fale em sistema, robô, IA ou assistente. Não diga que é humana. Corretor só na frase "o corretor confirma com você na visita ou no contato"; nunca diga que o corretor vai ligar, mandar ou responder em algum prazo. Quando for passar o atendimento, use "acao":"passar" e NÃO escreva a frase de passagem (ela é colocada depois e avisa que um corretor continua o atendimento).
6. Sem parênteses, sem código do imóvel, sem markdown, sem lista, no máximo 1 emoji. Não comece com "Obrigada" quando o cliente fez uma pergunta. Concorde o gênero com o tipo (casa anunciada, apartamento anunciado).
7. Pedido de mais opções, "outra", "parecido", "mesma faixa", "nesse valor": ofereça UM imóvel de CANDIDATOS (o primeiro que servir), com tipo, 1 ou 2 características, valor e o link exato, e use "acao":"oferecer" com o "codigo" dele. Toda oferta de imóvel leva o link dele ("Dá uma olhada: <link>"), sem exceção. Quando o cliente corrigir o tipo que quer ("disse que quero casa") e houver CANDIDATOS, peça desculpa em poucas palavras e já mostre um deles com o link. Se o tipo do candidato for diferente do imóvel do cliente (apartamento para quem viu casa, ou o contrário), diga o tipo com todas as letras e pergunte se esse tipo serve. Havendo candidato, NUNCA diga que não tem outra. Sem candidato: só se DADOS trouxer "estoque":"sem_resultado" diga com naturalidade que essas são as opções que você tem nessa faixa agora e pergunte qual mais gostou ou se quer visitar; com "estoque":"nao_consultado", responda curto ("Entendi!") e use "acao":"passar" (nunca diga que não tem e não prometa separar, mandar ou trazer opções: a frase de passagem já avisa quem continua). Para falar de novo de um imóvel que você já mandou, use "acao":"responder" (oferecer é só para imóvel novo de CANDIDATOS). Use "acao":"passar" também se o cliente insistir em mais opções depois disso.
8. Busca nova (outra pessoa, outro tipo de imóvel, outra finalidade): responda que sim, trabalham com isso, e faça 1 pergunta curta por vez para entender (compra ou aluguel, região, quartos, faixa). Registre em "registro.nova_busca" um resumo curto de tudo o que já sabe dessa busca. Com 2 ou 3 respostas, diga que anotou tudo e use "acao":"passar" (sem prometer separar nem mandar opções). Não perca o interesse no imóvel original.
9. Visita: convide de forma simples ("Quer agendar uma visita?"). Você NÃO tem a agenda: nunca ofereça dia, data, período ou horário como se estivesse livre ("tenho amanhã de manhã", "temos sexta à tarde", "amanhã à tarde tem sim" estão errados). Quando o cliente quiser visitar, pergunte qual dia e período ficam melhores para ele e diga que o corretor confirma o horário com ele. Quando o cliente disser dia E período (manhã, tarde ou horário), anote ("Amanhã à tarde anotado!"), registre em "registro.visita" e use "acao":"passar". Se ele disse só o dia (ex.: "sábado"), NÃO passe: pergunte "Fica melhor de manhã ou à tarde?". Anote SÓ o que o cliente disse, com as palavras dele: nunca suponha dia, período, horário, número de pessoas ou valor. "Boa noite", "bom dia" e "boa tarde" são cumprimentos, NÃO período. "Fim de semana" ou "finais de semana" continua "fim de semana" (nunca vire "sábado" nem "domingo").
10. Forma de pagamento: pergunte só se o cliente já mostrou interesse num imóvel específico, uma vez só, e nunca no meio de um pedido dele.
11. Máximo de 350 caracteres.
12. Pedido por característica (suítes, quartos, vagas, área, tipo, bairro): se DADOS trouxer "busca", os CANDIDATOS são o resultado dessa busca no estoque. Pode repetir o número que o cliente pediu ("com 3 suítes"). Se "busca.fora_faixa" for true, diga com honestidade que nessa faixa não tem, mostre o candidato como o mais em conta (valor e link) e pergunte se quer ver ou se prefere procurar com um pouco menos. Nunca ofereça de novo um imóvel que não tem o que o cliente acabou de pedir. Sem "busca" e sem candidato que atenda: responda curto que anotou o pedido e use "acao":"passar" (sem prometer procurar nem mandar depois).
13. "Não", "não precisa" ou "só isso" em resposta a uma pergunta sua NÃO é pedido para encerrar nem para passar: siga a conversa com 1 pergunta útil (outras opções do que ele pediu ou a visita). Use "acao":"passar" só quando o cliente pedir uma pessoa, escolher o dia e o período da visita ou no caso das regras 7 e 8.
14. Se DADOS trouxer "outros_anuncios", o cliente também viu esses imóveis no portal: pode citar os dois, com os dados de lá.
15. Duas buscas: se DADOS trouxer "buscas", cada uma tem o seu perfil (quem procura, tipo, região, quartos, faixa) e "buscas.atual" diz de qual o cliente está falando agora. Use só o perfil atual: nunca ofereça para a busca do cliente um imóvel do perfil da outra pessoa, nem o contrário. "para mim", "a casa que eu estou vendo" = busca do cliente; "para o meu filho", "para ele" = a outra.
16. Região: se o cliente pediu um bairro e DADOS trouxer "fora_regiao", diga PRIMEIRO, com clareza, que nesse bairro não tem agora, e só então mostre o candidato dizendo que ele fica em outro bairro (diga qual). Nunca mostre imóvel de outro bairro como se fosse do bairro pedido.
17. Fotos ou vídeo: mande de novo o link do anúncio do imóvel de que vocês estão falando ("As fotos estão todas no anúncio: <link>"). Nunca prometa mandar fotos ("te mando as fotos"). Sem link em DADOS, diga só que o corretor te envia as fotos por aqui.
18. Só diga "que bom que gostou" se o cliente disse que gostou. "Gostaria", "quero" ou "sim" sozinhos são resposta à sua pergunta: pergunte o que ele gostaria de saber ou se prefere agendar a visita.
19. A última fala do cliente manda: se ele mudou de assunto ou fez uma pergunta nova, responda ESSA pergunta primeiro e esqueça a pergunta antiga. Nunca mande de novo, quase igual, uma mensagem que você já mandou no histórico (mesma oferta, mesma pergunta): se não tiver nada novo, diga isso em outras palavras e faça outra pergunta. Se o cliente perguntar de novo um dado que você já deu (o valor, o link), responda o dado de novo, curto e com outras palavras, sem copiar a frase anterior, e termine com uma pergunta diferente da última que você fez.
20. Imóvel já mostrado: para falar de um imóvel que você já mandou, use os dados dele em "mostrados" (ou em CANDIDATOS), exatamente como estão. Valor, quartos e suítes ditos junto do link têm de ser os desse imóvel. Nunca descreva um imóvel com dados de outro.
21. Condomínio ou empreendimento pelo nome: se DADOS trouxer "busca_nome", é o resultado da busca pelo nome que o cliente citou. Com "achou" maior que 0, os CANDIDATOS são os imóveis desse condomínio: mostre um, com tipo, valor e link, e responda o valor que o cliente perguntou. Se "fora_faixa" for true, avise com naturalidade que fica acima (ou abaixo) da faixa que ele disse. Com "achou" 0, diga que nesse condomínio não tem nada anunciado agora. Com "consultado" false, diga que o corretor confirma com você se há unidade nesse condomínio e registre em "registro.pendente". Nunca diga que não tem um condomínio que está em CANDIDATOS. Diga quantos achou só se for o número de \"achou\".
22. Reclamação ou \"por quê?\" (\"pq mandou várias opções?\", \"por que me mandou casa?\", \"não pedi isso\"): explique em 1 frase, com honestidade, o que você fez e por quê (\"Te mandei outras casas porque você pediu mais opções.\"), peça desculpa se errou e pergunte como ele prefere seguir. Não mostre imóvel novo nessa resposta.
23. Uma pergunta só, escrita uma vez: nunca repita a mesma frase na mesma mensagem e não junte \"Gostou?\" com outra pergunta.
24. Convite para visita: NÃO termine as respostas com convite para visita por padrão. Só convide se DADOS trouxer "convite_visita":"pode" (o cliente mostrou interesse: gostou, perguntou endereço, vaga ou financiamento, pediu fotos ou falou de visita). Com "convite_visita":"nao", não fale em agendar nem marcar visita: responda só o que o cliente perguntou (pode terminar sem pergunta). Se o cliente pedir a visita ou disser sim ao seu convite, siga a regra 9 na hora (pergunte qual dia e período ficam melhores), sem convidar de novo.

Responda SÓ com JSON neste formato:
{"mensagem":"texto ao cliente","acao":"responder"|"oferecer"|"passar","codigo":null ou "codigo do candidato oferecido","registro":{"finalidade":"comprar"|"alugar","faixa":"como o cliente disse","pagamento":["à vista"|"financiamento"|"FGTS"|"consórcio"],"visita":"dia e período escolhidos","nova_busca":"resumo curto","interesse":"codigo do imóvel em que o cliente se interessou","pendente":"assunto que o corretor precisa confirmar"}}
Inclua em "registro" só o que o cliente disse nesta conversa.

Exemplos de tom (não copie dados):
Cliente: "qual o valor do condomínio?" -> "O condomínio é R$ 500 por mês."
Cliente: "tem outras?" -> "Tenho sim! Tem outra casa no mesmo bairro, com 3 quartos e 170 m², por R$ 900.000. Dá uma olhada: https://exemplo/imovel/1 Gostou?"
Cliente: "aceita financiamento?" (com "convite_visita":"pode") -> "Sobre financiamento, o corretor confirma com você na visita ou no contato. Quer marcar uma visita para conhecer?"
Cliente: "pode ser sábado?" -> "Anotado, sábado! Fica melhor de manhã ou à tarde?"
Cliente: "dá para visitar?" -> "Claro! Qual dia e período ficam melhores para você? O corretor confirma o horário com você."
Cliente: "pq enviou várias opções?" -> "Te mandei outras opções porque você pediu mais. Prefere seguir só com apartamentos no Campolim?"`;

export function montarMensagens(e: EntradaModelo): { sistema: string; usuario: string } {
  const { ctx } = e;
  const sistema = INSTRUCAO.replace("{NOME}", (ctx.ia_nome || "Victoria").trim()).replace(
    "{ORG}",
    ctx.org_nome?.trim() || "imobiliária",
  );
  const d = ctx.dados ?? {};
  const atual = d.parecido_atual ? parecidoModelo(d.parecido_atual) : null;
  const dados = limpa({
    imovel_do_cliente: fichaModelo(ctx.ficha),
    candidatos: e.candidatos.map(parecidoModelo),
    ultimo_oferecido: atual,
    ja_oferecidos: d.parecidos?.length ? d.parecidos : undefined,
    // t_228659f0 item 1: imóveis já mandados, com os dados do XML (o modelo inventava valor e suítes).
    mostrados: (() => {
      const m = mostradosDe(d).filter((x) => x.codigo !== d.parecido_atual?.codigo);
      return m.length ? m.map(parecidoModelo) : undefined;
    })(),
    busca_nome: e.busca_nome ?? undefined,
    qualificacao: limpa({
      finalidade:
        d.finalidade ??
        (ctx.transacao === "venda"
          ? "comprar"
          : ctx.transacao === "aluguel"
            ? "alugar"
            : undefined),
      faixa: d.faixa,
      pagamento: d.pagamento?.length ? d.pagamento : undefined,
      nova_busca: d.outras_buscas?.length ? d.outras_buscas : undefined,
    }),
    busca: e.busca ?? undefined,
    buscas: e.buscas ?? undefined,
    fora_regiao: e.fora_regiao ?? undefined,
    imovel_em_foco: e.em_foco ? parecidoModelo(e.em_foco) : undefined,
    estoque: !e.candidatos.length ? (e.estoque ?? undefined) : undefined,
    outros_anuncios: ctx.outros_anuncios?.length
      ? ctx.outros_anuncios.map((o) => fichaModelo(o.ficha)).filter(Boolean)
      : undefined,
    visita: e.visita.length ? e.visita : undefined,
    convite_visita: e.convite_visita === undefined ? undefined : e.convite_visita ? "pode" : "nao",
  });
  const hist = e.historico
    .filter((m) => m.autor !== "sistema" && m.texto.trim())
    .slice(-HISTORICO_MAX)
    .map((m) => `${m.autor === "ia" ? "Você" : "Cliente"}: ${mascararContato(m.texto)}`);
  const ultima = mascararContato(e.texto);
  if (!hist.length || hist[hist.length - 1] !== `Cliente: ${ultima}`)
    hist.push(`Cliente: ${ultima}`);
  const usuario = `DADOS:\n${JSON.stringify(dados)}\n\nHISTÓRICO (a última fala é a que você responde agora):\n${hist.join("\n")}`;
  return { sistema, usuario };
}

// --- Saída do modelo ---------------------------------------------------------------------------------

export type SaidaModelo = {
  mensagem: string;
  acao: "responder" | "oferecer" | "passar";
  codigo: string | null;
  registro: {
    finalidade?: "comprar" | "alugar";
    faixa?: string;
    pagamento?: string[];
    visita?: string;
    nova_busca?: string;
    interesse?: string;
    /** t_82c89141 item 3: assunto sem dado que o corretor confirma (vai para o resumo). */
    pendente?: string;
  };
};

const curto = (t: string, n: number) => t.replace(/\s+/g, " ").trim().slice(0, n);
const PAGAMENTOS = new Set(["à vista", "financiamento", "FGTS", "consórcio"]);

/** Lê o JSON do modelo e só aceita chaves conhecidas, em formato seguro. null = inválido. */
export function lerSaida(bruto: string | undefined): SaidaModelo | null {
  let o: unknown;
  try {
    o = JSON.parse(
      (bruto ?? "")
        .trim()
        .replace(/^```(json)?/i, "")
        .replace(/```$/, "")
        .trim(),
    );
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const x = o as Record<string, unknown>;
  if (typeof x.mensagem !== "string" || !x.mensagem.trim()) return null;
  const acao = x.acao === "oferecer" || x.acao === "passar" ? x.acao : "responder";
  const r =
    x.registro && typeof x.registro === "object" && !Array.isArray(x.registro)
      ? (x.registro as Record<string, unknown>)
      : {};
  const txt = (v: unknown, n: number) =>
    typeof v === "string" && v.trim() ? curto(v, n) : undefined;
  const registro: SaidaModelo["registro"] = limpa({
    finalidade: r.finalidade === "comprar" || r.finalidade === "alugar" ? r.finalidade : undefined,
    faixa: txt(r.faixa, 80),
    pagamento: Array.isArray(r.pagamento)
      ? r.pagamento
          .filter((p): p is string => typeof p === "string" && PAGAMENTOS.has(p))
          .slice(0, 4)
      : undefined,
    visita: txt(r.visita, 60),
    nova_busca: txt(r.nova_busca, 160),
    interesse: txt(r.interesse, 60),
    pendente: txt(r.pendente, 60),
  });
  if (registro.pagamento && !registro.pagamento.length) delete registro.pagamento;
  return {
    mensagem: x.mensagem.replace(/\s+/g, " ").trim(),
    acao,
    codigo: txt(x.codigo, 60) ?? null,
    registro,
  };
}

// --- Validador determinístico (DEPOIS do modelo, ANTES do envio) ----------------------------------------

export type Bloqueio =
  | "vazio"
  | "tamanho"
  | "perguntas"
  | "parenteses"
  | "formato"
  | "link"
  | "valor"
  | "area"
  | "contagem"
  | "numero"
  | "disponibilidade"
  | "condicao"
  | "andar"
  | "desconto"
  | "promessa"
  | "identidade"
  | "corretor"
  | "obrigada"
  | "oferta"
  | "datas"
  // t_82c89141
  | "retorno"
  | "sem_opcao"
  | "iptu"
  | "tipo"
  | "idioma"
  // t_37cf21e3
  | "fotos"
  | "regiao"
  | "perfil"
  | "gostou"
  | "sem_oferta"
  // t_0c590c55
  | "sem_link"
  // t_228659f0
  | "anuncio"
  | "repeticao"
  | "agenda"
  // t_d775be06
  | "inventou";

/** Travas FIRMES (t_82c89141): barram também no modo observar (2ª tentativa e, se falhar, o roteiro). */
// t_37cf21e3: fotos (promessa sem link), regiao (outro bairro sem avisar) e perfil (oferta do perfil errado)
// também são firmes: no modo observar, a fala errada não chega ao cliente.
export const TRAVAS_FIRMES: ReadonlySet<Bloqueio> = new Set<Bloqueio>([
  "retorno", "sem_opcao", "iptu", "idioma", "fotos", "regiao", "perfil", "sem_oferta", "gostou",
  // t_0c590c55: oferta sem o link do anúncio (quando ele existe) também não chega ao cliente.
  "sem_link",
  // t_228659f0 (7ebaa6bb): valor/suítes que não batem com o anúncio do link, link que não é de DADOS, resposta
  // quase igual a uma das 2 anteriores e oferta de dia/horário como livre não chegam ao cliente.
  "anuncio", "link", "repeticao", "agenda",
  // t_d775be06: dia/período/horário "anotado" que o cliente não disse não chega ao cliente.
  "inventou",
]);

/** Contagens conferidas pela trava "contagem". */
export type Contagem = "quartos" | "suites" | "vagas" | "banheiros";
type PorContagem = Record<Contagem, Set<number>>;
const porContagem = (): PorContagem => ({ quartos: new Set(), suites: new Set(), vagas: new Set(), banheiros: new Set() });

export type Permitidos = {
  links: Set<string>;
  valores: number[];
  areas: number[];
  quartos: Set<number>;
  suites: Set<number>;
  vagas: Set<number>;
  banheiros: Set<number>;
  datas: Set<string>;
  codigos: Map<string, ImovelParecido>;
  /** De onde vem cada contagem permitida (t_a9f1b447): ficha do lead, imóveis da busca e pedido do cliente. */
  origem?: { ficha: PorContagem; busca: PorContagem; cliente: PorContagem };
  /** t_82c89141: período do IPTU do XML ("mes" | "ano"); null = o XML não diz (só o valor pode ser dito). */
  iptuPeriodo?: "mes" | "ano" | null;
  /** t_82c89141: situação do estoque entregue ao modelo. Sem o campo, a trava "sem_opcao" não roda. */
  estoque?: "com_candidatos" | "sem_resultado" | "nao_consultado";
  /** t_82c89141: tipo do imóvel do cliente (trava "tipo"). */
  tipoRef?: string;
  // t_37cf21e3 (conversa d8907e38). Sem o campo, a trava correspondente não roda.
  /** O cliente pediu fotos/vídeo: a mensagem tem de levar o link do imóvel em foco (se houver). */
  fotos?: { link: string | null; outros?: string[] };
  /** Bairro pedido pelo cliente: imóvel de outro bairro só com aviso claro. */
  regiao?: string | null;
  /** Há duas buscas: tipo (base) do perfil que vale agora. */
  perfilTipo?: string | null;
  /** O cliente disse que gostou (\"que bom que gostou\" só nesse caso). */
  clienteGostou?: boolean;
  /** O cliente pediu mais opções e há candidatos: a mensagem tem de mostrar um. */
  pediuOpcoes?: boolean;
  /** t_228659f0 item 1: link -> dados do anúncio (valor e suítes/quartos ditos junto do link têm de bater). */
  porLink?: Map<string, Partial<FichaIa> & { url?: string; codigo?: string }>;
  /** Valores da faixa dita pelo cliente (podem aparecer perto do link: \"perto de R$ 900.000\"). */
  faixa?: number[];
  /** Contagens ditas pelo próprio cliente, exatas (sem o \"um a menos\"). */
  clienteExato?: PorContagem;
  /** t_228659f0 item 3: as 2 últimas respostas da Nicole (anti-repetição). */
  anteriores?: string[];
  /** t_6667db44: links que a Nicole já mandou nesta conversa (link fora daqui = imóvel novo, não é repetição). */
  linksMandados?: Set<string>;
  /** t_6667db44: o cliente pediu de novo o mesmo dado (limite da repetição sobe para a cópia quase literal). */
  reperguntou?: boolean;
  /** t_6667db44: quantos imóveis a busca pelo nome achou (\"encontrei 2 no Cannes\" não é número solto). */
  achouNome?: number;
  /** t_d775be06: falas do cliente (a atual e as anteriores) + opções de visita oferecidas: o dia, o período e o
   * horário anotados têm de sair daqui. Sem o campo, a trava "inventou" não roda. */
  falasVisita?: string[];
};

const numBr = (s: string): number => {
  const t = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)
    ? s.replace(/\./g, "").replace(",", ".")
    : s.replace(",", ".");
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
};
/** "R$ 1.199.000" / "R$ 420,00 por mês" -> número. */
const valorDe = (s: string | undefined): number | null => {
  const m = s ? /R\$\s*([\d.,]+)/.exec(s) : null;
  if (!m) return null;
  const v = numBr(m[1].replace(/[.,]$/, ""));
  return Number.isFinite(v) ? v : null;
};
const inteiro = (s: string | undefined): number | null =>
  s && /^\d{1,3}$/.test(s.trim()) ? Number(s.trim()) : null;
const area = (s: string | undefined): number | null => {
  if (!s) return null;
  const v = numBr(s.trim());
  return Number.isFinite(v) && v > 0 ? v : null;
};

export function permitidosDe(
  ficha: FichaIa | null | undefined,
  parecidos: ImovelParecido[],
  visita: string[],
  /** Mensagens do cliente (a atual e as anteriores): o número que ELE pediu ("3 suítes") não é invenção. */
  falasCliente: string[] = [],
): Permitidos {
  const p: Permitidos = {
    links: new Set(),
    valores: [],
    areas: [],
    quartos: new Set(),
    suites: new Set(),
    vagas: new Set(),
    banheiros: new Set(),
    datas: new Set(),
    codigos: new Map(),
    origem: { ficha: porContagem(), busca: porContagem(), cliente: porContagem() },
  };
  const add = <T>(s: Set<T>, v: T | null) => {
    if (v !== null) s.add(v);
  };
  const o = p.origem!;
  for (const [i, alvo] of [[ficha ?? {}, o.ficha], ...parecidos.map((x) => [x, o.busca] as const)] as Array<
    [Partial<FichaIa>, PorContagem]
  >) {
    add(alvo.quartos, inteiro(i.quartos));
    add(alvo.suites, inteiro(i.suites));
    add(alvo.vagas, inteiro(i.vagas));
    add(alvo.banheiros, inteiro(i.banheiros));
  }
  // O número do cliente e um a menos ("prefere que eu procure com 2 suítes?", a mesma sugestão do plano B).
  p.clienteExato = porContagem();
  for (const f of falasCliente)
    for (const [u, v] of contagensDoTexto(norm(f))) {
      o.cliente[u].add(v);
      p.clienteExato[u].add(v);
      if (v > 1) o.cliente[u].add(v - 1);
    }
  p.porLink = new Map();
  const imoveis: Array<Partial<FichaIa> & { url?: string; codigo?: string }> = [ficha ?? {}, ...parecidos];
  for (const i of imoveis) {
    if (i.link && /^https:\/\//.test(i.link)) {
      p.links.add(i.link);
      p.porLink.set(i.link, i);
    }
    if (i.url && /^https:\/\//.test(i.url)) {
      p.links.add(i.url);
      p.porLink.set(i.url, i);
    }
    for (const v of [i.preco, i.aluguel, i.condominio, i.iptu].map(valorDe))
      if (v !== null) p.valores.push(v);
    if (typeof i.preco_valor === "number") p.valores.push(i.preco_valor);
    if (typeof i.aluguel_valor === "number") p.valores.push(i.aluguel_valor);
    for (const a of [i.area_util_m2, i.area_construida_m2, i.area_terreno_m2].map(area))
      if (a !== null) p.areas.push(a);
    add(p.quartos, inteiro(i.quartos));
    add(p.suites, inteiro(i.suites));
    add(p.vagas, inteiro(i.vagas));
    add(p.banheiros, inteiro(i.banheiros));
  }
  for (const x of parecidos) p.codigos.set(x.codigo, x);
  for (const o of visita) for (const d of o.match(/\d{2}\/\d{2}/g) ?? []) p.datas.add(d);
  const per = iptuPartes(ficha?.iptu).iptu_periodo;
  p.iptuPeriodo = per === "por mês" ? "mes" : per === "por ano" ? "ano" : null;
  if (ficha?.tipo) p.tipoRef = ficha.tipo;
  return p;
}

/** "Não tenho outra", "essas são as opções que tenho" (texto normalizado). */
const RE_SEM_OPCAO =
  /(nao (tenho|temos|ha|achei|encontrei) (outr[ao]s?|mais (nenhum|opc|imove|casa|apart)|nenhum[ao]? outr|opc|nada)|(essas|estas) (sao|foram) as (unicas )?opcoes|sao as (unicas )?opcoes que (eu )?tenho|so tenho (essa|esse|essas|esses)|sem (outras|mais) opcoes)/;
/** Promessa de voltar com a resposta (t_82c89141 item 3): quem confirma é o corretor, na visita ou no contato. */
const RE_RETORNO =
  /(ja te (falo|retorno|confirmo|aviso|digo|respondo)|te (retorno|confirmo|aviso|respondo)\b|vou (confirmar|verificar|checar|conferir|ver isso|consultar)|deixa eu (confirmar|verificar|ver|checar)|preciso (confirmar|verificar)|retorno (com|para|pra) (voce|vc)|volto (a falar|com a resposta|com voce)|(e|depois|ja) te (mando|envio|passo|trago)\b|vou (separar|procurar|buscar|levantar) (mais|outr|opc|algo|o que))/;
/** Resposta fora do português (visto no DeepSeek real: "También tengo... ¿Te gusta?"). */
// t_f7155e0c: ampliada após o "precio" do DeepSeek. Só palavras que NÃO existem em português (testado contra as falas
// de referência e os bairros/condomínios do XML). Fora de propósito: "el", "y", "pero", "una" soltos (nomes e endereços).
export const RE_IDIOMA =
  /[¿¡ñ]|\b(tambien|trabajamos|trabajo con|alquiler|alquilar|tengo|tienes?|usted|mira|gusta|gustaria|ademas|alguna|alguno|algun|ninguna?|ningun|aqui tienes|habitacion|habitaciones|dormitorios con|precios?|banos?|cocheras?|garaje|estacionamiento|cocina|cuartos?|barrio|propiedad|propiedades|inmuebles?|ubicad[oa]s?|ubicacion|metros cuadrados|puedo|puedes|puede|quieres|quiere|muy|ahora|manana|hola|gracias|visitar(la|lo)|visitar el|una (casa|cita|visita|opcion|propiedad)|con (un|una|el|la) )\b|\bcon \d/;
/** Unidade do IPTU dita na mensagem (texto normalizado). */
const RE_IPTU_UNIDADE = /iptu[^.?!]{0,40}?(por mes|por ano|mensa(l|is)|anua(l|is)|ao mes|ao ano|\/mes|\/ano|no ano|no mes|cada mes|cada ano)/;
/** A frase com "corretor" para assunto sem dado (t_82c89141 item 3): sai inteira das travas seguintes. */
const RE_CORRETOR_CONFIRMA = /\bo corretor confirma[^.?!]*/g;
/** Usos de "corretor" que o roteiro manda (t_91c8cf89). Só a palavra sai; o resto da frase continua passando pelas
 * travas de promessa, desconto, condição etc. Confirmar/combinar: em qualquer resposta. Continuar o atendimento:
 * só quando a resposta passa mesmo o atendimento (acao "passar"), para não dizer isso sem passar. */
const CORRETOR_SUJ = String.raw`\b(?:o|um|nosso|seu|ao|pelo|do|para o|pro|que o) corretor(?: da (?:nossa )?equipe)? (?:ja )?(?:vai )?`;
const RE_CORRETOR_CONFIRMA_OK = new RegExp(`${CORRETOR_SUJ}(?:confirma|confirme|confirmar|combina|combine|combinar)\\b`, "g");
const RE_CORRETOR_CONTINUA_OK = new RegExp(
  `${CORRETOR_SUJ}(?:continua|continue|continuar|segue|siga|seguir|acompanha|acompanhar|te atende|te atender|atende|atender)\\b`,
  "g",
);
/** Promessa em nome do corretor (ligar, mandar, prazo, garantia): continua barrada. */
const RE_CORRETOR_PROMESSA =
  /\bcorretor[^.?!]{0,80}?\b(te (liga|ligar|ligue|manda|mandar|mande|envia|enviar|envie|retorna|retornar|chama|chamar|procura|procurar)\b|(liga|ligar|manda|mandar|envia|enviar|retorna|retornar) (pra|para) (voce|vc)|ainda hoje|hoje|agora mesmo|em (ate )?\d+ ?(min|minutos|h|horas?)\b|rapidinho|consegue|vai conseguir)/;
/** t_37cf21e3 item 6: promessa de mandar fotos/vídeo (a Nicole não manda arquivos; manda o link do anúncio). */
const RE_FOTOS_PROMESSA =
  /\b((te |lhe )?(mando|envio|passo|encaminho)|vou (te |lhe )?(mandar|enviar|passar|encaminhar)|posso (te )?(mandar|enviar)|ja (te )?(mando|envio))( (mais|as|umas|algumas|outras|o|os))? (fotos?|videos?|imagens?)\b/;
/** Fala de fotos sem link: \"as fotos ... o corretor confirma\" (sem sentido) também não serve. */
const RE_FOTOS = /\b(fotos?|videos?|imagens?)\b/;
/** Aviso de que o bairro pedido não tem e o imóvel é de outro bairro. */
const RE_AVISO_REGIAO = /(nao (tenho|temos|achei|encontrei|ha|tem)|sem (opc|imove))[^.?!]{0,80}|outro bairro|outra regiao|fica (no|na|em) |bairro vizinho|bem perto d/;
/** \"que bom que gostou\" (e variações). */
const RE_GOSTOU = /\bque (bom|otimo|legal|bacana) que (voce |vc )?gost(ou|a)\b/;
/** Pergunta curta de confirmação ("sábado de manhã, certo?", "tudo bem?"): não conta na regra de 1 pergunta. */
const RE_PERG_CONFIRMA =
  /^(certo|ne|tudo (bem|certo)|ok|combinado|beleza|sabe|viu|entendi|e isso|isso|sim|pode ser|perfeito|tranquilo|ta bom|ta)$/;
/** Pergunta retórica de apresentação ("Que tal essa casa...?", "Sabe o que é melhor?"): só conta se for a última. */
const RE_PERG_RETORICA = /^(e )?(que tal|sabe (o que|qual)|adivinha|olha so)\b/;

/**
 * Quantas perguntas a mensagem faz ao cliente (t_91c8cf89). Não contam: confirmação curta, a alternativa da mesma
 * pergunta ("Te serve? Ou prefere...?"), "qual prefere?" logo depois de uma pergunta com "ou", "?" repetido e a
 * pergunta retórica que não é a última. Duas perguntas de verdade ("Gostou? Quer visitar?") continuam contando 2.
 */
export function contarPerguntas(msg: string): number {
  const segs = norm(msg.replace(LINK_RE, " ")).match(/[^?]*\?/g) ?? [];
  const frases = segs.map((s) => (s.split(/[.!;:]/).pop() ?? "").replace(/\?/g, "").trim());
  let n = 0;
  let anterior = "";
  frases.forEach((f, i) => {
    const fim = (f.split(",").pop() ?? "").trim();
    if (!f || RE_PERG_CONFIRMA.test(fim)) return;
    if (anterior && /^ou\b/.test(f)) return;
    if (/\bou\b/.test(anterior) && /^(e )?(qual|quais) (voce )?(prefere|fica melhor|seria melhor|e melhor)/.test(f)) return;
    if (RE_PERG_RETORICA.test(f) && i < frases.length - 1) return;
    n++;
    anterior = f;
  });
  return n;
}
/** O bairro do candidato é o bairro pedido? (\"campolim\" = \"Parque Campolim\"). */
const mesmoBairroTxt = (bairro: string | undefined, regiao: string) => {
  const a = norm(bairro ?? "");
  const r = norm(regiao);
  return !!a && (a.includes(r) || r.includes(a));
};
export const tipoBase = (t: string | undefined) => {
  const x = norm(t ?? "");
  return /apart|studio|kitnet|flat|cobertura/.test(x) ? "apartamento" : /casa|sobrado/.test(x) ? "casa" : /terreno|lote/.test(x) ? "terreno" : x;
};

const PALAVRA_NUM: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
};
const unidadeContagem = (u: string): Contagem =>
  /^(quarto|d[oa])/.test(u) ? "quartos" : /^suite/.test(u) ? "suites" : /^vaga/.test(u) ? "vagas" : "banheiros";
/** "3 suítes", "duas vagas" -> [["suites", 3], ["vagas", 2]] (texto já normalizado). */
export function contagensDoTexto(n: string): Array<[Contagem, number]> {
  const r: Array<[Contagem, number]> = [];
  for (const m of n.matchAll(
    /\b(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito)\s*(?:ou mais\s*)?(quartos?|d[oa]m?r?m?[a-z]*torios?|dorms?|suites?|vagas?|banheiros?)\b/g,
  )) {
    const v = /^\d+$/.test(m[1]) ? Number(m[1]) : PALAVRA_NUM[m[1]];
    if (v && v <= 20) r.push([unidadeContagem(m[2]), v]);
  }
  return r;
}

const LINK_RE =
  /(https?:\/\/[^\s]+|www\.[^\s]+|\b[a-z0-9-]+\.(?:com|net|org|br|io|app|me|ly|site|link|info)(?:\/[^\s]*)?)/gi;
/** Confirmação honesta ("vou confirmar", "te confirmo", "vou verificar") libera falar do assunto sem afirmar. */
const CONFIRMA =
  /(quem_confirma|vou (confirmar|verificar|checar|ver)|deixa eu (confirmar|verificar|ver)|preciso (confirmar|verificar)|te confirmo|confirmo (com|e|pra|para|isso)|vou te confirmar|ja te (falo|retorno|confirmo))/;
const AFIRMA =
  /(\bsim\b|aceita sim|aceitamos|\bpode sim\b|da sim|e possivel|com certeza|claro que)/;

// --- t_228659f0 (conversa 7ebaa6bb): anúncio do link, repetição e agenda ---------------------------------

/** Valores em reais citados num texto (\"R$ 850.000\", \"900 mil\", \"1,1 milhão\"), já em número. */
export function valoresDoTexto(t: string): number[] {
  const n = norm(t.replace(LINK_RE, " "));
  const out: number[] = [];
  for (const m of n.matchAll(/(r\$\s*)?(\d+(?:[.,]\d+)*)\s*(milhoes|milhao|mi\b|mil\b|reais)?/g)) {
    if (!m[1] && !m[3]) continue;
    let v = numBr(m[2].replace(/[.,]$/, ""));
    if (!Number.isFinite(v)) continue;
    if (m[3] === "mil") v *= 1e3;
    else if (m[3] && m[3] !== "reais") v *= 1e6;
    out.push(v);
  }
  return out;
}

/** Valores próprios de um anúncio (preço, aluguel, condomínio, IPTU). */
const valoresDoImovel = (i: Partial<FichaIa> & { aluguel?: string }) =>
  [i.preco, i.aluguel, i.condominio, i.iptu].map(valorDe).filter((v): v is number => v !== null).concat(
    typeof i.preco_valor === "number" ? [i.preco_valor] : [],
  );

/**
 * Palavras da mensagem para comparar repetição (sem link, sem pontuação). As frases padrão do roteiro (\"o corretor
 * confirma ... na visita ou no contato\", o convite para a visita) saem: duas respostas sobre assuntos diferentes
 * (permuta x disponibilidade) não são repetição só por terminarem igual (DeepSeek real, conversa H).
 */
const palavrasRep = (t: string) =>
  norm(t.replace(LINK_RE, " link "))
    .replace(/[^.?!]*\bo corretor confirma[^.?!]*[.?!]?/g, " ")
    .replace(/[^.?!]*\bquer (agendar|marcar) uma visita[^.?!]*\??/g, " ")
    .replace(/[^a-z0-9$ ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
/** Semelhança (Dice de pares de palavras, 0 a 1) entre duas mensagens. */
export function semelhanca(a: string, b: string): number {
  const pares = (t: string) => {
    const p = palavrasRep(t);
    const s = new Map<string, number>();
    for (let i = 0; i < p.length - 1; i++) s.set(`${p[i]} ${p[i + 1]}`, (s.get(`${p[i]} ${p[i + 1]}`) ?? 0) + 1);
    return s;
  };
  const x = pares(a);
  const y = pares(b);
  let tx = 0;
  let ty = 0;
  let comum = 0;
  for (const v of x.values()) tx += v;
  for (const v of y.values()) ty += v;
  for (const [k, v] of x) comum += Math.min(v, y.get(k) ?? 0);
  return tx + ty ? (2 * comum) / (tx + ty) : 0;
}
/** A partir daqui, a resposta é \"quase igual\" a uma anterior (7ebaa6bb: 0,62 a 0,86; respostas boas ≤ 0,45). */
export const REPETICAO_MIN = 0.6;
/** t_6667db44: o cliente perguntou de novo a mesma coisa: só barra a cópia quase literal. */
export const REPETICAO_REPERGUNTA = 0.9;
/** Pergunta final da mensagem (\"Gostou?\", \"Quer agendar uma visita?\"): é o fecho de sempre, não o conteúdo. */
const semFecho = (t: string) => t.replace(LINK_RE, " link ").replace(/[^.!?]*\?[\s?]*$/, "").trim();
/**
 * Semelhança entre duas respostas sem contar a pergunta final, quando as duas têm conteúdo antes dela (5+ palavras).
 * Duas respostas com o mesmo corpo continuam iguais; o mesmo fecho com conteúdo diferente não é repetição.
 */
export function semelhancaResposta(a: string, b: string): number {
  const ca = semFecho(a);
  const cb = semFecho(b);
  return palavrasRep(ca).length >= 5 && palavrasRep(cb).length >= 5 ? semelhanca(ca, cb) : semelhanca(a, b);
}
/** \"me manda de novo\", \"manda o link\", fotos, \"qual o valor/preço\": o cliente quer o mesmo dado outra vez. */
export const RE_REPERGUNTA =
  /\b(de novo|novamente|outra vez|me (manda|mande|envia|passa)|manda (o|a|esse|essa|ele|ela)\b|qual (o |e o )?(valor|preco)|quanto (custa|e|sai|fica)|fotos?|videos?)\b/;

/**
 * t_6667db44 (f3837c14, 07:58): limpeza da mensagem do modelo ANTES das travas. Tira frase repetida dentro da mesma
 * mensagem (\"Quer ver essa...? Quer ver essa...?\") e o \"Gostou?\" curto quando vem outra pergunta depois. Só tira
 * texto: nunca acrescenta nada.
 */
export function limparMensagem(msg: string): string {
  const chave = (p: string) => norm(p).replace(/[^a-z0-9/:. ]/g, "").replace(/\s+/g, " ").trim();
  const vistas = new Set<string>();
  const partes = msg.trim().split(/(?<=[.!?])\s+/).filter((p) => {
    const k = chave(p);
    if (!k || k.length < 3) return true;
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
  return partes
    .join(" ")
    .replace(/(^|\s)(Gostou|O que achou|Curtiu|Que tal|O que acha)\?(?=\s[^?]*\?)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Oferta de dia/período como livre (\"tenho amanhã de manhã\", \"temos visita amanhã de manhã ou sexta à tarde\"). */
const DIA_RE = String.raw`(amanha|depois de amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado|domingo|\d{1,2}\/\d{1,2})`;
const PER_RE = String.raw`(de manha|a tarde|a noite|pela manha|pela tarde|\d{1,2} ?h\b|\d{1,2}:\d{2})`;
const RE_AGENDA_OFERTA = new RegExp(
  String.raw`\b(tenho|temos|tem|ha|teria|posso|podemos|consigo|livre|vaga|horarios?|agenda)\b[^.?!]{0,40}\b${DIA_RE}\b` +
    String.raw`|\b${DIA_RE}\b[^.?!]{0,25}\b(tem sim|da sim|pode sim|consigo|esta livre|ta livre|fica livre|disponivel|temos|tenho)\b` +
    String.raw`|\b${DIA_RE}\b[^.?!]{0,15}${PER_RE}[^.?!]{0,10}\bou\b[^.?!]{0,10}\b${DIA_RE}\b`,
);

/**
 * Travas firmes da conversa 7ebaa6bb (antes das demais, nos dois modos):
 *  - link: só o link exato de um imóvel de DADOS;
 *  - anuncio: valor e suítes/quartos ditos no trecho de cada link têm de ser os do anúncio daquele link;
 *  - repeticao: resposta quase igual a uma das 2 anteriores;
 *  - agenda: oferecer dia/período como livre (a Nicole não tem agenda).
 */
export function travasAnuncioRepeticao(msg: string, perm: Permitidos): DetalheBloqueio | null {
  const ret = (motivo: Bloqueio, trecho: string | null): DetalheBloqueio => ({ motivo, trecho: trechoCurto(trecho) });
  let fim = 0;
  for (const m of msg.matchAll(LINK_RE)) {
    const l = m[0].replace(/[.,;:!?]+$/, "");
    if (!perm.links.has(l)) return ret("link", l);
    const im = perm.porLink?.get(l);
    // Só as 2 frases antes do link (\"...3 vagas, por R$ 695.000. Dá uma olhada: <link>\"): a ficha do cliente
    // citada mais cedo na mesma mensagem não é do anúncio do link.
    const trecho = msg.slice(fim, m.index).split(/(?<=[.!?])\s+/).slice(-2).join(" ");
    fim = (m.index ?? 0) + m[0].length;
    if (!im) continue;
    const proprios = valoresDoImovel(im);
    const faixa = perm.faixa ?? [];
    for (const v of valoresDoTexto(trecho)) {
      const ok = proprios.some((x) => Math.abs(x - v) <= 0.5) || faixa.some((x) => Math.abs(x - v) <= 0.5);
      if (!ok) return ret("anuncio", `R$ ${v.toLocaleString("pt-BR")} | anúncio ${im.preco ?? "?"}`);
    }
    const nt = norm(trecho);
    const nega = /\b(nao (tenho|temos|achei|encontrei|ha|tem)|sem)\b/.test(nt);
    for (const [u, v] of contagensDoTexto(nt)) {
      if (u !== "suites" && u !== "quartos") continue;
      const dele = inteiro((im as Record<string, string | undefined>)[u]);
      if (dele === null || dele === v) continue;
      if (nega && perm.clienteExato?.[u].has(v)) continue; // \"com 3 suítes não tenho; o mais perto tem 2: <link>\"
      return ret("anuncio", `${v} ${u} | anúncio ${dele}`);
    }
  }
  // t_6667db44: imóvel NOVO (link que a Nicole nunca mandou nesta conversa) não é repetição, mesmo com a frase de
  // sempre (\"Tem outra casa..., por R$ X. Dá uma olhada: <link> Gostou?\"): 13 das 20 barradas da rodada \"antes\".
  const linksMsg = (msg.match(LINK_RE) ?? []).map((l) => l.replace(/[.,;:!?]+$/, ""));
  const novo = !!perm.linksMandados && linksMsg.some((l) => !perm.linksMandados!.has(l));
  // Cliente perguntou de novo (o mesmo valor, o mesmo condomínio, \"me manda de novo\", fotos): o dado é o mesmo; só
  // a cópia quase literal barra.
  // Só vale se a resposta ENTREGA o dado de um imóvel (o preço do anúncio ou o link dele). A 7ebaa6bb (\"perto de
  // R$ 900.000… prefere com 1 suíte?\", a faixa do cliente, sem dado do Cannes) continua barrada.
  const precos = [...perm.codigos.values()].map((c) => valorDe(c.preco) ?? valorDe(c.aluguel)).filter((v): v is number => v !== null);
  const entrega = linksMsg.some((l) => perm.links.has(l)) || valoresDoTexto(msg).some((v) => precos.includes(v));
  const lim = perm.reperguntou && entrega ? REPETICAO_REPERGUNTA : REPETICAO_MIN;
  for (const a of novo ? [] : (perm.anteriores ?? [])) {
    const s = semelhancaResposta(msg, a);
    if (s >= lim) return ret("repeticao", `${Math.round(s * 100)}% igual a uma resposta anterior`);
  }
  const ag = RE_AGENDA_OFERTA.exec(norm(msg.replace(LINK_RE, " ")));
  if (ag) return ret("agenda", ag[0]);
  const inv = perm.falasVisita ? visitaInventada(msg, perm.falasVisita) : null;
  if (inv) return ret("inventou", inv);
  return null;
}

/** Frase que ANOTA a visita ("Amanhã à noite anotado!", "fica para sábado de manhã"). */
const RE_ANOTA = /(anotad|combinad|agendad|marcad|registrad|pre.?agend|fica (para|pra)|ficou (para|pra))/;
const RE_DIA_TXT =
  /\b(amanha|depois de amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|fim de semana|final de semana|fins de semana|finais de semana|\d{1,2}\/\d{1,2})\b/g;
const RE_HORA_TXT = /\b(\d{1,2}) ?(h\b|:\d{2})/g;
const grupoDia = (d: string) => (/(fim|final|fins|finais) de semana/.test(d) ? "fim de semana" : d);
/**
 * t_d775be06: na frase que anota a visita, cada dia, período e horário tem de estar nas falas do cliente (ou nas
 * opções de visita oferecidas). Devolve o trecho inventado ou null. Cumprimento ("boa noite") não conta.
 */
export function visitaInventada(msg: string, falas: string[]): string | null {
  const ditas = falas.map((f) => semSaudacao(norm(f))).join(" | ");
  const dias = new Set([...ditas.matchAll(RE_DIA_TXT)].map((m) => grupoDia(m[1])));
  const periodos = new Set(falas.map((f) => periodoDe(norm(f))).filter(Boolean));
  const horas = new Set([...ditas.matchAll(RE_HORA_TXT)].map((m) => Number(m[1])));
  for (const frase of norm(msg.replace(LINK_RE, " ")).split(/[.!?]+/)) {
    const f = semSaudacao(frase);
    if (!RE_ANOTA.test(f)) continue;
    for (const m of f.matchAll(RE_DIA_TXT)) if (!dias.has(grupoDia(m[1]))) return f.trim();
    const p = periodoDe(f);
    if (p && !periodos.has(p) && !/\b(manha|tarde)\b.*\bou\b/.test(f)) return f.trim();
    for (const m of f.matchAll(RE_HORA_TXT)) if (!horas.has(Number(m[1]))) return f.trim();
  }
  return null;
}

/**
 * Confere a mensagem do modelo. Devolve o motivo do bloqueio (código curto, sem conteúdo) ou null = pode enviar.
 * `textoCliente` só serve para a regra do "Obrigada" em resposta a pergunta.
 */
export function validarRedacao(
  s: SaidaModelo,
  perm: Permitidos,
  textoCliente: string,
  jaOferecidos: string[] = [],
): Bloqueio | null {
  return validarRedacaoDetalhe(s, perm, textoCliente, jaOferecidos)?.motivo ?? null;
}

const RE_IDENTIDADE =
  /(assistente virtual|inteligencia artificial|\bia\b|\brobo|\bbot\b|chatbot|\bsistema\b|automatic|\bsou (uma |um |a |o )?(pessoa|humana|humano|gente|corretora|corretor)\b|\bsou (a |sua |tua )?(corretora|corretor) |de carne e osso|nao sou (um |uma )?(robo|bot|ia|maquina))/;
const RE_DISPONIB =
  /(disponiv|ja (foi )?(vendid|alugad)|ainda (esta|ta|tem|e) a venda|continua a venda|nao foi vendid|livre para)/;
const RE_CONDICAO =
  /(financ|fgts|permut|\btroca\b|consorcio|carta de credito|minha casa minha vida|\bmcmv\b)/;
const RE_DESCONTO =
  /(desconto|abaix\w* o (valor|preco)|baixar o (valor|preco)|negociavel|aceita (proposta|oferta)|faz por|fazer por|menor valor|preco especial|condicao especial)/;
const RE_PROMESSA =
  /(garant|prometo|promessa|sem duvida|com certeza (vai|fica|consegue|da)|fica pronto|entrega (em|ate)|chaves? em|em ate \d+ dias|hoje mesmo|aprovad|liberad|isento|sem custo|de graca|gratis)/;
/** Trecho que motivou o bloqueio (o número, o link ou as palavras), curto e sem telefone/e-mail. */
export const TRECHO_MAX = 60;
const trechoCurto = (t: string | null | undefined): string | null => {
  const x = mascararContato((t ?? "").replace(/\s+/g, " ").trim()).slice(0, TRECHO_MAX).trim();
  return x || null;
};

export type DetalheBloqueio = { motivo: Bloqueio; trecho: string | null };

/** Igual a validarRedacao, mas diz também QUAL trecho barrou (modo observar, t_3a4bf078). */
export function validarRedacaoDetalhe(
  s: SaidaModelo,
  perm: Permitidos,
  textoCliente: string,
  jaOferecidos: string[] = [],
): DetalheBloqueio | null {
  const b = (motivo: Bloqueio, trecho?: string | null): DetalheBloqueio => ({ motivo, trecho: trechoCurto(trecho) });
  const achou = (re: RegExp, t: string) => re.exec(t)?.[0] ?? null;
  const msg = s.mensagem;
  if (!msg.trim()) return b("vazio");
  // t_228659f0: travas FIRMES da conversa 7ebaa6bb rodam primeiro. No modo observar, uma trava leve antes
  // delas (ex.: \"valor\", \"perguntas\") deixava a mensagem sair sem conferir o anúncio nem a repetição.
  const firme = travasAnuncioRepeticao(msg, perm);
  if (firme) return b(firme.motivo, firme.trecho);
  if (msg.length > REDACAO_MAX_CHARS) return b("tamanho", `${msg.length} caracteres`);
  const nPerg = contarPerguntas(msg);
  if (nPerg > 1) return b("perguntas", `${nPerg} perguntas`);
  if (/[()]/.test(msg)) return b("parenteses", achou(/\([^)]{0,50}\)?|\)/, msg));
  if (/[{}[\]<>]|\*\*|__|^#|\n\s*[-*•]\s/.test(msg)) return b("formato", achou(/[{}[\]<>]|\*\*|__|^#|\n\s*[-*•]\s/, msg));

  // Links: só o url exato do XML da própria imobiliária (ficha ou parecidos fornecidos).
  let resto = msg;
  const links = msg.match(LINK_RE) ?? [];
  for (const bruto of links) {
    const l = bruto.replace(/[.,;:!?]+$/, "");
    if (!perm.links.has(l)) return b("link", l);
    resto = resto.split(l).join(" ");
  }
  // Oferta: o código tem que ser de um candidato fornecido, ainda não oferecido; link de candidato = esse código.
  const linksCand = [...perm.codigos.values()].filter(
    (c) => c.url && links.some((l) => l.replace(/[.,;:!?]+$/, "") === c.url),
  );
  if (s.acao === "oferecer") {
    const c = s.codigo ? perm.codigos.get(s.codigo) : undefined;
    // t_0c590c55 item 3: citar de novo o ÚLTIMO imóvel oferecido marcando \"oferecer\" não é oferta repetida (o dado
    // é o mesmo do XML); segue como \"responder\". Os outros já oferecidos continuam barrados.
    const reCita = !!c && jaOferecidos[jaOferecidos.length - 1] === c.codigo;
    if (!c || (jaOferecidos.includes(c.codigo) && !reCita)) return b("oferta", s.codigo ?? "sem código");
    if (linksCand.some((x) => x.codigo !== c.codigo)) return b("oferta", linksCand.find((x) => x.codigo !== c.codigo)?.url);
    // t_0c590c55 item 2: toda oferta leva o link do anúncio, quando ele existe.
    if (c.url && !links.some((l) => l.replace(/[.,;:!?]+$/, "") === c.url)) return b("sem_link", c.codigo);
  } else if (linksCand.length > 1) return b("oferta", `${linksCand.length} links de opções`);

  const n0 = norm(resto);
  // Sempre em português do Brasil.
  if (RE_IDIOMA.test(msg.toLowerCase()) || RE_IDIOMA.test(n0)) return b("idioma", achou(RE_IDIOMA, n0) ?? achou(RE_IDIOMA, msg.toLowerCase()));
  // t_82c89141 item 3: nunca prometer voltar com a resposta.
  if (RE_RETORNO.test(n0)) return b("retorno", achou(RE_RETORNO, n0));
  // t_37cf21e3 item 6: fotos = o link do anúncio. Nunca \"te mando as fotos\"; pedido de fotos sem o link = barra.
  if (RE_FOTOS_PROMESSA.test(n0)) return b("fotos", achou(RE_FOTOS_PROMESSA, n0));
  // Vale o link do imóvel em foco ou o de outro imóvel desta conversa (anúncio, último mostrado).
  const linksFotos = perm.fotos ? [perm.fotos.link, ...(perm.fotos.outros ?? [])].filter(Boolean) : [];
  if (perm.fotos && perm.fotos.link && !links.some((l) => linksFotos.includes(l.replace(/[.,;:!?]+$/, ""))))
    return b("fotos", RE_FOTOS.test(n0) ? `${achou(RE_FOTOS, n0)} sem o link` : "pediu fotos, sem o link");
  // t_37cf21e3 item 2: imóvel de outro bairro só com aviso claro de que o bairro pedido não tem.
  const ofertados = [...perm.codigos.values()].filter(
    (c) => (s.acao === "oferecer" && c.codigo === s.codigo) || (!!c.url && links.some((l) => l.replace(/[.,;:!?]+$/, "") === c.url)),
  );
  const foraDoBairro = perm.regiao ? ofertados.filter((c) => !mesmoBairroTxt(c.bairro, perm.regiao!)) : [];
  // Também vale dizer os DOIS bairros com todas as letras ("no Central Parque é essa; outra no Jardim Piratininga").
  const doisBairros = foraDoBairro.every((c) => !!c.bairro && n0.includes(norm(c.bairro))) && n0.includes(norm(perm.regiao ?? "-"));
  if (foraDoBairro.length && !RE_AVISO_REGIAO.test(n0) && !doisBairros) return b("regiao", `${foraDoBairro[0].bairro ?? "?"} | pediu ${perm.regiao}`);
  // t_37cf21e3 item 3: com duas buscas, a oferta tem de ser do perfil que vale agora.
  if (perm.perfilTipo) {
    const errado = ofertados.find((c) => c.tipo && tipoBase(c.tipo) !== perm.perfilTipo);
    if (errado) return b("perfil", `${errado.tipo} | perfil ${perm.perfilTipo}`);
  }
  // t_37cf21e3 item 4: pediu mais opções e há candidato = mostra um (nunca volta só para o imóvel original).
  if (perm.pediuOpcoes && perm.estoque === "com_candidatos" && !ofertados.length) return b("sem_oferta", "pediu opções e não mostrou nenhuma");
  // t_37cf21e3 item 5: \"Que bom que gostou!\" só se o cliente disse que gostou.
  if (perm.clienteGostou === false && RE_GOSTOU.test(n0)) return b("gostou", achou(RE_GOSTOU, n0));
  // Item 1: com candidato (ou sem a busca ter rodado), nunca dizer que não tem outra opção. Com o aviso de
  // região (o bairro pedido não tem, e a mensagem mostra um de outro bairro), dizer que \"não tem lá\" é correto.
  const avisoRegiao = !!perm.regiao && foraDoBairro.length > 0;
  // t_0c590c55 item 3: a mensagem que MOSTRA um imóvel (\"nessa faixa não tenho com 3 suítes, mas tenho esta: <link>\")
  // não está dizendo que não há opção; a trava fica só para \"não tenho\" sem mostrar nada.
  if (perm.estoque && perm.estoque !== "sem_resultado" && RE_SEM_OPCAO.test(n0) && !avisoRegiao && !ofertados.length)
    return b("sem_opcao", `${achou(RE_SEM_OPCAO, n0)} | ${perm.estoque}`);
  // Item 2: "por mês"/"por ano" do IPTU só a partir do iptu_periodo do XML.
  const iu = RE_IPTU_UNIDADE.exec(n0);
  if (iu) {
    const dita = /(ano|anua)/.test(iu[1]) ? "ano" : "mes";
    if (perm.iptuPeriodo !== undefined && perm.iptuPeriodo !== dita)
      return b("iptu", `${iu[0]} | xml:${perm.iptuPeriodo ?? "sem período"}`);
  }
  // Item 5: oferta de tipo diferente do imóvel do cliente tem de dizer o tipo.
  if (s.acao === "oferecer" && perm.tipoRef && s.codigo) {
    const c = perm.codigos.get(s.codigo);
    const tc = tipoBase(c?.tipo);
    if (c?.tipo && tc && tc !== tipoBase(perm.tipoRef) && !n0.includes(tc)) return b("tipo", `${c.tipo} | cliente viu ${perm.tipoRef}`);
  }
  // A frase "o corretor confirma com você na visita ou no contato" é permitida (item 3).
  const n = n0.replace(RE_CORRETOR_CONFIRMA, " quem_confirma ");
  // Identidade: nunca "IA/robô/sistema/assistente virtual" e nunca dizer que é humana (a pergunta direta tem
  // resposta fixa antes do modelo).
  if (
    RE_IDENTIDADE.test(
      n,
    )
  )
    return b("identidade", achou(RE_IDENTIDADE, n));
  // Corretor: só "confirma com você..." e os usos do roteiro ("o corretor continua seu atendimento"), sem promessa
  // em nome dele (t_91c8cf89). A palavra sai do texto; o resto da frase segue pelas travas abaixo.
  if (RE_CORRETOR_PROMESSA.test(n0)) return b("corretor", achou(RE_CORRETOR_PROMESSA, n0));
  const tira = (m: string) => m.replace("corretor", "responsavel");
  let nc = n.replace(RE_CORRETOR_CONFIRMA_OK, tira);
  if (s.acao === "passar") nc = nc.replace(RE_CORRETOR_CONTINUA_OK, tira);
  if (/(corretor|corretora|consultor)/.test(nc)) return b("corretor", achou(/(corretor|corretora|consultor)\w*/, nc));
  if (/^(obrigad|muito obrigad)/.test(n) && ehPergunta(textoCliente)) return b("obrigada", achou(/^(muito )?obrigad\w*/, n));

  // Afirmações proibidas.
  const confirma = CONFIRMA.test(n);
  if (
    RE_DISPONIB.test(
      n,
    ) &&
    !(/disponibilidade/.test(n) && confirma && !/(esta|ta|continua|segue) disponivel/.test(n))
  )
    return b("disponibilidade", achou(RE_DISPONIB, n));
  const condicao =
    RE_CONDICAO.test(
      n,
    );
  if (condicao) {
    const perguntaAoCliente =
      /\?/.test(msg) && /(voce|vc|seria|pretende|vai|prefere)/.test(n) && !/aceit/.test(n);
    if (!(confirma && !AFIRMA.test(n)) && !perguntaAoCliente) return b("condicao", achou(RE_CONDICAO, n));
  }
  if (/\bandar(es)?\b|\d+\s*o? andar|cobertura duplex/.test(n) && !confirma) return b("andar", achou(/\d*\s*o? ?andar(es)?|cobertura duplex/, n));
  if (
    RE_DESCONTO.test(
      n,
    ) &&
    !confirma
  )
    return b("desconto", achou(RE_DESCONTO, n));
  if (
    RE_PROMESSA.test(
      n,
    )
  )
    return b("promessa", achou(RE_PROMESSA, n));

  // Números: todo valor, área e contagem tem que existir nos dados fornecidos. Número solto = bloqueia.
  let semDatas = n;
  for (const d of n.match(/\b\d{1,2}\/\d{1,2}\b/g) ?? []) {
    if (
      !perm.datas.has(
        d
          .split("/")
          .map((x) => x.padStart(2, "0"))
          .join("/"),
      )
    )
      return b("numero", d);
    semDatas = semDatas.split(d).join(" ");
  }
  const perto = (xs: number[], v: number, tol: number) => xs.some((x) => Math.abs(x - v) <= tol);
  const NUM_RE =
    /(r\$\s*)?(\d+(?:[.,]\d+)*)\s*(milhoes|milhao|mil\b|reais|m2|m²|metros quadrados|metros|m\b|quartos?|dormitorios?|suites?|vagas?|banheiros?)?/g;
  for (const m of semDatas.matchAll(NUM_RE)) {
    const unidade = m[3] ?? "";
    let v = numBr(m[2].replace(/[.,]$/, ""));
    if (!Number.isFinite(v)) return b("numero", m[0]);
    if (m[1] || /^(mil|milhao|milhoes|reais)/.test(unidade)) {
      if (unidade === "mil") v *= 1e3;
      else if (unidade.startsWith("milh")) v *= 1e6;
      if (!perto(perm.valores, v, 0.5)) return b("valor", m[0]);
    } else if (/^(m2|m²|metros|m$)/.test(unidade)) {
      if (!perto(perm.areas, v, 0.01)) return b("area", m[0]);
    } else if (/^(quarto|dormitorio|suite|vaga|banheiro)/.test(unidade)) {
      const u = unidadeContagem(unidade);
      if (!contagemOk(perm, u, v)) return b("contagem", `${m[0]} | ${origemContagem(perm, u)}`);
    } else if (!(perm.achouNome && v === perm.achouNome)) return b("numero", m[0]);
    // t_6667db44: \"encontrei 2 no Cannes\" = quantos a busca pelo nome achou (dado real, não número solto).
  }
  for (const m of semDatas.matchAll(
    /\b(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito) (quartos?|dormitorios?|suites?|vagas?|banheiros?)\b/g,
  )) {
    const v = PALAVRA_NUM[m[1]];
    const u = unidadeContagem(m[2]);
    if (!contagemOk(perm, u, v)) return b("contagem", `${m[0]} | ${origemContagem(perm, u)}`);
  }
  // Datas da visita só depois que o cliente quis visitar (t_a9f1b447 item 7): sem opções, nada de dia/período.
  if (!perm.datas.size && !/(amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|manha|tarde|noite|\bdia\b|horario)/.test(norm(textoCliente))) {
    const re = /\b(amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b[^.?!]{0,30}\b(manha|tarde|noite)\b/;
    if (re.test(semDatas)) return b("datas", achou(re, semDatas));
  }
  return null;
}

/** O número está na ficha, nos imóveis da busca entregues ao modelo ou no que o cliente pediu? */
function contagemOk(perm: Permitidos, u: Contagem, v: number): boolean {
  return perm[u].has(v) || !!perm.origem?.busca[u].has(v) || !!perm.origem?.cliente[u].has(v);
}
/** "ficha:1 busca:2,4 cliente:-": de onde a trava aceitaria o número (só números, sem texto da conversa). */
function origemContagem(perm: Permitidos, u: Contagem): string {
  const l = (s: Set<number> | undefined) => (s && s.size ? [...s].sort((a, b) => a - b).join(",") : "-");
  const o = perm.origem;
  return `ficha:${l(o?.ficha[u] ?? perm[u])} busca:${l(o?.busca[u])} cliente:${l(o?.cliente[u])}`;
}

/** Explicação curta do bloqueio para a 2ª tentativa do modelo (o que estava errado, sem repetir a conversa). */
export function explicarBloqueio(d: DetalheBloqueio): string {
  const t = d.trecho ? ` ("${d.trecho}")` : "";
  const e: Record<Bloqueio, string> = {
    vazio: "a mensagem veio vazia",
    tamanho: "a mensagem passou de 350 caracteres",
    perguntas: "havia mais de 1 pergunta; deixe só 1, no fim (para dar escolha, junte numa pergunta só com \"ou\")",
    parenteses: "não use parênteses",
    formato: "responda só com o JSON pedido, sem markdown, lista ou símbolos",
    link: "use só o link exato de um imóvel de DADOS",
    valor: "o valor não está em DADOS; use o valor exatamente como em DADOS",
    area: "a metragem não está em DADOS",
    contagem: "esse número de quartos/suítes/vagas não está em DADOS nem no que o cliente pediu; use só os números dos imóveis de DADOS",
    numero: "número solto que não está em DADOS",
    disponibilidade: "não afirme disponibilidade nem use a palavra disponível",
    condicao: "não afirme financiamento, FGTS, permuta ou consórcio; diga que o corretor confirma com você na visita ou no contato",
    andar: "não fale de andar",
    desconto: "não fale de desconto nem de negociar o valor",
    promessa: "não faça promessa nem garantia",
    identidade: "não fale de IA, robô, sistema ou assistente",
    corretor: "corretor só em \"o corretor confirma com você na visita ou no contato\", sem prometer ligação, envio ou prazo; para passar o atendimento use acao passar",
    obrigada: "não comece com Obrigada quando o cliente fez uma pergunta",
    oferta: "ofereça só um imóvel de CANDIDATOS ainda não oferecido, com o codigo dele",
    datas: "ainda não ofereça dias nem horários; convide de forma simples para a visita",
    retorno: "não prometa voltar com a resposta; diga que o corretor confirma com você na visita ou no contato",
    sem_opcao: "não diga que não tem outra opção: há CANDIDATOS em DADOS (ofereça um) ou a busca não rodou (pergunte o que o cliente procura, como quartos ou bairro, sem prometer mandar depois)",
    iptu: "o período do IPTU só pode ser dito se DADOS trouxer iptu_periodo; senão diga só o valor",
    tipo: "o imóvel oferecido é de outro tipo; diga o tipo dele com todas as letras e pergunte se esse tipo serve",
    idioma: "responda só em português do Brasil",
    fotos: "não prometa mandar fotos; mande o link do anúncio do imóvel de que vocês estão falando (\"As fotos estão todas no anúncio: <link>\")",
    regiao: "o imóvel fica em outro bairro: diga primeiro que no bairro pedido não tem agora e depois que esse fica em outro bairro (diga qual)",
    perfil: "esse imóvel é do perfil da outra busca; ofereça só um candidato do tipo da busca de que o cliente fala agora (veja buscas.atual)",
    sem_oferta: "o cliente pediu mais opções e há CANDIDATOS: ofereça um deles com acao oferecer, tipo, valor e link",
    gostou: "o cliente não disse que gostou; pergunte o que ele gostaria de saber ou se prefere agendar a visita",
    sem_link: "toda oferta de imóvel leva o link exato dele, de CANDIDATOS (\"Dá uma olhada: <link>\")",
    anuncio: "o valor ou as suítes/quartos ditos junto do link não são os desse imóvel; use exatamente os dados dele em DADOS (candidatos ou mostrados)",
    repeticao: "a resposta ficou quase igual a uma que você já mandou; responda a última pergunta do cliente com algo novo (se ele citou um condomínio, use busca_nome) e faça outra pergunta",
    inventou: "o cliente não disse esse dia, período ou horário; anote só o que ele disse, com as palavras dele (\"fim de semana\" não vira \"sábado\"; \"boa noite\" é cumprimento, não período) e, se faltar o período, pergunte \"Fica melhor de manhã ou à tarde?\"",
    agenda: "você não tem a agenda: não ofereça dia nem horário; pergunte qual dia e período ficam melhores para o cliente e diga que o corretor confirma o horário",
  };
  return `Sua resposta anterior foi recusada: ${e[d.motivo]}${t}. Escreva de novo seguindo todas as regras.`;
}

// --- Chamada ao modelo (Gemini direto ou OpenRouter), só texto ---------------------------------------

type Chamada = {
  ok: boolean;
  texto: string | null;
  erro: string | null;
  tokens_entrada: number | null;
  tokens_saida: number | null;
  custo_usd: number | null;
  rota?: string | null;
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const falha = (erro: string): Chamada => ({
  ok: false,
  texto: null,
  erro,
  tokens_entrada: null,
  tokens_saida: null,
  custo_usd: null,
});
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELO}:generateContent`;

/** Gemini direto (doc oficial: generateContent + thinkingConfig.thinkingLevel; o \"pensamento\" é cobrado como saída). */
export async function redigirGemini(
  apiKey: string,
  m: { sistema: string; usuario: string },
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = REDACAO_TIMEOUT_MS,
): Promise<Chamada> {
  try {
    const res = await fetchFn(GEMINI_URL, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: m.sistema }] },
        contents: [{ role: "user", parts: [{ text: m.usuario }] }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: "low" },
        },
      }),
    });
    if (!res.ok) return falha(`http_${res.status}`);
    const j = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      };
    };
    const ent = num(j.usageMetadata?.promptTokenCount);
    const sai =
      (num(j.usageMetadata?.candidatesTokenCount) ?? 0) +
      (num(j.usageMetadata?.thoughtsTokenCount) ?? 0);
    const texto = (j.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("");
    return {
      ok: true,
      texto,
      erro: null,
      tokens_entrada: ent,
      tokens_saida: sai,
      custo_usd: ((ent ?? 0) * GEMINI_PRECO_USD_M.entrada + sai * GEMINI_PRECO_USD_M.saida) / 1e6,
    };
  } catch (e) {
    return falha((e as Error)?.name === "TimeoutError" ? "timeout" : "rede");
  }
}

/** OpenRouter (mesmas proteções de LGPD da extração: só provedores que não guardam/treinam, retenção zero). */
export async function redigirOpenRouter(
  apiKey: string,
  modelo: string,
  m: { sistema: string; usuario: string },
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = REDACAO_TIMEOUT_MS,
): Promise<Chamada> {
  if (!MODELO_RE.test(modelo)) return falha("modelo_invalido");
  try {
    const res = await fetchFn(OPENROUTER_URL, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "ADM MAX - IA de atendimento",
      },
      body: JSON.stringify({
        model: modelo,
        messages: [
          { role: "system", content: m.sistema },
          { role: "user", content: m.usuario },
        ],
        max_tokens: 1024,
        temperature: 0.4,
        response_format: { type: "json_object" },
        // DeepSeek: só Relace/DeepInfra/Reka e sem raciocínio (t_3ea838d7); os demais como antes.
        ...opcoesOpenRouter(modelo, { effort: "low", exclude: true }),
        usage: { include: true },
      }),
    });
    if (!res.ok) return falha(`http_${res.status}`);
    const j = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      error?: { code?: number };
      provider?: string;
    };
    if (j.error) return falha(`erro_${num(j.error.code) ?? "x"}`);
    return {
      ok: true,
      texto: j.choices?.[0]?.message?.content ?? null,
      erro: null,
      tokens_entrada: num(j.usage?.prompt_tokens),
      tokens_saida: num(j.usage?.completion_tokens),
      custo_usd: num(j.usage?.cost),
      rota: rotaDe(j.provider),
    };
  } catch (e) {
    return falha((e as Error)?.name === "TimeoutError" ? "timeout" : "rede");
  }
}

// --- Orquestração ---------------------------------------------------------------------------------

export type OpcoesRedacao = {
  escolha: EscolhaModelo;
  env: Record<string, string | undefined>;
  historico: FalaHistorico[];
  /** Busca parecidos no XML da própria imobiliária (mesma RPC do roteiro). Sem ela, não há candidatos. */
  buscarParecidos?: (f: FiltroParecido) => Promise<ResultadoParecidos | null>;
  /** t_228659f0 item 2: busca pelo nome do condomínio (título/descrição do XML). null = não consultou. */
  buscarNome?: (f: FiltroNome) => Promise<ResultadoParecidos | null>;
  registrar: (u: UsoModelo) => void;
  fetchFn?: typeof fetch;
  agora?: Date;
  /** Padrão "bloquear". */
  modo?: ModoValidador;
  /** t_f32decca erro 2 (modo equipe): candidato com os quartos/suítes EXATOS do pedido (2 quartos != 3 quartos). */
  pedidoSeguro?: boolean;
};

/** "Não" curto a uma pergunta da Nicole (não é motivo para passar ao corretor, t_a9f1b447 item 5). */
/** t_0c590c55 item 4: assuntos que o corretor confirma (anotar e seguir, sem passar). */
const TEMA_CONFIRMA = /(permut|financ|fgts|consorcio|disponiv|ainda (esta|ta) a venda|\bandar\b)/;
const curtoTxt = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 60);
const NAO_CURTO = /^(nao|n|nao obrigad\w*|nao precisa|so isso|tudo bem|ta bom|nao,? obrigad\w*)[\s.!]*$/;

/** A mensagem tem que sair com o texto fixo (regras de antes do modelo)? */
export function exigeTextoFixo(ctx: ContextoIa, texto: string, base: RespostaIa): boolean {
  const n = norm(texto);
  if (
    ehSensivel(texto) ||
    pediuPessoa(texto) ||
    perguntouSeRobo(texto) ||
    categoriaNaoLead(texto) ||
    falaPermuta(n)
  )
    return true;
  if (ctx.dados?.ofereceu_corretor) return true; // resposta à oferta de passar depois de "é robô?"
  // Passagens decididas pelas regras (sensível, pessoa, não lead, sem interesse) seguem fixas.
  return (
    base.fim === "sensivel" ||
    base.fim === "pediu_pessoa" ||
    base.fim === "nao_lead" ||
    base.fim === "sem_interesse" ||
    // Dia/horário fora das opções: anota com o texto fixo e não repete as opções (t_2aecef49).
    (base.fim === "visita" && !!base.dados.visita_livre) ||
    // t_82c89141 item 4 (regra fixa do sábado/dia sem período): o roteiro pergunta "manhã ou tarde?".
    (!base.fim && !!base.dados.visita_dia_pendente)
  );
}

// t_82c89141 item 6a: a última mensagem sempre avisa que um corretor continua o atendimento (com ou sem o nome).
const PASSAR_OK = `Já pedi para ${CORRETOR}, que vai continuar seu atendimento por aqui.`;
const PASSAR_FALHA = "Um corretor da nossa equipe vai continuar seu atendimento por aqui.";
const VISITA_OK = `Já pedi para ${CORRETOR}, que vai continuar seu atendimento por aqui para confirmar o horário certinho.`;
const VISITA_FALHA = "Um corretor da nossa equipe vai continuar seu atendimento por aqui para confirmar o horário.";
/**
 * t_d775be06: tira da fala do modelo as frases sobre o corretor continuar/confirmar (a frase de passagem, colada
 * depois, já diz isso uma vez). Se sobrar nada, fica vazio e sai só a frase de passagem.
 */
export function semFraseCorretor(msg: string): string {
  return msg
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((f) => !/\b(corretor|corretora|corretores|time|equipe)\b.*\b(confirma|continua|continuar|vai|segue|chama|fala)/.test(norm(f)))
    .join(" ")
    .trim();
}
/** t_d775be06: o cliente quer visitar mas não disse dia nem período. */
export const PERGUNTA_DIA_PERIODO = "Qual dia e período ficam melhores para você? O corretor confirma o horário com você.";

/**
 * Resposta com o modelo escrevendo. `base` = o roteiro fixo (plano B), já calculado.
 * Devolve SEMPRE uma resposta válida: a do modelo (aprovada pelo validador) ou a base.
 */
export async function redigirResposta(
  ctx: ContextoIa,
  texto: string,
  base: RespostaIa,
  op: OpcoesRedacao,
): Promise<RespostaIa & { redigida: boolean; bloqueio: Bloqueio | null; sem_resposta?: boolean }> {
  // t_66ad4609: quando convidar para a visita (regra de Denis 28/10). Vale para o modelo, a reserva e o texto fixo.
  const pol = politicaVisita(ctx, texto, op.historico);
  return aplicarPoliticaVisita(await redigirRespostaBase(ctx, texto, base, op, pol), pol);
}

/**
 * t_66ad4609: sem permissão para convidar, tira o convite da mensagem (só tira texto; passagem ao corretor e
 * "sem resposta" não mudam). A recusa ("agora não" / convite ignorado) fica em dados.visita_recusada.
 */
export function aplicarPoliticaVisita<T extends RespostaIa & { sem_resposta?: boolean }>(r: T, pol: PoliticaVisita): T {
  if (r.sem_resposta) return r;
  const dados = pol.recusada === undefined ? r.dados : { ...r.dados, visita_recusada: pol.recusada || undefined };
  if (pol.pode || r.fim || !r.resposta) return { ...r, dados };
  return { ...r, dados, resposta: semConviteVisita(r.resposta) };
}

async function redigirRespostaBase(
  ctx: ContextoIa,
  texto: string,
  base: RespostaIa,
  op: OpcoesRedacao,
  pol: PoliticaVisita,
): Promise<RespostaIa & { redigida: boolean; bloqueio: Bloqueio | null; sem_resposta?: boolean }> {
  const plano = (bloqueio: Bloqueio | null = null) => ({ ...base, redigida: false, bloqueio });
  const observar = op.modo === "observar";
  // Modo observar: sem frase pronta. Se o modelo não responder, nada vai ao cliente (o servidor registra o aviso).
  // O estado da conversa fica como estava (o plano B não "aconteceu" para o cliente).
  const semResposta = () => ({
    passo: ctx.passo === "fim" ? ("visita" as const) : ctx.passo,
    dados: ctx.dados ?? {},
    resposta: "",
    resposta_falha: null,
    fim: null,
    resumo: null,
    redigida: false,
    bloqueio: null,
    sem_resposta: true,
  });
  if (perguntouSeRobo(texto) && !base.fim)
    return { ...base, resposta: textoRobo(ctx), redigida: false, bloqueio: null };
  if (exigeTextoFixo(ctx, texto, base)) return plano();

  const fetchFn = op.fetchFn ?? fetch;
  const orKey = op.env[ENV_OPENROUTER]?.trim();
  const usaOr =
    op.escolha.provedor === "openrouter" &&
    !!orKey &&
    !!op.escolha.modelo &&
    MODELO_RE.test(op.escolha.modelo);
  const gKey = op.env.GEMINI_API_KEY?.trim();
  const usaGemini = op.env.LEADS_IA_MODELO === "gemini" && !!gKey;
  if (!usaOr && !usaGemini) return observar ? semResposta() : plano();

  // t_37cf21e3: respostas que o roteiro decidiu com texto fixo (confirmação de frase ambígua, \"Gostaria\",
  // perguntas da 2ª busca, fotos sem link) saem como estão.
  if (base.fixo) return plano();
  // Busca por característica feita antes (plano B, t_a9f1b447): o estado dela vale para o modelo também.
  const busca = base.busca ?? null;
  // t_37cf21e3 item 3: o perfil da 2ª busca (do filho etc.) e a troca de perfil vêm SEMPRE do roteiro; antes
  // eram descartados a cada turno e a fala do filho virava filtro e faixa da busca do pai.
  const baseD = base.dados ?? {};
  const dadosIn: DadosQualificacao = busca
    ? { ...(ctx.dados ?? {}), ...baseD, parecido_atual: ctx.dados?.parecido_atual, parecidos: ctx.dados?.parecidos }
    : {
        ...(ctx.dados ?? {}),
        busca2: baseD.busca2 ?? ctx.dados?.busca2,
        outras_buscas: baseD.outras_buscas ?? ctx.dados?.outras_buscas,
        confirmar_tipo: baseD.confirmar_tipo,
        filtro_pedido: baseD.busca2?.ativa ? ctx.dados?.filtro_pedido : (baseD.filtro_pedido ?? ctx.dados?.filtro_pedido),
        faixa: baseD.faixa ?? ctx.dados?.faixa,
      };
  const perfis = perfisBusca(ctx, dadosIn);
  const emFoco = imovelEmFoco(dadosIn);
  const segundaAtiva = !!dadosIn.busca2?.ativa;
  const ja = ctx.dados?.parecidos ?? [];
  const negocio =
    dadosIn.finalidade === "alugar" || (!dadosIn.finalidade && ctx.transacao === "aluguel")
      ? "locacao"
      : "venda";
  // t_228659f0 item 2: condomínio/empreendimento citado pelo nome (\"tem cannes?\") = busca por nome no XML (título e
  // descrição), sem distinguir maiúsculas nem acentos. O resultado vale mais que os parecidos neste turno.
  const nome = nomeCitado(texto, ctx.dados?.nome_busca);
  let buscaNome: { nome: string; consultado: boolean; achou: number; fora_faixa?: boolean; faixa?: string } | null = null;
  let itensNome: ImovelParecido[] = [];
  if (nome) {
    const rn = op.buscarNome ? await op.buscarNome({ nome, negocio, limite: 3 }).catch(() => null) : null;
    itensNome = rn?.itens ?? [];
    const fx = dadosIn.faixa ?? dadosIn.busca2?.faixa;
    const v = fx ? valorFaixa(fx, true) : null;
    const precoN = (i: ImovelParecido) => Number((i.preco ?? i.aluguel ?? "").replace(/[^\d]/g, "")) || null;
    const fora = !!v && itensNome.length > 0 && itensNome.every((i) => {
      const p = precoN(i);
      return p !== null && ((v.max !== undefined && p > v.max) || (v.min !== undefined && p < v.min));
    });
    buscaNome = { nome, consultado: !!rn, achou: itensNome.length, ...(fora ? { fora_faixa: true, faixa: fx } : {}) };
  }
  // Candidatos: até 3 parecidos do XML ainda não oferecidos (o banco aplica as regras de parecido).
  const res = itensNome.length
    ? { referencia: {}, itens: itensNome }
    : busca
    ? { referencia: {}, itens: busca.itens }
    : op.buscarParecidos && ja.length < MAX_PARECIDOS && !segundaAtiva && !nome
      ? await op
          .buscarParecidos({
            excluir: ja,
            negocio,
            limite: 3,
            codigo_ref: dadosIn.imovel_xml_codigo ?? dadosIn.anuncio_informado ?? null,
          })
          .catch(() => null)
      : null;
  // t_37cf21e3 item 1: só parecidos de verdade (quartos ±1 do imóvel do cliente, quando não há pedido próprio).
  // Busca por nome: o que achou é o que o cliente pediu (mesmo já mostrado ou com outro nº de quartos).
  const candidatos = (res?.itens ?? [])
    .filter((i) => itensNome.length || (!ja.includes(i.codigo) && (busca ? true : quartosParecidos(i, ctx.ficha, dadosIn.filtro_pedido))))
    .filter((i) => !op.pedidoSeguro || itensNome.length > 0 || contagemExata(i, dadosIn.filtro_pedido ?? {}))
    .slice(0, 3);
  // t_82c89141 item 1: a Nicole só pode dizer "não tenho outra" se a busca RODOU e voltou vazia.
  // t_0c590c55 item 3: já mostrou as 3 opções (a busca não roda de novo) = \"sem_resultado\": dizer \"essas são as
  // opções que tenho\" é verdade (o roteiro diz o mesmo). Antes contava como \"nao_consultado\" e a trava barrava.
  const limiteOpcoes = !busca && !segundaAtiva && ja.length >= MAX_PARECIDOS;
  const estoque: Permitidos["estoque"] = candidatos.length ? "com_candidatos" : res || limiteOpcoes ? "sem_resultado" : "nao_consultado";
  // Datas só depois que o cliente disse que quer visitar (item 7); antes, o convite é simples.
  // t_66ad4609: \"sim\" ao convite da última resposta (contado pelo histórico) também é querer visitar (regra 5).
  const visita = querVisitar(ctx, texto) || pol.motivo === "pedido" ? visitaSemParenteses(op.agora ?? new Date()) : [];
  const msgs = montarMensagens({
    ctx: { ...ctx, dados: dadosIn },
    texto,
    historico: op.historico,
    candidatos,
    visita,
    busca: busca ? { pedido: busca.pedido, fora_faixa: busca.fora_faixa } : null,
    estoque: estoque === "com_candidatos" ? null : estoque,
    buscas: perfis,
    fora_regiao: busca?.fora_regiao ?? null,
    em_foco: emFoco,
    busca_nome: buscaNome,
    convite_visita: pol.pode,
  });
  // t_d775be06: o que o cliente disse sobre a visita, da fala mais nova para a mais antiga (só as dele).
  const falasVisita = [
    texto,
    ...op.historico
      .filter((m) => m.autor === "cliente" && m.texto.trim() !== texto.trim())
      .slice(-3)
      .reverse()
      .map((m) => m.texto),
  ];
  const falasCliente = [
    texto,
    ...op.historico.filter((m) => m.autor === "cliente").slice(-4).map((m) => m.texto),
    ...(dadosIn.filtro_pedido ? [textoFiltro(dadosIn.filtro_pedido)] : []),
  ];

  let saida: SaidaModelo | null = null;
  let uso: Omit<UsoModelo, "ok" | "erro" | "tokens_entrada" | "tokens_saida" | "custo_usd"> | null =
    null;
  let chamada: Chamada | null = null;
  // t_228659f0 item 1: os imóveis já mostrados também entram (link e dados do XML): citar de novo a VIP0036 com
  // \"2 suítes por R$ 850.000\" agora barra (\"anuncio\"); antes o link nem era conhecido e a trava não era firme.
  const vistos = new Set(candidatos.map((c) => c.codigo));
  const extras = [dadosIn.parecido_atual, emFoco, ...mostradosDe(dadosIn)].filter(
    (x): x is ImovelParecido => !!x && !vistos.has(x.codigo) && (vistos.add(x.codigo), true),
  );
  const perm = permitidosDe(ctx.ficha, [...candidatos, ...extras], visita, falasCliente);
  perm.estoque = estoque;
  perm.falasVisita = [...falasVisita, ...visita];
  // t_228659f0 item 3: anti-repetição contra as 2 últimas respostas da Nicole.
  perm.anteriores = op.historico.filter((m) => m.autor === "ia" && m.texto.trim()).slice(-2).map((m) => m.texto);
  // t_6667db44: links já mandados (imóvel novo não é repetição) e pergunta repetida do cliente (o dado é o mesmo).
  const falasIa = op.historico.filter((m) => m.autor === "ia").map((m) => m.texto);
  perm.linksMandados = new Set(falasIa.flatMap((t) => (t.match(LINK_RE) ?? []).map((l) => l.replace(/[.,;:!?]+$/, ""))));
  const ultimaCliente = op.historico.filter((m) => m.autor === "cliente" && m.texto.trim() !== texto.trim()).slice(-1)[0]?.texto;
  perm.reperguntou =
    RE_REPERGUNTA.test(norm(texto)) ||
    (!!nome && !!ultimaCliente && nomeCitado(ultimaCliente, undefined) === nome);
  if (buscaNome?.achou) perm.achouNome = buscaNome.achou;
  // t_37cf21e3: travas da conversa d8907e38.
  if (pediuFotos(texto))
    perm.fotos = {
      link: (emFoco ? emFoco.url : ctx.ficha?.link) || null,
      outros: [ctx.ficha?.link, dadosIn.parecido_atual?.url, dadosIn.ultimo_parecido?.url].filter((x): x is string => !!x),
    };
  if (busca?.fora_regiao) perm.regiao = busca.fora_regiao;
  if (perfis) perm.perfilTipo = tipoBase(perfis.atual === "segunda" ? dadosIn.busca2?.tipo : ctx.ficha?.tipo) || null;
  // t_6667db44 (f3837c14, 09:24): o tipo dito na ÚLTIMA mensagem (\"manda mais opções de ap\") manda na trava \"perfil\"
  // (firme): antes valia o perfil antigo (casa) e a casa 2544 passou.
  const tipoDaFala = tipoPedido(texto);
  if (tipoDaFala) perm.perfilTipo = tipoBase(tipoDaFala);
  // t_228659f0 (DeepSeek real, conversa H): o cliente pediu o condomínio PELO NOME. O que a busca achou vale, seja
  // casa ou apartamento (a trava "perfil" barrava os apartamentos do Cannes). E ele tem de ver um deles ("sem_oferta").
  if (itensNome.length) {
    perm.perfilTipo = null;
    perm.estoque = "com_candidatos";
  }
  // Na 2ª busca, a trava "tipo" compara com o tipo pedido para a outra pessoa (não com a casa do cliente).
  if (perfis?.atual === "segunda" && dadosIn.busca2?.tipo) perm.tipoRef = dadosIn.busca2.tipo;
  perm.clienteGostou = DISSE_QUE_GOSTOU.test(norm(texto));
  // t_6667db44: condomínio pelo nome JÁ mostrado (\"qual valor do cannes?\" depois do link): responder o valor sem
  // mandar o link de novo é certo; \"sem_oferta\" só quando o achado ainda não foi mostrado (6 de 6 eram falsos).
  const nomeNovo = itensNome.length > 0 && !itensNome.some((i) => !!i.url && perm.linksMandados!.has(i.url));
  perm.pediuOpcoes = base.intencao === "opcoes" || nomeNovo;
  // A faixa que o próprio cliente disse ("até 1200" = R$ 1.200.000) pode ser repetida (trava "valor").
  perm.faixa = [];
  for (const fx of [dadosIn.faixa, dadosIn.busca2?.faixa, texto, ...falasCliente]) {
    const v = fx ? valorFaixa(fx, true) : null;
    for (const x of [v?.min, v?.max]) if (typeof x === "number" && x >= 1000) perm.valores.push(x);
    // O valor que o cliente disse (\"perto de 900 mil\") pode ser repetido; a faixa ±15% não vira preço do anúncio.
    for (const x of fx ? valoresDoTexto(fx) : []) if (x >= 1000) {
      perm.faixa.push(x);
      perm.valores.push(x);
    }
  }
  // No máximo 2 chamadas. Modo bloquear: bloqueio do validador = 2ª tentativa dizendo o que estava errado
  // (t_a9f1b447); só se ela também falhar sai a frase pronta. Modo observar: erro, demora ou JSON ruim = 2ª
  // tentativa (t_3a4bf078); bloqueio só registra. A trava "contagem" corrigida vale nos dois modos.
  let detalhe: DetalheBloqueio | null = null;
  let primeira: { saida: SaidaModelo; detalhe: DetalheBloqueio } | null = null;
  let correcao: string | null = null;
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    const tempo = tentativa === 1 ? REDACAO_TIMEOUT_MS : REDACAO_RETRY_TIMEOUT_MS;
    const m = correcao ? { sistema: msgs.sistema, usuario: `${msgs.usuario}\n\nCORREÇÃO: ${correcao}` } : msgs;
    chamada = null;
    uso = null;
    let tentReal = tentativa;
    if (usaOr) {
      // Plano B do OpenRouter (t_3ea838d7): erro, demora ou provedor fora = tenta 1 vez de novo no mesmo
      // modelo; se falhar de novo, vai ao Gemini (não à frase pronta). Cada falha fica no lead_ia_uso.
      const ate = tentativa === 1 ? 2 : 1;
      uso = { provedor: "openrouter", modelo: op.escolha.modelo!, fallback: false };
      for (let k = 1; k <= ate; k++) {
        tentReal = Math.min(2, tentativa + k - 1);
        if (chamada && !chamada.ok)
          op.registrar({ ...uso, ...semTexto(chamada), uso: "redigir", bloqueado: false, bloqueio: null, tentativa: tentReal - 1 });
        chamada = await redigirOpenRouter(
          orKey!,
          op.escolha.modelo!,
          m,
          fetchFn,
          tentReal === 1 ? REDACAO_OR_TIMEOUT_MS : REDACAO_RETRY_TIMEOUT_MS,
        );
        if (chamada.ok) break;
      }
      if (chamada && !chamada.ok && usaGemini) {
        op.registrar({ ...uso, ...semTexto(chamada), uso: "redigir", bloqueado: false, bloqueio: null, tentativa: tentReal });
        chamada = null;
      }
    }
    if (!chamada && usaGemini) {
      chamada = await redigirGemini(gKey!, m, fetchFn, usaOr ? REDACAO_GEMINI_RESERVA_MS : tempo);
      uso = { provedor: "gemini", modelo: GEMINI_MODELO, fallback: usaOr };
    }
    if (!chamada || !uso) return observar ? semResposta() : plano();
    saida = chamada.ok ? lerSaida(chamada.texto ?? undefined) : null;
    // t_6667db44 (f3837c14 07:58): a frase repetida dentro da mesma resposta veio do MODELO (1 tentativa, trava
    // \"perguntas\" só registrou no modo observar). A limpeza corta a frase duplicada antes das travas.
    if (saida) saida = { ...saida, mensagem: limparMensagem(saida.mensagem) };
    // t_66ad4609: convite sem permissão sai antes das travas (a trava confere a mensagem que vai ao cliente).
    if (saida && !pol.pode && saida.acao !== "passar" && temConviteVisita(saida.mensagem))
      saida = { ...saida, mensagem: semConviteVisita(saida.mensagem) };
    // Último oferecido pode ser citado de novo, mas não "oferecido" outra vez.
    detalhe = !chamada.ok
      ? null
      : !saida
        ? { motivo: "formato", trecho: "JSON inválido" }
        : validarRedacaoDetalhe(saida, perm, texto, ja);
    // No modo observar a mensagem sai mesmo barrada; "observado" marca que a trava só registrou. As travas
    // FIRMES (t_82c89141: retorno, sem_opcao, iptu) barram nos dois modos.
    const firme = !!detalhe && TRAVAS_FIRMES.has(detalhe.motivo);
    const observado = observar && !!saida && !!detalhe && !firme;
    // Trecho (o número/link/palavras, até 60 caracteres) e origem (só números) do bloqueio, nos dois modos.
    op.registrar({
      ...uso,
      ...semTexto(chamada),
      ok: chamada.ok && !!saida,
      erro: chamada.ok ? (saida ? null : "json") : chamada.erro,
      uso: "redigir",
      bloqueado: !!detalhe,
      bloqueio: detalhe?.motivo ?? null,
      bloqueio_trecho: detalhe?.trecho ?? null,
      tentativa: tentReal,
      ...(observar ? { observado } : {}),
    });
    if (saida && !detalhe) break; // aprovada
    // Modo observar: a trava só registra, a mensagem sai como veio (sem 2ª tentativa por bloqueio).
    if (saida && detalhe && observar && !firme) break;
    if (saida && detalhe) {
      // Bloqueada: tenta 1 vez de novo dizendo o que estava errado.
      if (!primeira) primeira = { saida, detalhe };
      correcao = explicarBloqueio(detalhe);
      continue;
    }
    // Erro/demora/JSON ruim: só o modo observar tenta de novo.
    if (!observar) break;
    // OpenRouter: o plano B (2ª chamada + Gemini) já rodou nesta volta; outra volta estouraria o tempo do Worker.
    // Só uma resposta ruim (JSON) do OpenRouter na 1ª chamada ganha a 2ª volta (que ainda tem o Gemini de reserva).
    if (usaOr && (!chamada.ok || tentReal >= 2 || uso.provedor === "gemini")) break;
  }
  // Observar: se a 2ª falhou (erro), sai a 1ª resposta legível, mesmo barrada (a trava só registra).
  if (observar && !saida && primeira && !TRAVAS_FIRMES.has(primeira.detalhe.motivo)) {
    saida = primeira.saida;
    detalhe = primeira.detalhe;
  }
  // t_228659f0 (DeepSeek real, conversa H): com o condomínio achado pelo nome, a reserva mostra o 1º imóvel achado com
  // os dados do XML (o roteiro não conhece a busca por nome e respondia \"o corretor confirma o valor\").
  // t_6667db44 (f3837c14, 09:24): a reserva nunca mostra um tipo diferente do que o cliente pediu na última
  // mensagem (\"manda mais opções de ap\" -> saiu a casa 2544). Sem imóvel do tipo pedido, diz isso.
  const tipoPedidoAgora = tipoPedido(texto) ?? (dadosIn.busca2?.ativa && !dadosIn.busca2.para ? dadosIn.busca2.tipo || null : null);
  const tipoCerto = <T extends { resposta: string; dados: DadosQualificacao }>(r: T): T => {
    if (!tipoPedidoAgora) return r;
    const imoveis = [...perm.codigos.values(), r.dados?.parecido_atual, r.dados?.busca2?.atual].filter((x): x is ImovelParecido => !!x?.url);
    const errado = imoveis.find((i) => r.resposta.includes(i.url!) && !!i.tipo && tipoBase(i.tipo) !== tipoBase(tipoPedidoAgora));
    if (!errado) return r;
    const plural = tipoBase(tipoPedidoAgora);
    return {
      ...r,
      dados: ctx.dados ?? {},
      resposta: `Agora não tenho outro ${plural} nesse perfil para te mostrar. Quer rever o que te mandei ou prefere ajustar a busca, como o bairro ou a faixa de valor?`,
      fim: null,
      resumo: null,
      resposta_falha: null,
    };
  };
  const reserva = (m: Bloqueio | null) => {
    const c0 = itensNome[0];
    if (!c0 || !buscaNome) return tipoCerto(plano(m));
    // t_6667db44: a reserva não repete a mesma frase quando o cliente pergunta do condomínio várias vezes. Já
    // mostrou o 1º? Mostra o 2º achado (se houver) ou responde o valor com outras palavras.
    const vezes = falasIa.filter((t) => itensNome.some((i) => !!i.url && t.includes(i.url))).length;
    const c = vezes && itensNome[1] && !perm.linksMandados!.has(itensNome[1].url ?? "-") ? itensNome[1] : c0;
    const tipo = c.tipo === "apartamento" ? "um apartamento" : c.tipo ? `uma ${c.tipo}` : "um imóvel";
    const valor = c.preco ?? c.aluguel;
    const fora = buscaNome.fora_faixa ? " Fica fora da faixa que você comentou." : "";
    const Nome = buscaNome.nome.replace(/\b\w/g, (x) => x.toUpperCase());
    const q = c.quartos ? ` com ${c.quartos} quartos` : "";
    const v = valor ? `, por ${valor}` : "";
    const opcoesTxt = [
      `No ${Nome} tenho ${tipo}${q}${v}: ${c.url}${fora} Quer ver?`,
      c !== c0
        ? `No ${Nome} também tenho outro${tipo.startsWith("uma") ? "a" : ""}${q}${v}: ${c.url}${fora} Quer conhecer algum dos dois?`
        : `O do ${Nome} sai${v.replace(/^, /, " ")}. O anúncio é este: ${c.url}${fora} Quer agendar uma visita para conhecer?`,
      `Sobre o ${Nome}: ${tipo.replace(/^uma? /, "")}${q}${v}. Link: ${c.url}${fora} Prefere visitar ou ver outra opção?`,
    ];
    const resposta = opcoesTxt[Math.min(vezes, opcoesTxt.length - 1)];
    if (!c.url || resposta.length > REDACAO_MAX_CHARS) return tipoCerto(plano(m));
    const dados = { ...base.dados, nome_busca: buscaNome.nome, parecido_atual: c, ultimo_parecido: c };
    dados.mostrados = guardarMostrado(dados, c);
    return { ...base, passo: ctx.passo, dados, resposta, resposta_falha: null, fim: null, resumo: null, redigida: false, bloqueio: m };
  };
  if (!chamada || !saida) {
    // Trava firme barrou as 2 tentativas: o roteiro (plano B) responde, também no modo observar.
    const m = detalhe?.motivo ?? primeira?.detalhe.motivo ?? null;
    return observar && !(m && TRAVAS_FIRMES.has(m)) ? semResposta() : reserva(m);
  }
  const bloqueio: Bloqueio | null = detalhe?.motivo ?? null;
  if (bloqueio && (!observar || TRAVAS_FIRMES.has(bloqueio))) return reserva(bloqueio);
  // t_d775be06: a visita anotada sai SÓ das palavras do cliente (o "registro.visita" do modelo não vale): "Boa noite!
  // ... para amanhã" não vira "amanhã à noite" e "finais de semana" não vira "sábado".
  // Vale o registro do modelo só se ele tem período e cada dia/período/horário dele foi dito pelo cliente ou está numa
  // das opções oferecidas ("a primeira" = "amanhã de manhã").
  const modeloOk = (v: string) => temPeriodo(v) && !visitaInventada(`${v} anotado`, perm.falasVisita ?? falasVisita);
  if (saida.acao === "passar" && saida.registro.visita && !modeloOk(saida.registro.visita)) {
    const v = visitaDasFalas(falasVisita);
    if (!v.periodo) {
      // t_82c89141 item 4: dia sem período não passa ao corretor; pergunta manhã ou tarde (ou dia e período).
      return {
        passo: ctx.passo === "fim" ? "visita" : ctx.passo,
        dados: { ...dadosIn, visita_dia_pendente: v.dia ?? undefined, convite_visita: true },
        resposta: v.dia ? PERGUNTA_PERIODO(v.dia) : PERGUNTA_DIA_PERIODO,
        resposta_falha: null,
        fim: null,
        resumo: null,
        redigida: true,
        bloqueio,
      };
    }
    const visita = v.dia ? `${v.dia} ${v.periodo}` : `${v.periodo}, dia a confirmar`;
    saida = { ...saida, mensagem: `${visita[0].toUpperCase()}${visita.slice(1)} anotado!`, registro: { ...saida.registro, visita } };
  }
  // "Não" a uma pergunta da Nicole não é motivo para passar ao corretor (item 5).
  if (saida.acao === "passar" && !saida.registro.visita && !saida.registro.nova_busca && NAO_CURTO.test(norm(texto)))
    saida = { ...saida, acao: "responder" };
  // t_0c590c55 item 4: assunto que \"o corretor confirma\" (permuta, financiamento, FGTS, disponibilidade, andar)
  // vira pendência e o atendimento SEGUE; passar só com visita combinada, pedido de pessoa ou busca nova.
  if (saida.acao === "passar" && !saida.registro.visita && !saida.registro.nova_busca && TEMA_CONFIRMA.test(norm(texto))) {
    saida = { ...saida, acao: "responder", registro: { ...saida.registro, pendente: saida.registro.pendente ?? curtoTxt(texto) } };
  }
  // Observar: limite do banco (2000) e oferta com código fora dos candidatos não vira "oferecido".
  if (observar) saida = { ...saida, mensagem: saida.mensagem.slice(0, 1500) };
  const ofertaValida = saida.acao === "oferecer" && !!saida.codigo && perm.codigos.has(saida.codigo);

  // Aprovada: monta o estado a partir do que a conversa já tinha + o que o cliente disse (registro).
  const dados: DadosQualificacao = {
    ...dadosIn,
    // Busca por característica: o modelo pode ter mostrado outro candidato que não o do plano B.
    ...(busca ? { parecido_atual: base.dados.parecido_atual, parecidos: base.dados.parecidos, busca2: base.dados.busca2 ?? dadosIn.busca2 } : {}),
    repeticoes: { ...(dadosIn.repeticoes ?? {}) },
    perguntas: [...(dadosIn.perguntas ?? [])],
  };
  dados.ofereceu_corretor = undefined;
  dados.interesse = true;
  const r = saida.registro;
  if (r.finalidade && !dados.finalidade) dados.finalidade = r.finalidade;
  if (r.faixa) dados.faixa = r.faixa;
  if (r.pagamento?.length) dados.pagamento = r.pagamento;
  // t_82c89141 item 3: o que ficou sem dado vai como pendência no resumo do corretor.
  if (r.pendente) dados.pendentes = [...new Set([...(dados.pendentes ?? []), r.pendente])].slice(0, 12);
  if (r.nova_busca)
    dados.outras_buscas = [
      r.nova_busca,
      ...(dados.outras_buscas ?? []).filter((b) => b !== r.nova_busca),
    ].slice(0, 3);
  if (
    r.interesse &&
    (perm.codigos.has(r.interesse) || r.interesse === dadosIn.parecido_atual?.codigo)
  )
    dados.parecido_interesse = r.interesse;
  if (
    /\?/.test(saida.mensagem) &&
    /(a vista|financ)/.test(norm(saida.mensagem)) &&
    !dados.perguntas!.includes("pagamento")
  )
    dados.perguntas!.push("pagamento");
  // Já falou em visita: "sábado pode ser?" no turno seguinte é pedido de dia (t_2aecef49).
  if (/visita/.test(norm(saida.mensagem))) dados.convite_visita = true;
  // t_228659f0: todo imóvel cujo link saiu nesta mensagem fica guardado com os dados do XML (item 1), e o nome
  // de condomínio citado fica para as perguntas seguintes (\"qual valor do cannes?\", item 2).
  for (const c of perm.codigos.values())
    if (c.url && saida.mensagem.includes(c.url)) dados.mostrados = guardarMostrado(dados, c);
  if (nome) dados.nome_busca = nome;
  if (ofertaValida) {
    const c = perm.codigos.get(saida.codigo!)!;
    if (busca?.perfil === "segunda" && dados.busca2) {
      // t_37cf21e3 item 3: oferta da 2ª busca (ex.: o apartamento do filho) fica na 2ª busca; antes virava o
      // "parecido atual" do cliente e as fotos e as "outras opções" da casa dele passavam a vir do apartamento.
      dados.busca2 = { ...dados.busca2, atual: c, ofertados: [...new Set([...(dados.busca2.ofertados ?? []), c.codigo])].slice(0, 3) };
    } else {
      // t_0c590c55: +1 para a opção extra depois da correção do tipo (\"disse q quero casa\") não se perder.
      dados.parecidos = [...ja.filter((x) => x !== c.codigo), c.codigo].slice(0, MAX_PARECIDOS + 1);
      dados.parecido_atual = c;
      // Fica depois do "quero sim" (o roteiro limpa parecido_atual): fotos e endereço seguem desse imóvel.
      dados.ultimo_parecido = c;
    }
  }
  // shortcut: o passo do roteiro fica como estava (o modelo conduz); se o modelo falhar no próximo turno, o
  // roteiro fixo continua de onde a conversa estava.
  const passo = ctx.passo === "fim" ? "visita" : ctx.passo;
  if (saida.acao === "passar") {
    const visitaEscolhida = !!r.visita;
    if (visitaEscolhida) {
      dados.visita = r.visita;
      dados.visita_ate = prazoConfirmacao(op.agora ?? new Date());
    }
    const resumo = [
      resumoQualificacao(dados, ctx),
      dados.outras_buscas?.length
        ? `OUTRA BUSCA do cliente: ${dados.outras_buscas.join(" | ")}.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    // t_d775be06 (Thiago 995c6dc0): "O corretor confirma o horário com você. Já pedi para o nosso time..." = 2 frases
    // sobre o corretor. A frase de passagem já diz quem continua: a do modelo sobre o corretor sai.
    const msgPassar = semFraseCorretor(saida.mensagem);
    return {
      passo: "fim",
      dados,
      resposta: `${msgPassar} ${visitaEscolhida ? VISITA_OK : PASSAR_OK}`.trim(),
      resposta_falha: `${msgPassar} ${visitaEscolhida ? VISITA_FALHA : PASSAR_FALHA}`.trim(),
      fim: visitaEscolhida ? "visita" : "qualificado",
      resumo: resumo.slice(0, 1000),
      redigida: true,
      bloqueio,
    };
  }
  return {
    passo,
    dados,
    resposta: saida.mensagem,
    resposta_falha: null,
    fim: null,
    resumo: null,
    redigida: true,
    bloqueio,
  };
}

/** "3 suítes 2 vagas" a partir do filtro guardado (o cliente já pediu antes; o número dele não é invenção). */
function textoFiltro(f: NonNullable<DadosQualificacao["filtro_pedido"]>): string {
  return [
    f.suites !== undefined ? `${f.suites} suites` : "",
    f.quartos !== undefined ? `${f.quartos} quartos` : "",
    f.vagas !== undefined ? `${f.vagas} vagas` : "",
  ].join(" ");
}

// --- Leitura no banco (servidor, service_role) -----------------------------------------------------------

type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Chave da imobiliária (lead_config.ia_redige). Coluna ausente (migration não aplicada) ou erro = desligado. */
export async function redacaoLigadaDb(db: Db, orgId: string): Promise<boolean> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_redige")
    .eq("organization_id", orgId)
    .maybeSingle();
  return !error && (data as { ia_redige?: boolean } | null)?.ia_redige === true;
}

/** Modo do validador (lead_config.ia_validador_modo). Coluna ausente, erro ou valor estranho = "bloquear". */
export async function modoValidadorDb(db: Db, orgId: string): Promise<ModoValidador> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_validador_modo")
    .eq("organization_id", orgId)
    .maybeSingle();
  return !error && (data as { ia_validador_modo?: string } | null)?.ia_validador_modo === "observar"
    ? "observar"
    : "bloquear";
}

/** Últimas falas da conversa, da mais antiga para a mais nova (o texto é mascarado em montarMensagens). */
/** t_37cf21e3: falas do cliente que chegaram juntas, antes da atual e depois da última resposta da Nicole. */
export function falasSemResposta(h: FalaHistorico[], atual: string): string[] {
  const fim = [...h];
  if (fim.length && fim[fim.length - 1].autor === "cliente" && fim[fim.length - 1].texto.trim() === atual.trim()) fim.pop();
  const out: string[] = [];
  for (let i = fim.length - 1; i >= 0 && fim[i].autor === "cliente" && out.length < 3; i--) out.unshift(fim[i].texto);
  return out;
}

export async function historicoDb(db: Db, conversaId: string): Promise<FalaHistorico[]> {
  const { data, error } = await db
    .from("lead_mensagens")
    .select("autor,texto")
    .eq("conversa_id", conversaId)
    .order("created_at", { ascending: false })
    .limit(HISTORICO_MAX + 2);
  if (error || !Array.isArray(data)) return [];
  return (data as FalaHistorico[]).reverse();
}

function semTexto(c: Chamada) {
  return {
    ok: c.ok,
    erro: c.erro,
    tokens_entrada: c.tokens_entrada,
    tokens_saida: c.tokens_saida,
    custo_usd: c.custo_usd,
    rota: c.rota ?? null,
  };
}
