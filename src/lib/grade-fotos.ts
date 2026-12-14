import { z } from "zod";
import { chaveDia, dataCurta, hora, somarDias } from "./vouchers-fotos";
import { fotosDb } from "./vouchers-fotos-module";

const instante = z.iso.datetime({ offset: true });
const bloco = z.object({
  inicio: instante,
  fim: instante,
  estado: z.enum(["livre", "pendente", "reservado", "indisponivel"]),
  motivo: z.enum(["livre", "pendente", "reservado", "passado", "fechado", "ocupado"]),
});
const quantidade = z.int().nonnegative();
const dia = z.object({
  data: z.iso.date(),
  pausa: z.boolean(),
  fechamento: quantidade,
  personalizado: z.boolean(),
  livres: quantidade,
  pendentes: quantidade,
  reservas: quantidade,
  blocos: z.array(bloco),
});
const grade = z.object({
  automatica: z.boolean(),
  hoje: z.iso.date(),
  agora: instante,
  fotografo_valido: z.boolean(),
  aberta: z.boolean(),
  dias: z.array(dia),
});
export type GradeFotosDados = z.infer<typeof grade>;
export type DiaFotos = z.infer<typeof dia>;
export type BlocoFoto = z.infer<typeof bloco>;

/** Projeção pública de F1. Nunca completar uma leitura parcial com vagas locais. */
export async function lerGradeFotos(de: string, ate: string, signal: AbortSignal) {
  const { data, error } = await fotosDb
    .rpc("photo_grade", { _de: de, _ate: ate })
    .abortSignal(signal);
  if (error) throw error;
  const g = grade.parse(data);
  if (chaveDia(g.agora) !== g.hoje || (g.aberta && !g.fotografo_valido))
    throw new Error("Configuração inconsistente");
  if (!g.automatica) return g;
  if (!g.dias.length || g.dias.at(-1)?.data !== ate) throw new Error("Janela incompleta");
  for (const [i, d] of g.dias.entries()) {
    const semana = new Date(`${d.data}T12:00Z`).getUTCDay();
    const horas =
      semana === 0 ? [] : semana === 6 ? ["08:00", "10:00"] : ["08:00", "10:00", "14:00", "16:00"];
    const fechamento = semana === 0 ? 0 : semana === 6 ? 12 : 18;
    if (
      d.data !== somarDias(de, i) ||
      d.pausa !== (horas.length === 4) ||
      d.fechamento !== fechamento ||
      d.blocos.length !== horas.length ||
      d.livres !== d.blocos.filter((b) => b.estado === "livre").length ||
      (!g.aberta && (d.livres || d.personalizado))
    )
      throw new Error("Dia incompleto");
    d.blocos.forEach((b, j) => {
      if (
        chaveDia(b.inicio) !== d.data ||
        hora(b.inicio) !== horas[j] ||
        Date.parse(b.fim) - Date.parse(b.inicio) !== 7200000 ||
        (b.estado === "livre" && Date.parse(b.inicio) <= Date.parse(g.agora)) ||
        (b.estado === "indisponivel"
          ? !["passado", "fechado", "ocupado"].includes(b.motivo)
          : b.motivo !== b.estado)
      )
        throw new Error("Bloco inconsistente");
    });
  }
  return g;
}
export function intervaloFoto({ inicio, fim }: { inicio: string; fim: string }) {
  const a = dataCurta(chaveDia(inicio)),
    b = dataCurta(chaveDia(fim));
  return a === b
    ? `${a} · ${hora(inicio)}–${hora(fim)}`
    : `${a} às ${hora(inicio)} → ${b} às ${hora(fim)}`;
}
export const cruza = (a: { inicio: string; fim: string }, b: { inicio: string; fim: string }) =>
  Date.parse(a.inicio) < Date.parse(b.fim) && Date.parse(b.inicio) < Date.parse(a.fim);
