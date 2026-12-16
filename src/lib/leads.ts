// Leads — piloto P1 (card t_2472761a; "sim" de Denis em 24/10/2026). Lógica pura, sem imports.
// O banco (migration 20261025120000_leads_piloto) é a proteção real: RLS por imobiliária + módulo
// "leads" + RPCs que validam papel e etapa. Aqui só ficam rótulos, ordem e filtros da tela.
// t_d0b4389b: só o TIPO Funil vem do CRM (import type: some no build, sem dependência em tempo de execução).
import type { Funil } from "@/lib/crm";

export const ETAPAS = [
  "novo",
  "em_atendimento",
  "visita_agendada",
  "proposta",
  "ganho",
  "perdido",
] as const;
export type Etapa = (typeof ETAPAS)[number];

// "avaliacao" e "acompanhamento" só existem no funil de captação do CRM (migrations 20261029100000 e
// 20270107120000, Método Denis t_ab39e04e); ficam fora de ETAPAS. "proposta" é comum aos funis: no
// painel Leads segue "Proposta" (no quadro de captação o rótulo é "2ª visita (dossiê)").
export type EtapaCaptacao = "avaliacao" | "acompanhamento";
export const ETAPA_LABEL: Record<Etapa | EtapaCaptacao, string> = {
  novo: "Novo",
  avaliacao: "1ª visita (conhecer o proprietário)",
  acompanhamento: "Acompanhamento pós-dossiê",
  em_atendimento: "Em atendimento",
  visita_agendada: "Visita agendada",
  proposta: "Proposta",
  ganho: "Ganho",
  perdido: "Perdido",
};

/** Tom do Pill (visual/base) por etapa: sempre cor + texto. */
export const ETAPA_TOM: Record<
  Etapa | EtapaCaptacao,
  "blue" | "amber" | "violet" | "slate" | "green" | "red"
> = {
  novo: "blue",
  avaliacao: "violet",
  acompanhamento: "amber",
  em_atendimento: "amber",
  visita_agendada: "violet",
  proposta: "slate",
  ganho: "green",
  perdido: "slate",
};

export const ORIGENS = [
  "manual",
  "formulario",
  "simulador",
  "whatsapp",
  "olx",
  "meta",
  "site",
  "outro",
] as const;
/** Todas as origens do banco. "grupo_olx" só entra pelo Canal Pro (webhook), nunca pelo cadastro manual. */
export const ORIGENS_TODAS = [
  ...ORIGENS,
  "grupo_olx",
  "c2s",
  "chavesnamao",
  "cliqueimudei",
] as const;
export type Origem = (typeof ORIGENS_TODAS)[number];
export const ORIGEM_LABEL: Record<Origem, string> = {
  manual: "Manual",
  formulario: "Formulário",
  simulador: "Simulador",
  whatsapp: "WhatsApp",
  olx: "OLX",
  meta: "Meta",
  site: "Site",
  outro: "Outro",
  grupo_olx: "Grupo ZAP (ZAP/Viva Real/OLX)",
  c2s: "C2S",
  chavesnamao: "Chaves na Mão",
  cliqueimudei: "Cliquei Mudei",
};

export type Lead = {
  id: string;
  nome: string;
  telefone: string | null;
  email: string | null;
  origem: Origem;
  mensagem: string | null;
  etapa: Etapa;
  etapa_em: string;
  responsavel_id: string | null;
  atribuido_em: string | null;
  capture_id: string | null;
  captador_id: string | null;
  motivo_perda_id: string | null;
  motivo_perda_obs: string | null;
  created_at: string;
  updated_at: string;
  // P3 (migration 20261025150000): aceite, interação e banco "Leads da imobiliária".
  aceito_em: string | null;
  ultima_interacao_em: string | null;
  no_banco_desde: string | null;
  simulado: boolean;
  // Contato (migration 20261025160000): false = o banco não liberou telefone/e-mail (aguardando aceite).
  contato_liberado: boolean;
  contatoIndisponivel?: boolean;
  // Grupo ZAP (migration 20261025170000). Só preenchidos em leads de origem "grupo_olx".
  anuncio_codigo?: string | null;
  anuncio_portal_id?: string | null;
  portal_tipo?: string | null;
  portal_temperatura?: "baixa" | "media" | "alta" | null;
  portal_transacao?: "venda" | "aluguel" | null;
  // C2S (migration 20270102120000, t_32f5458d): fica com o corretor até ser arquivado, sem prazo.
  sem_prazo?: boolean;
  // C2S acompanhar (t_0602913e): lead sem corretor porque o C2S o deixou no bolsão / com corretor sem cadastro no Hub.
  c2s_sem_dono?: "bolsao" | "sem_cadastro" | null;
  imovel_interesse?: string | null;
  // CRM (migration 20261029100000, t_188fb282). Opcionais: sem o CRM a tela de leads segue igual.
  funil?: "venda" | "captacao" | "locacao";
  proximo_contato_em?: string | null;
  proximo_contato_motivo?: string | null;
  sale_id?: string | null;
  capture_convertida_id?: string | null;
  convertido_em?: string | null;
  // Arquivar (migration 20270121120000, t_8be64394). Opcionais: sem a migration a tela segue igual.
  arquivado_em?: string | null;
  arquivado_por?: string | null;
  arquivado_motivo_id?: string | null;
  arquivado_obs?: string | null;
  // Distribuição (migration 20270224120000, t_737ad55e). Opcionais: sem a migration a tela segue igual.
  prazo_aceite_ate?: string | null;
  distribuir_apos?: string | null;
};

/** extraData.leadType do Grupo OLX (doc oficial) em português. */
export const PORTAL_TIPO_LABEL: Record<string, string> = {
  CONTACT_FORM: "Formulário",
  CONTACT_CHAT: "Chat",
  CLICK_WHATSAPP: "WhatsApp",
  PHONE_VIEW: "Viu o telefone",
  VISIT_REQUEST: "Pediu visita",
  CLICK_SCHEDULE: "Agendamento",
  MCMV: "Simulação Minha Casa Minha Vida",
};
export const TEMPERATURA_LABEL = { baixa: "Baixa", media: "Média", alta: "Alta" } as const;
export const TRANSACAO_LABEL = { venda: "Venda", aluguel: "Aluguel" } as const;

/** Resumo do anúncio do Grupo ZAP para o detalhe do lead ("" quando não é desse portal). */
export function resumoPortal(
  l: Pick<
    Lead,
    | "origem"
    | "anuncio_codigo"
    | "anuncio_portal_id"
    | "portal_tipo"
    | "portal_temperatura"
    | "portal_transacao"
  >,
): string {
  // t_11a77c19: o Chaves na Mão preenche os mesmos campos (ad.reference, ad.id, proposeTypeName, purpose).
  // t_9da5244f: a Cliquei Mudei preenche anuncio_codigo (clientListingId) e anuncio_portal_id (originListingId).
  if (l.origem !== "grupo_olx" && l.origem !== "chavesnamao" && l.origem !== "cliqueimudei")
    return "";
  const tipo = l.portal_tipo ? (PORTAL_TIPO_LABEL[l.portal_tipo] ?? l.portal_tipo) : "";
  return [
    l.anuncio_codigo
      ? `Anúncio ${l.anuncio_codigo}`
      : l.anuncio_portal_id
        ? `Anúncio no portal ${l.anuncio_portal_id}`
        : "",
    tipo,
    l.portal_transacao ? TRANSACAO_LABEL[l.portal_transacao] : "",
    l.portal_temperatura
      ? `temperatura ${TEMPERATURA_LABEL[l.portal_temperatura].toLowerCase()}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Token do Grupo ZAP: 32 bytes em base64url (43 caracteres). O banco guarda só o hash. */
export const GRUPO_OLX_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;
/** URL que o administrador cola no Canal Pro ("Receber leads no CRM"). */
export function urlGrupoOlx(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/api/leads/grupo-olx/${token}`;
}

/** URL que o administrador cola no painel da ZionTalk (webhook de mensagens recebidas do canal da IA). */
export function urlRetornoZionTalk(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/api/leads/ziontalk/${token}`;
}

export type LeadContato = { id: string; telefone: string | null; email: string | null };
export type LeadSemContato = Omit<Lead, "telefone" | "email" | "contato_liberado">;

/** Junta o contato liberado pelo banco (lead_contatos) aos leads; sem linha = contato oculto. */
export function juntarContatos(leads: LeadSemContato[], contatos: LeadContato[]): Lead[] {
  const m = new Map(contatos.map((c) => [c.id, c]));
  return leads.map((l) => {
    const c = m.get(l.id);
    return { ...l, telefone: c?.telefone ?? null, email: c?.email ?? null, contato_liberado: !!c };
  });
}

export type LeadEvento = {
  id: string;
  lead_id: string;
  tipo:
    | "criado"
    | "etapa"
    | "atribuido"
    | "nota"
    | "vinculo"
    | "aceite"
    | "devolvido_banco"
    | "redistribuido"
    | "ligacao"
    | "ia"
    // CRM (migration 20261029100000)
    | "proximo_contato"
    | "convertido"
    | "funil"
    // Arquivar (migration 20270121120000, t_8be64394). "para" = nome do motivo; "nota" = observação.
    | "arquivado"
    | "desarquivado"
    // "✅ Feito" (migration 20270308120000, t_32c9eb41). "para" = resultado; "nota" = observação.
    | "contato_feito";
  de: string | null;
  para: string | null;
  nota: string | null;
  autor_id: string | null;
  created_at: string;
};

export type MotivoPerda = { id: string; nome: string; ordem: number; ativo: boolean };
// avatar_url: foto do perfil, vinda de lead_opcoes desde a migration 20270109120000 (t_e2f9a8f3).
export type Pessoa = { id: string; nome: string; avatar_url?: string | null };
export type CapturaOpcao = {
  id: string;
  captador_id: string;
  captador: string | null;
  tipo: string | null;
  bairro: string | null;
};

/** Papéis que atendem lead ("Meus leads"). Mesma lista de lead_pode_ser_responsavel no banco. */
export const PAPEIS_ATENDIMENTO = ["corretor", "team_leader", "gestor", "admin", "super_admin"];
/** Papéis que acompanham o painel (TL vê só a equipe; a RLS decide). */
export const PAPEIS_PAINEL = ["team_leader", "gestor", "admin", "super_admin"];
export const podeAtenderLeads = (roles: readonly string[]) =>
  roles.some((r) => PAPEIS_ATENDIMENTO.includes(r));
export const podeVerPainelLeads = (roles: readonly string[]) =>
  roles.some((r) => PAPEIS_PAINEL.includes(r));

export const encerrado = (e: Etapa) => e === "ganho" || e === "perdido";

/** Etapas para onde o lead pode ir a partir da tela (o banco repete a regra). */
export function proximasEtapas(atual: Etapa, gestor: boolean): Etapa[] {
  if (encerrado(atual) && !gestor) return [];
  return ETAPAS.filter((e) => e !== atual);
}

export type FiltroLeads = { etapa: Etapa | ""; responsavel: string; busca: string };
export const FILTRO_VAZIO: FiltroLeads = { etapa: "", responsavel: "", busca: "" };
/** Valor especial do filtro de responsável: leads ainda sem dono. */
export const SEM_RESPONSAVEL = "__sem__";

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

export function filtrarLeads(leads: Lead[], f: FiltroLeads): Lead[] {
  const q = norm(f.busca);
  const qDig = f.busca.replace(/\D/g, "");
  return leads.filter((l) => {
    if (f.etapa && l.etapa !== f.etapa) return false;
    if (
      f.responsavel === SEM_RESPONSAVEL
        ? l.responsavel_id !== null
        : f.responsavel && l.responsavel_id !== f.responsavel
    )
      return false;
    if (!q) return true;
    if (norm(l.nome).includes(q) || norm(l.email ?? "").includes(q)) return true;
    return qDig.length >= 3 && (l.telefone ?? "").includes(qDig);
  });
}

export function contarPorEtapa(leads: Lead[]): Record<Etapa, number> {
  const c = Object.fromEntries(ETAPAS.map((e) => [e, 0])) as Record<Etapa, number>;
  for (const l of leads) c[l.etapa]++;
  return c;
}

/**
 * Lead ativo (D5, Denis 05/12/2026; t_2cffae73): etapa fora de ganho/perdido, fora do banco da imobiliária e não
 * arquivado. Regra ÚNICA da tela; o banco repete em leads_painel_contagem (migration 20270215120000).
 */
export function leadAtivo(
  l: Pick<Lead, "etapa" | "no_banco_desde"> & { arquivado_em?: string | null },
): boolean {
  return !encerrado(l.etapa) && !l.no_banco_desde && !l.arquivado_em;
}

/** Cartões do Painel de leads. total = abertos + ganhos + perdidos; os do banco ficam à parte (noBanco). */
export type ResumoPainel = {
  total: number;
  semResponsavel: number;
  abertos: number;
  ganhos: number;
  perdidos: number;
  noBanco: number;
  taxaGanho: number | null;
};

/**
 * RESERVA: resumo calculado sobre a lista (no máximo 500 leads). Só é usado quando a função do banco
 * leads_painel_contagem não existe (site publicado antes da migration) ou falha. Mesma regra de leadAtivo.
 */
export function resumoPainel(leads: Lead[]): ResumoPainel {
  const fora = leads.filter((l) => !l.arquivado_em);
  const noBanco = fora.filter((l) => !!l.no_banco_desde).length;
  const contam = fora.filter((l) => !l.no_banco_desde);
  const c = contarPorEtapa(contam);
  const encerrados = c.ganho + c.perdido;
  const abertos = contam.filter(leadAtivo);
  return {
    total: abertos.length + encerrados,
    semResponsavel: abertos.filter((l) => !l.responsavel_id).length,
    abertos: abertos.length,
    ganhos: c.ganho,
    perdidos: c.perdido,
    noBanco,
    taxaGanho: encerrados ? Math.round((c.ganho / encerrados) * 100) : null,
  };
}

/** Limite da lista do Painel/Meus leads (listarLeads, em páginas de 1000; t_e203fd2f subiu de 500). Os cartões contam no banco. */
export const LIMITE_LISTA_LEADS = 2000;

/** Resposta de leads_painel_contagem já em camelCase; por transação para o filtro Todos | Venda | Locação. */
export type ContagemPainel = {
  todos: ResumoPainel;
  venda: ResumoPainel;
  locacao: ResumoPainel;
  porEtapa: Partial<Record<Etapa, number>>;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

function lerResumoBanco(raw: unknown): ResumoPainel {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ganhos = num(r.ganhos);
  const perdidos = num(r.perdidos);
  const abertos = num(r.abertos);
  return {
    total: abertos + ganhos + perdidos,
    semResponsavel: num(r.sem_responsavel),
    abertos,
    ganhos,
    perdidos,
    noBanco: num(r.no_banco),
    taxaGanho: r.taxa_ganho === null || r.taxa_ganho === undefined ? null : num(r.taxa_ganho),
  };
}

/** Converte o JSON de leads_painel_contagem. Resposta sem os números básicos = null (usa a reserva). */
export function lerContagemPainel(data: unknown): ContagemPainel | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.abertos !== "number" || typeof d.ganhos !== "number") return null;
  const pt = (d.por_transacao ?? {}) as Record<string, unknown>;
  const pe = (d.por_etapa ?? {}) as Record<string, unknown>;
  const porEtapa: Partial<Record<Etapa, number>> = {};
  for (const e of ETAPAS) if (e in pe) porEtapa[e] = num(pe[e]);
  const todos = lerResumoBanco(d);
  return {
    todos,
    venda: pt.venda ? lerResumoBanco(pt.venda) : todos,
    locacao: pt.locacao ? lerResumoBanco(pt.locacao) : todos,
    porEtapa,
  };
}

/**
 * Qual resumo os cartões mostram: o do banco (sem limite) quando existe; senão a reserva sobre a lista.
 * `grupo` = filtro de transação do Painel ("todos" | "venda" | "locacao").
 */
export function resumoDosCartoes(
  contagem: ContagemPainel | null,
  lista: Lead[],
  grupo: "todos" | "venda" | "locacao",
): ResumoPainel & { fonte: "banco" | "lista" } {
  if (contagem) return { ...contagem[grupo], fonte: "banco" };
  return { ...resumoPainel(lista), fonte: "lista" };
}

/**
 * Aviso de limite da lista: só quando o banco conta mais leads do que a lista traz.
 * `n` = leads da lista no banco (ativos + encerrados + no banco), null = desconhecido (sem a função).
 */
export function avisoLimiteLista(n: number | null): string | null {
  if (n === null || n <= LIMITE_LISTA_LEADS) return null;
  return `Mostrando os ${LIMITE_LISTA_LEADS} mais recentes de ${n.toLocaleString("pt-BR")}.`;
}

/** Normaliza telefone como o banco (só dígitos e +). */
export function normalizarTelefone(t: string): string {
  return t.replace(/[^0-9+]/g, "");
}

export type NovoLeadForm = {
  nome: string;
  telefone: string;
  email: string;
  origem: Origem;
  mensagem: string;
  captureId: string;
  responsavelId: string;
  /** t_4ee24958 (D4): imóvel de interesse em texto livre (até 300). Vazio = null no banco. */
  imovelInteresse?: string;
  /** t_d0b4389b: funil em que o lead nasce. Ausente = "venda" (criarLead sempre envia `_funil`). */
  funil?: Funil;
};

/**
 * Quem vê o botão "Novo lead" do CRM (t_b9bc4578, Denis 07/12). Corretor e team leader cadastram para si (o banco força
 * o responsável); admin, gestor e super_admin como antes. Os demais papéis não cadastram.
 */
export function podeCadastrarLead<R extends string>(hasAny: (roles: R[]) => boolean): boolean {
  return hasAny(["admin", "super_admin", "gestor", "team_leader", "corretor"] as R[]);
}

/** t_bfdac791 (resposta 3 de Denis, opção A): contato repetido de um lead do próprio corretor/TL. */
export const MSG_LEAD_JA_SEU = "Você já tem esse lead";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Erro do `lead_criar` quando o contato já é de um lead do PRÓPRIO autor (PT409 'Voce ja tem esse lead'): o banco
 * manda o id desse lead no `hint` (só nesse caso; lead de outro dono cai na frase genérica, sem id). A tela fecha o
 * diálogo e abre o lead existente.
 */
export class LeadJaSeuErro extends Error {
  readonly leadId: string;
  constructor(leadId: string) {
    super(MSG_LEAD_JA_SEU);
    this.name = "LeadJaSeuErro";
    this.leadId = leadId;
  }
}

/** Id do lead do próprio autor no erro do PostgREST, ou null (outra frase, sem hint ou hint que não é uuid). */
export function leadJaSeuId(
  error: { message?: string | null; hint?: string | null } | null,
): string | null {
  if (!error || !(error.message ?? "").toLowerCase().includes("voce ja tem esse lead")) return null;
  const id = (error.hint ?? "").trim();
  return UUID_RE.test(id) ? id : null;
}

/** Validação da tela (o banco valida de novo). Devolve a mensagem de erro ou null. */
export function validarNovoLead(f: NovoLeadForm): string | null {
  if (!f.nome.trim()) return "Informe o nome do cliente.";
  if (f.nome.trim().length > 120) return "Nome longo demais.";
  const tel = normalizarTelefone(f.telefone);
  const email = f.email.trim();
  if (!tel && !email) return "Informe telefone ou e-mail.";
  if (tel && !/^\+?[0-9]{8,15}$/.test(tel)) return "Telefone inválido.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return "E-mail inválido.";
  if (f.mensagem.length > 4000) return "Mensagem longa demais.";
  return null;
}

/** Texto de uma linha da linha do tempo. `nome` resolve ids de pessoa. */
export function textoEvento(e: LeadEvento, nome: (id: string | null) => string): string {
  switch (e.tipo) {
    case "criado":
      return `Lead criado (origem: ${ORIGEM_LABEL[e.para as Origem] ?? e.para ?? "—"})`;
    case "etapa":
      return `Etapa: ${ETAPA_LABEL[e.de as Etapa] ?? e.de ?? "—"} → ${ETAPA_LABEL[e.para as Etapa] ?? e.para ?? "—"}`;
    case "proximo_contato":
      return `Próximo contato: ${e.para ? `${e.para.slice(8, 10)}/${e.para.slice(5, 7)}/${e.para.slice(0, 4)}` : "—"}`;
    case "contato_feito": {
      // Rótulos iguais a RESULTADO_CONTATO_LABEL (crm.ts), repetidos aqui porque crm.ts importa leads.ts.
      const r = (
        {
          falei: "Falei com o cliente",
          nao_atendeu: "Não atendeu",
          mensagem: "Mandei mensagem",
        } as Record<string, string>
      )[e.para ?? ""];
      const base = r ? `Contato feito: ${r}` : "Contato feito";
      return e.nota ? `${base} — ${e.nota}` : base;
    }
    case "convertido":
      return e.de === "captacao" ? "Convertido em captação exclusiva" : "Convertido em venda";
    case "funil":
      return `Funil: ${e.para === "captacao" ? "Captação" : e.para === "locacao" ? "Locação" : "Venda"}`;
    case "atribuido":
      return e.de
        ? `Responsável trocado: ${nome(e.de)} → ${nome(e.para)}`
        : `Responsável: ${nome(e.para)}`;
    case "nota":
      return "Anotação";
    case "ligacao":
      return "Ligação registrada";
    case "ia":
      return (
        {
          iniciada: "IA de atendimento iniciou a conversa",
          qualificado: "IA qualificou o lead e passou ao corretor",
          pediu_pessoa: "Cliente pediu uma pessoa: IA passou ao corretor",
          sensivel: "Assunto sensível: IA passou ao corretor e ao gestor",
          sem_interesse: "Cliente disse que não tem interesse",
          optout: "Cliente pediu para não receber mensagens (SAIR)",
          parada_manual: "IA parada manualmente",
          limite: "Conversa longa: IA passou ao corretor",
        }[e.para ?? ""] ?? "IA de atendimento"
      );
    case "aceite":
      return `Lead aceito por ${nome(e.para)}`;
    case "arquivado":
      return `Arquivado (motivo: ${e.para ?? "—"})`;
    case "desarquivado":
      return "Desarquivado: voltou para a lista";
    case "devolvido_banco":
      return "Devolvido ao banco “Leads da imobiliária”";
    case "redistribuido":
      return e.de === "banco"
        ? `Saiu do banco para ${nome(e.para)}`
        : `Passado de ${nome(e.de)} para ${nome(e.para)}`;
    default:
      return `Imóvel vinculado — captador: ${nome(e.para)}`;
  }
}

// --- P3: prazos (mesma regra da tarefa agendada leads_processar_prazos) -------------------------

export type LeadConfig = {
  prazo_aceite_min: number;
  prazo_primeira_interacao_dias: number;
  prazo_sem_interacao_dias: number;
  // t_737ad55e: + "captador" (dono da captação) e "captador_equipe" (captador + rodízio na equipe).
  distribuicao: "captador_depois_rodizio" | "rodizio" | "manual" | "captador" | "captador_equipe";
  form_publico_ativo: boolean;
  form_token: string | null;
  /** Quando o link do Grupo ZAP foi gerado (null = desligado). O token em si não é legível. */
  grupo_olx_token_em: string | null;
  /** t_0602913e: a imobiliária acompanha as mudanças que vêm do C2S (chave ligada pelo admin). */
  c2s_acompanhar?: boolean;
};

export const CONFIG_PADRAO: LeadConfig = {
  prazo_aceite_min: 1440,
  prazo_primeira_interacao_dias: 7,
  prazo_sem_interacao_dias: 30,
  distribuicao: "captador_depois_rodizio",
  form_publico_ativo: false,
  form_token: null,
  grupo_olx_token_em: null,
  c2s_acompanhar: false,
};

export const DISTRIBUICAO_LABEL: Record<LeadConfig["distribuicao"], string> = {
  captador: "Dono da captação",
  captador_equipe: "Captador + rodízio na equipe",
  rodizio: "Rodízio normal",
  manual: "Manual (gestor distribui)",
  captador_depois_rodizio: "Captador, depois rodízio geral (antigo)",
};

const MIN = 60_000;
const DIA = 24 * 60 * MIN;

/** "24 h", "30 min", "7 dias"... */
export function duracaoTxt(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} dias`;
}

export type PrazoLead =
  | { tipo: "encerrado" | "banco" | "sem_responsavel" | "sem_prazo" }
  // t_737ad55e: lead da noite esperando a fila abrir às 8h (distribuir_apos).
  | { tipo: "espera_8h"; entra: Date }
  | { tipo: "aceite" | "primeira_interacao" | "sem_interacao"; vence: Date; restante: number };

/** Qual prazo está correndo para o lead agora (para mostrar na tela). */
export function prazoDoLead(l: Lead, c: LeadConfig, agora = new Date()): PrazoLead {
  if (encerrado(l.etapa)) return { tipo: "encerrado" };
  if (l.no_banco_desde) return { tipo: "banco" };
  if (!l.responsavel_id && l.distribuir_apos && new Date(l.distribuir_apos) > agora)
    return { tipo: "espera_8h", entra: new Date(l.distribuir_apos) };
  if (!l.responsavel_id) return { tipo: "sem_responsavel" };
  // t_32f5458d: lead do C2S fica com o corretor até ser arquivado (sem aceite nem banco por tempo).
  if (l.sem_prazo) return { tipo: "sem_prazo" };
  const base = (iso: string | null, extra: number) =>
    new Date(new Date(iso ?? l.created_at).getTime() + extra);
  let tipo: "aceite" | "primeira_interacao" | "sem_interacao";
  let vence: Date;
  if (!l.aceito_em) {
    tipo = "aceite";
    // t_737ad55e: prazo gravado no lead (60/30 min, janela das 8h); nulo = cálculo antigo (mesma regra do job).
    vence = l.prazo_aceite_ate
      ? new Date(l.prazo_aceite_ate)
      : base(l.atribuido_em, c.prazo_aceite_min * MIN);
  } else if (!l.ultima_interacao_em) {
    tipo = "primeira_interacao";
    vence = base(l.aceito_em, c.prazo_primeira_interacao_dias * DIA);
  } else {
    tipo = "sem_interacao";
    vence = base(l.ultima_interacao_em, c.prazo_sem_interacao_dias * DIA);
  }
  return { tipo, vence, restante: vence.getTime() - agora.getTime() };
}

/** Texto curto do prazo: "Aceitar em 23 h", "1ª interação em 6 dias"... */
export function textoPrazo(p: PrazoLead): string | null {
  switch (p.tipo) {
    case "encerrado":
    case "sem_responsavel":
    case "sem_prazo":
      return null;
    case "banco":
      return "No banco da imobiliária";
    case "espera_8h":
      return "Entra na fila às 8h";
    default: {
      const quando = p.restante <= 0 ? "vencido" : `em ${duracaoTxt(p.restante)}`;
      const o = {
        aceite: "Aceitar",
        primeira_interacao: "1ª interação",
        sem_interacao: "Próxima interação",
      };
      return `${o[p.tipo]} ${quando}`;
    }
  }
}

/** Lead aguardando aceite do próprio usuário. */
export const aguardandoMeuAceite = (l: Lead, userId: string | undefined) =>
  !!userId && l.responsavel_id === userId && !l.aceito_em && !encerrado(l.etapa);

export function validarConfig(c: LeadConfig): string | null {
  if (!Number.isInteger(c.prazo_aceite_min) || c.prazo_aceite_min < 1 || c.prazo_aceite_min > 1440)
    return "Prazo de aceite entre 1 minuto e 24 horas.";
  if (
    !Number.isInteger(c.prazo_primeira_interacao_dias) ||
    c.prazo_primeira_interacao_dias < 1 ||
    c.prazo_primeira_interacao_dias > 90
  )
    return "Prazo da 1ª interação entre 1 e 90 dias.";
  if (
    !Number.isInteger(c.prazo_sem_interacao_dias) ||
    c.prazo_sem_interacao_dias < 1 ||
    c.prazo_sem_interacao_dias > 365
  )
    return "Prazo sem interação entre 1 e 365 dias.";
  return null;
}

// --- P2: banco, simulador e formulário público --------------------------------------------------

export type LeadBanco = {
  id: string;
  nome: string;
  origem: Origem;
  etapa: Etapa;
  no_banco_desde: string;
  created_at: string;
  com_imovel: boolean;
  simulado: boolean;
  mensagem: string | null;
};

export const ORIGENS_SIMULADOR = ["olx", "meta", "site"] as const;
export type OrigemSimulador = (typeof ORIGENS_SIMULADOR)[number];

/** Texto do consentimento LGPD gravado junto com o lead do formulário público. */
export const CONSENTIMENTO_LGPD =
  "Autorizo a imobiliária a usar meu nome, telefone e e-mail somente para retornar este contato " +
  "sobre imóveis, conforme a LGPD. Posso pedir a exclusão dos meus dados a qualquer momento.";

/** Tempo mínimo (ms) entre abrir e enviar o formulário: robô costuma enviar na hora. */
export const FORM_TEMPO_MINIMO_MS = 3000;

export type FormPublico = {
  nome: string;
  telefone: string;
  email: string;
  mensagem: string;
  consentimento: boolean;
  /** Campo-armadilha escondido: gente não vê nem preenche; robô preenche. */
  site: string;
};

export function validarFormPublico(f: FormPublico): string | null {
  const base = validarNovoLead({
    nome: f.nome,
    telefone: f.telefone,
    email: f.email,
    origem: "formulario",
    mensagem: f.mensagem,
    captureId: "",
    responsavelId: "",
  });
  if (base) return base;
  if (f.mensagem.length > 1000) return "Mensagem longa demais.";
  if (!f.consentimento) return "Marque a autorização de contato (LGPD).";
  return null;
}

/** Anti-spam gratuito do formulário: armadilha + tempo mínimo. Devolve true se parece robô. */
export function pareceRobo(f: Pick<FormPublico, "site">, abertoEm: number, agora: number) {
  return f.site.trim() !== "" || agora - abertoEm < FORM_TEMPO_MINIMO_MS;
}

export const FORM_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

/** Mensagens do banco (RPCs) em português de tela. */
export function mensagemErroLead(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("desligado")) return "O módulo de leads está desligado nesta imobiliária.";
  if (m.includes("motivo da perda")) return "Escolha o motivo da perda.";
  if (m.includes("so gestor ou administrador reabre"))
    return "Lead encerrado: só gestor ou administrador reabre.";
  // t_b9bc4578: cadastro de lead pelo próprio corretor/TL (frases do ramo novo de lead_criar).
  // t_bfdac791 (resposta 3 de Denis): contato de lead do próprio autor.
  if (m.includes("voce ja tem esse lead")) return MSG_LEAD_JA_SEU;
  if (m.includes("já existe um lead com esse contato"))
    return "Já existe um lead com esse contato. Fale com o gestor.";
  if (m.includes("corretor so cadastra lead para si"))
    return "Você só pode cadastrar lead para você.";
  if (m.includes("apenas gestor")) return "Só gestor ou administrador pode fazer isso.";
  if (m.includes("lead nao encontrado")) return "Lead não encontrado ou sem acesso.";
  if (m.includes("responsavel invalido")) return "Responsável inválido para esta imobiliária.";
  // t_d0b4389b (adendo de Denis 12/12): quem cadastrou não atende leads e não escolheu responsável.
  if (m.includes("escolha o corretor responsavel")) return "Escolha o corretor responsável.";
  if (m.includes("funil invalido")) return "Escolha Venda, Captação ou Locação.";
  if (m.includes("captacao nao encontrada")) return "Captação não encontrada nesta imobiliária.";
  if (m.includes("leads_contato")) return "Informe telefone ou e-mail.";
  if (m.includes("aceite o lead")) return "Aceite o lead antes de registrar o atendimento.";
  if (m.includes("so o responsavel aceita")) return "Só o responsável pode aceitar este lead.";
  if (m.includes("nao esta mais no banco")) return "Outro corretor já pegou este lead.";
  if (m.includes("sem papel de atendimento") || m.includes("sem acesso ao banco"))
    return "Seu papel não atende leads.";
  if (m.includes("apenas administrador")) return "Só o administrador altera esta configuração.";
  // t_737ad55e: painel "Distribuição" (fila e modos).
  if (m.includes("corretor fora da fila")) return "Este corretor não pode entrar nesta fila.";
  if (m.includes("corretor repetido")) return "Corretor repetido na fila.";
  if (m.includes("modo de distribuicao invalido")) return "Escolha um dos 4 modos de distribuição.";
  if (m.includes("prazo da equipe")) return "Prazo da equipe entre 5 minutos e 24 horas.";
  // t_badc5082: painel "Origens dos leads" e link do Grupo ZAP (só administrador).
  if (m.includes("apenas o administrador")) return "Só o administrador pode fazer isso.";
  if (m.includes("origem ainda indisponivel")) return "Este portal ainda não está disponível.";
  if (m.includes("entre 1 e 20")) return "O simulador cria de 1 a 20 leads por vez.";
  if (m.includes("lead encerrado")) return "Lead encerrado.";
  if (m.includes("simulador so funciona no modo teste"))
    return "O simulador de cliente só funciona com a IA em modo teste.";
  if (m.includes("configuracao da ia invalida")) return "Confira o nome e o texto da IA.";
  if (m.includes("conversa nao encontrada")) return "Este lead não tem conversa da IA.";
  if (m.includes("mensagem vazia")) return "Escreva a mensagem (até 1000 caracteres).";
  // t_bc62f5dc: Reativação (distribuir/descartar).
  if (m.includes("apenas o responsavel pela reativacao"))
    return "Só o responsável pela reativação pode fazer isso.";
  if (m.includes("nao esta no reativo"))
    return "Este lead já saiu da Reativação. Atualize a página.";
  if (m.includes("pode ser descartado aqui"))
    return "Só lead que respondeu com interesse pode ser descartado aqui.";
  if (m.includes("observacao muito longa")) return "A observação passa de 1000 caracteres.";
  // t_8be64394: Arquivar / desarquivar.
  if (m.includes("motivo do arquivamento")) return "Escolha o motivo do arquivamento.";
  if (m.includes("responsavel ou o gestor arquiva"))
    return "Só o responsável pelo lead ou o gestor pode arquivar.";
  if (m.includes("lead ganho nao pode ser arquivado")) return "Lead ganho não pode ser arquivado.";
  if (m.includes("lead no banco nao pode ser arquivado"))
    return "Lead no banco da imobiliária não pode ser arquivado.";
  return "Não foi possível concluir. Tente de novo.";
}

/** t_f5201c46: selo do lead que o C2S deixou sem corretor. Só gestor/admin vê (o banco já esconde do corretor). */
export const SELO_C2S_SEM_DONO = {
  bolsao: "No bolsão (C2S) — sem corretor",
  sem_cadastro: "Corretor do C2S sem cadastro no Hub",
} as const;

export function seloC2sSemDono(l: Pick<Lead, "c2s_sem_dono">, gestor: boolean): string | null {
  if (!gestor) return null;
  const v = l.c2s_sem_dono;
  return v === "bolsao" || v === "sem_cadastro" ? SELO_C2S_SEM_DONO[v] : null;
}

/** Aviso (sem travar) ao trocar o dono de lead C2S, só com a chave c2s_acompanhar ligada. */
export const AVISO_TROCA_DONO_C2S =
  "Este lead é do C2S. O C2S manda na distribuição: a próxima alteração no C2S pode trocar o corretor de novo. Para valer de vez, transfira também no C2S.";

export function avisarTrocaDonoC2s(
  l: Pick<Lead, "origem">,
  c: Pick<LeadConfig, "c2s_acompanhar">,
): boolean {
  return l.origem === "c2s" && c.c2s_acompanhar === true;
}
