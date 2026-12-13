import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Megaphone, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { errorMessage } from "@/lib/errors";
import {
  draftFrom,
  fmtDataBr,
  fmtReais,
  insidePeriod,
  investedInPeriod,
  OBS_MAX,
  PAID_CHANNEL_LABEL,
  PAID_CHANNELS,
  PAID_QTD_LABEL,
  PAID_SCREEN_LABEL,
  paidEntryLabel,
  paidEntryQtdLabel,
  QUAL_MAX,
  validatePaid,
  type PaidChannel,
  type PaidDraft,
  type PaidTrafficEntry,
  type ReportPeriod,
} from "@/lib/paid-traffic";

const db = supabase as unknown as SupabaseClient;
const n = (x: number) => x.toLocaleString("pt-BR");
const campo =
  "h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm md:h-9";

/**
 * Ações de divulgação do imóvel (t_f3f64be0; 7 tipos na SPEC t_68259b16). Só aparece para quem pode lançar
 * (corretor responsável, gestor/TL dele e admin): o banco (RLS) não entrega os lançamentos a mais ninguém, então
 * o valor investido e a observação ficam restritos a quem lança e aos gestores.
 */
export function TrafegoPagoCard({
  listingCode,
  entries,
  period,
  onPeriodChange,
  onChanged,
  aviso,
}: {
  listingCode: string;
  entries: PaidTrafficEntry[];
  period: ReportPeriod;
  onPeriodChange: (p: ReportPeriod) => void;
  onChanged: () => void;
  /** Aviso quando o período escolhido difere da janela dos portais (o total junta os dois). */
  aviso?: string | null;
}) {
  const [editing, setEditing] = useState<PaidTrafficEntry | "novo" | null>(null);
  const [draft, setDraft] = useState<PaidDraft>(() => draftFrom(null, period));
  const [saving, setSaving] = useState(false);
  const [apagar, setApagar] = useState<PaidTrafficEntry | null>(null);
  const investido = investedInPeriod(entries, period);

  const abrir = (e: PaidTrafficEntry | "novo") => {
    setDraft(draftFrom(e === "novo" ? null : e, period));
    setEditing(e);
  };
  const salvar = async () => {
    const v = validatePaid(draft);
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    setSaving(true);
    try {
      // .select("id"): se a RLS filtrar a linha (perdeu o acesso), volta vazio sem erro; aí avisamos.
      const { data, error } =
        editing && editing !== "novo"
          ? await db
              .from("listing_paid_traffic_entries")
              .update(v.value)
              .eq("id", editing.id)
              .select("id")
          : await db
              .from("listing_paid_traffic_entries")
              .insert({ ...v.value, listing_code: listingCode })
              .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("sem_permissao");
      toast.success(editing === "novo" ? "Ação lançada." : "Ação atualizada.");
      setEditing(null);
      onChanged();
    } catch (e) {
      const msg =
        "Não foi possível salvar. Só o corretor responsável pelo imóvel, o gestor dele ou a administração podem lançar ações.";
      toast.error(e instanceof Error && e.message === "sem_permissao" ? msg : errorMessage(e, msg));
    } finally {
      setSaving(false);
    }
  };
  const excluir = async (e: PaidTrafficEntry) => {
    const { data, error } = await db
      .from("listing_paid_traffic_entries")
      .delete()
      .eq("id", e.id)
      .select("id");
    if (error) toast.error(errorMessage(error, "Não foi possível excluir a ação."));
    else if (!data?.length)
      toast.error("Não foi possível excluir: você não tem mais acesso a esta ação.");
    else {
      toast.success("Ação excluída.");
      onChanged();
    }
  };
  const set = (k: keyof PaidDraft) => (ev: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [k]: ev.target.value }));
  /** Troca de tipo: limpa "qual" fora do Outro; tipo sem quantidade zera o número (confirma se havia valor). */
  const [trocaPendente, setTrocaPendente] = useState<PaidChannel | null>(null);
  const aplicarTipo = (c: PaidChannel) =>
    setDraft((d) => ({
      ...d,
      canal: c,
      canal_descricao: c === "outro" ? d.canal_descricao : "",
      visualizacoes: PAID_QTD_LABEL[c] == null ? "" : d.visualizacoes,
    }));
  const escolherTipo = (c: PaidChannel) => {
    if (c === draft.canal) return;
    const q = draft.visualizacoes.trim();
    if (PAID_QTD_LABEL[c] == null && q !== "" && q !== "0") setTrocaPendente(c);
    else aplicarTipo(c);
  };
  const qtdLabel = PAID_QTD_LABEL[draft.canal as PaidChannel] ?? null;

  return (
    <Card data-testid="trafego-pago-card">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Megaphone className="h-4 w-4" /> {PAID_SCREEN_LABEL}
          </span>
          <Button
            size="sm"
            className="h-11 md:h-9"
            onClick={() => abrir("novo")}
            data-testid="lancar-trafego-pago"
          >
            <Plus className="mr-1 h-4 w-4" /> Lançar ação
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-end gap-2 rounded-md bg-muted/50 p-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Período do relatório: de
            <input
              type="date"
              aria-label="Período do relatório: início"
              className={campo}
              value={period.de}
              onChange={(e) => e.target.value && onPeriodChange({ ...period, de: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            até
            <input
              type="date"
              aria-label="Período do relatório: fim"
              className={campo}
              value={period.ate}
              onChange={(e) => e.target.value && onPeriodChange({ ...period, ate: e.target.value })}
            />
          </label>
          {period.ate < period.de && (
            <p className="basis-full text-xs font-medium text-red-700 dark:text-red-400">
              O fim do período está antes do início: as ações não entram no relatório.
            </p>
          )}
          {aviso && (
            <p className="basis-full text-xs font-medium text-amber-700 dark:text-amber-400">
              {aviso}
            </p>
          )}
          <p className="basis-full text-xs text-muted-foreground">
            Entram no relatório (tela, mensagem e PDF) só as ações com início e fim dentro deste
            período, uma linha por ação. O valor investido e a observação aparecem só aqui, para
            quem lança e para os gestores; não vão para o proprietário.
          </p>
        </div>
        {entries.length > 0 && (
          <p className="text-xs font-medium text-muted-foreground">
            Ações lançadas ({entries.length})
          </p>
        )}
        {!entries.length ? (
          <p className="text-muted-foreground">
            Nenhuma ação ainda. Use “+ Lançar ação” para registrar anúncio, panfletagem, placa,
            plantão, divulgação na rede ou outra ação.
          </p>
        ) : (
          <ul className="space-y-2" data-testid="trafego-pago-lista">
            {entries.map((e) => {
              const dentro = insidePeriod(e, period);
              const qtd = paidEntryQtdLabel(e);
              return (
                <li
                  key={e.id}
                  className={`flex flex-col gap-2 rounded-md border p-2 sm:flex-row sm:items-center sm:justify-between ${dentro ? "" : "opacity-60"}`}
                >
                  <div className="min-w-0">
                    <div className="break-words font-medium">
                      {paidEntryLabel(e)}{" "}
                      <span className="font-normal text-muted-foreground">
                        ·{" "}
                        {e.inicio === e.fim
                          ? `em ${fmtDataBr(e.inicio)}`
                          : `${fmtDataBr(e.inicio)} a ${fmtDataBr(e.fim)}`}
                      </span>
                      {!dentro && (
                        <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                          fora do período
                        </span>
                      )}
                    </div>
                    <div className="text-xs tabular-nums">
                      {qtd ? `${n(e.visualizacoes)} ${qtd.toLowerCase()} · ` : ""}
                      {n(e.contatos)} {e.contatos === 1 ? "contato" : "contatos"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      <span data-testid="trafego-pago-investido">
                        Valor (interno):{" "}
                        {e.investimento != null ? fmtReais(Number(e.investimento)) : "—"}
                      </span>
                      {e.observacao ? (
                        <span className="break-words" data-testid="trafego-pago-observacao">
                          {" "}
                          · obs.: {e.observacao}
                        </span>
                      ) : null}
                    </div>
                    {!dentro && (
                      <div className="text-xs text-amber-700 dark:text-amber-400">
                        Fora do período do relatório: não vai ao proprietário.
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-2 [&>button]:h-11 md:[&>button]:h-9">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => abrir(e)}
                      aria-label={`Editar ${paidEntryLabel(e)}`}
                    >
                      <Pencil className="mr-1 h-4 w-4" /> Editar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setApagar(e)}
                      aria-label={`Excluir ${paidEntryLabel(e)}`}
                    >
                      <Trash2 className="mr-1 h-4 w-4" /> Excluir
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {investido > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="trafego-pago-investido-total">
            Investido no período (interno):{" "}
            <span className="font-medium text-foreground">{fmtReais(investido)}</span>
          </p>
        )}
      </CardContent>

      <Dialog open={editing != null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === "novo" ? "Lançar ação" : "Editar ação"}</DialogTitle>
            <DialogDescription>
              Imóvel {listingCode}. A ação vai ao proprietário em uma linha com período, quantidade
              e contatos. Valor investido e observação ficam só no sistema.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <fieldset className="grid gap-1 text-sm sm:col-span-2">
              <legend className="mb-1">Qual ação?</legend>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo da ação">
                {PAID_CHANNELS.map((c) => {
                  const on = draft.canal === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      data-testid={`tipo-${c}`}
                      onClick={() => escolherTipo(c)}
                      className={`min-h-11 rounded-lg border px-2 py-2 text-sm font-medium leading-tight ${c === "outro" ? "col-span-2" : ""} ${on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}
                    >
                      {PAID_CHANNEL_LABEL[c]}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            {draft.canal === "outro" && (
              <label className="grid gap-1 text-sm sm:col-span-2">
                Qual ação?
                <input
                  aria-label="Qual ação?"
                  className={campo}
                  maxLength={QUAL_MAX}
                  value={draft.canal_descricao}
                  onChange={set("canal_descricao")}
                  placeholder="Ex.: Anúncio no jornal do bairro"
                />
              </label>
            )}
            <label className="grid gap-1 text-sm">
              Início
              <input
                type="date"
                aria-label="Início"
                className={campo}
                value={draft.inicio}
                onChange={set("inicio")}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Fim
              <input
                type="date"
                aria-label="Fim"
                className={campo}
                value={draft.fim}
                onChange={set("fim")}
              />
            </label>
            {qtdLabel && (
              <label className="grid gap-1 text-sm">
                {qtdLabel}
                {draft.canal === "outro" ? " (opcional)" : ""}
                <input
                  aria-label={qtdLabel}
                  data-testid="campo-quantidade"
                  inputMode="numeric"
                  className={campo}
                  value={draft.visualizacoes}
                  onChange={set("visualizacoes")}
                  placeholder="0"
                />
              </label>
            )}
            <label className="grid gap-1 text-sm">
              Contatos
              <input
                aria-label="Contatos"
                inputMode="numeric"
                className={campo}
                value={draft.contatos}
                onChange={set("contatos")}
                placeholder="0"
              />
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              Valor investido (R$) — opcional, interno, não vai ao proprietário
              <input
                aria-label="Valor investido"
                inputMode="decimal"
                className={campo}
                value={draft.investimento}
                onChange={set("investimento")}
                placeholder="Ex.: 350,00"
              />
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              Observação — opcional, interna
              <textarea
                aria-label="Observação"
                rows={2}
                maxLength={OBS_MAX}
                className="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={draft.observacao}
                onChange={set("observacao")}
              />
              <span className="text-right text-xs text-muted-foreground">
                {draft.observacao.length}/{OBS_MAX}
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              onClick={() => setEditing(null)}
              disabled={saving}
            >
              Cancelar
            </Button>
            <Button
              className="h-11 md:h-9"
              onClick={salvar}
              disabled={saving}
              data-testid="salvar-trafego-pago"
            >
              {saving ? "Salvando..." : "Salvar ação"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={trocaPendente != null}
        onOpenChange={(o) => !o && setTrocaPendente(null)}
        title="Trocar o tipo da ação?"
        description={`${trocaPendente ? PAID_CHANNEL_LABEL[trocaPendente] : ""} não tem quantidade. Trocar o tipo apaga o número informado.`}
        confirmLabel="Trocar"
        testId="confirmar-troca-tipo"
        onConfirm={() => {
          if (trocaPendente) aplicarTipo(trocaPendente);
          setTrocaPendente(null);
        }}
      />
      <ConfirmDialog
        open={apagar != null}
        onOpenChange={(o) => !o && setApagar(null)}
        title="Excluir ação?"
        description="A ação sai da tela e do relatório do proprietário. Não dá para desfazer."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => {
          if (apagar) void excluir(apagar);
          setApagar(null);
        }}
      />
    </Card>
  );
}
