import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cruza, intervaloFoto } from "@/lib/grade-fotos";
import { isoSaoPaulo, somarDias, dataCurta } from "@/lib/vouchers-fotos";
import type { AgendaAtual, Bloqueio } from "@/lib/agenda-fotografo";

export type AlterarBloqueio =
  | { tipo: "dia"; dia: string }
  | { tipo: "periodo"; inicio: string; fim: string }
  | { tipo: "remover"; id: string };
type Props = { dados: AgendaAtual; salvar: (a: AlterarBloqueio) => void; ocupado: boolean };
export function BloqueiosFotos(props: Props) {
  const {
    dados: { dia, grade, perfil, faixas },
  } = props;
  const intervalo = {
    inicio: isoSaoPaulo(dia, "00:00"),
    fim: isoSaoPaulo(somarDias(dia, 1), "00:00"),
  };
  const bloqueios = faixas.filter((f) => cruza(f, intervalo));
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Bloqueios</h3>
      {dia >= grade.hoje && perfil.fotografo_id && (
        <div className="flex flex-wrap gap-2">
          <Editar {...props} tipo="dia" />
          <Editar {...props} tipo="periodo" />
        </div>
      )}
      {!bloqueios.length ? (
        <p className="text-sm">Nenhum bloqueio neste dia.</p>
      ) : (
        <ul className="divide-y">
          {bloqueios.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="tabular-nums">
                {f.grupo ? "Dia · " : ""}
                {intervaloFoto(f)}
              </span>
              <Editar {...props} tipo="remover" faixa={f} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function Editar({
  dados: { dia, grade, lista, faixas },
  ocupado,
  salvar,
  tipo,
  faixa,
}: Props & { tipo: AlterarBloqueio["tipo"]; faixa?: Bloqueio }) {
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [ate, setAte] = useState(dia);
  const amanha = somarDias(dia, 1),
    hoje = dia === grade.hoje;
  const titulo =
    tipo === "dia" ? "Bloquear dia" : tipo === "periodo" ? "Bloquear horário" : "Desbloquear";
  const alvo =
    faixa ??
    (tipo === "dia"
      ? {
          inicio: hoje ? grade.agora : isoSaoPaulo(dia, "00:00"),
          fim: isoSaoPaulo(amanha, "00:00"),
        }
      : { inicio: isoSaoPaulo(dia, inicio), fim: isoSaoPaulo(ate, fim) });
  const a = Date.parse(alvo.inicio),
    b = Date.parse(alvo.fim);
  const erro = faixa
    ? ""
    : tipo === "periodo" &&
        (!Number.isFinite(a) ||
          !Number.isFinite(b) ||
          ![dia, amanha].includes(ate) ||
          b <= a ||
          b - a > 16 * 3600000 ||
          b <= Date.parse(grade.agora))
      ? "Informe início e fim em ordem, até 16 horas, com término futuro."
      : faixas.some((f) =>
            tipo === "dia"
              ? f.grupo && Date.parse(f.fim) === b
              : Date.parse(f.inicio) === a && Date.parse(f.fim) === b,
          )
        ? "Esse bloqueio já existe."
        : "";
  const mantidas = lista.filter((s) => cruza(s, alvo));
  const pedidos = mantidas.filter((s) => s.status === "aguardando").length;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={ocupado} className="min-h-11">
          {titulo}
        </Button>
      </DialogTrigger>
      <DialogContent className="[&_button]:min-h-11 [&_button]:min-w-11">
        <DialogTitle className="pr-9">
          {titulo} · {dataCurta(dia)}
        </DialogTitle>
        <DialogDescription>
          {faixa
            ? "Retirar só este bloqueio? Os outros bloqueios e compromissos continuam valendo."
            : tipo === "dia"
              ? `${hoje ? "A partir de agora" : "Dia inteiro"}, inclusive almoço e noite, até 00:00 do dia seguinte.`
              : "Horário de São Paulo. Pode terminar no dia seguinte."}
        </DialogDescription>
        {tipo === "periodo" && (
          <div className="grid gap-3">
            <label>
              Início
              <Input
                className="min-h-11 text-base!"
                value={inicio}
                type="time"
                onChange={(e) => setInicio(e.target.value)}
              />
            </label>
            <label>
              Data final
              <Input
                className="min-h-11 text-base!"
                value={ate}
                type="date"
                min={dia}
                max={amanha}
                onChange={(e) => setAte(e.target.value)}
              />
            </label>
            <label>
              Término
              <Input
                className="min-h-11 text-base!"
                value={fim}
                type="time"
                onChange={(e) => setFim(e.target.value)}
              />
            </label>
          </div>
        )}
        <div role="status">
          {erro || (
            <>
              <strong>{intervaloFoto(alvo)}</strong>
              {!faixa && (
                <p>
                  Compromissos mantidos: {pedidos} pendente(s) e {mantidas.length - pedidos}{" "}
                  reserva(s). Só impede novos pedidos.
                </p>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <Button
            disabled={ocupado || !!erro}
            onClick={() =>
              salvar(
                faixa
                  ? { tipo: "remover", id: faixa.id }
                  : tipo === "dia"
                    ? { tipo, dia }
                    : { tipo: "periodo", inicio: alvo.inicio, fim: alvo.fim },
              )
            }
          >
            Confirmar {faixa ? "desbloqueio" : "bloqueio"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
