/**
 * Contrato do corretor v2 — F2 (cartão t_070d6985; SPEC t_3fcef02a §5/§9): editar o percentual (40/45/60/70) e o
 * prazo final (só 60/70) de uma pessoa. Grava por `contrato_corretor_percentual_salvar` (F1, publicada): o banco
 * confere o papel (admin/super_admin da imobiliária da sessão), o alvo e as regras; aqui a tela só evita pedidos
 * que o banco recusaria e explica o que falta em português simples.
 */
import { useLayoutEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { editarData } from "@/lib/data-mascara";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const PERCENTUAIS = [40, 45, 60, 70] as const;
export type Percentual = (typeof PERCENTUAIS)[number];
export const temPrazoFinal = (p: number | null | undefined) => p === 60 || p === 70;

/** O que o diálogo precisa da pessoa (cópia fixada ao abrir: a lista pode ser relida por trás). */
export type AlvoPercentual = {
  user_id: string;
  nome: string;
  data_contrato: string | null;
  percentual: Percentual | null;
  prazo_final: string | null;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pt = (iso: string | null) =>
  iso && ISO.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
function isoDoCampo(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const data = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Texto fixo por tipo de recusa; nunca repete a mensagem do servidor. */
function mensagemErro(code: string | undefined): string {
  if (code === "42501") return "Você não tem permissão para editar este contrato.";
  if (code === "22023")
    return "O banco não aceitou estes dados. Confira o percentual e o prazo final.";
  return "Não consegui salvar. Confira a internet e toque em Salvar de novo.";
}

function CampoPrazo({ valor, aoMudar }: { valor: string; aoMudar: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current !== null && ref.current && document.activeElement === ref.current) {
      ref.current.setSelectionRange(cursor.current, cursor.current);
    }
    cursor.current = null;
  });
  return (
    <label className="block text-sm font-medium">
      Prazo final
      <input
        ref={ref}
        aria-label="Prazo final"
        data-testid="campo-prazo-final"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder="dd/mm/aaaa"
        className="mt-1 block min-h-12 w-full rounded-lg border px-3 text-base"
        value={valor}
        onChange={(e) => {
          const r = editarData(valor, e.target.value, e.target.selectionStart);
          cursor.current = r.cursor;
          if (r.valor === valor) {
            e.target.value = valor;
            e.target.setSelectionRange(r.cursor, r.cursor);
          }
          aoMudar(r.valor);
        }}
      />
    </label>
  );
}

export function EditarPercentual({
  alvo,
  db,
  aoFechar,
  aoSalvar,
}: {
  alvo: AlvoPercentual;
  db: SupabaseClient;
  aoFechar: () => void;
  aoSalvar: (nome: string) => void;
}) {
  const [percentual, setPercentual] = useState<Percentual | null>(alvo.percentual);
  const [prazo, setPrazo] = useState(pt(alvo.prazo_final));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const comPrazo = temPrazoFinal(percentual);
  const prazoIso = comPrazo && prazo ? isoDoCampo(prazo) : null;
  const prazoInvalido = comPrazo && !!prazo && !prazoIso;
  const prazoAntesDoInicio =
    !!prazoIso &&
    !!alvo.data_contrato &&
    ISO.test(alvo.data_contrato) &&
    prazoIso < alvo.data_contrato;
  const podeSalvar = percentual !== null && !prazoInvalido && !prazoAntesDoInicio && !salvando;
  // R6: tinha prazo final (60/70) e vai para 40/45 → o prazo será apagado; pede confirmação antes.
  const apagaPrazo = !!alvo.prazo_final && percentual !== null && !comPrazo;

  const gravar = async () => {
    if (percentual === null || !PERCENTUAIS.includes(percentual)) return;
    setSalvando(true);
    setErro(null);
    try {
      const { error } = await db.rpc("contrato_corretor_percentual_salvar", {
        _user: alvo.user_id,
        _percentual: percentual,
        _prazo_final: comPrazo ? prazoIso : null,
      });
      if (error) {
        setErro(mensagemErro((error as { code?: string }).code));
        setSalvando(false);
        return;
      }
      setSalvando(false);
      aoSalvar(alvo.nome);
    } catch {
      setErro(mensagemErro(undefined));
      setSalvando(false);
    }
  };
  const tocarSalvar = () => {
    if (!podeSalvar) return;
    if (apagaPrazo) setConfirmar(true);
    else void gravar();
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(aberto) => {
          if (!aberto && !salvando) aoFechar();
        }}
      >
        <DialogContent data-testid="editar-percentual" className="max-md:w-[calc(100%-1.5rem)]">
          <DialogHeader>
            <DialogTitle>{alvo.nome}</DialogTitle>
            <DialogDescription>
              {alvo.data_contrato ? `Início: ${pt(alvo.data_contrato)}` : "Sem data de início"}
            </DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Percentual</legend>
            <div className="grid grid-cols-4 gap-2">
              {PERCENTUAIS.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={percentual === p}
                  data-testid={`pct-${p}`}
                  onClick={() => {
                    setPercentual(p);
                    setErro(null);
                  }}
                  className={`min-h-12 rounded-lg border text-base font-semibold ${percentual === p ? "border-blue-700 bg-blue-700 text-white" : "bg-white"}`}
                >
                  {p}%
                </button>
              ))}
            </div>
          </fieldset>
          {percentual === null && (
            <p className="text-sm text-red-700" data-testid="falta-percentual">
              Falta escolher o percentual.
            </p>
          )}
          {percentual !== null && !comPrazo && (
            <p className="text-sm text-slate-600" data-testid="sem-prazo-final">
              {percentual}%: contrato sem prazo final.
            </p>
          )}
          {comPrazo && (
            <div className="space-y-1">
              <CampoPrazo valor={prazo} aoMudar={setPrazo} />
              <p className="text-xs text-slate-600">Digite só os números, ex.: 31122027.</p>
              {!prazo && (
                <p className="text-sm text-amber-800" data-testid="falta-prazo">
                  Falta o prazo final ({percentual}%). Pode salvar agora e completar depois.
                </p>
              )}
              {prazoInvalido && (
                <p role="alert" className="text-sm text-red-700">
                  Confira o prazo final: use dd/mm/aaaa com uma data que existe.
                </p>
              )}
              {prazoAntesDoInicio && (
                <p role="alert" className="text-sm text-red-700">
                  O prazo final precisa ser no dia do início ou depois ({pt(alvo.data_contrato)}).
                </p>
              )}
            </div>
          )}
          {erro && (
            <p
              role="alert"
              data-testid="erro-salvar"
              className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm"
            >
              {erro}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-12"
              disabled={salvando}
              onClick={aoFechar}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              className="min-h-12"
              data-testid="salvar-percentual"
              disabled={!podeSalvar}
              onClick={tocarSalvar}
            >
              {salvando ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmar}
        onOpenChange={setConfirmar}
        title="Apagar o prazo final?"
        description={`O prazo final será apagado. Com ${percentual ?? ""}% o contrato não tem prazo final.`}
        confirmLabel="Apagar e salvar"
        destructive
        testId="confirmar-apagar-prazo"
        onConfirm={() => void gravar()}
      />
    </>
  );
}
