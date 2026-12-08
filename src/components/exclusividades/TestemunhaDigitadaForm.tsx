import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import {
  salvarTestemunhaManual,
  testemunhaManualErros,
  type TestemunhaManual,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";

const VAZIO: TestemunhaManual = { nome: "", cpf: "", email: "" };

/**
 * t_e0053841 (F4): o CPF legado NUNCA entra no estado do formulário. Sem editar, nada é salvo e o PDF
 * continua com o que já estava; ao salvar (nome/e-mail mudaram = pode ser outra pessoa), o CPF vai
 * vazio: o CPF antigo não passa para quem substituiu a testemunha.
 */
const semCpf = (g: TestemunhaManual | null): TestemunhaManual =>
  g ? { nome: g.nome, cpf: "", email: g.email } : VAZIO;

/**
 * Formulário de UMA testemunha digitada (1 ou 2). Usado no captador sem CRECI (testemunha 2) e no
 * captador que também é proprietário (testemunhas 1 e 2, t_77132312). O banco valida tudo de novo.
 */
export function TestemunhaDigitadaForm({
  db,
  captureId,
  qual,
  testemunhas,
  donos,
  dica,
  onChange,
}: {
  db: SupabaseClient;
  captureId: string;
  qual: 1 | 2;
  testemunhas: TestemunhasCaptacao;
  /** CPFs dos proprietários (parte do contrato não é testemunha). */
  donos: string[];
  dica: string;
  onChange: (t: TestemunhasCaptacao | null) => void;
}) {
  const t = testemunhas;
  const gravado = (qual === 1 ? t.manual1 : t.manual) ?? null;
  const [m, setM] = useState<TestemunhaManual>(semCpf(gravado));
  const [tocado, setTocado] = useState(false);
  const [busy, setBusy] = useState(false);
  // Recarrega só quando o valor gravado muda (não a cada novo objeto da resposta).
  const salvo = JSON.stringify(gravado);
  useEffect(() => {
    setM(semCpf(JSON.parse(salvo) as TestemunhaManual | null));
    setTocado(false);
  }, [captureId, salvo]);

  const erros = testemunhaManualErros(m, t, { qual, donos });
  const mudou = m.nome !== (gravado?.nome ?? "") || m.email !== (gravado?.email ?? "");

  return (
    <form
      className="grid gap-2 rounded-md border p-3 sm:grid-cols-2"
      data-testid={`testemunha-${qual}-manual`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTocado(true);
        if (erros.length) return;
        setBusy(true);
        salvarTestemunhaManual(db, captureId, qual, { ...m, cpf: "" })
          .then((r) => {
            onChange(r);
            toast.success(`Testemunha ${qual} salva.`);
          })
          .catch((err) =>
            toast.error(errorMessage(err, `Não foi possível salvar a testemunha ${qual}`)),
          )
          .finally(() => setBusy(false));
      }}
    >
      <p className="font-medium sm:col-span-2">Testemunha {qual} (digite)</p>
      {/* t_e0053841 (F4): só nome + e-mail; a Clicksign pede o CPF à testemunha ao assinar. */}
      {(
        [
          ["nome", "Nome completo", "text"],
          ["email", "E-mail (recebe o link da assinatura)", "email"],
        ] as const
      ).map(([k, label, type]) => (
        <div key={k} className="space-y-1">
          <Label htmlFor={`t${qual}-${k}`}>{label}</Label>
          <Input
            id={`t${qual}-${k}`}
            type={type}
            inputMode={k === "email" ? "email" : undefined}
            maxLength={k === "email" ? 254 : 200}
            value={m[k]}
            disabled={busy}
            onChange={(e) => setM((cur) => ({ ...cur, [k]: e.target.value }))}
          />
        </div>
      ))}
      {tocado && erros.length > 0 && (
        <p role="alert" className="text-amber-900 sm:col-span-2">
          Falta: {erros.join(", ")}.
        </p>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={busy || !mudou}>
          Salvar testemunha {qual}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">{dica}</p>
    </form>
  );
}
