// t_45d0f5aa (Denis, 20/11/2026, tópico 6238): MODO EQUIPE da Nicole, por imobiliária (lead_config.ia_modo_equipe,
// nasce DESLIGADO). Feito para o Piloto C2S, em que a passagem vai para o MAX Principal (sino) e NÃO para um corretor:
//   - a Nicole não promete corretor, visita marcada nem prazo; diz que vai passar o pedido para a equipe;
//   - "marquei visita e ninguém apareceu": reconhece a reclamação, sem assumir compromisso, e anota para a equipe.
// Roda DEPOIS do roteiro e do modelo, ANTES de gravar (texto determinístico; não chama o modelo).
// Desligado (ou coluna ausente) = comportamento de antes, sem nenhuma mudança.
import { norm, resumoQualificacao, semConviteVisita, type RespostaIa } from "./leads-ia";

export const EQUIPE_PASSAR = "Vou passar seu pedido para a equipe.";
export const EQUIPE_VISITA =
  "Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.";
export const EQUIPE_VISITA_ANOTADA = "Vou passar seu pedido de visita para a equipe.";
export const EQUIPE_DUVIDA = "Anotei essa dúvida para a equipe.";
export const EQUIPE_RECLAMACAO =
  "Sinto muito pelo transtorno! Vou passar seu pedido para a equipe. Enquanto isso, quer que eu te mostre outras opções?";

/** "marquei visita e ninguém apareceu", "agendei a visita e não vieram", "ninguém me ligou para a visita". */
export function reclamouVisita(texto: string): boolean {
  const n = norm(texto);
  if (!/\bvisit/.test(n)) return false;
  return (
    /\b(ninguem|nenhum corretor|ningue)\b/.test(n) ||
    /\bnao (apareceu|apareceram|veio|vieram|compareceu|ligou|ligaram|retornou|retornaram|confirmou|confirmaram|marcou|marcaram|chamou|chamaram)\b/.test(n) ||
    /\b(me deixaram|me deu|deram) (o )?(bolo|cano)\b/.test(n)
  );
}

/** Frase que promete corretor, horário ou contato de alguém (inclui o {corretor} que o banco trocaria). */
const PROMESSA = /\{corretor\}|\bcorretor(a|es|as)?\b|\bconfirma(r|mos)? o horario\b|\b(visita (?:esta |ja )?(?:confirmad[ao]|agendad[ao]|marcad[ao])|(?:confirmamos|garantimos) a visita)\b|\b(?:te |lhe )?(?:ligo|ligamos|chamo|chamamos|retorno|retornamos|respondo|respondemos)\b|\b(?:ate amanha|ainda hoje|em ate \d+ (?:horas?|dias?))\b/;

/** Troca as frases de corretor/horário pelas da equipe (sem duplicar) e tira convite de visita. */
export function textoModoEquipe(msg: string): string {
  if (!msg.trim()) return msg;
  // t_d5d81a01 (devolução 1): o link do anúncio fecha o trecho (\"...anúncio: <link> O corretor confirma...\"),
  // para a troca da frase de corretor nunca levar o link junto.
  const partes = msg.trim().split(/(?<=[.!?])\s+|(?<=https?:\/\/\S+)\s+/);
  // Dia/período já anotado ("Sábado de manhã anotado!"): não pergunta de novo.
  const anotado = /\banotad[oa]\b/.test(norm(msg));
  const out: string[] = [];
  const add = (f: string) => {
    if (!out.includes(f)) out.push(f);
  };
  for (const p of partes) {
    const np = norm(p);
    if (!PROMESSA.test(np)) {
      out.push(p);
      continue;
    }
    // "Qual dia e período ficam melhores? O corretor confirma o horário" -> pedido de visita para a equipe.
    // "o corretor confirma a disponibilidade com você na visita ou no contato" é dúvida, não visita.
    if (/\b(horario|dia|periodo|agendar|agendamento)\b/.test(np)) add(anotado ? EQUIPE_VISITA_ANOTADA : EQUIPE_VISITA);
    else if (/\bconfirma\b/.test(np)) add(EQUIPE_DUVIDA);
    else add(EQUIPE_PASSAR);
  }
  // A pergunta "qual dia e período?" já está dentro de EQUIPE_VISITA.
  const semDia = out.includes(EQUIPE_VISITA)
    ? out.filter((p) => p === EQUIPE_VISITA || !/\b(qual|que) dia\b|\bperiodo\b|manha ou (a )?tarde/.test(norm(p)))
    : out;
  // A equipe não tem agenda garantida: sem convite para "agendar/marcar visita".
  const txt = semConviteVisita(semDia.join(" "));
  return txt.replace(/\s+/g, " ").trim() || EQUIPE_PASSAR;
}

// t_58a9a47d (Denis 01/12): na reativação, a Victoria repetiu "Entendi! Anotei essa dúvida para a equipe. Quer ver
// mais alguma?" a cada mensagem. As frases da equipe são fixas (o modelo escreve "o corretor confirma..." e o modo
// equipe troca), então o filtro de repetição, que olha o texto do modelo, não via a repetição.
// Regra: a frase da equipe sai no máximo 1 vez por conversa. Na reativação (dados.aquecer), já na 1ª dúvida sem
// resposta a Victoria diz UMA vez que passa para o responsável e a conversa vai para ele (fim "qualificado": o banco
// grava a passagem e avisa o responsável no sino). Sem pergunta no fim e sem prometer prazo nem resposta.
const FRASES_EQUIPE = [EQUIPE_DUVIDA, EQUIPE_PASSAR];
export const EQUIPE_PASSAR_DUVIDAS = "Vou passar suas dúvidas para {corretor}.";
/** Piloto C2S (sem responsável nomeado): diferente de EQUIPE_PASSAR, para não repetir a mesma frase. */
export const EQUIPE_PASSAR_DUVIDAS_PILOTO = "Deixei suas dúvidas com a equipe.";

/** Já falou a frase da equipe nesta conversa? (shortcut: olha só as falas da IA no histórico lido, até 12 mensagens.) */
const jaFalouEquipe = (ultimasIa: string[]) => ultimasIa.some((u) => FRASES_EQUIPE.some((f) => u.includes(f)));

function passarDuvidas(r: RespostaIa, texto: string, reativacao: boolean): RespostaIa {
  // Fica só o que a Victoria disse ao cliente (ex.: "Entendi!"): sai a frase da equipe e a pergunta do fim.
  const abertura = r.resposta
    .trim()
    .split(/(?<=[.!?])\s+|(?<=https?:\/\/\S+)\s+/)
    .filter((p) => !FRASES_EQUIPE.includes(p) && !p.trim().endsWith("?"))
    .join(" ");
  const i = abertura ? `${abertura} ` : "";
  const dados = { ...r.dados, convite_aberto: undefined };
  // "Vou passar seu pedido" (ex.: fotos) continua pedido; "Anotei essa dúvida" vira "suas dúvidas".
  const pedido = !r.resposta.includes(EQUIPE_DUVIDA);
  const frase = (reativacao ? EQUIPE_PASSAR_DUVIDAS : EQUIPE_PASSAR_DUVIDAS_PILOTO).replace(
    "suas dúvidas", pedido ? "seu pedido" : "suas dúvidas");
  return {
    ...r,
    passo: "fim",
    dados,
    resposta: `${i}${frase}`,
    resposta_falha: `${i}Anotei ${pedido ? "seu pedido" : "suas dúvidas"} aqui.`,
    fim: "qualificado",
    resumo: `Cliente com dúvida que a IA não tinha como responder ("${texto.replace(/\s+/g, " ").trim().slice(0, 160)}"). ${resumoQualificacao(dados)}`.slice(0, 1000),
  };
}

/** Aplica o modo equipe na resposta já decidida (roteiro ou modelo). */
export function aplicarModoEquipe(r: RespostaIa, texto: string, op: { ultimasIa?: string[] } = {}): RespostaIa {
  const final = aplicarModoEquipeBase(r, texto);
  if (final.fim) return final;
  if (!FRASES_EQUIPE.some((f) => final.resposta.includes(f))) return final;
  const reativacao = r.dados.aquecer === true;
  if (!reativacao && !jaFalouEquipe(op.ultimasIa ?? [])) return final;
  return passarDuvidas(final, texto, reativacao);
}

function aplicarModoEquipeBase(r: RespostaIa, texto: string): RespostaIa {
  if (reclamouVisita(texto)) {
    const pend = "reclamou: visita marcada antes não aconteceu";
    const dados = {
      ...r.dados,
      pendentes: [...new Set([...(r.dados.pendentes ?? []), pend])].slice(0, 12),
      convite_aberto: "opcoes" as const,
    };
    return { ...r, passo: "fim", dados, resposta: EQUIPE_RECLAMACAO,
      resposta_falha: "Sinto muito pelo transtorno! Anotei sua reclamação aqui.",
      fim: "sensivel", resumo: "Cliente relatou que uma visita marcada antes não aconteceu; equipe deve conferir, sem compromisso de prazo." };
  }
  if (r.fim === "visita") {
    const abertura = r.dados.visita ? `Anotei sua preferência: ${r.dados.visita}. ` : "";
    return { ...r, resposta: `${abertura}${EQUIPE_VISITA_ANOTADA}`,
      resposta_falha: `${abertura}Anotei sua preferência de visita aqui.` };
  }
  return {
    ...r,
    resposta: textoModoEquipe(r.resposta),
    resposta_falha: r.resposta_falha ? textoModoEquipe(r.resposta_falha) : r.resposta_falha,
  };
}
