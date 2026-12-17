import { z } from "zod";
import { fotosDb } from "./vouchers-fotos-module";
import { cruza, lerGradeFotos, type GradeFotosDados } from "./grade-fotos";
import { chaveDia, isoSaoPaulo, somarDias, sessaoAtiva, type SessaoFoto } from "./vouchers-fotos";

const acesso = z.object({
  hoje: z.iso.date(),
  eh_admin: z.boolean(),
  eh_fotografo: z.boolean(),
  fotografo_nome: z.string().nullable(),
  fotografo_id: z.string().nullable(),
});
const texto = z.string().nullable();
const periodo = {
  id: z.uuid(),
  inicio: z.iso.datetime({ offset: true }),
  fim: z.iso.datetime({ offset: true }),
};
export const sessao = z
  .object({
    ...periodo,
    status: z.enum(["aguardando", "confirmada", "feita", "recusada", "cancelada"]),
    paga_por: z.enum(["corretor", "imobiliaria"]),
    voucher_id: texto,
    capture_id: z.string(),
    corretor_id: z.string(),
    corretor_nome: texto,
    corretor_telefone: texto,
    imovel: texto,
    endereco: texto,
    valor_congelado: z.number().nullable(),
    cobranca_status: z.enum(["a_cobrar", "cobrado"]).nullable(),
    cobrado_em: texto,
    feita_em: texto,
    cancelada_em: texto,
    cancelada_papel: z.enum(["corretor", "fotografo", "admin"]).nullable(),
    motivo_cancelamento: texto,
  })
  .refine((s) => Date.parse(s.fim) - Date.parse(s.inicio) === 7200000);
const faixa = z
  .object({ ...periodo, tipo: z.literal("bloqueio"), grupo: texto })
  .refine((f) => Date.parse(f.fim) > Date.parse(f.inicio) && (!f.grupo || f.grupo === f.id));
const detalhe = z.object({ faixas: z.array(faixa), sessoes: z.array(sessao) });
export type Bloqueio = z.infer<typeof faixa>;
export type AcessoFoto = z.infer<typeof acesso>;

async function ler(fn: string, signal: AbortSignal, args: Record<string, unknown> = {}) {
  const { data, error } = await fotosDb.rpc(fn, args).abortSignal(signal);
  if (error) throw error;
  return data;
}
export async function contextoFoto(uid: string, signal: AbortSignal) {
  const { data, error } = await fotosDb.auth.getSession();
  if (error || data.session?.user.id !== uid) throw new Error("Sessão mudou");
  return z.uuid().parse(await ler("current_org_id", signal));
}
async function abertos(signal: AbortSignal) {
  const todos: SessaoFoto[] = [];
  let cursor: string | null = null;
  for (;;) {
    const pagina = z
      .array(sessao)
      .max(100)
      .parse(await ler("photo_abertos", signal, { _apos: cursor }));
    if (!pagina.length) return todos.sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
    for (const s of pagina) {
      if (!sessaoAtiva(s) || (cursor && s.id <= cursor)) throw new Error("Página inconsistente");
      todos.push(s);
      cursor = s.id;
    }
  }
}
function conciliar(g: GradeFotosDados, lista: SessaoFoto[], janela: z.infer<typeof detalhe>) {
  const de = g.dias[0].data,
    ate = g.dias.at(-1)!.data;
  const periodo = {
    inicio: isoSaoPaulo(de, "00:00"),
    fim: isoSaoPaulo(somarDias(ate, 1), "00:00"),
  };
  const mapa = new Map(lista.filter((s) => cruza(s, periodo)).map((s) => [s.id, s]));
  for (const s of janela.sessoes.filter(sessaoAtiva)) {
    const outro = mapa.get(s.id);
    if (!outro || s.status !== outro.status || s.inicio !== outro.inicio || s.fim !== outro.fim)
      throw new Error("Sessão mudou");
    mapa.delete(s.id);
  }
  if (mapa.size) throw new Error("Sessão ausente");
  const ativos = janela.sessoes.filter(sessaoAtiva);
  const impedimentos = [
    ...janela.faixas,
    ...janela.sessoes.filter((s) => s.status === "feita"),
    ...ativos,
  ];
  for (const d of g.dias) {
    const noDia = ativos.filter((s) => chaveDia(s.inicio) === d.data);
    if (
      noDia.filter((s) => s.status === "aguardando").length !== d.pendentes ||
      noDia.filter((s) => s.status === "confirmada").length !== d.reservas
    )
      throw new Error("Totais mudaram");
    for (const b of d.blocos) {
      const exato = noDia.find((s) => Date.parse(b.inicio) === Date.parse(s.inicio));
      const esperado = exato
        ? exato.status === "aguardando"
          ? "pendente"
          : "reservado"
        : !g.aberta ||
            Date.parse(b.inicio) <= Date.parse(g.agora) ||
            impedimentos.some((s) => cruza(s, b))
          ? "indisponivel"
          : "livre";
      if (esperado !== b.estado) throw new Error("Grade mudou");
    }
  }
}
export async function lerAgenda(uid: string, escolha: string | null, signal: AbortSignal) {
  const org = await contextoFoto(uid, signal);
  const perfil = acesso.parse(await ler("photo_meu_resumo", signal));
  const designado = perfil.eh_fotografo && perfil.fotografo_id === uid;
  if (!designado && !perfil.eh_admin) return { modo: "negado" } as const;
  const dia = escolha ?? perfil.hoje;
  const de =
    dia >= perfil.hoje && dia <= somarDias(perfil.hoje, 30) ? perfil.hoje : dia.slice(0, 7) + "-01";
  const periodo = { _de: de, _ate: somarDias(de, 30) };
  const grade = await lerGradeFotos(de, periodo._ate, signal);
  if (!grade.automatica) return { modo: "anterior", perfil } as const;
  if (grade.hoje !== perfil.hoje) throw new Error("Dia mudou");
  if (!grade.fotografo_valido && !perfil.eh_admin) return { modo: "negado" } as const;
  const [lista, janela, hist] = await Promise.all([
    abertos(signal),
    ler("photo_agenda_listar", signal, periodo).then((x) => detalhe.parse(x)),
    ler("photo_agenda_listar", signal, {
      _de: somarDias(grade.hoje, -90),
      _ate: somarDias(grade.hoje, 30),
    }).then((x) => detalhe.parse(x)),
  ]);
  if (org !== (await contextoFoto(uid, signal))) throw new Error("Imobiliária mudou");
  conciliar(grade, lista, janela);
  const ids = new Set(lista.map((s) => s.id));
  const historico = new Map<string, SessaoFoto>();
  for (const s of [...hist.sessoes, ...janela.sessoes]) {
    if (sessaoAtiva(s) !== ids.has(s.id)) throw new Error("Histórico mudou");
    if (!sessaoAtiva(s)) historico.set(s.id, s);
  }
  return {
    modo: "auto",
    org,
    dia,
    perfil,
    grade,
    aceita: designado && grade.fotografo_valido,
    lista,
    faixas: janela.faixas,
    historico: [...historico.values()].sort((a, b) => Date.parse(b.inicio) - Date.parse(a.inicio)),
  } as const;
}
export type LeituraAgenda = Awaited<ReturnType<typeof lerAgenda>>;
export type AgendaAtual = Extract<LeituraAgenda, { modo: "auto" }>;
