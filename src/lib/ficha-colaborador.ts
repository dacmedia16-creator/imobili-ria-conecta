import { textoComemora } from "@/lib/data-nascimento";
import { regionTypeLabel } from "@/lib/positioning";

/**
 * Ficha pessoal e de emergência do colaborador (t_618b64bc, pedido de Denis em 29/10/2026).
 *
 * Regras (o banco é a autoridade; aqui só a tela):
 * - vale para todos que acessam o sistema; todos os campos são obrigatórios, menos religião;
 * - ANTES da data de obrigatoriedade (ficha_config por imobiliária; padrão 30/10/2026 01:30 em
 *   São Paulo) a tela aparece ao logar com "Preencher depois"; DEPOIS dela, só libera ao salvar.
 *   Quem decide "bloqueia" é a RPC ficha_minha_situacao, com o relógio do banco — nunca o
 *   relógio do navegador;
 * - visão da plataforma, "Entrar como" e dono da plataforma não veem a tela (o banco devolve
 *   aplica=false e recusa ler/gravar a ficha nessas sessões).
 */

export type FichaDados = {
  qtd_filhos: number;
  /** Ausente na versão anterior do banco: tratado como lista vazia. */
  filhos_faixas?: string[] | null;
  tem_plano_saude: boolean;
  plano_saude: string | null;
  emergencia_nome: string;
  emergencia_parentesco: string;
  emergencia_telefone: string;
  hospital_preferencia: string;
  religiao: string | null;
  aceite_em?: string | null;
  preenchida_em?: string | null;
  updated_at?: string | null;
};

/**
 * Pendências do cadastro (t_b98f3e4b), calculadas no banco. CPF e ID RE/MAX só para quem é corretor,
 * gestor ou team leader (os mesmos papéis que veem esses campos no Meu acesso). CRECI não é cobrado.
 */
export type PendenciaCadastro =
  "nome" | "telefone" | "cpf" | "remax_id" | "remax_id_invalido" | "remax_id_duplicado";

export const PENDENCIA_LABEL: Record<PendenciaCadastro, string> = {
  nome: "Nome completo",
  telefone: "Telefone (WhatsApp)",
  cpf: "CPF",
  remax_id: "ID RE/MAX",
  remax_id_invalido: "ID RE/MAX fora do padrão",
  remax_id_duplicado: "ID RE/MAX repetido",
};

export type CadastroDados = {
  nome: string | null;
  telefone: string | null;
  cpf: string | null;
  remax_id: string | null;
};

export type SituacaoFicha =
  | { aplica: false; motivo?: string }
  | {
      aplica: true;
      completa: boolean;
      /** Ausentes na versão anterior do banco: tratados como "sem pendência". */
      cadastro_completo?: boolean;
      cadastro_pendente?: PendenciaCadastro[];
      cadastro_exige_registro?: boolean;
      cadastro?: CadastroDados | null;
      obrigatoria_a_partir_de: string;
      bloqueia: boolean;
      data_nascimento: string | null;
      /** Ausente na versão anterior do banco: tratado como Sim. */
      comemora_aniversario?: boolean | null;
      ficha: FichaDados | null;
    };

export type ModoFicha = "bloqueio" | "lembrete" | null;

/** Pendências do cadastro (lista vazia se o banco não mandou nada — nunca trava por isso). */
export function pendenciasCadastro(s: SituacaoFicha | null | undefined): PendenciaCadastro[] {
  if (!s || !s.aplica || !Array.isArray(s.cadastro_pendente)) return [];
  return s.cadastro_pendente.filter((p): p is PendenciaCadastro => p in PENDENCIA_LABEL);
}

/** Ficha + cadastro completos? */
export function tudoCompleto(s: SituacaoFicha | null | undefined): boolean {
  if (!s || !s.aplica) return true;
  return s.completa && pendenciasCadastro(s).length === 0;
}

/**
 * O que a tela faz ao logar:
 * - "bloqueio": prazo vencido (decidido no banco) e ficha OU cadastro incompleto → só sai salvando (ou Sair);
 * - "lembrete": algo incompleto antes do prazo → mostra a tela com "Preencher depois";
 * - null: tudo completo, não se aplica, ou adiada neste mesmo login.
 */
export function modoFicha(
  situacao: SituacaoFicha | null | undefined,
  adiadaNesteLogin: boolean,
): ModoFicha {
  if (!situacao || !situacao.aplica || tudoCompleto(situacao)) return null;
  if (situacao.bloqueia) return "bloqueio";
  return adiadaNesteLogin ? null : "lembrete";
}

// ------------------------------------------------------------------------------------------------
// Cadastro (nome, telefone, CPF, ID RE/MAX) no mesmo aviso

/** ID RE/MAX: 9 dígitos começando com 63 (ex.: 630xxxxxx, 631xxxxxx). */
export function remaxIdValido(v: string | null | undefined): boolean {
  return /^63\d{7}$/.test((v ?? "").replace(/\D/g, ""));
}

export type CadastroForm = { nome: string; telefone: string; cpf: string; remax_id: string };

export function cadastroDaSituacao(s: SituacaoFicha | null | undefined): CadastroForm {
  const c = s && s.aplica ? s.cadastro : null;
  return {
    nome: c?.nome ?? "",
    telefone: c?.telefone ?? "",
    cpf: c?.cpf ?? "",
    remax_id: c?.remax_id ?? "",
  };
}

/** Mensagem amigável a partir do erro da RPC cadastro_salvar_meu. */
export function mensagemErroCadastro(err: { code?: string; message?: string } | null): string {
  const msg = err?.message ?? "";
  if (err?.code === "23505" || /ja esta em outro|remax_id_uniq|remax_id_org_uniq/i.test(msg))
    return "Esse ID RE/MAX já está no cadastro de outra pessoa. Confira o número ou fale com o administrador.";
  if (err?.code === "22023") {
    if (/re\/?max/i.test(msg)) return "ID RE/MAX inválido: são 9 números começando com 63.";
    if (/cpf/i.test(msg)) return "CPF inválido. Confira os números.";
    if (/nome/i.test(msg)) return "Informe o nome completo (nome e sobrenome).";
    if (/telefone/i.test(msg)) return "Telefone inválido (use DDD).";
  }
  if (err?.code === "42501") return "Sem permissão para atualizar este cadastro.";
  return "Não foi possível salvar agora. Tente de novo.";
}

/** Chave do "Preencher depois" no navegador (guarda o session_id do login em que foi adiado). */
export function chaveFichaAdiada(userId: string): string {
  return `max:ficha-colaborador-adiada:${userId}`;
}

// ------------------------------------------------------------------------------------------------
// Formulário

/**
 * Faixas de idade dos filhos (t_27d37c57, pedido de Denis em 30/10/2026). Múltipla escolha e opcional;
 * só aparece com 1 filho ou mais. Os códigos são os mesmos do banco (colaborador_fichas.filhos_faixas).
 */
export const FAIXAS_FILHOS = [
  { valor: "0-5", rotulo: "0 a 5 anos" },
  { valor: "6-10", rotulo: "6 a 10 anos" },
  { valor: "11-15", rotulo: "11 a 15 anos" },
  { valor: "16+", rotulo: "16 anos ou mais" },
] as const;
export type FaixaFilhos = (typeof FAIXAS_FILHOS)[number]["valor"];

/** "Tem filhos?" = quantidade de filhos 1 ou mais (a pergunta da ficha é a quantidade). */
export function temFilhos(qtd: string): boolean {
  const t = qtd.trim();
  return /^\d{1,2}$/.test(t) && Number(t) > 0;
}

/** Só códigos conhecidos, sem repetir, na ordem da lista. */
export function normalizarFaixas(v: readonly string[] | null | undefined): FaixaFilhos[] {
  const set = new Set(v ?? []);
  return FAIXAS_FILHOS.map((f) => f.valor).filter((c) => set.has(c));
}

/** Liga/desliga uma faixa. */
export function alternarFaixa(atual: readonly string[], faixa: FaixaFilhos): FaixaFilhos[] {
  return normalizarFaixas(
    atual.includes(faixa) ? atual.filter((x) => x !== faixa) : [...atual, faixa],
  );
}

/** "0 a 5 anos, 11 a 15 anos" (vazio se nada marcado). */
export function textoFaixas(v: readonly string[] | null | undefined): string {
  const rotulo = new Map<string, string>(FAIXAS_FILHOS.map((f) => [f.valor, f.rotulo]));
  return normalizarFaixas(v)
    .map((c) => rotulo.get(c) ?? c)
    .join(", ");
}

export type FichaForm = {
  data_nascimento: string;
  /** "Você comemora aniversário?" (t_2d5f0ab6). Sempre marcado; padrão Sim. */
  comemora_aniversario: boolean;
  qtd_filhos: string;
  filhos_faixas: FaixaFilhos[];
  tem_plano_saude: "" | "sim" | "nao";
  plano_saude: string;
  emergencia_nome: string;
  emergencia_parentesco: string;
  emergencia_telefone: string;
  hospital_preferencia: string;
  religiao: string;
  ciente: boolean;
};

export type CampoFicha = keyof FichaForm;

export const CAMPO_FICHA_LABEL: Record<CampoFicha, string> = {
  data_nascimento: "Data de nascimento",
  comemora_aniversario: "Você comemora aniversário?",
  qtd_filhos: "Quantidade de filhos",
  filhos_faixas: "Idade dos filhos",
  tem_plano_saude: "Tem plano de saúde?",
  plano_saude: "Qual plano de saúde",
  emergencia_nome: "Nome do contato de emergência",
  emergencia_parentesco: "Parentesco",
  emergencia_telefone: "Telefone do contato de emergência",
  hospital_preferencia: "Hospital de preferência",
  religiao: "Religião",
  ciente: "Ciência do aviso de uso dos dados",
};

export const RELIGIOES = [
  "Católica",
  "Evangélica",
  "Adventista do Sétimo Dia",
  "Espírita",
  "Umbanda ou Candomblé",
  "Judaica",
  "Sem religião",
  "Prefiro não informar",
] as const;

export const AVISO_FINALIDADE =
  "Usamos estes dados só em caso de emergência (avisar seu contato e levar você ao hospital de preferência) e para a gestão de pessoas da imobiliária. Quem vê: você e o staff/administração da imobiliária. Gestores, líderes e colegas não veem. A religião é opcional e serve só para conhecimento da empresa.";

export function formVazio(): FichaForm {
  return {
    data_nascimento: "",
    comemora_aniversario: true,
    qtd_filhos: "",
    filhos_faixas: [],
    tem_plano_saude: "",
    plano_saude: "",
    emergencia_nome: "",
    emergencia_parentesco: "",
    emergencia_telefone: "",
    hospital_preferencia: "",
    religiao: "",
    ciente: false,
  };
}

export function formDaSituacao(s: SituacaoFicha | null | undefined): FichaForm {
  const f = formVazio();
  if (!s || !s.aplica) return f;
  f.data_nascimento = s.data_nascimento ?? "";
  // Ausente na versão anterior do banco: Sim (o comportamento de antes).
  f.comemora_aniversario = s.comemora_aniversario ?? true;
  const d = s.ficha;
  if (!d) return f;
  return {
    ...f,
    qtd_filhos: String(d.qtd_filhos),
    filhos_faixas: d.qtd_filhos > 0 ? normalizarFaixas(d.filhos_faixas) : [],
    tem_plano_saude: d.tem_plano_saude ? "sim" : "nao",
    plano_saude: d.plano_saude ?? "",
    emergencia_nome: d.emergencia_nome ?? "",
    emergencia_parentesco: d.emergencia_parentesco ?? "",
    emergencia_telefone: d.emergencia_telefone ?? "",
    hospital_preferencia: d.hospital_preferencia ?? "",
    religiao: d.religiao ?? "",
    // Quem já salvou já deu ciência; no Meu perfil a caixinha vem marcada.
    ciente: Boolean(d.aceite_em),
  };
}

const limpo = (t: string) => t.trim().replace(/\s+/g, " ");

export function telefoneEmergenciaValido(t: string): boolean {
  const v = t.trim();
  const dig = v.replace(/\D/g, "").length;
  return dig >= 10 && dig <= 13 && v.length <= 20 && /^[0-9()+\-. ]+$/.test(v);
}

/** Campos com problema (mesmas regras do banco; o banco valida de novo ao salvar). */
export function camposFichaFaltando(
  f: FichaForm,
  validarNascimento: (d: string) => string | null,
): CampoFicha[] {
  const falta: CampoFicha[] = [];
  if (validarNascimento(f.data_nascimento)) falta.push("data_nascimento");
  const filhos = f.qtd_filhos.trim();
  if (!/^\d{1,2}$/.test(filhos) || Number(filhos) > 30) falta.push("qtd_filhos");
  if (f.tem_plano_saude === "") falta.push("tem_plano_saude");
  if (f.tem_plano_saude === "sim") {
    const p = limpo(f.plano_saude);
    if (p.length < 2 || p.length > 120) falta.push("plano_saude");
  }
  const en = limpo(f.emergencia_nome);
  if (en.length < 2 || en.length > 120) falta.push("emergencia_nome");
  const ep = limpo(f.emergencia_parentesco);
  if (ep.length < 2 || ep.length > 60) falta.push("emergencia_parentesco");
  if (!telefoneEmergenciaValido(f.emergencia_telefone)) falta.push("emergencia_telefone");
  const h = limpo(f.hospital_preferencia);
  if (h.length < 2 || h.length > 160) falta.push("hospital_preferencia");
  if (limpo(f.religiao).length > 60) falta.push("religiao");
  if (!f.ciente) falta.push("ciente");
  return falta;
}

/** Parâmetros da RPC ficha_salvar_minha (só chamar depois de camposFichaFaltando vazio). */
export function paramsSalvarFicha(f: FichaForm) {
  const temPlano = f.tem_plano_saude === "sim";
  const rel = limpo(f.religiao);
  return {
    _qtd_filhos: Number(f.qtd_filhos.trim()),
    _tem_plano_saude: temPlano,
    _plano_saude: temPlano ? limpo(f.plano_saude) : null,
    _emergencia_nome: limpo(f.emergencia_nome),
    _emergencia_parentesco: limpo(f.emergencia_parentesco),
    _emergencia_telefone: f.emergencia_telefone.trim(),
    _hospital_preferencia: limpo(f.hospital_preferencia),
    _religiao: rel || null,
    _data_nascimento: f.data_nascimento,
    _comemora_aniversario: f.comemora_aniversario,
    _ciente: f.ciente,
    // Opcional. Sem filhos (0) → lista vazia: o banco limpa as faixas salvas.
    _filhos_faixas: temFilhos(f.qtd_filhos) ? normalizarFaixas(f.filhos_faixas) : [],
  };
}

/** Mensagem amigável a partir do erro da RPC (o banco manda texto sem acento). */
export function mensagemErroFicha(err: { code?: string; message?: string } | null): string {
  const msg = err?.message ?? "";
  if (err?.code === "22023") {
    const mapa: [RegExp, string][] = [
      [/aviso/i, "Confirme que leu o aviso de uso dos dados."],
      [/faixa/i, "Faixa de idade dos filhos inválida."],
      [/filhos/i, "Quantidade de filhos inválida."],
      [/qual e o plano/i, "Informe qual é o plano de saúde."],
      [/tem plano/i, "Informe se tem plano de saúde."],
      [/nome do contato/i, "Informe o nome do contato de emergência."],
      [/parentesco/i, "Informe o parentesco do contato de emergência."],
      [/telefone/i, "Telefone de emergência inválido (use DDD)."],
      [/hospital/i, "Informe o hospital de preferência."],
      [/religiao/i, "Religião muito longa."],
      [/nascimento/i, "Data de nascimento inválida (é preciso ter 16 anos ou mais)."],
    ];
    for (const [re, txt] of mapa) if (re.test(msg)) return txt;
  }
  if (err?.code === "42501") return "Sem permissão para salvar esta ficha.";
  return "Não foi possível salvar agora. Tente de novo.";
}

// ------------------------------------------------------------------------------------------------
// Tela do staff "Ficha dos colaboradores"

export type Colaborador = {
  user_id: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  papeis: string[];
  equipes: string[];
  data_nascimento: string | null;
  /** null = sem data cadastrada; ausente na versão anterior do banco. */
  comemora_aniversario?: boolean | null;
  completa: boolean;
  /** Só as chaves do que falta no cadastro (sem valores). */
  cadastro_pendente: PendenciaCadastro[];
  qtd_filhos: number | null;
  filhos_faixas?: string[] | null;
  tem_plano_saude: boolean | null;
  plano_saude: string | null;
  emergencia_nome: string | null;
  emergencia_parentesco: string | null;
  emergencia_telefone: string | null;
  hospital_preferencia: string | null;
  religiao: string | null;
  preenchida_em: string | null;
  updated_at: string | null;
  /** Foto do perfil (profiles.avatar_url). Opcional: sem ela, o card mostra as iniciais. */
  avatar_url?: string | null;
  // Dados de cadastro do "Meu acesso" (F1 da SPEC t_76608e99, migration 20270328180000). Opcionais: o banco na
  // versão anterior não devolve estas chaves e o cartão trata ausência como vazio (D7).
  cpf?: string | null;
  creci?: string | null;
  remax_id?: string | null;
  pagina_pessoal_url?: string | null;
  instagram_url?: string | null;
  /** Até 2 locais do "Meu posicionamento", só os ativos na imobiliária atual (o banco filtra). */
  posicionamento?: LocalPosicionamento[] | null;
};

export type LocalPosicionamento = {
  nome: string | null;
  tipo: string | null;
  cidade: string | null;
  uf?: string | null;
  zona: string | null;
};

/** Iniciais para o avatar (primeiro e último nome). Ex.: "Ana Maria Souza" → "AS". */
export function iniciaisNome(nome: string | null | undefined): string {
  const partes = (nome ?? "").trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return "?";
  const a = partes[0][0] ?? "";
  const b = partes.length > 1 ? (partes[partes.length - 1][0] ?? "") : "";
  return (a + b).toUpperCase();
}

/** Só aceita URL http(s) da foto; qualquer outra coisa vira "sem foto" (mostra iniciais). */
export function fotoValida(url: string | null | undefined): string | undefined {
  const u = (url ?? "").trim();
  return /^https?:\/\//i.test(u) ? u : undefined;
}

export const TODOS = "__todos__";
export const NAO_INFORMADO = "__nao_informado__";

export type FiltrosFicha = {
  busca: string;
  /** Mês de aniversário (1..12) inicial e final; período pode virar o ano (ex.: 11 → 2). */
  mesDe: number | null;
  mesAte: number | null;
  temPlano: typeof TODOS | "sim" | "nao";
  plano: string;
  filhos: string;
  religiao: string;
  hospital: string;
  situacao: typeof TODOS | "completa" | "pendente";
  /** "Cadastro pendente": qualquer pendência ou uma específica. */
  cadastro: typeof TODOS | "completo" | "pendente" | PendenciaCadastro;
  papel: string;
  equipe: string;
  /** "Atualizada": quando a ficha foi atualizada (dia no fuso de São Paulo). */
  atualizada: FiltroAtualizada;
  /** Só com atualizada = "periodo": AAAA-MM-DD (vazio = sem limite). */
  atualizadaDe: string;
  atualizadaAte: string;
};

export type FiltroAtualizada = typeof TODOS | "hoje" | "7d" | "30d" | "periodo";

export function filtrosVazios(): FiltrosFicha {
  return {
    busca: "",
    mesDe: null,
    mesAte: null,
    temPlano: TODOS,
    plano: TODOS,
    filhos: TODOS,
    religiao: TODOS,
    hospital: TODOS,
    situacao: TODOS,
    cadastro: TODOS,
    papel: TODOS,
    equipe: TODOS,
    atualizada: TODOS,
    atualizadaDe: "",
    atualizadaAte: "",
  };
}

/** Dia AAAA-MM-DD do instante no fuso de São Paulo ("" se inválido). */
export function diaSp(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  // en-CA formata como AAAA-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(t));
}

/** AAAA-MM-DD menos n dias (aritmética de calendário, sem fuso). */
export function menosDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * A ficha entra no filtro "Atualizada"? Compara pelo dia em São Paulo.
 * "7d"/"30d" = hoje e os 6/29 dias anteriores. Sem updated_at, só entra em "Todas".
 */
export function atualizadaNoFiltro(
  updatedAt: string | null | undefined,
  f: Pick<FiltrosFicha, "atualizada" | "atualizadaDe" | "atualizadaAte">,
  agora: Date = new Date(),
): boolean {
  if (f.atualizada === TODOS) return true;
  const dia = diaSp(updatedAt);
  if (!dia) return false;
  const hoje = diaSp(agora.toISOString());
  if (f.atualizada === "hoje") return dia === hoje;
  if (f.atualizada === "7d") return dia >= menosDias(hoje, 6) && dia <= hoje;
  if (f.atualizada === "30d") return dia >= menosDias(hoje, 29) && dia <= hoje;
  // "periodo": limites inclusivos; se vierem invertidos, troca.
  let de = f.atualizadaDe;
  let ate = f.atualizadaAte;
  if (de && ate && de > ate) [de, ate] = [ate, de];
  if (de && dia < de) return false;
  if (ate && dia > ate) return false;
  return true;
}

export type OrdemAtualizada = "desc" | "asc" | null;

/** Ordena por updated_at (desc = mais recente primeiro); sem data sempre no fim. null = não mexe. */
export function ordenarPorAtualizada(lista: Colaborador[], ordem: OrdemAtualizada): Colaborador[] {
  if (!ordem) return lista;
  const t = (c: Colaborador) => {
    const v = c.updated_at ? Date.parse(c.updated_at) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  // sort estável: empates mantêm a ordem atual da tela.
  return [...lista].sort((a, b) => {
    const ta = t(a);
    const tb = t(b);
    if (ta == null && tb == null) return 0;
    if (ta == null) return 1;
    if (tb == null) return -1;
    return ordem === "desc" ? tb - ta : ta - tb;
  });
}

/**
 * Ordem da lista escolhida pelo usuário (seletor "Ordenar por" + título "Atualizada em").
 * "desc" = atualizados recentemente (padrão); "asc" = mais antigos (só pelo título);
 * "nome" = Nome (A-Z). Sem data sempre no fim nas ordens por data.
 */
export type OrdemFicha = "desc" | "asc" | "nome";
export const ORDEM_FICHA_PADRAO: OrdemFicha = "desc";

export function ordenarColaboradores(lista: Colaborador[], ordem: OrdemFicha): Colaborador[] {
  if (ordem !== "nome") return ordenarPorAtualizada(lista, ordem);
  return [...lista].sort((a, b) =>
    (a.nome ?? "").localeCompare(b.nome ?? "", "pt-BR", { sensitivity: "base" }),
  );
}

/** Mês (1..12) da data AAAA-MM-DD, sem passar por Date (evita erro de fuso). */
export function mesDaData(d: string | null | undefined): number | null {
  const m = /^\d{4}-(\d{2})-\d{2}/.exec(d ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 12 ? n : null;
}

export function mesNoPeriodo(mes: number, de: number | null, ate: number | null): boolean {
  if (de == null && ate == null) return true;
  const a = de ?? ate!;
  const b = ate ?? de!;
  return a <= b ? mes >= a && mes <= b : mes >= a || mes <= b;
}

const norm = (t: string | null | undefined) =>
  (t ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

export function faixaFilhos(n: number | null): string {
  if (n == null) return NAO_INFORMADO;
  return n >= 3 ? "3+" : String(n);
}

export function filtrarColaboradores(
  lista: Colaborador[],
  f: FiltrosFicha,
  agora: Date = new Date(),
): Colaborador[] {
  const busca = norm(f.busca);
  return lista.filter((c) => {
    if (busca && !norm(c.nome).includes(busca) && !norm(c.email).includes(busca)) return false;
    if (f.mesDe != null || f.mesAte != null) {
      const mes = mesDaData(c.data_nascimento);
      if (mes == null || !mesNoPeriodo(mes, f.mesDe, f.mesAte)) return false;
    }
    if (f.temPlano === "sim" && c.tem_plano_saude !== true) return false;
    if (f.temPlano === "nao" && c.tem_plano_saude !== false) return false;
    if (f.plano !== TODOS && norm(c.plano_saude) !== norm(f.plano)) return false;
    if (f.filhos !== TODOS && faixaFilhos(c.qtd_filhos) !== f.filhos) return false;
    if (f.religiao !== TODOS) {
      if (
        f.religiao === NAO_INFORMADO ? Boolean(c.religiao) : norm(c.religiao) !== norm(f.religiao)
      )
        return false;
    }
    if (f.hospital !== TODOS && norm(c.hospital_preferencia) !== norm(f.hospital)) return false;
    if (f.situacao === "completa" && !c.completa) return false;
    if (f.situacao === "pendente" && c.completa) return false;
    const pend = c.cadastro_pendente ?? [];
    if (f.cadastro === "completo" && pend.length > 0) return false;
    if (f.cadastro === "pendente" && pend.length === 0) return false;
    if (
      f.cadastro !== TODOS &&
      f.cadastro !== "completo" &&
      f.cadastro !== "pendente" &&
      !pend.includes(f.cadastro)
    )
      return false;
    if (f.papel !== TODOS && !c.papeis.includes(f.papel)) return false;
    if (f.equipe !== TODOS && !c.equipes.includes(f.equipe)) return false;
    if (!atualizadaNoFiltro(c.updated_at, f, agora)) return false;
    return true;
  });
}

/** Valores distintos (sem diferenciar acento/maiúscula), em ordem alfabética, para os filtros. */
export function opcoesDistintas(valores: (string | null | undefined)[]): string[] {
  const vistos = new Map<string, string>();
  for (const v of valores) {
    const t = (v ?? "").trim();
    if (t && !vistos.has(norm(t))) vistos.set(norm(t), t);
  }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export const MESES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

/** AAAA-MM-DD → DD/MM/AAAA. */
export function dataBr(d: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** Data/hora no fuso de São Paulo (para mostrar o prazo e "preenchida em"). */
/** Nome do Excel em lote com o dia de São Paulo (não o do relógio local, que no servidor é UTC). */
export function fichasXlsxFileName(d = new Date()): string {
  return `ficha-colaboradores-${diaSp(d.toISOString())}.xlsx`;
}

export function dataHoraSp(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(t));
}

/** Valor para <input type="datetime-local"> no fuso de São Paulo. */
export function isoParaInputSp(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * "AAAA-MM-DDTHH:MM" digitado (horário de São Paulo) → ISO com fuso -03:00.
 * shortcut: São Paulo está sem horário de verão desde 2019; se voltar, trocar por cálculo de fuso.
 */
export function inputSpParaIso(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  return `${v}:00-03:00`;
}

export function rotuloPapeis(papeis: string[], labels: Record<string, string>): string {
  return papeis.map((p) => labels[p] ?? p).join(", ");
}

/** "CPF, ID RE/MAX" (vazio se nada falta). */
export function textoPendencias(p: PendenciaCadastro[] | null | undefined): string {
  return (p ?? []).map((k) => PENDENCIA_LABEL[k] ?? k).join(", ");
}

/** "2 (0 a 5 anos, 11 a 15 anos)": quantidade com as faixas, quando houver. */
export function filhosComFaixas(c: Pick<Colaborador, "qtd_filhos" | "filhos_faixas">): string {
  if (c.qtd_filhos == null) return "";
  const t = c.qtd_filhos > 0 ? textoFaixas(c.filhos_faixas) : "";
  return t ? `${c.qtd_filhos} (${t})` : String(c.qtd_filhos);
}

/** Linhas para Excel/PDF (mesma ordem de colunas nos dois). */
export const COLUNAS_EXPORT = [
  "Nome",
  "E-mail",
  "Papel",
  "Equipe",
  "Nascimento",
  "Ficha",
  "Filhos",
  "Tem plano",
  "Plano de saúde",
  "Hospital de preferência",
  "Contato de emergência",
  "Parentesco",
  "Telefone de emergência",
  "Religião",
  "Preenchida em",
  "Cadastro pendente",
  "Atualizada em",
] as const;

export function linhaExport(c: Colaborador, labels: Record<string, string>): string[] {
  return [
    c.nome,
    c.email ?? "",
    rotuloPapeis(c.papeis, labels),
    c.equipes.join(", "),
    dataBr(c.data_nascimento),
    c.completa ? "Completa" : "Pendente",
    filhosComFaixas(c),
    c.tem_plano_saude == null ? "" : c.tem_plano_saude ? "Sim" : "Não",
    c.plano_saude ?? "",
    c.hospital_preferencia ?? "",
    c.emergencia_nome ?? "",
    c.emergencia_parentesco ?? "",
    c.emergencia_telefone ?? "",
    c.religiao ?? "",
    dataHoraSp(c.preenchida_em),
    // No fim, para não mudar as posições usadas pelo PDF.
    textoPendencias(c.cadastro_pendente),
    dataHoraSp(c.updated_at),
  ];
}

/** Resumo do filtro aplicado, em texto, para o cabeçalho do PDF. */
export function descreverFiltros(f: FiltrosFicha, labels: Record<string, string>): string {
  const partes: string[] = [];
  if (f.mesDe != null || f.mesAte != null) {
    const a = MESES[(f.mesDe ?? f.mesAte!) - 1];
    const b = MESES[(f.mesAte ?? f.mesDe!) - 1];
    partes.push(a === b ? `Aniversário em ${a}` : `Aniversário de ${a} a ${b}`);
  }
  if (f.temPlano !== TODOS) partes.push(f.temPlano === "sim" ? "Com plano" : "Sem plano");
  if (f.plano !== TODOS) partes.push(`Plano: ${f.plano}`);
  if (f.filhos !== TODOS)
    partes.push(f.filhos === NAO_INFORMADO ? "Filhos: não informado" : `Filhos: ${f.filhos}`);
  if (f.religiao !== TODOS)
    partes.push(
      f.religiao === NAO_INFORMADO ? "Religião: não informada" : `Religião: ${f.religiao}`,
    );
  if (f.hospital !== TODOS) partes.push(`Hospital: ${f.hospital}`);
  if (f.situacao !== TODOS)
    partes.push(f.situacao === "completa" ? "Fichas completas" : "Fichas pendentes");
  if (f.cadastro !== TODOS)
    partes.push(
      f.cadastro === "completo"
        ? "Cadastro completo"
        : f.cadastro === "pendente"
          ? "Cadastro pendente"
          : `Cadastro: falta ${PENDENCIA_LABEL[f.cadastro]}`,
    );
  if (f.papel !== TODOS) partes.push(`Papel: ${labels[f.papel] ?? f.papel}`);
  if (f.equipe !== TODOS) partes.push(`Equipe: ${f.equipe}`);
  if (f.atualizada === "hoje") partes.push("Atualizada hoje");
  if (f.atualizada === "7d") partes.push("Atualizada nos últimos 7 dias");
  if (f.atualizada === "30d") partes.push("Atualizada nos últimos 30 dias");
  if (f.atualizada === "periodo") {
    const de = dataBr(f.atualizadaDe);
    const ate = dataBr(f.atualizadaAte);
    partes.push(
      de && ate
        ? `Atualizada de ${de} a ${ate}`
        : de
          ? `Atualizada a partir de ${de}`
          : ate
            ? `Atualizada até ${ate}`
            : "Atualizada (qualquer data)",
    );
  }
  if (f.busca.trim()) partes.push(`Busca: "${f.busca.trim()}"`);
  return partes.length ? partes.join(" · ") : "Sem filtros (todos os colaboradores)";
}

// ------------------------------------------------------------------------------------------------
// Cartão completo da ficha (F3 da SPEC t_76608e99, §5): UMA lista de seções para o cartão (e, na F4, para o PDF).
// Regra de Denis (10/12/2026): campo vazio é omitido (sem traço); seção toda vazia some; no fim, a linha
// "Ainda sem preencher" diz o que falta. Exceções: "Pendências do cadastro" mostra "Nenhuma" e "Plano de saúde"
// mostra "Não tem" quando a resposta é não. Banco/PIX ficam fora. Nada é reformatado: aparece como foi gravado.

export type ItemFicha = {
  rotulo: string;
  valor: string;
  /** Só para a página pessoal com http(s): vira link (abre em nova aba). */
  link?: string;
  /** Pendências do cadastro em destaque. */
  alerta?: boolean;
};
export type SecaoFicha = { titulo: string; itens: ItemFicha[] };

/** Papéis que preenchem CRECI, ID RE/MAX, links e posicionamento no Meu acesso (perfil.tsx: canUsePositioning). */
export const PAPEIS_CADASTRO_CORRETOR = ["corretor", "gestor", "team_leader"];

/**
 * Chaves da linha da RPC ficha_colaboradores_listar que NÃO viram item no cartão, com o motivo. Toda outra chave
 * precisa aparecer em secoesFicha (o teste de cobertura lê as chaves da migration e derruba chave nova sem destino).
 */
export const CHAVES_FORA_DO_CARTAO: Record<string, string> = {
  user_id: "identificador interno",
  nome: "cabeçalho (título do cartão)",
  email: "cabeçalho (abaixo do nome)",
  avatar_url: "cabeçalho (foto ampliável)",
  completa: "selo Ficha completa/pendente",
};

const txt = (v: string | null | undefined) => (typeof v === "string" ? v.trim() : "");

/** "Nome — Tipo · Cidade (Zona)", omitindo o que estiver vazio. */
export function textoLocal(l: LocalPosicionamento | null | undefined): string {
  if (!l) return "";
  const nome = txt(l.nome);
  const tipo = txt(l.tipo) ? regionTypeLabel(txt(l.tipo)) : "";
  const cidade = txt(l.cidade);
  const zona = txt(l.zona);
  const lugar = [cidade, zona ? `(${zona})` : ""].filter(Boolean).join(" ");
  const resto = [tipo, lugar].filter(Boolean).join(" · ");
  return [nome, resto].filter(Boolean).join(" — ");
}

/** Só http(s) vira link; qualquer outra coisa (ex.: javascript:) fica como texto. */
export function linkSeguro(v: string | null | undefined): string | undefined {
  const u = txt(v);
  return /^https?:\/\//i.test(u) ? u : undefined;
}

export function secoesFicha(
  c: Colaborador,
  labels: Record<string, string>,
): { secoes: SecaoFicha[]; faltando: string[] } {
  const faltando: string[] = [];
  const papelCorretor = (c.papeis ?? []).some((p) => PAPEIS_CADASTRO_CORRETOR.includes(p));
  /** Item com valor entra; vazio vai para "Ainda sem preencher" quando `conta` (o campo é dessa pessoa). */
  const item = (
    rotulo: string,
    valor: string,
    conta: boolean,
    extra?: Partial<ItemFicha> & { faltaComo?: string },
  ): ItemFicha[] => {
    const { faltaComo, ...resto } = extra ?? {};
    if (valor) return [{ rotulo, valor, ...resto }];
    if (conta) faltando.push(faltaComo ?? rotulo);
    return [];
  };

  // Posicionamento só existe para quem pode usá-lo hoje (mesma regra do Meu acesso). Seleção antiga
  // de quando a pessoa era corretora não aparece para staff/admin, mesmo que a RPC ainda a devolva.
  const locais = papelCorretor ? (c.posicionamento ?? []).map(textoLocal).filter(Boolean) : [];
  const pagina = txt(c.pagina_pessoal_url);
  const pendencias = c.cadastro_pendente ?? [];
  const emergencia = [c.emergencia_nome, c.emergencia_parentesco, c.emergencia_telefone].map(txt);
  const emergenciaParcial = emergencia.some(Boolean);

  const secoes: SecaoFicha[] = [
    {
      titulo: "Contato e cadastro",
      itens: [
        ...item("Telefone / WhatsApp", txt(c.telefone), true),
        ...item("CPF", txt(c.cpf), true),
        ...item("CRECI", txt(c.creci), papelCorretor),
        ...item("ID RE/MAX", txt(c.remax_id), papelCorretor),
      ],
    },
    {
      titulo: "Links públicos",
      itens: [
        ...item("Página pessoal", pagina, papelCorretor, { link: linkSeguro(pagina) }),
        ...item("Instagram", txt(c.instagram_url), papelCorretor),
      ],
    },
    {
      titulo: "Meu posicionamento",
      itens: locais.length
        ? locais.map((valor, i) => ({ rotulo: `Local ${i + 1}`, valor }))
        : item("Meu posicionamento", "", papelCorretor),
    },
    {
      titulo: "Dados gerais",
      itens: [
        ...item("Papel", rotuloPapeis(c.papeis ?? [], labels), false),
        ...item("Equipe", (c.equipes ?? []).join(", "), false),
        ...item("Nascimento", dataBr(c.data_nascimento), true),
        ...item("Comemora aniversário", textoComemora(c.comemora_aniversario), false),
        pendencias.length
          ? { rotulo: "Pendências do cadastro", valor: textoPendencias(pendencias), alerta: true }
          : { rotulo: "Pendências do cadastro", valor: "Nenhuma" },
        ...item("Religião", txt(c.religiao), true),
      ],
    },
    {
      titulo: "Família e saúde",
      itens: [
        ...item("Filhos", filhosComFaixas(c), true),
        ...item(
          "Plano de saúde",
          c.tem_plano_saude == null ? "" : c.tem_plano_saude ? txt(c.plano_saude) : "Não tem",
          true,
        ),
        ...item("Hospital de preferência", txt(c.hospital_preferencia), true),
      ],
    },
    {
      titulo: "Contato de emergência",
      itens: [
        // Os três vazios = um só aviso ("Contato de emergência"); só parte vazia = o que falta, item a item.
        ...item("Nome", txt(c.emergencia_nome), emergenciaParcial, {
          faltaComo: "Nome do contato de emergência",
        }),
        ...item("Parentesco", txt(c.emergencia_parentesco), emergenciaParcial, {
          faltaComo: "Parentesco do contato de emergência",
        }),
        ...item("Telefone", txt(c.emergencia_telefone), emergenciaParcial, {
          faltaComo: "Telefone do contato de emergência",
        }),
      ],
    },
    {
      titulo: "Ficha",
      itens: [
        ...item("Preenchida em", dataHoraSp(c.preenchida_em), false),
        ...item("Atualizada em", dataHoraSp(c.updated_at), false),
      ],
    },
  ];
  // Os três vazios: um só aviso (a seção "Ficha", a última, nunca conta; a ordem do aviso segue a das seções).
  if (!emergenciaParcial) faltando.push("Contato de emergência");
  return { secoes: secoes.filter((s) => s.itens.length > 0), faltando };
}
