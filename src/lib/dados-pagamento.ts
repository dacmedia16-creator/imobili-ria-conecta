// Dados para pagamento da equipe da venda (card t_a4ef3b48, maquete aprovada em 16/10/2026).
// Tabelas/RPCs da migração 20261016220000 (fora de types.ts). Regras de quem grava e de quem vê
// completo ficam no banco (RLS + RPCs); aqui só normalização, validação de formulário e status.

export type TipoConta = "corrente" | "poupanca";
export type PixTipo = "cpf" | "cnpj" | "email" | "celular" | "aleatoria";
export type ModoPagamento = "imobiliaria" | "conta_propria";

export const PIX_TIPOS: { value: PixTipo; label: string }[] = [
  { value: "cpf", label: "CPF" },
  { value: "cnpj", label: "CNPJ" },
  { value: "email", label: "E-mail" },
  { value: "celular", label: "Celular" },
  { value: "aleatoria", label: "Chave aleatória" },
];

export type DadosBancarios = {
  titular: string;
  documento: string;
  tipo_conta: TipoConta | "";
  banco: string;
  agencia: string;
  conta: string;
  pix_tipo: PixTipo | "";
  pix_chave: string;
};

export const DADOS_VAZIOS: DadosBancarios = {
  titular: "",
  documento: "",
  tipo_conta: "",
  banco: "",
  agencia: "",
  conta: "",
  pix_tipo: "",
  pix_chave: "",
};

/** Linha devolvida por venda_dados_pagamento(_sale_id). */
export type PagamentoPessoa = DadosBancarios & {
  user_id: string;
  nome: string;
  origem: "venda" | "cadastro" | "nenhum";
  modo: ModoPagamento;
  completo: boolean;
  tem_cadastro: boolean;
  /** true = quem pergunta vê os dados inteiros (o próprio, admin ou financeiro). */
  dados_completos: boolean;
  /** Quem gravou a cópia desta venda e quando (t_19cd1fc1). null = ainda sem cópia. */
  preenchido_por: string | null;
  preenchido_por_nome: string | null;
  preenchido_em: string | null;
};

const txt = (v: unknown) => (typeof v === "string" ? v : "");

export function normalizarDados(r: Record<string, unknown> | null | undefined): DadosBancarios {
  if (!r) return { ...DADOS_VAZIOS };
  const tipo = txt(r.tipo_conta);
  const pix = txt(r.pix_tipo);
  return {
    titular: txt(r.titular),
    documento: txt(r.documento),
    tipo_conta: tipo === "corrente" || tipo === "poupanca" ? tipo : "",
    banco: txt(r.banco),
    agencia: txt(r.agencia),
    conta: txt(r.conta),
    pix_tipo: PIX_TIPOS.some((p) => p.value === pix) ? (pix as PixTipo) : "",
    pix_chave: txt(r.pix_chave),
  };
}

export function normalizarPessoas(data: unknown): PagamentoPessoa[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !!r.user_id)
    .map((r) => ({
      ...normalizarDados(r),
      user_id: String(r.user_id),
      nome: txt(r.nome) || "Sem nome",
      origem: r.origem === "venda" || r.origem === "cadastro" ? r.origem : "nenhum",
      modo: r.modo === "imobiliaria" ? "imobiliaria" : "conta_propria",
      completo: r.completo === true,
      tem_cadastro: r.tem_cadastro === true,
      dados_completos: r.dados_completos === true,
      preenchido_por: txt(r.preenchido_por) || null,
      preenchido_por_nome: txt(r.preenchido_por_nome) || null,
      preenchido_em: txt(r.preenchido_em) || null,
    }));
}

/** "Preenchido por Fulano em 16/10" (ou "por você"). null = sem registro na venda. */
export function textoPreenchido(
  p: Pick<PagamentoPessoa, "preenchido_por" | "preenchido_por_nome" | "preenchido_em">,
  meuId: string,
): string | null {
  if (!p.preenchido_por) return null;
  const quem = p.preenchido_por === meuId ? "você" : p.preenchido_por_nome || "alguém da equipe";
  const d = p.preenchido_em ? new Date(p.preenchido_em) : null;
  const quando =
    d && !Number.isNaN(d.getTime())
      ? ` em ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" })}`
      : "";
  return `Preenchido por ${quem}${quando}`;
}

/** Conta "completa" = titular + (PIX ou banco + agência + conta). Mesmo critério do banco. */
export function dadosCompletos(d: DadosBancarios): boolean {
  const t = (s: string) => s.trim() !== "";
  return t(d.titular) && (t(d.pix_chave) || (t(d.banco) && t(d.agencia) && t(d.conta)));
}

/** Mensagem de validação do formulário (null = pode salvar). */
export function validarDados(d: DadosBancarios): string | null {
  if (!d.titular.trim()) return "Informe o nome do titular da conta.";
  if (d.pix_chave.trim() && !d.pix_tipo) return "Escolha o tipo da chave PIX.";
  if (!d.pix_chave.trim() && !(d.banco.trim() && d.agencia.trim() && d.conta.trim()))
    return "Informe a chave PIX ou banco, agência e conta.";
  const doc = d.documento.replace(/\D/g, "");
  if (doc && doc.length !== 11 && doc.length !== 14) return "CPF/CNPJ do titular inválido.";
  if (
    d.pix_tipo === "email" &&
    d.pix_chave.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.pix_chave.trim())
  )
    return "Chave PIX de e-mail inválida.";
  return null;
}

export type StatusPagamento = "imobiliaria" | "ok" | "pendente";

/** Status do selo da maquete: Pela imobiliária / Conta própria ✓ / Falta dados bancários. */
export function statusPessoa(
  p: Pick<PagamentoPessoa, "modo" | "completo" | "origem">,
): StatusPagamento {
  if (p.origem !== "nenhum" && p.modo === "imobiliaria") return "imobiliaria";
  return p.origem !== "nenhum" && p.completo ? "ok" : "pendente";
}

export const STATUS_LABEL: Record<StatusPagamento, string> = {
  imobiliaria: "Pela imobiliária",
  ok: "Conta própria ✓",
  pendente: "Falta dados bancários",
};

/** Texto curto da conta para o resumo: "PIX CPF ***8901" ou "Banco X · ag 1234 · cc 98765-4". */
export function resumoConta(d: DadosBancarios): string {
  const partes: string[] = [];
  if (d.pix_chave) {
    const tipo = PIX_TIPOS.find((p) => p.value === d.pix_tipo)?.label ?? "";
    partes.push(`PIX ${tipo} ${d.pix_chave}`.replace(/\s+/g, " ").trim());
  }
  if (d.banco || d.agencia || d.conta) {
    const conta = [
      d.banco,
      d.agencia && `ag ${d.agencia}`,
      d.conta && `${d.tipo_conta === "poupanca" ? "cp" : "cc"} ${d.conta}`,
    ]
      .filter(Boolean)
      .join(" · ");
    if (conta) partes.push(conta);
  }
  return partes.join(" | ");
}

const PAPEL_EXTRA: Record<string, string> = {
  gestor: "Gestor",
  team_leader: "Team Leader",
  corretor_captador: "Corretor captador",
  corretor_vendedor: "Corretor vendedor",
  outro: "Outro",
};

type EquipeVenda = {
  corretor_captador_id?: string | null;
  corretor_vendedor_id?: string | null;
  lider_captador_id?: string | null;
  lider_vendedor_id?: string | null;
  indicador_captador_id?: string | null;
  indicador_vendedor_id?: string | null;
};

/** Papel(is) de cada pessoa na etapa Equipe, para o resumo "Como cada um vai receber". */
export function papeisDaEquipe(
  sale: EquipeVenda,
  extras: { user_id?: string | null; papel?: string | null; lado?: string | null }[],
): Map<string, string[]> {
  const mapa = new Map<string, string[]>();
  const add = (uid: string | null | undefined, papel: string) => {
    if (!uid) return;
    const atual = mapa.get(uid) ?? [];
    if (!atual.includes(papel)) atual.push(papel);
    mapa.set(uid, atual);
  };
  add(sale.corretor_captador_id, "Corretor captador");
  add(sale.lider_captador_id, "Gestor/TL do captador");
  add(sale.indicador_captador_id, "Indicador do captador");
  add(sale.corretor_vendedor_id, "Corretor vendedor");
  add(sale.lider_vendedor_id, "Gestor/TL do vendedor");
  add(sale.indicador_vendedor_id, "Indicador do vendedor");
  extras.forEach((e) => {
    const base = PAPEL_EXTRA[e.papel ?? ""] ?? "Outro";
    const lado = e.lado === "captador" || e.lado === "vendedor" ? ` (${e.lado})` : "";
    add(e.user_id, base + lado);
  });
  return mapa;
}

// ---------------------------------------------------------------------------------------------------
// Tela "Dados bancários da equipe" (t_c5e5da08, F2 da spec t_e86e5e32): só leitura. A RLS de
// corretor_dados_pagamento decide quem vê (F1: admin, super_admin, financeiro e jurídico veem a
// imobiliária inteira); aqui só junta nomes + cadastros, ordena e filtra pela busca.

/** Situação de cada pessoa na lista: sem linha no cadastro, paga pela imobiliária ou conta própria. */
export type SituacaoBancaria = "sem_cadastro" | "imobiliaria" | "conta";

export type PessoaBancaria = DadosBancarios & {
  user_id: string;
  nome: string;
  situacao: SituacaoBancaria;
};

/** Texto para comparar na busca: sem acento, sem caixa e sem espaços repetidos. */
export function normalizarBusca(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Linha de profiles com formato inesperado = leitura com erro (nunca some da lista sem aviso). */
function perfilValido(p: unknown): p is { id: string; nome: string | null } {
  const r = p as { id?: unknown; nome?: unknown } | null;
  return !!r && typeof r.id === "string" && (r.nome === null || typeof r.nome === "string");
}
function cadastroValido(c: unknown): c is Record<string, unknown> & { user_id: string } {
  const r = c as { user_id?: unknown; recebe_pela_imobiliaria?: unknown } | null;
  return !!r && typeof r.user_id === "string" && typeof r.recebe_pela_imobiliaria === "boolean";
}

/**
 * Junta as pessoas ATIVAS (perfis já filtrados por ativo=true) com o cadastro bancário de cada uma.
 * Cadastro de quem não está na lista de ativos fica de fora (pessoa inativa não aparece).
 * Ordem alfabética pelo nome (pt-BR, sem diferenciar acento/caixa). Formato inesperado → lança.
 */
export function montarListaBancaria(perfis: unknown[], cadastros: unknown[]): PessoaBancaria[] {
  if (!perfis.every(perfilValido) || !cadastros.every(cadastroValido))
    throw new Error("Resposta fora do formato esperado.");
  const porUsuario = new Map(cadastros.map((c) => [c.user_id, c]));
  return perfis
    .map((p): PessoaBancaria => {
      const c = porUsuario.get(p.id);
      const nome = (p.nome ?? "").trim() || "Sem nome";
      if (!c) return { ...DADOS_VAZIOS, user_id: p.id, nome, situacao: "sem_cadastro" };
      if (c.recebe_pela_imobiliaria === true)
        return { ...DADOS_VAZIOS, user_id: p.id, nome, situacao: "imobiliaria" };
      // Documento (CPF/CNPJ) não é exibido nesta lista (spec §13, pergunta 4): continua na venda.
      return { ...normalizarDados(c), documento: "", user_id: p.id, nome, situacao: "conta" };
    })
    .sort(
      (a, b) =>
        a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }) ||
        a.user_id.localeCompare(b.user_id),
    );
}

/** Filtra pelo nome (sem acento/caixa). Busca vazia devolve a lista inteira. */
export function filtrarPorNome(lista: PessoaBancaria[], busca: string): PessoaBancaria[] {
  const q = normalizarBusca(busca);
  if (!q) return lista;
  return lista.filter((p) => normalizarBusca(p.nome).includes(q));
}

export const TIPO_CONTA_LABEL: Record<TipoConta, string> = {
  corrente: "corrente",
  poupanca: "poupança",
};

/** Payload jsonb para salvar_meus_dados_pagamento_venda (sem espaços extras, vazio = null no banco). */
export function payloadDados(d: DadosBancarios): Record<string, string> {
  const out: Record<string, string> = {};
  (Object.keys(d) as (keyof DadosBancarios)[]).forEach((k) => {
    const v = d[k].trim();
    if (v) out[k] = v;
  });
  return out;
}
