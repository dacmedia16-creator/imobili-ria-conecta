import { z } from "zod";
import { contextoFoto, sessao } from "./agenda-fotografo";
import { lerGradeFotos, cruza, type GradeFotosDados } from "./grade-fotos";
import { chaveDia, sessaoAtiva, somarDias, type ResumoFotos } from "./vouchers-fotos";
import { fotosDb } from "./vouchers-fotos-module";

const data = z.iso.date(),
  instante = z.iso.datetime({ offset: true }),
  quantidade = z.int().nonnegative();
const pessoal = z.object({
  hoje: data,
  eh_admin: z.boolean(),
  eh_financeiro: z.boolean(),
  eh_fotografo: z.boolean(),
  fotografo_nome: z.string().nullable(),
  fotografo_id: z.uuid().nullable(),
  valor_sessao: z.number().nonnegative(),
  mes: z.object({
    mes_ref: data,
    assinadas: quantidade,
    meta: quantidade,
    faltam: quantidade,
    vence_em: data,
  }),
  bloqueado_ate: instante.nullable(),
  desmarcacoes_30d: quantidade,
  imoveis: z.array(
    z.object({
      id: z.uuid(),
      imovel: z.string(),
      tem_sessao_aberta: z.boolean(),
      voucher_ja_usado: z.boolean(),
    }),
  ),
  vouchers: z.array(
    z.object({
      id: z.uuid(),
      seq: quantidade,
      mes_ref: data,
      gerado_em: instante,
      vence_em: data,
      status: z.enum(["disponivel", "agendado", "usado", "vencido"]),
      sessao_id: z.uuid().nullable(),
      imovel: z.string().nullable(),
    }),
  ),
  minhas_sessoes: z.array(sessao),
});

// A projeção inclui os demais corretores. Só dá para exigir um piso nos totais,
// mas cada ocupação própria precisa ser compatível com todos os blocos atingidos.
function conferir(resumo: ResumoFotos, g: GradeFotosDados) {
  const ativos = resumo.minhas_sessoes.filter(sessaoAtiva);
  if (g.hoje !== resumo.hoje || (g.fotografo_valido && !resumo.fotografo_id))
    throw Error("Configuração mudou");
  for (const d of g.dias) {
    const doDia = ativos.filter((s) => chaveDia(s.inicio) === d.data);
    if (
      d.pendentes < doDia.filter((s) => s.status === "aguardando").length ||
      d.reservas < doDia.filter((s) => s.status === "confirmada").length ||
      d.pendentes < d.blocos.filter((b) => b.estado === "pendente").length ||
      d.reservas < d.blocos.filter((b) => b.estado === "reservado").length ||
      (d.livres && !d.personalizado)
    )
      throw Error("Totais divergentes");
    for (const b of d.blocos) {
      const s = doDia.find((s) => cruza(s, b));
      if (!s) continue;
      const estado =
        Date.parse(s.inicio) !== Date.parse(b.inicio)
          ? "indisponivel"
          : s.status === "aguardando"
            ? "pendente"
            : "reservado";
      if (estado !== b.estado) throw Error("Ocupação mudou");
    }
  }
}
export async function lerPedidos(uid: string, escolha: string | null, signal: AbortSignal) {
  const org = await contextoFoto(uid, signal);
  const { data, error } = await fotosDb.rpc("photo_meu_resumo").abortSignal(signal);
  if (error) throw error;
  const resumo = pessoal.parse(data);
  if (
    resumo.minhas_sessoes.some((s) => s.corretor_id !== uid) ||
    [resumo.minhas_sessoes, resumo.vouchers, resumo.imoveis].some(
      (lista) => new Set(lista.map((x) => x.id)).size !== lista.length,
    )
  )
    throw Error("Resumo inconsistente");
  const hoje = resumo.hoje;
  const selecionada = escolha && escolha >= hoje ? escolha : null;
  const de =
    selecionada && selecionada > somarDias(hoje, 30) ? selecionada.slice(0, 7) + "-01" : hoje;
  const inicio = performance.now();
  const grade = await lerGradeFotos(de, somarDias(de, 30), signal);
  if (org !== (await contextoFoto(uid, signal))) throw Error("Imobiliária mudou");
  if (grade.automatica) conferir(resumo, grade);
  const dia = selecionada ?? grade.dias.find((d) => d.livres)?.data ?? hoje;
  return { org, resumo, dia, grade, inicio };
}
export type AgendaPessoal = Awaited<ReturnType<typeof lerPedidos>>;
export const agoraSP = (a: AgendaPessoal) =>
  Date.parse(a.grade.agora) + performance.now() - a.inicio;
export type Pedido = { _capture: string; _inicio: string; _voucher: string | null };
export type Acao = { pedido: Pedido; personalizado: boolean } | { desmarcar: string };
export type Conferencia = { acao: Acao; id: string | null; anteriores: Set<string> };

// Sem ID de tentativa no contrato: nunca repetir a escrita nem deduzir sucesso
// de um pedido antigo com os mesmos dados. O histórico pode já trazer a recusa.
export function reconciliar({ acao, id, anteriores }: Conferencia, resumo: ResumoFotos) {
  const lista = resumo.minhas_sessoes;
  if ("desmarcar" in acao) {
    const s = lista.find((s) => s.id === acao.desmarcar);
    if (s?.status === "cancelada" || (!s && id)) return "Sessão desmarcada.";
    if (id) throw Error("Desmarcação não atualizada");
    return "Resposta perdida. Confira Minha agenda antes de desmarcar novamente.";
  }
  const p = acao.pedido;
  const atual = lista.find(
    (s) =>
      !anteriores.has(s.id) &&
      (!id || s.id === id) &&
      s.capture_id === p._capture &&
      Date.parse(s.inicio) === Date.parse(p._inicio) &&
      s.voucher_id === p._voucher,
  );
  if (!atual && id) throw Error("Pedido não atualizado");
  if (!id)
    return atual
      ? "Resposta perdida. Encontramos o pedido em Minha agenda. Confira a situação."
      : "Resposta perdida. Não encontramos o pedido em Minha agenda. Confira antes de pedir novamente.";
  return atual?.status === "aguardando"
    ? "Pedido enviado. Aguarde o aceite do fotógrafo."
    : "Pedido enviado. Confira a situação em Minha agenda.";
}
