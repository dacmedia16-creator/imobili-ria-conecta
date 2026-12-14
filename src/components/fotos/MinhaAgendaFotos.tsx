import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EstadoFoto } from "./GradeFotos";
import { intervaloFoto } from "@/lib/grade-fotos";
import {
  ordenarSessoes,
  quando,
  ROTULO_SESSAO,
  sessaoAtiva,
  type ResumoFotos,
} from "@/lib/vouchers-fotos";
export function MinhaAgendaFotos({
  resumo,
  desmarcar,
  outro,
}: {
  resumo: ResumoFotos;
  desmarcar: (id: string) => void;
  outro: (id: string) => void;
}) {
  const [confirmar, set] = useState("");
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]">
      <h2 className="text-lg font-semibold">Minhas sessões</h2>
      <p>Horário de São Paulo. Ao desmarcar, o voucher volta para você com a mesma validade.</p>
      {resumo.bloqueado_ate ? (
        <p role="alert">
          Após 3 desmarcações em 30 dias, novos pedidos estão bloqueados até{" "}
          {quando(resumo.bloqueado_ate)}.
        </p>
      ) : (
        <p>
          Você tem {resumo.desmarcacoes_30d} de 3 desmarcações em 30 dias. Na terceira, não poderá
          pedir sessões por 7 dias.
        </p>
      )}
      {!resumo.minhas_sessoes.length && <p>Você ainda não tem sessões de fotos.</p>}
      <ul data-testid="minhas-sessoes" className="divide-y">
        {ordenarSessoes(resumo.minhas_sessoes).map((s) => (
          <li key={s.id} className="space-y-2 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="tabular-nums">{intervaloFoto(s)}</strong>
              {sessaoAtiva(s) ? (
                <span>
                  {s.status === "aguardando" ? (
                    <>
                      <EstadoFoto estado="pendente" /> · ainda não reservado
                    </>
                  ) : (
                    <>
                      <EstadoFoto estado="reservado" /> · fotógrafo confirmou
                    </>
                  )}
                </span>
              ) : (
                <span>{ROTULO_SESSAO[s.status]}</span>
              )}
            </div>
            <p>
              {s.imovel ?? "Imóvel"} · {s.voucher_id ? "com voucher" : "sem voucher"}
            </p>
            {s.motivo_cancelamento && <p>Motivo: {s.motivo_cancelamento}</p>}
            {s.status === "recusada" && (
              <Button variant="outline" className="min-h-11" onClick={() => outro(s.capture_id)}>
                Escolher outro horário
              </Button>
            )}
            {sessaoAtiva(s) &&
              (confirmar !== s.id ? (
                <Button variant="outline" className="min-h-11" onClick={() => set(s.id)}>
                  Desmarcar
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <p className="w-full" role="alert">
                    Desmarcar esta sessão?{" "}
                    {resumo.desmarcacoes_30d >= 2 &&
                      "Esta será sua 3ª desmarcação em 30 dias. Novos pedidos ficarão bloqueados por 7 dias."}
                  </p>
                  <Button variant="outline" className="min-h-11" onClick={() => set("")}>
                    Voltar
                  </Button>
                  <Button
                    variant="destructive"
                    className="h-auto min-h-11 whitespace-normal"
                    onClick={() => {
                      set("");
                      desmarcar(s.id);
                    }}
                  >
                    Confirmar desmarcação
                  </Button>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
