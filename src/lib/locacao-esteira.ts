// Esteira da Locação (t_6e44104e, pedido de Denis 03/12/2026): visão de acompanhamento igual à da venda
// (src/lib/esteira-resumo.ts). Regras puras: a lista vem de locacao_lista, que já aplica locacao_pode_ver
// (corretor = as suas; gestor/TL = equipe; papéis da locação, gerência e financeiro = organização).
// A tela não amplia nem corta esse acesso.
import {
  ETAPAS,
  PAPEL_LABEL,
  diasParado,
  type EtapaLocacao,
  type Locacao,
  type PapelLocacao,
} from "@/lib/locacao";

/** Etapas da esteira: tudo antes da Comissão (a Comissão tem aba própria). */
export const ETAPAS_ESTEIRA = ETAPAS.filter((e) => e.key !== "comissao");
const NA_ESTEIRA = new Set<EtapaLocacao>(ETAPAS_ESTEIRA.map((e) => e.key));

export function naEsteira(l: Pick<Locacao, "situacao" | "etapa">): boolean {
  return l.situacao === "ativa" && NA_ESTEIRA.has(l.etapa);
}

/** De quem é a vez na etapa (papel de ETAPAS; a Conferência segue o que ETAPAS disser). */
export function papelDaVez(e: EtapaLocacao): PapelLocacao {
  return ETAPAS.find((x) => x.key === e)?.papel ?? "corretor";
}

/** Opções do filtro "Vez de quem": papéis que têm etapa na esteira, na ordem das etapas. */
export const VEZ_OPCOES: { papel: PapelLocacao; label: string }[] = [
  ...new Set(ETAPAS_ESTEIRA.map((e) => e.papel)),
].map((papel) => ({ papel, label: PAPEL_LABEL[papel] }));

export function etapasDaVez(papel: string): EtapaLocacao[] {
  return ETAPAS_ESTEIRA.filter((e) => e.papel === papel).map((e) => e.key);
}

export type ResumoEtapaEsteira = { etapa: EtapaLocacao; quantidade: number; aluguel: number };

/** Total e por etapa (quantidade + aluguel somado), como o VGV da venda. Etapas vazias ficam de fora. */
export function resumoEsteiraLocacao(lista: Locacao[]): {
  total: { quantidade: number; aluguel: number };
  porEtapa: ResumoEtapaEsteira[];
} {
  const daEsteira = lista.filter(naEsteira);
  const porEtapa = ETAPAS_ESTEIRA.map((e) => {
    const da = daEsteira.filter((l) => l.etapa === e.key);
    return {
      etapa: e.key,
      quantidade: da.length,
      aluguel: da.reduce((a, l) => a + (Number(l.aluguel) || 0), 0),
    };
  }).filter((r) => r.quantidade > 0);
  return {
    total: porEtapa.reduce(
      (a, r) => ({ quantidade: a.quantidade + r.quantidade, aluguel: a.aluguel + r.aluguel }),
      { quantidade: 0, aluguel: 0 },
    ),
    porEtapa,
  };
}

/** Chip "todas" lista a esteira inteira; os outros só a própria etapa. */
export function linhaNoChipDaEsteiraLocacao(etapa: string, chip: string): boolean {
  return chip === "todas" || etapa === chip;
}

const semAcento = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Busca por código, candidato, endereço/complemento ou corretor (sem acento e sem maiúscula). */
export function buscaNaLocacao(l: Locacao, termo: string): boolean {
  const t = semAcento(termo.trim());
  if (!t) return true;
  return [l.codigo, l.candidato.nome, l.endereco, l.complemento ?? "", l.corretorNome].some((x) =>
    semAcento(x ?? "").includes(t),
  );
}

export type FiltroEsteira = { chip: string; vez: string; busca: string };

/** Linhas da esteira com chip, vez e busca; mais tempo parado primeiro (como a venda). */
export function filtrarEsteira(
  lista: Locacao[],
  f: FiltroEsteira,
  agora: Date = new Date(),
): Locacao[] {
  const daVez = f.vez !== "todas" ? new Set(etapasDaVez(f.vez)) : null;
  return lista
    .filter(naEsteira)
    .filter((l) => linhaNoChipDaEsteiraLocacao(l.etapa, f.chip))
    .filter((l) => !daVez || daVez.has(l.etapa))
    .filter((l) => buscaNaLocacao(l, f.busca))
    .sort((a, b) => diasParado(b.etapaDesde, agora) - diasParado(a.etapaDesde, agora));
}
