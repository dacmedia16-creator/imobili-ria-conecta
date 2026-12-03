import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { codeKey, type Snapshot } from "@/lib/owner-feedback";
import { fmtData, historicoLeituras, trechoTexto } from "@/lib/owner-feedback-historico";
import { hojeSaoPaulo } from "@/lib/hoje-sao-paulo";

const db = supabase as unknown as SupabaseClient;
const n = (x: number | null) => (x == null ? "—" : x.toLocaleString("pt-BR"));

/** Todas as leituras guardadas do imóvel (todos os códigos equivalentes: x/hífen/zeros). */
async function carregarLeituras(code: string): Promise<Snapshot[]> {
  const k = codeKey(code);
  const prefixo = /^[0-9]{9}/.exec(k)?.[0];
  const all: Snapshot[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db
      .from("portal_listing_snapshots")
      .select(
        "portal,collected_on,listing_code,broker_id,window_kind,window_from,window_to,impressions,views,contacts,error",
      );
    q = prefixo ? q.like("listing_code", `${prefixo}%`) : q.eq("listing_code", code);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    all.push(...((data ?? []) as Snapshot[]));
    if (!data || data.length < 1000) break;
  }
  return all.filter((r) => codeKey(r.listing_code) === k);
}

/**
 * Histórico das leituras (t_b91e4bf0): número de período maior que 30 dias, só na tela.
 * Soma só janelas de 30 dias que se emendam sem sobrepor; o resto aparece como "a confirmar"
 * ou "sem leitura". Não entra na mensagem nem no PDF do proprietário.
 */
export function HistoricoLeiturasCard({ code }: { code: string }) {
  const [rows, setRows] = useState<Snapshot[] | null>(null);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    let alive = true;
    setRows(null);
    setErro(false);
    carregarLeituras(code)
      .then((r) => alive && setRows(r))
      .catch(() => alive && setErro(true));
    return () => {
      alive = false;
    };
  }, [code]);
  const hoje = hojeSaoPaulo();
  const hist = useMemo(() => (rows ? historicoLeituras(rows, hoje) : []), [rows, hoje]);
  if (erro)
    return (
      <p className="text-xs text-muted-foreground" data-testid="feedback-historico-erro">
        Não foi possível carregar o histórico das leituras agora.
      </p>
    );
  if (!rows || !hist.length) return null;

  return (
    <Card data-testid="feedback-historico">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Histórico das leituras (período maior)</CardTitle>
        <p className="text-xs text-muted-foreground">
          Só para consulta interna: não entra na mensagem nem no PDF do proprietário. Somamos só
          leituras de 30 dias que se emendam sem sobrepor, para não contar o mesmo dia duas vezes.
        </p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {hist.map((h) => (
          <div
            key={h.portal}
            className="rounded-md border p-2"
            data-testid={`historico-${h.portal}`}
          >
            <div className="font-medium">{h.label}</div>
            {h.tipo === "unknown" && (
              <div className="text-xs text-muted-foreground">
                O portal não informa o período dos números: não dá para somar leituras.
              </div>
            )}
            {h.tipo === "cumulative" && h.confirmado && (
              <>
                <div>
                  {n(h.confirmado.views)} visualizações · {n(h.confirmado.contacts)} contatos
                </div>
                <div className="text-xs text-muted-foreground">
                  desde a publicação, leitura de {fmtData(h.confirmado.to)} (número acumulado do
                  portal; leituras antigas não se somam)
                </div>
              </>
            )}
            {h.tipo === "last30" && (
              <>
                {h.confirmado ? (
                  <>
                    <div>
                      {n(h.confirmado.views)} visualizações · {n(h.confirmado.contacts)} contatos
                    </div>
                    <div
                      className="text-xs text-muted-foreground"
                      data-testid="historico-confirmado"
                    >
                      {fmtData(h.confirmado.from)} a {fmtData(h.confirmado.to)} ({h.confirmado.dias}{" "}
                      dias) · soma de {h.confirmado.leituras}{" "}
                      {h.confirmado.leituras === 1 ? "leitura" : "leituras"} sem sobreposição
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-muted-foreground">Sem leitura válida.</div>
                )}
                {h.aConfirmar.length > 0 && (
                  <div
                    className="mt-1 text-xs text-amber-700 dark:text-amber-400"
                    data-testid="historico-a-confirmar"
                  >
                    Período parcial, a confirmar (leituras que se sobrepõem, sem soma):{" "}
                    {h.aConfirmar.map(trechoTexto).join("; ")}
                  </div>
                )}
                {h.naoCoberto.length > 0 && (
                  <div
                    className="mt-1 text-xs text-amber-700 dark:text-amber-400"
                    data-testid="historico-nao-coberto"
                  >
                    Sem leitura (período não coberto): {h.naoCoberto.map(trechoTexto).join("; ")}
                  </div>
                )}
                {h.leituras.length > 0 && (
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      Ver as {h.leituras.length}{" "}
                      {h.leituras.length === 1 ? "leitura guardada" : "leituras guardadas"}
                    </summary>
                    <ul className="mt-1 space-y-0.5">
                      {h.leituras.map((w) => (
                        <li key={`${w.from}|${w.to}`} className="tabular-nums">
                          {fmtData(w.from)} a {fmtData(w.to)}: {n(w.views)} visualizações ·{" "}
                          {n(w.contacts)} contatos
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
