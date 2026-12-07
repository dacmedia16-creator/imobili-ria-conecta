// Painel "Origens dos leads" (t_badc5082, PR1 da SPEC t_96df44f9). Só o administrador vê e mexe; o banco confere
// (lead_origens_painel / lead_origem_token / lead_portal_aviso_configurar / lead_portal_prontidao -> 42501 para os
// outros papéis). Nada aqui guarda token: a URL completa só existe na memória da tela, logo depois de gerar.
import { urlGrupoOlx } from "@/lib/leads";

export const ORIGENS_PAINEL = [
  "grupo_olx",
  "chavesnamao",
  "imovelweb",
  "cliqueimudei",
  "c2s",
] as const;
export type OrigemPainel = (typeof ORIGENS_PAINEL)[number];

/** Origens que o painel já liga neste PR. As outras ficam "Aguardando o portal" (sem botão de gerar). */
export const ORIGENS_ATIVAS: readonly OrigemPainel[] = [
  "grupo_olx",
  "chavesnamao",
  "cliqueimudei",
  "c2s",
];

/** E-mail do atendimento do Chaves na Mão: é ele quem ativa o envio de leads para a URL (não é a URL do XML). */
export const CHAVESNAMAO_EMAIL_ATENDIMENTO = "atendimento@chavesnamao.com.br";
/** E-mail da Leads4Sales (plataforma da Cliquei Mudei): ativa o webhook de leads para a URL (t_9da5244f). */
export const CLIQUEIMUDEI_EMAIL_ATIVACAO = "contato@leads4sales.com.br";
/** Portais (não inclui o C2S, que é um CRM intermediário). */
export const ORIGENS_PORTAL: readonly OrigemPainel[] = [
  "grupo_olx",
  "chavesnamao",
  "imovelweb",
  "cliqueimudei",
];

export type OrigemEstado = {
  origem: OrigemPainel;
  ligado: boolean;
  ligado_em: string | null;
  total: number;
  ultimo_em: string | null;
  ultimo_resultado: string | null;
  ultimo_erro: string | null;
  ultimo_erro_em: string | null;
};

export type PainelOrigens = {
  aviso_whats: boolean;
  juntar_horas: number;
  origens: OrigemEstado[];
};

export type Prontidao = { aptos: number; sem_celular: number };

export const ORIGEM_PAINEL_TITULO: Record<OrigemPainel, string> = {
  grupo_olx: "Grupo ZAP (ZAP Imóveis, Viva Real, OLX)",
  chavesnamao: "Chaves na Mão",
  imovelweb: "Imovelweb",
  cliqueimudei: "Cliquei Mudei",
  c2s: "C2S",
};

/** Passo a passo "onde colar" (mesmo texto de docs/leads-origens.md, seção de cada portal). */
export const ORIGEM_PASSO: Record<OrigemPainel, string> = {
  grupo_olx:
    "No Canal Pro: Integrações → “Receber leads no CRM”. Cole o link gerado e salve. Volte aqui: o contador sobe com o primeiro lead.",
  chavesnamao:
    "Gere o link e envie por e-mail a atendimento@chavesnamao.com.br pedindo a “ativação do recebimento de leads no CRM” com esta URL de leads (não é a URL do XML de anúncios). Quem ativa é o atendimento do portal: aguarde a confirmação deles. Volte aqui: o contador sobe com o primeiro lead.",
  imovelweb:
    "O Imovelweb só envia leads por link para integradores cadastrados e não publica o formato. Enquanto isso, continue recebendo pelo e-mail do portal.",
  cliqueimudei:
    "Gere o link e envie por e-mail a contato@leads4sales.com.br pedindo a ativação do webhook de leads para esta URL (peça 1 lead de teste no nome da atendente). Volte aqui: o contador sobe com o primeiro lead.",
  c2s: "No C2S, cole o link na configuração de webhook (evento on_create_lead). Só entram leads criados depois de gerar o link.",
};

/** Código do último erro (sem dado pessoal) em texto para o administrador. */
export const ERRO_ORIGEM_TEXTO: Record<string, string> = {
  modulo: "módulo de leads desligado",
  invalido: "envio sem o formato esperado",
  limite: "limite de 600 leads por hora",
  sem_contato: "lead sem telefone nem e-mail",
  sem_corretor: "corretor do C2S sem cadastro ativo no ADM",
};

export function erroOrigemTexto(codigo: string | null): string {
  if (!codigo) return "—";
  return ERRO_ORIGEM_TEXTO[codigo] ?? codigo;
}

export type EstadoCartao = "ligado" | "desligado" | "aguardando";

export function estadoCartao(o: Pick<OrigemEstado, "origem" | "ligado">): EstadoCartao {
  if (!ORIGENS_ATIVAS.includes(o.origem)) return "aguardando";
  return o.ligado ? "ligado" : "desligado";
}

export const ESTADO_CARTAO_TEXTO: Record<EstadoCartao, string> = {
  ligado: "Ligado",
  desligado: "Desligado",
  aguardando: "Aguardando o portal",
};

/** C2S e algum portal ligados ao mesmo tempo: o mesmo cliente pode chegar pelos dois. */
export function alertaDuplicado(origens: Pick<OrigemEstado, "origem" | "ligado">[]): boolean {
  const c2s = origens.some((o) => o.origem === "c2s" && o.ligado);
  return c2s && origens.some((o) => ORIGENS_PORTAL.includes(o.origem) && o.ligado);
}

export const ALERTA_DUPLICADO =
  "C2S e portal ligados ao mesmo tempo: pode chegar lead duplicado (o mesmo cliente pelo C2S e pelo portal).";

/** URL do webhook do C2S que o administrador cola no C2S. */
export function urlC2s(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/api/leads/c2s/${token}`;
}

/** URL de leads do Chaves na Mão que o administrador manda ao atendimento do portal. */
export function urlChavesNaMao(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/api/leads/chavesnamao/${token}`;
}

/** Assunto e corpo do e-mail ao atendimento do Chaves na Mão (sem dado pessoal; só a URL de leads). */
export function emailAtivacaoChaves(url: string): {
  assunto: string;
  corpo: string;
  mailto: string;
} {
  const assunto = "Ativação do recebimento de leads no CRM";
  const corpo =
    "Olá, equipe Chaves na Mão.\n\nPedimos a ativação do recebimento de leads no CRM (webhook de leads de imóveis) " +
    `para a nossa conta, com a URL abaixo:\n\n${url}\n\nEsta é a URL de LEADS (não é a URL do XML de anúncios).\n\nObrigado.`;
  const mailto =
    `mailto:${CHAVESNAMAO_EMAIL_ATENDIMENTO}?subject=${encodeURIComponent(assunto)}` +
    `&body=${encodeURIComponent(corpo)}`;
  return { assunto, corpo, mailto };
}

/** URL de leads da Cliquei Mudei que o administrador manda à Leads4Sales. */
export function urlCliqueiMudei(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/api/leads/cliqueimudei/${token}`;
}

/** Assunto e corpo do e-mail à Leads4Sales (sem dado pessoal; só a URL de leads). */
export function emailAtivacaoCliqueiMudei(url: string): {
  assunto: string;
  corpo: string;
  mailto: string;
} {
  const assunto = "Ativação do webhook de leads (Cliquei Mudei)";
  const corpo =
    "Olá, equipe Leads4Sales.\n\nPedimos a ativação do webhook de leads da Cliquei Mudei para a nossa conta, " +
    `com a URL abaixo (POST JSON, 1 lead por requisição):\n\n${url}\n\n` +
    "Por favor, enviem 1 lead de teste depois de ativar.\n\nObrigado.";
  const mailto =
    `mailto:${CLIQUEIMUDEI_EMAIL_ATIVACAO}?subject=${encodeURIComponent(assunto)}` +
    `&body=${encodeURIComponent(corpo)}`;
  return { assunto, corpo, mailto };
}

/** URL completa de uma origem ativa (só existe logo depois de gerar). */
export function urlDaOrigem(o: OrigemPainel, base: string, token: string): string {
  if (o === "grupo_olx") return urlGrupoOlx(base, token);
  if (o === "c2s") return urlC2s(base, token);
  if (o === "chavesnamao") return urlChavesNaMao(base, token);
  if (o === "cliqueimudei") return urlCliqueiMudei(base, token);
  throw new Error("Origem ainda indisponível");
}

/** Resposta do banco normalizada (origem desconhecida é ignorada; ordem fixa dos cartões). */
export function normalizarPainel(raw: unknown): PainelOrigens {
  const r = (raw ?? {}) as Partial<PainelOrigens> & { origens?: unknown };
  const lista = Array.isArray(r.origens) ? (r.origens as Partial<OrigemEstado>[]) : [];
  const por = new Map(lista.map((o) => [o.origem, o]));
  return {
    aviso_whats: r.aviso_whats === true,
    juntar_horas: typeof r.juntar_horas === "number" ? r.juntar_horas : 24,
    origens: ORIGENS_PAINEL.map((origem) => {
      const o = por.get(origem) ?? {};
      return {
        origem,
        ligado: o.ligado === true,
        ligado_em: o.ligado_em ?? null,
        total: typeof o.total === "number" ? o.total : 0,
        ultimo_em: o.ultimo_em ?? null,
        ultimo_resultado: o.ultimo_resultado ?? null,
        ultimo_erro: o.ultimo_erro ?? null,
        ultimo_erro_em: o.ultimo_erro_em ?? null,
      };
    }),
  };
}
