import { type ReactNode } from "react";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { EscolhaDataCard, chaveDeData, dataDeChave } from "@/components/agenda/EscolhaDataCard";
import { diaLongo, hora, isoSaoPaulo, dataCurta } from "@/lib/vouchers-fotos";
import type { BlocoFoto, DiaFotos, GradeFotosDados } from "@/lib/grade-fotos";

const tons = {
  livre: "bg-emerald-100 text-emerald-950",
  pendente: "bg-amber-100 text-amber-950",
  reservado: "bg-blue-100 text-blue-950",
  indisponivel: "bg-slate-100 text-slate-800",
};
const rotulos = {
  livre: "Livre",
  pendente: "Pendente",
  reservado: "Reservado",
  indisponivel: "Indisponível",
};
export function EstadoFoto({ estado }: { estado: BlocoFoto["estado"] }) {
  return (
    <span className={`inline-block rounded-md px-2 py-1 text-sm font-semibold ${tons[estado]}`}>
      {rotulos[estado]}
    </span>
  );
}
function contagem(d: DiaFotos) {
  return `${d.livres} ${d.livres === 1 ? "fixo livre" : "fixos livres"} · ${d.pendentes} ${d.pendentes === 1 ? "pendente" : "pendentes"} · ${d.reservas} ${d.reservas === 1 ? "reserva" : "reservas"}`;
}

/** Sem detalhes privados. F3 fornece a seleção de um bloco livre e o formulário abaixo da lista. */
export function GradeFotos({
  grade,
  dia,
  onDia,
  onLivre,
  children,
  aPartirDe,
}: {
  grade: GradeFotosDados;
  dia: string;
  onDia: (d: string) => void;
  onLivre?: (b: BlocoFoto) => void;
  children?: ReactNode;
  aPartirDe?: string;
}) {
  const dias = new Map(grade.dias.map((d) => [d.data, d]));
  const atual = dias.get(dia)!;
  const marca = (fn: (d: DiaFotos) => boolean) =>
    grade.dias.filter(fn).map((d) => dataDeChave(d.data));
  const selecionado = dataDeChave(dia);
  const calendario = (
    <Calendar
      mode="single"
      showOutsideDays={false}
      today={dataDeChave(grade.hoje)}
      selected={selecionado}
      month={selecionado}
      onMonthChange={(date) => onDia(chaveDeData(date))}
      onSelect={(date) => date && onDia(chaveDeData(date))}
      startMonth={aPartirDe ? dataDeChave(aPartirDe) : undefined}
      disabled={aPartirDe ? { before: dataDeChave(aPartirDe) } : undefined}
      className="mx-auto p-0 [--cell-size:44px] [&_button]:size-11! [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-primary [&_button[data-selected-single=true]]:ring-2 [&_button[data-selected-single=true]]:ring-inset [&_button[data-selected-single=true]]:ring-primary"
      labels={{
        labelPrevious: () => "Mês anterior",
        labelNext: () => "Próximo mês",
        labelDayButton: (date) => {
          const k = chaveDeData(date),
            d = dias.get(k);
          return `${dataCurta(k)} · ${d ? contagem(d) : "Consultar horários"}`;
        },
      }}
      modifiers={{
        livre: marca((d) => d.livres > 0),
        pendente: marca((d) => !d.livres && d.pendentes > 0),
        reservado: marca((d) => !d.livres && !d.pendentes && d.reservas > 0),
        pedidos: marca((d) => d.pendentes > 0),
        reservas: marca((d) => d.reservas > 0),
      }}
      modifiersClassNames={{
        livre: "[&_button]:bg-emerald-100! [&_button]:text-emerald-950!",
        pendente: "[&_button]:bg-amber-100! [&_button]:text-amber-950!",
        reservado: "[&_button]:bg-blue-100! [&_button]:text-blue-950!",
        pedidos:
          "before:pointer-events-none before:absolute before:bottom-1 before:left-3 before:z-10 before:size-1.5 before:rounded-full before:bg-amber-800",
        reservas:
          "after:pointer-events-none after:absolute after:bottom-1 after:right-3 after:z-10 after:size-1.5 after:rounded-full after:bg-blue-800",
      }}
    />
  );
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-4">
      <div className="min-w-0 flex-[1_1_340px] [&>div>div:last-child]:px-0">
        <EscolhaDataCard selected={dia} onSelect={onDia} calendario={calendario}>
          <div className="flex flex-wrap justify-center gap-2" aria-label="Legenda dos horários">
            <EstadoFoto estado="livre" />
            <EstadoFoto estado="pendente" />
            <EstadoFoto estado="reservado" />
          </div>
          <p className="px-3 text-center text-sm">
            Pontos: âmbar para pedidos e azul para reservas. Selecione a data para consultar.
          </p>
        </EscolhaDataCard>
      </div>
      <section
        aria-label="Agenda do dia"
        className="min-w-0 flex-[2_1_340px] space-y-3 rounded-xl border bg-card p-4 text-card-foreground"
      >
        <h2 className="text-lg font-semibold first-letter:uppercase">
          {diaLongo(isoSaoPaulo(dia, "12:00"))}
        </h2>
        <p className="text-sm">Horário de São Paulo · Sessões de 2 horas</p>
        <p role="status" className="font-medium tabular-nums">
          {contagem(atual)}
        </p>
        {!atual.blocos.length && (
          <p>
            Não há horários fixos.
            {onLivre && atual.personalizado ? " Você pode solicitar outro horário." : ""}
          </p>
        )}
        <ul className="divide-y tabular-nums">
          {atual.blocos.map((b, i) => (
            <li key={b.inicio}>
              {i === 2 && atual.pausa && (
                <p className="rounded-md bg-muted p-2 text-sm">12:00–14:00 · Sem horário fixo</p>
              )}
              <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-2">
                <strong>
                  {hora(b.inicio)}–{hora(b.fim)}
                </strong>
                {b.estado === "livre" && onLivre && grade.aberta ? (
                  <Button
                    className="min-h-11"
                    onClick={() => onLivre(b)}
                    aria-label={`Pedir sessão às ${hora(b.inicio)}`}
                  >
                    Livre · Pedir sessão
                  </Button>
                ) : (
                  <EstadoFoto estado={b.estado} />
                )}
              </div>
              {b.estado === "indisponivel" && (
                <p className="pb-2 text-sm">
                  {
                    {
                      ocupado: "Há um bloqueio ou compromisso nesse período.",
                      passado: "Horário já iniciado.",
                      fechado: "Agenda fechada.",
                    }[b.motivo as "ocupado" | "passado" | "fechado"]
                  }
                </p>
              )}
            </li>
          ))}
        </ul>
        {atual.fechamento > 0 && (
          <p className="text-sm">Sem horários fixos a partir das {atual.fechamento}h.</p>
        )}
        {children}
      </section>
    </div>
  );
}
