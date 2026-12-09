import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Datas de contrato não dependem do idioma do navegador nem do fuso do dispositivo. */
export function dataContratoPt(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [ano, mes, dia] = iso.split("-").map(Number);
  const d = new Date(0);
  d.setUTCFullYear(ano, mes - 1, dia);
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia)
    return "";
  return `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}/${String(ano).padStart(4, "0")}`;
}
export function dataContratoIso(pt: string): string | null {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(pt)) return null;
  const [dia, mes, ano] = pt.split("/").map(Number);
  const iso = `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  return dataContratoPt(iso) === pt ? iso : null;
}
function somaMeses(base: Date, meses: number): Date {
  const ano = base.getUTCFullYear();
  const mes = base.getUTCMonth() + meses;
  const dia = base.getUTCDate();
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(dia, ultimo)));
}
export function resumoContrato(
  data: string,
  prazo: number | null,
  hojeIso: string,
): { renovacao: string; casa: string } | null {
  if (
    !dataContratoPt(data) ||
    !dataContratoPt(hojeIso) ||
    !Number.isInteger(prazo) ||
    prazo! < 1 ||
    prazo! > 120
  )
    return null;
  const inicio = new Date(`${data}T00:00:00Z`);
  const hoje = new Date(`${hojeIso}T00:00:00Z`);
  let k = 1;
  let proxima = somaMeses(inicio, prazo!);
  while (proxima < hoje && k < 12000) proxima = somaMeses(inicio, ++k * prazo!);
  const renovacao = dataContratoPt(proxima.toISOString().slice(0, 10));
  if (inicio > hoje) return { renovacao, casa: `Começa em ${dataContratoPt(data)}` };
  let total =
    (hoje.getUTCFullYear() - inicio.getUTCFullYear()) * 12 +
    hoje.getUTCMonth() -
    inicio.getUTCMonth();
  if (hoje.getUTCDate() < inicio.getUTCDate()) total--;
  const anos = Math.floor(total / 12);
  const meses = total % 12;
  return {
    renovacao,
    casa: `Tempo de casa: ${[anos ? `${anos} ${anos === 1 ? "ano" : "anos"}` : "", meses || !anos ? `${meses} ${meses === 1 ? "mês" : "meses"}` : ""].filter(Boolean).join(" e ")}`,
  };
}
export function hojeContratoSP(): string {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return dataContratoIso(partes) ?? "";
}
export function erroContrato(
  data: string,
  prazo: number | null,
  obrigatorio: boolean,
): string | null {
  if (!data.trim() && prazo === null && !obrigatorio) return null;
  if (!data.trim()) return "Falta a data do contrato.";
  if (!dataContratoIso(data.trim())) return "Informe uma data do contrato válida em dd/mm/aaaa.";
  if (!Number.isInteger(prazo) || prazo! < 1 || prazo! > 120)
    return "Falta o prazo do contrato (de 1 a 120 meses).";
  return null;
}

type Props = {
  id: string;
  data: string;
  onData: (value: string) => void;
  prazo: number | null;
  onPrazo: (value: number | null) => void;
  obrigatorio: boolean;
  podeLimpar?: boolean;
  editar?: boolean;
  /** Limpar data e prazo numa só mudança (evita estado intermediário). */
  onLimpar?: () => void;
  /** Edição de quem está pendente e ninguém mexeu ainda: aviso neutro, não erro. */
  pendenteIntocado?: boolean;
};
export function ContratoUsuarioCampos({
  id,
  data,
  onData,
  prazo,
  onPrazo,
  obrigatorio,
  podeLimpar,
  editar,
  pendenteIntocado,
  onLimpar,
}: Props) {
  const [calendario, setCalendario] = useState(false);
  const selecionada = dataContratoIso(data);
  const [mesVisivel, setMesVisivel] = useState(
    () => selecionada?.slice(0, 7) ?? hojeContratoSP().slice(0, 7),
  );
  const [outro, setOutro] = useState(() => prazo !== null && ![6, 12, 24, 36].includes(prazo));
  const [ano, mes] = mesVisivel.split("-").map(Number);
  const inicioSemana = new Date(Date.UTC(ano, mes - 1, 1)).getUTCDay();
  const dias = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const resumo = selecionada ? resumoContrato(selecionada, prazo, hojeContratoSP()) : null;
  const mensagem = pendenteIntocado ? null : erroContrato(data, prazo, obrigatorio);
  const mudarMes = (passos: number) => {
    const d = new Date(Date.UTC(ano, mes - 1 + passos, 1));
    setMesVisivel(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  };
  return (
    <section
      className="space-y-3 border-t pt-3 sm:rounded-xl sm:border sm:p-3"
      data-testid={`${id}-contrato`}
    >
      <div>
        <Label htmlFor={`${id}-contrato-data`}>
          Data do contrato{" "}
          {obrigatorio && (
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          )}
        </Label>
        <div className="mt-1 flex gap-2">
          <Input
            id={`${id}-contrato-data`}
            inputMode="numeric"
            placeholder="dd/mm/aaaa"
            value={data}
            onChange={(e) => onData(e.target.value)}
            maxLength={10}
            aria-invalid={Boolean(mensagem && data.trim())}
            aria-describedby={`${id}-contrato-hint`}
            className="min-h-11 min-w-0 flex-1"
          />
          <Button
            type="button"
            variant="outline"
            className="h-11 min-w-11"
            aria-label="Abrir calendário do contrato"
            aria-expanded={calendario}
            onClick={() => setCalendario((v) => !v)}
          >
            <CalendarDays className="h-5 w-5" />
          </Button>
        </div>
        <p id={`${id}-contrato-hint`} className="mt-1 text-xs text-muted-foreground">
          Toque no calendário ou informe dia/mês/ano.
        </p>
        {calendario && (
          <div
            className="mt-2 rounded-lg border p-0 sm:p-2"
            role="group"
            aria-label="Calendário do contrato"
          >
            <div className="mb-2 flex items-center justify-between gap-2 p-1 sm:p-0">
              <Button
                type="button"
                variant="outline"
                className="h-11 min-w-11"
                aria-label="Mês anterior"
                onClick={() => mudarMes(-1)}
              >
                ‹
              </Button>
              <span className="text-sm font-semibold capitalize">
                {new Intl.DateTimeFormat("pt-BR", {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                }).format(new Date(Date.UTC(ano, mes - 1, 1)))}
              </span>
              <Button
                type="button"
                variant="outline"
                className="h-11 min-w-11"
                aria-label="Próximo mês"
                onClick={() => mudarMes(1)}
              >
                ›
              </Button>
            </div>
            <div className="grid grid-cols-[repeat(7,minmax(2.75rem,1fr))] text-center text-xs text-muted-foreground">
              {["D", "S", "T", "Q", "Q", "S", "S"].map((dia, i) => (
                <span key={i}>{dia}</span>
              ))}
            </div>
            <div
              data-testid="calendario-dias"
              className="grid grid-cols-[repeat(7,minmax(2.75rem,1fr))] sm:gap-0.5"
            >
              {Array.from({ length: inicioSemana }, (_, i) => (
                <span key={`v${i}`} />
              ))}
              {Array.from({ length: dias }, (_, i) => {
                const iso = `${mesVisivel}-${String(i + 1).padStart(2, "0")}`;
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-label={dataContratoPt(iso)}
                    aria-pressed={selecionada === iso}
                    className="h-11 min-h-11 w-full min-w-11 rounded-md text-sm hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                    onClick={() => {
                      onData(dataContratoPt(iso));
                      setCalendario(false);
                    }}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <div>
        <Label>
          Prazo do contrato{" "}
          {obrigatorio && (
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          )}
        </Label>
        <div className="mt-1 flex flex-wrap gap-2">
          {[6, 12, 24, 36].map((n) => (
            <Button
              key={n}
              type="button"
              variant={!outro && prazo === n ? "default" : "outline"}
              aria-pressed={!outro && prazo === n}
              className="min-h-11"
              onClick={() => {
                setOutro(false);
                onPrazo(n);
              }}
            >
              {n} meses
            </Button>
          ))}
          <Button
            type="button"
            variant={outro ? "default" : "outline"}
            aria-pressed={outro}
            className="min-h-11"
            onClick={() => {
              setOutro(true);
              onPrazo(null);
            }}
          >
            Outro
          </Button>
        </div>
        {outro && (
          <Input
            aria-label="Outro prazo em meses"
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            placeholder="Quantos meses? (1 a 120)"
            className="mt-2 min-h-11"
            value={prazo ?? ""}
            onChange={(e) => onPrazo(e.target.value === "" ? null : Number(e.target.value))}
          />
        )}
      </div>
      {resumo && (
        <div className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-950">
          Próxima renovação: <strong>{resumo.renovacao}</strong>
          <br />
          {resumo.casa}
        </div>
      )}
      {pendenteIntocado && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Contrato pendente: informe a data e o prazo. Se não mexer, os outros dados são salvos e o
          contrato continua pendente.
        </p>
      )}
      {editar && !pendenteIntocado && (
        <p className="text-xs text-muted-foreground">
          Renovou com o mesmo prazo? Não precisa mexer em nada — a próxima renovação se calcula
          sozinha. Mudou o prazo? Edite data e prazo.
        </p>
      )}
      {!obrigatorio && !editar && (
        <p className="text-xs text-muted-foreground">
          Pode deixar para depois — o corretor fica como contrato pendente.
        </p>
      )}
      {mensagem && (
        <p
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          {mensagem}
        </p>
      )}
      {podeLimpar && editar && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          onClick={() => {
            setOutro(false);
            if (onLimpar) onLimpar();
            else {
              onData("");
              onPrazo(null);
            }
          }}
        >
          Limpar contrato (voltar a pendente)
        </Button>
      )}
    </section>
  );
}
