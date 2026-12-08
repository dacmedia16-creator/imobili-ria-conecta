/**
 * Correções da auditoria t_874f3f48 no fluxo da captação exclusiva (aprovado por Denis em 08/10/2026):
 * regras da tela (iguais às do banco), faixa da devolução e avisos (sino + WhatsApp).
 * Nada aqui fala com o banco ou com o ZionTalk diretamente: quem chama injeta o que precisa,
 * para os testes rodarem sem envio real.
 */
import type { CaptureDocument, CaptureEvent } from "./exclusive-captures";

// PR3b (t_07a05e76): aprovarBloqueio e podeDevolverAprovada saíram. Não há mais botão "Aprovar"; desfazer uma
// aprovada é só do admin (podeDesfazerAprovada em captacao-sem-aprovacao.ts).

/** Aviso do Clicksign ao devolver uma captação que já estava em assinatura (BAIXO-2). */
export const AVISO_CLICKSIGN = "Se o contrato já foi enviado ao Clicksign, cancele o envelope lá.";

export type Devolucao = { motivo: string; quem: string; quando: string };

/** Última devolução registrada (para a faixa no topo da captação devolvida). Nome, nunca UUID. */
export function ultimaDevolucao(
  history: Pick<CaptureEvent, "action" | "detail" | "created_at" | "actor_nome">[],
): Devolucao | null {
  const ultima = [...history]
    .filter((h) => h.action === "devolver")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!ultima) return null;
  return {
    motivo: ultima.detail?.trim() || "Motivo não informado",
    quem: ultima.actor_nome?.trim() || "Gestor",
    quando: new Date(ultima.created_at).toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo",
    }),
  };
}

/** Quem agiu, no histórico: "você", o nome ou um rótulo neutro (nunca o UUID). */
export function autorDoHistorico(
  h: Pick<CaptureEvent, "actor_id" | "actor_nome">,
  meuId: string | undefined,
): string {
  if (meuId && h.actor_id === meuId) return "você";
  return h.actor_nome?.trim() || "usuário";
}

/**
 * Histórico 'proprietario_removido' (t_da66fd07): o banco grava "proprietario:2 de 3".
 * Mostra "proprietário 2 (de 3) removido"; tolera detail vazio ou fora do formato.
 */
export function textoProprietarioRemovido(detail: string | null | undefined): string {
  const m = /^proprietario:(\d+) de (\d+)$/.exec(detail?.trim() ?? "");
  return m ? `proprietário ${m[1]} (de ${m[2]}) removido` : "proprietário removido";
}

// ------------------------------------------------------------------------------------------------
// Avisos (sino + WhatsApp)
// ------------------------------------------------------------------------------------------------

/**
 * PR3b: o evento 'aprovada' (aprovação manual do gestor) saiu. Entrou 'aprovada_manual': o cadastro manual com o
 * contrato assinado vira aprovada no próprio "Enviar" e o líder, os co-líderes e o admin são avisados para conferir.
 */
/**
 * cancelada_corrigir (t_56fe674e): o corretor captador cancelou o envio da Clicksign para corrigir; o gestor/TL
 * da equipe (quem envia de novo) é avisado pela mesma fila do "Devolver". Gestor que cancela não avisa ninguém.
 */
export type EventoCaptacao = "enviada" | "devolvida" | "aprovada_manual" | "cancelada_corrigir";

/** Ação da tela → aviso. 'assinatura' não avisa ninguém; 'enviar' do cadastro manual = aprovada_manual. */
export function eventoDaAcao(acao: string, manual = false): EventoCaptacao | null {
  if (acao === "enviar") return manual ? "aprovada_manual" : "enviada";
  if (acao === "devolver") return "devolvida";
  if (acao === "cancelar_corrigir") return "cancelada_corrigir";
  return null;
}

/** Histórico gravado pelo "Cancelar envio e corrigir" (clicksign_capture_canceled_corrigir). */
export const ACAO_CANCELADO_CORRIGIR = "clicksign_cancelado";
export const PREFIXO_CANCELADO_CORRIGIR = "Cancelado para correção: ";

/** Motivo escrito no "Cancelar envio e corrigir" (sem o prefixo nem a marca de teste). */
export function motivoDoCancelamento(detail: string | null | undefined): string | null {
  const d = (detail ?? "").trim();
  if (!d.startsWith(PREFIXO_CANCELADO_CORRIGIR)) return null;
  return (
    d
      .slice(PREFIXO_CANCELADO_CORRIGIR.length)
      .replace(/ \(TESTE\)$/, "")
      .trim() || null
  );
}

/**
 * Aviso ao gestor do "Cancelar envio e corrigir" (decisão 3): só quando o último histórico é um
 * cancelamento PARA CORREÇÃO (o "assinar no papel" também grava clicksign_cancelado) e quem cancelou é o
 * corretor captador. Gestor/TL/ADM que cancela não avisa ninguém (ele mesmo envia de novo).
 */
export function avisoCancelarCorrigirVale(
  detail: string | null | undefined,
  autorId: string,
  captorId: string | null,
): boolean {
  return motivoDoCancelamento(detail) !== null && !!captorId && autorId === captorId;
}

/**
 * Último cancelamento para correção, para a faixa da captação devolvida ("Cancelado por … em …: motivo").
 * Só vale se for o evento mais recente entre devolução e cancelamento (senão a faixa da devolução vale).
 */
export function ultimoCancelamentoCorrigir(
  history: Pick<CaptureEvent, "action" | "detail" | "created_at" | "actor_nome">[],
): Devolucao | null {
  const ultima = [...history]
    .filter(
      (h) =>
        h.action === "devolver" ||
        (h.action === ACAO_CANCELADO_CORRIGIR &&
          (h.detail ?? "").startsWith(PREFIXO_CANCELADO_CORRIGIR)),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!ultima || ultima.action !== ACAO_CANCELADO_CORRIGIR) return null;
  return {
    motivo:
      (ultima.detail ?? "").slice(PREFIXO_CANCELADO_CORRIGIR.length).trim() ||
      "Motivo não informado",
    quem: ultima.actor_nome?.trim() || "usuário",
    quando: new Date(ultima.created_at).toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo",
    }),
  };
}

/**
 * Dispara o aviso depois que a transição JÁ foi gravada. Nunca lança: falha do aviso não desfaz nem
 * trava a ação (a transição vale e o erro fica registrado no servidor).
 */
export async function avisarTransicao(
  acao: string,
  captureId: string,
  notify: (input: { data: { captureId: string; evento: EventoCaptacao } }) => Promise<unknown>,
  manual = false,
): Promise<boolean> {
  const evento = eventoDaAcao(acao, manual);
  if (!evento) return false;
  try {
    await notify({ data: { captureId, evento } });
    return true;
  } catch {
    return false;
  }
}

/** Código curto da captação (o mesmo padrão das vendas: 8 primeiros caracteres). */
export function codigoCaptacao(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

export type TextoAviso = { titulo: string; mensagem: string; whatsapp: string };

/**
 * Texto dos avisos. Curto, em português, com link. Sem dados do proprietário e sem valores de
 * comissão: só o código, o corretor (para o gestor) e o motivo (escrito pelo gestor).
 */
export function textoAvisoCaptacao(p: {
  evento: EventoCaptacao;
  captureId: string;
  corretor: string | null;
  motivo: string | null;
  appUrl: string;
}): TextoAviso {
  const codigo = codigoCaptacao(p.captureId);
  const link = `${p.appUrl}/exclusividades/${p.captureId}`;
  const motivo = (p.motivo ?? "").trim().slice(0, 300);
  if (p.evento === "devolvida")
    return {
      titulo: `Captação #${codigo} devolvida para ajuste`,
      mensagem: motivo ? `Motivo: ${motivo}` : "Abra a captação para ver o motivo.",
      whatsapp: `*Captação devolvida para ajuste*\n\nCaptação: #${codigo}\nMotivo: ${motivo || "abra a captação para ver"}\n\nAcesse: ${link}`,
    };
  const corretor = p.corretor?.trim() || "corretor";
  if (p.evento === "cancelada_corrigir")
    return {
      titulo: `Captação #${codigo}: envio cancelado para correção`,
      mensagem: `${corretor} cancelou o envio da Clicksign para corrigir dados.${motivo ? ` Motivo: ${motivo}` : ""} Quando ele reenviar, gere o PDF e envie de novo.`,
      whatsapp: `*Envio cancelado para correção*\n\nCaptação: #${codigo}\nCorretor: ${corretor}\nMotivo: ${motivo || "abra a captação para ver"}\nQuando a captação voltar corrigida, gere o PDF e envie de novo pela Clicksign.\n\nAcesse: ${link}`,
    };
  if (p.evento === "aprovada_manual")
    return {
      titulo: `Cadastro manual aprovado: confira (#${codigo})`,
      mensagem: `Contrato em papel anexado por ${corretor}. A captação já conta; confira os dados.`,
      whatsapp: `*Cadastro manual aprovado: confira*\n\nCaptação: #${codigo}\nCorretor: ${corretor}\nA captação já conta como aprovada. Confira o contrato e a data de assinatura.\n\nAcesse: ${link}`,
    };
  return {
    titulo: `Nova captação #${codigo} para conferir`,
    mensagem: `Enviada por ${corretor}. Confira e gere o contrato.`,
    whatsapp: `*Nova captação para conferir*\n\nCaptação: #${codigo}\nCorretor: ${corretor}\nConfira e gere o contrato.\n\nAcesse: ${link}`,
  };
}

export type DestinoAviso = {
  id: string;
  telefone: string | null;
  ativo: boolean | null;
  /** Preferência notificar_whatsapp do papel (padrão de vendas): false = só sino. */
  querWhatsapp: boolean;
};

export type ResultadoAviso = {
  notificados: number;
  enviados: number;
  falhas: number;
  ignorados: number;
  erros: { status: number | null; corpo: string }[];
};

/**
 * Núcleo do aviso: grava o sino de todos os destinatários e manda WhatsApp (ZionTalk) a quem tem
 * telefone, está ativo e não desligou o WhatsApp. Mesmo padrão de sale-notifications: timeout de
 * 10 s por envio, erro sem dados pessoais e registro do resultado. Nunca lança.
 */
export async function enviarAvisosCaptacao(p: {
  texto: TextoAviso;
  destinos: DestinoAviso[];
  gravarSino: (rows: { user_id: string; titulo: string; mensagem: string }[]) => Promise<void>;
  registrar: (r: ResultadoAviso) => Promise<void>;
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
  url: string;
  timeoutMs: number;
  normalizePhone: (raw: string | null | undefined) => string | null;
  paraWhatsapp: (t: string) => string;
  semDadosPessoais: (t: string) => string;
}): Promise<ResultadoAviso> {
  const r: ResultadoAviso = { notificados: 0, enviados: 0, falhas: 0, ignorados: 0, erros: [] };
  if (!p.destinos.length) return r;
  try {
    await p.gravarSino(
      p.destinos.map((d) => ({
        user_id: d.id,
        titulo: p.texto.titulo,
        mensagem: p.texto.mensagem,
      })),
    );
    r.notificados = p.destinos.length;
  } catch (e) {
    r.erros.push({ status: null, corpo: `sino: ${p.semDadosPessoais(String(e))}` });
  }
  const erro = (status: number | null, corpo: string) => {
    r.falhas++;
    if (r.erros.length < 10) r.erros.push({ status, corpo });
  };
  for (const d of p.destinos) {
    const phone = d.ativo === false || !d.querWhatsapp ? null : p.normalizePhone(d.telefone);
    // Sem telefone, inativo ou WhatsApp desligado: fica só o sino, sem erro.
    if (!phone || !p.apiKey) {
      r.ignorados++;
      continue;
    }
    try {
      // Chamar solto (sem `p.`): no Cloudflare Workers, fetch chamado como método de outro objeto
      // dá "Illegal invocation".
      const fetchFn = p.fetchImpl;
      const res = await fetchFn(p.url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${p.apiKey}:`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          msg: p.paraWhatsapp(p.texto.whatsapp),
          mobile_phone: phone,
        }).toString(),
        signal: AbortSignal.timeout(p.timeoutMs),
      });
      if (res.status === 201) r.enviados++;
      else erro(res.status, p.semDadosPessoais(await res.text().catch(() => "")));
    } catch (e) {
      const timeout = e instanceof Error && e.name === "TimeoutError";
      erro(
        null,
        timeout
          ? `timeout ${p.timeoutMs / 1000}s`
          : p.semDadosPessoais(e instanceof Error ? e.message : String(e)),
      );
    }
  }
  try {
    await p.registrar(r);
  } catch {
    // registro é melhor esforço: nunca derruba a ação
  }
  return r;
}
