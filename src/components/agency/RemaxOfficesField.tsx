import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Pill } from "@/components/visual/base";
import { mensagemErro } from "@/lib/errors";
import {
  describeCheck,
  formatOfficeCodes,
  loadRemaxOffices,
  notFoundCodes,
  officeCodesError,
  parseOfficeCodes,
  saveRemaxOffices,
  type OfficeCheck,
} from "@/lib/remax-offices";
import { checkRemaxOffices } from "@/lib/remax-offices.functions";

const db = supabase as unknown as SupabaseClient;

/** Texto de ajuda do campo (o mesmo em Dados da imobiliária e nos cadastros de imobiliária nova). */
export function RemaxOfficesHelp({
  className = "text-xs text-muted-foreground",
}: {
  className?: string;
}) {
  return (
    <p className={className}>
      Mais de um escritório? Separe por vírgula. Onde achar: em remax.com.br, abra a página do seu
      escritório; o código é o número no fim do endereço (ex.: …/remax-unica-escolha-i/
      <strong>63059</strong>).
    </p>
  );
}

/** Campo "Código do escritório RE/MAX" (aceita mais de um). Só renderizado para quem pode editar. */
export function RemaxOfficesField({ canEdit }: { canEdit: boolean }) {
  const check = useServerFn(checkRemaxOffices);
  const [saved, setSaved] = useState<number[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<OfficeCheck[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!canEdit) return;
    loadRemaxOffices(db)
      .then((codes) => {
        setSaved(codes);
        setText(formatOfficeCodes(codes));
      })
      .catch(() => setErro("Não foi possível carregar os códigos RE/MAX."));
  }, [canEdit]);

  if (!canEdit) return null;

  const save = async () => {
    const parsed = parseOfficeCodes(text);
    const invalid = officeCodesError(parsed);
    setChecks([]);
    setErro(invalid);
    if (invalid) return;
    setBusy(true);
    try {
      const novos = parsed.codes.filter((c) => !saved?.includes(c));
      // Confere todos no site (mostra quantos anúncios); só código NOVO inexistente impede salvar.
      const result = parsed.codes.length
        ? (await check({ data: { offices: parsed.codes } })).checks
        : [];
      setChecks(result);
      const faltando = notFoundCodes(result).filter((c) => novos.includes(c));
      if (faltando.length) {
        setErro(
          `Código não encontrado no site RE/MAX: ${faltando.join(", ")}. Confira e tente de novo.`,
        );
        return;
      }
      await saveRemaxOffices(db, parsed.codes);
      const atual = await loadRemaxOffices(db);
      setSaved(atual);
      setText(formatOfficeCodes(atual));
      toast.success("Código do escritório RE/MAX salvo.");
    } catch (error: unknown) {
      setErro(mensagemErro(error, "Não foi possível salvar o código RE/MAX."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 sm:col-span-2" data-testid="remax-offices-field">
      <Label htmlFor="agency-remax-offices">Código do escritório RE/MAX</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="agency-remax-offices"
          inputMode="numeric"
          value={text}
          placeholder="Ex.: 63059, 63060"
          disabled={saved === null || busy}
          onChange={(event) => setText(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          disabled={saved === null || busy}
          onClick={() => void save()}
        >
          {busy ? "Conferindo…" : "Salvar código RE/MAX"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <span>Cadastrados:</span>
        {saved === null ? (
          <span>carregando…</span>
        ) : saved.length === 0 ? (
          <span>nenhum</span>
        ) : (
          saved.map((code) => (
            <Pill key={code} tom="slate">
              {code}
            </Pill>
          ))
        )}
      </div>
      <RemaxOfficesHelp />
      {checks.length > 0 && (
        <ul className="space-y-0.5 text-xs" aria-live="polite">
          {checks.map((c) => (
            <li
              key={c.office}
              className={c.status === "ok" ? "text-emerald-700" : "text-amber-700"}
            >
              {describeCheck(c)}
            </li>
          ))}
        </ul>
      )}
      {erro && (
        <p className="text-xs text-destructive" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}
