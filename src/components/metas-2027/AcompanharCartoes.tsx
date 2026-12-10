/**
 * Metas 2027 · Acompanhar — os 4 cartões (Comissão, Captações (CRE), Transações, VGV). Só MOSTRA o que sai de
 * acompanharPessoa/acompanharGrupo (F2); nenhuma conta de meta, ritmo ou farol aqui (SPEC t_b487d1eb §5/§7).
 * Farol sempre com emoji + texto; a marca do ritmo também vem escrita ("▮ era para estar em X%"), sem depender de cor.
 */
import { brl } from "@/lib/exclusive-captures-dashboard";
import {
  FAROL_ACOMPANHAR_ROTULO,
  ORDEM_CARTOES,
  ROTULO_CARTAO,
  type CartaoAcompanhar,
  type Cartoes,
  type FarolAcompanhar,
} from "@/lib/metas-2027/acompanhar";
import type { Indicador } from "@/lib/metas-2027/regra";
import { cn } from "@/lib/utils";

const DINHEIRO: Record<Indicador, boolean> = {
  comissao: true,
  captacoes: false,
  vendas: false,
  vgv: true,
};
const valor = (k: Indicador, v: number | null) =>
  v == null ? "–" : DINHEIRO[k] ? brl(v) : Math.round(v).toLocaleString("pt-BR");
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);

const COR_FAROL: Record<FarolAcompanhar, string> = {
  verde:
    "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200",
  amarelo: "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200",
  vermelho: "border-red-300 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200",
  sem_meta: "border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-300",
  aguardando: "border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-300",
};
const BARRA: Record<FarolAcompanhar, string> = {
  verde: "bg-emerald-500",
  amarelo: "bg-amber-500",
  vermelho: "bg-red-500",
  sem_meta: "bg-slate-400",
  aguardando: "bg-slate-400",
};

export function Farol({ f, testid = "farol" }: { f: FarolAcompanhar; testid?: string }) {
  return (
    <span
      data-testid={testid}
      data-farol={f}
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold",
        COR_FAROL[f],
      )}
    >
      {FAROL_ACOMPANHAR_ROTULO[f]}
    </span>
  );
}

/** Texto da meta original ao lado da meta da imobiliária (T11/T12). */
function textoOriginal(c: Pick<CartaoAcompanhar, "indicador" | "meta" | "original">) {
  if (c.original == null) return "Sem meta original no Meu Plano";
  if (c.meta === c.original) return "Igual à meta original";
  return `Meta original: ${valor(c.indicador, c.original)}`;
}

const lim = (x: number) => Math.min(100, Math.max(0, x * 100));

function Cartao({ c }: { c: CartaoAcompanhar }) {
  const k = c.indicador;
  const temMeta = c.situacao === "com_meta";
  return (
    <article
      data-testid={`cartao-${k}`}
      className="min-w-0 rounded-xl border bg-card p-3 shadow-sm"
      aria-label={`${ROTULO_CARTAO[k]} 2027`}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold uppercase tracking-wide">{ROTULO_CARTAO[k]} 2027</h3>
        <Farol f={c.farol} />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-sm text-muted-foreground">Meta da imobiliária</span>
        <span data-testid="meta" className="text-xl font-bold tabular-nums">
          {c.situacao === "sem_meta" ? "Sem meta" : valor(k, c.meta)}
        </span>
      </div>
      <p data-testid="original" className="mb-2 text-right text-xs text-muted-foreground">
        {textoOriginal(c)}
      </p>
      {!c.vigente ? (
        <p data-testid="antes-jan" className="text-xs text-muted-foreground">
          Até dezembro não há barra nem %: a meta só começa a contar em janeiro.
        </p>
      ) : (
        <>
          <dl className="space-y-1 text-sm">
            <div className="flex flex-wrap justify-between gap-x-2" data-testid="concluido">
              <dt>✅ Concluído</dt>
              <dd className="tabular-nums">
                <b>{valor(k, c.concluido)}</b>
                {c.pctConcluido != null ? ` (${pct(c.pctConcluido)})` : ""}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2" data-testid="andamento">
              <dt>⏳ Em andamento</dt>
              <dd className="tabular-nums">{valor(k, c.andamento)}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2" data-testid="falta">
              <dt>❗ Falta</dt>
              <dd className="tabular-nums">{valor(k, c.falta)}</dd>
            </div>
          </dl>
          {temMeta && c.pctConcluido != null ? (
            <>
              <div
                data-testid="barra"
                className="relative mt-3 h-3 overflow-hidden rounded-full bg-muted"
                aria-hidden
              >
                <div
                  data-testid="barra-feito"
                  className={cn("absolute inset-y-0 left-0", BARRA[c.farol])}
                  style={{ width: `${lim(c.pctConcluido)}%` }}
                />
                {c.seFechar != null && c.seFechar > c.pctConcluido ? (
                  <div
                    className="absolute inset-y-0 bg-sky-300/80 dark:bg-sky-700/80"
                    style={{
                      left: `${lim(c.pctConcluido)}%`,
                      width: `${lim(c.seFechar) - lim(c.pctConcluido)}%`,
                    }}
                  />
                ) : null}
                {c.ritmo != null ? (
                  <div
                    data-testid="marca-ritmo"
                    className="absolute inset-y-0 w-0.5 bg-foreground"
                    style={{ left: `calc(${lim(c.ritmo)}% - 1px)` }}
                  />
                ) : null}
              </div>
              <p className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
                <span>{pct(c.pctConcluido)} feito</span>
                {c.ritmo != null ? (
                  <span data-testid="legenda-ritmo">▮ era para estar em {pct(c.ritmo)}</span>
                ) : null}
              </p>
              {c.seFechar != null ? (
                <p data-testid="se-fechar" className="mt-1 text-sm">
                  Se fechar o que está em andamento: chega a <b>{pct(c.seFechar)}</b>
                </p>
              ) : null}
            </>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground" data-testid="sem-percentual">
              {c.situacao === "meta_zero"
                ? "Meta zero: não há % nem barra."
                : "Sem meta neste indicador: não há % nem barra."}
            </p>
          )}
        </>
      )}
    </article>
  );
}

export function CartoesAcompanhar({ cartoes }: { cartoes: Cartoes }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="cartoes">
      {ORDEM_CARTOES.map((k) => (
        <Cartao key={k} c={cartoes[k]} />
      ))}
    </div>
  );
}
