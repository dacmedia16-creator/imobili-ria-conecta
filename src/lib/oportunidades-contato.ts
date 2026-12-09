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
  /** Cadastro do outro lado (null = autor do grupo sem cadastro ligado). */
  outroId: string | null;
  outroNome: string;
};

const ehMeu = (id: string | null | undefined, userId: string) => Boolean(userId) && id === userId;

/**
 * Pares de que `userId` é PARTE, com as mesmas regras do mural (encaixesVisiveis): sem vencidos,
 * sem "não encaixa", sem mesmo autor. Staff só entra se for autor/captador do par.
 * O botão fica na linha que mostra o OUTRO lado; na captação, a linha é a própria captação
 * (é a única linha do par no mural — o cartão é sempre a procura).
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
    const cartao = porId.get(cartaoId);
    if (!cartao || !ehMeu(cartao.author_profile_id, userId)) continue;
    for (const { post: outro, nivel } of pares) {
      const [procura, oferta] = cartao.kind === "procura" ? [cartao, outro] : [outro, cartao];
      out.push({
        cartao: cartaoId,
        linha: outro.id,
        nivel,
        euSou: cartao.kind === "procura" ? "procura" : "oferta",
        procura,
        oferta,
        outroId: outro.author_profile_id ?? null,
        outroNome: outro.corretor,
      });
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

const min = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase("pt-BR");

/**
 * Mensagem pronta aprovada por Denis (D8). Só tipo, bairro, faixa e valor que o selo já mostra:
 * NUNCA o texto da procura, nome de cliente, endereço ou proprietário (o tipo DadosMensagem nem
 * recebe esses campos).
 * - sem_valor: a faixa vira "(sem faixa de valor)"; quem ofereceu pergunta "Qual a faixa do seu
 *   cliente?" (só faz sentido para quem fala COM o autor da procura).
 * - vizinho (F3b): acrescenta "É no bairro vizinho, {bairro}.".
 * - oferta sem valor: o trecho "({valor})" some. Procura sem bairro: o trecho "em {bairro}" some.
 */
export function mensagemContato(d: DadosMensagem): string {
  const tipo = min(d.procura.tipo ?? d.oferta.tipo);
  const finalidade = min(d.procura.finalidade);
  const emPedido = d.procura.bairro ? ` em ${d.procura.bairro}` : "";
  const faixa =
    d.nivel === "sem_valor"
      ? "(sem faixa de valor)"
      : faixaTexto({ kind: "procura", valor: null, ...d.procura });
  const emOferta = d.oferta.bairro ? ` em ${d.oferta.bairro}` : "";
  const valor = d.oferta.valor ? ` (${brl(d.oferta.valor)})` : "";
  const vizinho =
    d.nivel === "vizinho" && d.oferta.bairro ? ` É no bairro vizinho, ${d.oferta.bairro}.` : "";
  if (d.euSou === "procura")
    return (
      `Oi, ${d.nome}! Vi seu ${tipo}${emOferta}${valor} no mural de Oportunidades. ` +
      `Tenho um cliente procurando ${tipo} para ${finalidade}${emPedido} ${faixa}.${vizinho} ` +
      `Ainda está disponível? Posso te passar mais detalhes.`
    );
  const pergunta = d.nivel === "sem_valor" ? " Qual a faixa do seu cliente?" : "";
  return (
    `Oi, ${d.nome}! Vi seu pedido de ${tipo}${emPedido} ${faixa} no mural de Oportunidades. ` +
    `Tenho um ${tipo}${emOferta}${valor} que pode servir.${vizinho}${pergunta} ` +
    `Quer que eu te passe os detalhes?`
  );
}
