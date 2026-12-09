// F2 de Oportunidades (t_f58842a6, SPEC t_041fa6ab §3.6 e §16/D7, D8, D12): "Falar com o corretor".
// Lógica pura (sem imports de servidor): quem é PARTE de cada par e a mensagem pronta.
// O telefone NÃO passa por aqui: só a server function contatoDoEncaixe o lê, no clique.
import {
  brl,
  faixaTexto,
  paresCaptacao,
  paresGrupo,
  type CaptureCandidate,
  type EncaixesVisiveis,
  type Nivel,
  type OpportunityPost,
} from "@/lib/oportunidades";

/** "falar" = mostra o botão; "grupo" = o colega não tem cadastro ligado → "chame pelo grupo". */
export type ContatoPar = { status: "falar" | "grupo"; nome: string };

/** Por cartão (id do post) e por linha da lista aberta (id do outro post ou da captação). */
export type ContatosDoMural = Record<string, Record<string, ContatoPar>>;

/** Pacote do mural (servidor → tela). `contatos` só existe para pares de que a pessoa é parte. */
export type MuralComContatos = EncaixesVisiveis & { contatos?: ContatosDoMural };

/** Aviso único para quem não tem cadastro, perfil ativo ou telefone válido (D12). */
export const AVISO_SEM_TELEFONE = "Sem telefone cadastrado — chame pelo grupo";
export const ERRO_ABRIR_WHATSAPP = "Não foi possível abrir o WhatsApp. Tente de novo.";

/** O que a pessoa oferece do outro lado: post de oferta do grupo ou captação da equipe. */
type LadoOferta = {
  tipo: string | null;
  bairro: string | null;
  valor: number | null;
};

/** Um par em que QUEM ESTÁ OLHANDO é uma das pontas (nunca staff que não é parte — D7). */
export type ParDoViewer = {
  cartao: string;
  linha: string;
  nivel: Nivel;
  /** Qual ponta é a pessoa logada. */
  euSou: "procura" | "oferta";
  procura: OpportunityPost;
  oferta: LadoOferta;
  /** Cadastro do OUTRO lado (null = autor do grupo sem cadastro ligado). Nunca o do viewer. */
  outroId: string | null;
  outroNome: string;
};

const ehMeu = (id: string | null | undefined, userId: string) => Boolean(userId) && id === userId;

/**
 * Pares de que `userId` é PARTE, com as mesmas regras do mural (encaixesVisiveis): sem vencidos,
 * sem "não encaixa", sem mesmo autor. Staff só entra se for autor/captador do par.
 * Grupo: o mesmo par aparece nos DOIS cartões (na procura, linha = oferta; na oferta, linha =
 * procura) para as duas pontas; o botão vai nas duas projeções e fala SEMPRE com o colega (o
 * outro lado em relação a quem olha), nunca com a própria pessoa.
 * Captação: a única projeção no mural é a linha da captação no cartão da procura.
 */
export function paresDoViewer(
  posts: OpportunityPost[],
  captures: CaptureCandidate[],
  hidden: Set<string>,
  userId: string,
  now = new Date(),
): ParDoViewer[] {
  const out: ParDoViewer[] = [];
  if (!userId) return out;
  const porId = new Map(posts.map((p) => [p.id, p]));
  for (const [cartaoId, pares] of paresGrupo(posts, hidden, now)) {
    const procura = porId.get(cartaoId);
    // Cada par sai duas vezes de paresGrupo (uma por cartão): parte só do lado da procura.
    if (!procura || procura.kind !== "procura") continue;
    for (const { post: oferta, nivel } of pares) {
      const euProcura = ehMeu(procura.author_profile_id, userId);
      const euOferta = ehMeu(oferta.author_profile_id, userId);
      if (!euProcura && !euOferta) continue;
      const outro = euProcura ? oferta : procura;
      const base = {
        nivel,
        euSou: euProcura ? ("procura" as const) : ("oferta" as const),
        procura,
        oferta,
        outroId: outro.author_profile_id ?? null,
        outroNome: outro.corretor,
      };
      out.push({ ...base, cartao: procura.id, linha: oferta.id });
      out.push({ ...base, cartao: oferta.id, linha: procura.id });
    }
  }
  for (const { post, capture: c, nivel } of paresCaptacao(posts, captures, hidden, now)) {
    const oferta = { tipo: c.tipo, bairro: c.bairro ?? c.municipio, valor: c.valor };
    if (ehMeu(post.author_profile_id, userId))
      out.push({
        cartao: post.id,
        linha: c.id,
        nivel,
        euSou: "procura",
        procura: post,
        oferta,
        outroId: c.captor_id,
        outroNome: c.captor_nome,
      });
    else if (ehMeu(c.captor_id, userId))
      out.push({
        cartao: post.id,
        linha: c.id,
        nivel,
        euSou: "oferta",
        procura: post,
        oferta,
        outroId: post.author_profile_id ?? null,
        outroNome: post.corretor,
      });
  }
  return out;
}

export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] || nome.trim();

/** Só o estado do botão de cada par (vai no pacote do mural; nada de telefone nem id). */
export function contatosDoViewer(
  posts: OpportunityPost[],
  captures: CaptureCandidate[],
  hidden: Set<string>,
  userId: string,
  now = new Date(),
): ContatosDoMural {
  const out: ContatosDoMural = {};
  for (const p of paresDoViewer(posts, captures, hidden, userId, now))
    (out[p.cartao] ??= {})[p.linha] = {
      status: p.outroId ? "falar" : "grupo",
      nome: primeiroNome(p.outroNome),
    };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Privacidade da mensagem (D8, §3.6): só entra o que é comprovadamente tipo, finalidade, bairro,
// faixa e valor. O bairro do grupo é extraído de TEXTO LIVRE e o da captação vem de um campo
// livre do formulário: um campo `string` não prova que não traz nome, endereço ou telefone.
// Regra: cada trecho de localização passa por uma validação de forma; na dúvida, o trecho
// "em {bairro}" SOME da mensagem (a mensagem continua, só sem o bairro). Não usa catálogo de
// bairros (isso é a F3).
// ---------------------------------------------------------------------------------------------

const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Tipos e finalidades que o motor produz (classifyTipo/FINALIDADE). Outro valor = some. */
const TIPOS = new Set(["apartamento", "casa", "terreno", "comercial", "rural"]);
const FINALIDADES = new Set(["venda", "locação"]);

/** Começos que indicam nome de bairro/região (os mesmos rótulos que o motor reconhece). */
const PREFIXO_LOCAL =
  /^(jardim|jd\.?|vila|vl\.?|parque|pq\.?|residencial|chacara|recanto|portal|village|villa|horto|centro|campolim|eden|zona|alto|bairro)$/;
/** Cidades da região (o motor usa as mesmas como "só cidade"). */
const CIDADES = new Set(
  [
    "sorocaba",
    "votorantim",
    "itu",
    "salto",
    "aracoiaba da serra",
    "ipero",
    "porto feliz",
    "boituva",
    "piedade",
    "salto de pirapora",
    "mairinque",
    "aluminio",
    "sao roque",
    "itapetininga",
    "tatui",
    "santo andre",
    "sao paulo",
  ].map(semAcento),
);
/** Palavras de endereço, unidade, contato ou pessoa: se aparecer, o trecho todo some. */
const PROIBIDA =
  /^(rua|r|av|avenida|alameda|al|travessa|tv|estrada|rod|rodovia|praca|n|no|numero|num|apto|apt|ap|apartamento|bloco|bl|torre|casa|lote|quadra|qd|cep|km|condominio|cond|edificio|ed|cliente|clientes|sr|sra|srta|dona|dono|senhor|senhora|proprietario|proprietaria|tel|telefone|fone|whats|whatsapp|zap|cel|celular|contato|procuro|procura|busco|preciso)$/;

/** Separa "A / B", "A, B", "A e B", "A ou B" (como o motor faz com a procura). */
const pedacos = (s: string) =>
  s
    .split(/\/|,|\s+e\s+|\s+ou\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
const chave = (p: string) => semAcento(p).replace(/\s+/g, " ").trim();

function pedacoValido(p: string, doOutroLado: Set<string>): boolean {
  if (p.length < 3 || p.length > 40) return false;
  // Só letras, espaço, ponto, hífen e apóstrofo: sem dígitos (número de casa, telefone, CEP),
  // sem @, parênteses, dois-pontos etc.
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ.' -]*$/.test(p)) return false;
  const palavras = chave(p)
    .split(" ")
    .map((w) => w.replace(/\.$/, ""));
  if (palavras.length > 5) return false;
  if (palavras.some((w) => PROIBIDA.test(w))) return false;
  const k = chave(p);
  if (k === "qualquer regiao" || k === "qualquer bairro") return true;
  if (CIDADES.has(k)) return true;
  // Começa com rótulo de bairro/região ("Jardim Europa", "Zona Sul", "Centro")...
  if (PREFIXO_LOCAL.test(palavras[0])) return true;
  // ...ou é o MESMO texto que o outro lado do par traz (o encaixe só existe porque os dois lados
  // citam o bairro; um nome de pessoa não estaria igual nos dois).
  return doOutroLado.has(k);
}

/**
 * Localização que pode entrar na mensagem, ou null (o trecho some). Cada pedaço precisa passar;
 * basta um suspeito para omitir tudo. `outroLado` é a localização do outro lado do par.
 */
export function localizacaoSegura(
  bairro: string | null | undefined,
  outroLado: string | null | undefined,
): string | null {
  const s = (bairro ?? "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const ps = pedacos(s);
  if (!ps.length || ps.length > 3) return null;
  const doOutro = new Set(pedacos(outroLado ?? "").map(chave));
  return ps.every((p) => pedacoValido(p, doOutro)) ? s : null;
}

/** Primeiro nome só com letras (já aparece no selo); fora disso, sem nome ("Oi!"). */
export function nomeSeguro(nome: string | null | undefined): string | null {
  const n = primeiroNome(nome ?? "");
  return /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{1,24}$/.test(n) ? n : null;
}

/** Nível usado na mensagem; "vizinho" chega com a F3b (o texto já fica pronto e testado). */
export type NivelMensagem = Nivel | "vizinho";

export type DadosMensagem = {
  euSou: "procura" | "oferta";
  nivel: NivelMensagem;
  /** Primeiro nome do colega (já aparece no selo). */
  nome: string;
  procura: Pick<OpportunityPost, "tipo" | "finalidade" | "bairro" | "valor_min" | "valor_max">;
  oferta: LadoOferta;
};

const valorValido = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * Mensagem pronta aprovada por Denis (D8). Só tipo, bairro, faixa e valor que o selo já mostra:
 * NUNCA o texto da procura, nome de cliente, endereço ou proprietário. O tipo DadosMensagem nem
 * recebe o texto, e cada campo é conferido aqui na saída (tipo/finalidade da lista do motor,
 * bairro por localizacaoSegura, valores numéricos, nome só com letras).
 * - sem_valor: a faixa vira "(sem faixa de valor)"; quem ofereceu pergunta "Qual a faixa do seu
 *   cliente?" (só faz sentido para quem fala COM o autor da procura).
 * - vizinho (F3b): acrescenta "É no bairro vizinho, {bairro}." (some se o bairro não passar).
 * - oferta sem valor: o trecho "({valor})" some. Bairro ausente ou suspeito: "em {bairro}" some.
 */
export function mensagemContato(d: DadosMensagem): string {
  const tipoBruto = semAcento(d.procura.tipo ?? d.oferta.tipo ?? "");
  const tipo = TIPOS.has(tipoBruto) ? tipoBruto : "imóvel";
  const finBruta = (d.procura.finalidade ?? "").toLocaleLowerCase("pt-BR");
  const finalidade = FINALIDADES.has(finBruta) ? ` para ${finBruta}` : "";
  const bairroPedido = localizacaoSegura(d.procura.bairro, d.oferta.bairro);
  const bairroOferta = localizacaoSegura(d.oferta.bairro, d.procura.bairro);
  const emPedido = bairroPedido ? ` em ${bairroPedido}` : "";
  const faixa =
    d.nivel === "sem_valor"
      ? "(sem faixa de valor)"
      : faixaTexto({
          kind: "procura",
          valor: null,
          valor_min: valorValido(d.procura.valor_min) ? d.procura.valor_min : null,
          valor_max: valorValido(d.procura.valor_max) ? d.procura.valor_max : null,
        });
  const emOferta = bairroOferta ? ` em ${bairroOferta}` : "";
  const valor = valorValido(d.oferta.valor) ? ` (${brl(d.oferta.valor)})` : "";
  const vizinho =
    d.nivel === "vizinho" && bairroOferta ? ` É no bairro vizinho, ${bairroOferta}.` : "";
  const nome = nomeSeguro(d.nome);
  const oi = nome ? `Oi, ${nome}!` : "Oi!";
  if (d.euSou === "procura")
    return (
      `${oi} Vi seu ${tipo}${emOferta}${valor} no mural de Oportunidades. ` +
      `Tenho um cliente procurando ${tipo}${finalidade}${emPedido} ${faixa}.${vizinho} ` +
      `Ainda está disponível? Posso te passar mais detalhes.`
    );
  const pergunta = d.nivel === "sem_valor" ? " Qual a faixa do seu cliente?" : "";
  return (
    `${oi} Vi seu pedido de ${tipo}${emPedido} ${faixa} no mural de Oportunidades. ` +
    `Tenho um ${tipo}${emOferta}${valor} que pode servir.${vizinho}${pergunta} ` +
    `Quer que eu te passe os detalhes?`
  );
}
