import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefreshCw, Scale, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, ListSkeleton, Pill, type Tom } from "@/components/visual/base";
import {
  COLUNAS,
  NOME_ABA,
  diferenca,
  formatar,
  montarQuadro,
  normalizarAjustesRpc,
  textoUltimoAjuste,
  validarPlanosRpc,
  type Coluna,
  type GrupoQuadro,
  type LinhaCorretor,
  type Quadro,
  type StatusLinha,
  type Totais,
} from "./CorretorXImobiliariaCalc";

// Metas 2027 — Corretor × Imobiliária, fatia F2 (cartão t_7818adca; SPEC t_5dadbee1). SÓ LEITURA: edição e histórico
// são a F3. Lê o original (metas_equipe_planos) e o valor da imobiliária (metas_quadro_ajustes_ler, F1) e junta aqui.
// O banco decide o escopo: diretoria vê todas as equipes; gestor/TL só a dele; os demais recebem 42501.
const db = supabase as unknown as SupabaseClient;

const STATUS: Record<
  Exclude<StatusLinha, "preencheu">,
  { texto: string; tom: Tom; faixa: string; linha: string }
> = {
  nao_preencheu: {
    texto: "Não preencheu",
    tom: "red",
    faixa: "border-red-400 bg-red-50/60 dark:bg-red-950/20",
    linha: "bg-red-50/60 dark:bg-red-950/20",
  },
  em_preenchimento: {
    texto: "Em preenchimento · sem meta oficial",
    tom: "amber",
    faixa: "border-amber-400 bg-amber-50/60 dark:bg-amber-950/20",
    linha: "bg-amber-50/60 dark:bg-amber-950/20",
  },
  a_conferir: {
    texto: "Meta a conferir · fora da soma original",
    tom: "red",
    faixa: "border-red-300",
    linha: "",
  },
};

type Estado =
  { fase: "carregando" } | { fase: "erro"; texto: string } | { fase: "ok"; quadro: Quadro };

export function CorretorXImobiliaria() {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const seq = useRef(0);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    setEstado({ fase: "carregando" });
    try {
      const [pl, aj] = await Promise.all([
        db.rpc("metas_equipe_planos", { _ano: ANO_PLANO }),
        db.rpc("metas_quadro_ajustes_ler", { _ano: ANO_PLANO }),
      ]);
      const e = pl.error ?? aj.error;
      if (e) throw e;
      // Contratos conferidos aqui (o normalizador legado do painel antigo aceita null/{} como lista vazia).
      const quadro = montarQuadro(validarPlanosRpc(pl.data), normalizarAjustesRpc(aj.data));
      if (minha === seq.current) setEstado({ fase: "ok", quadro });
    } catch (e) {
      if (minha !== seq.current) return;
      // R11: falha ao ler NUNCA vira zero; mostra o erro e "Tentar de novo".
      const code = (e as { code?: string } | null)?.code;
      setEstado({
        fase: "erro",
        texto:
          code === "42501"
            ? "Esta aba é para a diretoria, o gestor e o Team Leader."
            : "Não consegui carregar as metas agora. Nenhum número foi mostrado para não confundir.",
      });
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <Card data-testid="cxi">
      <CardHeader className="px-3 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Scale className="h-5 w-5 shrink-0" aria-hidden />
          <span data-testid="cxi-titulo">{NOME_ABA}</span>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          <b>Original</b> = o que o corretor gravou no Meu Plano. <b>Imobiliária</b> = o que a
          imobiliária acredita que ele vai bater; vazio = igual ao original.
        </p>
      </CardHeader>
      <CardContent className="space-y-4 px-3 sm:px-6">
        {estado.fase === "carregando" ? (
          <ListSkeleton rows={4} label="Carregando metas" />
        ) : estado.fase === "erro" ? (
          <div
            role="alert"
            data-testid="cxi-erro"
            className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <p className="text-destructive">{estado.texto}</p>
            <Button className="min-h-11" variant="outline" onClick={() => void carregar()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Tentar de novo
            </Button>
          </div>
        ) : (
          <Conteudo quadro={estado.quadro} />
        )}
      </CardContent>
    </Card>
  );
}

const TODAS = "__todas__";

function Conteudo({ quadro }: { quadro: Quadro }) {
  const [sel, setSel] = useState(TODAS);
  if (quadro.grupos.length === 0) {
    return (
      <div data-testid="cxi-sem-equipe">
        <EmptyState icon={Users}>
          {quadro.todas
            ? "Ninguém com meta para mostrar ainda."
            : "Você ainda não lidera nenhuma equipe. Aqui aparecem só as equipes que você lidera."}
        </EmptyState>
      </div>
    );
  }
  const grupos = sel === TODAS ? quadro.grupos : quadro.grupos.filter((g) => (g.id ?? "") === sel);
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground" data-testid="cxi-escopo">
        🔒{" "}
        {quadro.todas
          ? "Você vê todas as equipes da imobiliária."
          : "Você vê só a(s) equipe(s) que lidera."}{" "}
        <span data-testid="cxi-preencheram">
          {quadro.preencheram} de {quadro.pessoas} preencheram a meta no Meu Plano.
        </span>
      </p>
      {quadro.grupos.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Equipe">
          {[
            { id: TODAS, nome: "Todas" },
            ...quadro.grupos.map((g) => ({ id: g.id ?? "", nome: g.nome })),
          ].map((o) => (
            <Button
              key={o.id || "sem"}
              role="tab"
              aria-selected={sel === o.id}
              size="sm"
              className="min-h-11"
              variant={sel === o.id ? "default" : "outline"}
              onClick={() => setSel(o.id)}
            >
              {o.nome}
            </Button>
          ))}
        </div>
      ) : null}
      {grupos.map((g) => (
        <Grupo key={g.id ?? "sem-equipe"} g={g} />
      ))}
      {quadro.empresa && sel === TODAS ? (
        <>
          <div className="lg:hidden">
            <BlocoTotal titulo="Total da empresa" t={quadro.empresa} testid="cxi-total-empresa" />
          </div>
          <TabelaGrupo
            titulo="Total da empresa"
            linhas={[]}
            total={quadro.empresa}
            testid="cxi-tabela-empresa"
          />
        </>
      ) : null}
      <p className="text-xs text-muted-foreground" data-testid="cxi-ajuda-ticket">
        Ticket médio do total = VGV total ÷ transações totais. Não é a média dos tickets.
      </p>
    </div>
  );
}

function Grupo({ g }: { g: GrupoQuadro }) {
  return (
    <section
      className="space-y-3"
      data-testid={`cxi-grupo-${g.id ?? "sem-equipe"}`}
      aria-label={g.nome}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{g.nome}</h3>
        <span className="text-xs text-muted-foreground">
          {g.liderNome ? `Líder: ${g.liderNome} · ` : ""}
          {g.preencheram} de {g.linhas.length} preencheram
        </span>
      </header>
      {g.linhas.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          Ninguém nesta equipe ainda.
        </p>
      ) : (
        // Celular (e tablet): um cartão por corretor. Computador: tabela por equipe (SPEC §4), logo abaixo.
        <div className="grid gap-3 md:grid-cols-2 lg:hidden" data-layout="cartoes">
          {g.linhas.map((l) => (
            <CartaoCorretor key={l.userId} l={l} />
          ))}
        </div>
      )}
      <div className={g.linhas.length ? "lg:hidden" : undefined}>
        <BlocoTotal
          titulo={`Total ${g.nome}`}
          t={g.total}
          testid={`cxi-total-${g.id ?? "sem-equipe"}`}
        />
      </div>
      {g.linhas.length ? (
        <TabelaGrupo
          titulo={g.nome}
          linhas={g.linhas}
          total={g.total}
          testid={`cxi-tabela-${g.id ?? "sem-equipe"}`}
        />
      ) : null}
    </section>
  );
}

function CartaoCorretor({ l }: { l: LinhaCorretor }) {
  const st = l.status === "preencheu" ? null : STATUS[l.status];
  return (
    <article
      className={`min-w-0 rounded-xl border bg-card p-3 ${st?.faixa ?? ""}`}
      data-testid={`cxi-corretor-${l.userId}`}
      data-status={l.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="min-w-0 break-words text-base font-semibold">{l.nome}</h4>
        {st ? (
          <Pill tom={st.tom}>
            <span data-testid="cxi-status">{st.texto}</span>
          </Pill>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted-foreground" data-testid="cxi-ultimo-ajuste">
        {textoUltimoAjuste(l.ultimoAjuste)}
      </p>
      <dl className="mt-2 divide-y">
        {COLUNAS.map(({ k, rotulo }) => {
          const dif = diferenca(k, l.original[k], l.imobiliaria[k]);
          return (
            <div
              key={k}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 py-1.5"
              data-testid={`cxi-${k}`}
            >
              <dt className="text-sm text-muted-foreground">{rotulo}</dt>
              <dd className="text-right text-sm">
                <span className="text-muted-foreground" data-testid="orig">
                  orig. {formatar(k, l.original[k])}
                </span>
              </dd>
              <dd className="col-span-2 flex flex-wrap items-baseline justify-end gap-x-2 text-right">
                <span
                  data-testid="imob"
                  data-ajustado={l.ajustado[k] ? "sim" : "nao"}
                  className={
                    l.ajustado[k]
                      ? "text-base font-bold text-blue-700 dark:text-blue-300"
                      : "text-base text-muted-foreground"
                  }
                >
                  {l.ajustado[k] ? "● " : ""}Imobiliária {formatar(k, l.imobiliaria[k])}
                </span>
                {l.ajustado[k] ? null : l.imobiliaria[k] != null ? (
                  <span className="text-xs text-muted-foreground" data-testid="sem-ajuste">
                    (sem ajuste)
                  </span>
                ) : null}
                {dif ? (
                  <span className="text-xs font-medium" data-testid="dif">
                    {dif}
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}

function BlocoTotal({ titulo, t, testid }: { titulo: string; t: Totais; testid: string }) {
  return (
    <div className="rounded-xl border bg-muted/40 p-3" data-testid={testid}>
      <h4 className="text-sm font-semibold">{titulo}</h4>
      <dl className="mt-1 divide-y">
        {COLUNAS.map(({ k, rotulo }) => (
          <div
            key={k}
            className="flex flex-wrap items-baseline justify-between gap-x-2 py-1.5"
            data-testid={`total-${k}`}
          >
            <dt className="text-sm text-muted-foreground">{rotulo}</dt>
            <dd className="text-right text-sm">
              <span className="text-muted-foreground" data-testid="orig">
                orig. {formatar(k, t.original[k])}
              </span>{" "}
              → <b data-testid="imob">{formatar(k, t.imobiliaria[k])}</b>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Uma célula "original → imobiliária" da tabela do computador (mesmos números e textos do cartão). */
function Celula({
  k,
  orig,
  imob,
  ajustado,
}: {
  k: Coluna;
  orig: number | null;
  imob: number | null;
  ajustado: boolean;
}) {
  const dif = diferenca(k, orig, imob);
  return (
    <td className="px-2 py-2 text-right align-top" data-testid={`t-${k}`}>
      <div className="text-xs text-muted-foreground" data-testid="t-orig">
        orig. {formatar(k, orig)}
      </div>
      <div
        data-testid="t-imob"
        data-ajustado={ajustado ? "sim" : "nao"}
        className={
          ajustado ? "font-bold text-blue-700 dark:text-blue-300" : "text-muted-foreground"
        }
      >
        {ajustado ? "● " : ""}
        {formatar(k, imob)}
      </div>
      {/* R4: célula que herda o original diz "sem ajuste" (igual ao cartão do celular). */}
      {ajustado ? null : imob != null ? (
        <div className="text-xs text-muted-foreground" data-testid="t-sem-ajuste">
          (sem ajuste)
        </div>
      ) : null}
      {dif ? (
        <div className="text-xs font-medium" data-testid="t-dif">
          {dif}
        </div>
      ) : null}
    </td>
  );
}

/** Computador (≥ 1024 px): tabela por equipe para comparar os corretores na reunião (SPEC §4 e maquete §1). */
function TabelaGrupo({
  titulo,
  linhas,
  total,
  testid,
}: {
  titulo: string;
  linhas: LinhaCorretor[];
  total: Totais;
  testid: string;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border lg:block" data-layout="tabela">
      <table className="w-full text-sm" data-testid={testid}>
        <caption className="sr-only">{titulo}</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th
              scope="col"
              className="px-2 py-2 text-left font-medium"
              data-rotulo={linhas.length ? "Corretor" : ""}
            >
              {linhas.length ? "Corretor" : ""}
            </th>
            {COLUNAS.map(({ k, rotulo }) => (
              <th
                key={k}
                scope="col"
                className="px-2 py-2 text-right font-medium"
                data-rotulo={rotulo}
              >
                {rotulo}
                <br />
                <span className="font-normal">orig. → imobiliária</span>
              </th>
            ))}
            {linhas.length ? (
              <th
                scope="col"
                className="px-2 py-2 text-left font-medium"
                data-rotulo="Último ajuste"
              >
                Último ajuste
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {linhas.map((l) => {
            const st = l.status === "preencheu" ? null : STATUS[l.status];
            return (
              <tr
                key={l.userId}
                data-testid={`cxi-tlinha-${l.userId}`}
                data-status={l.status}
                className={st ? st.linha : undefined}
              >
                <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
                  {l.nome}
                  {st ? (
                    <div className="mt-1">
                      <Pill tom={st.tom}>
                        <span data-testid="t-status">{st.texto}</span>
                      </Pill>
                    </div>
                  ) : null}
                </th>
                {COLUNAS.map(({ k }) => (
                  <Celula
                    key={k}
                    k={k}
                    orig={l.original[k]}
                    imob={l.imobiliaria[k]}
                    ajustado={l.ajustado[k]}
                  />
                ))}
                <td
                  className="px-2 py-2 align-top text-xs text-muted-foreground"
                  data-testid="t-ultimo-ajuste"
                >
                  {textoUltimoAjuste(l.ultimoAjuste)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 bg-muted/40 font-semibold">
          <tr data-testid="t-total">
            <th scope="row" className="px-2 py-2 text-left align-top">
              {linhas.length ? `Total ${titulo}` : titulo}
            </th>
            {COLUNAS.map(({ k }) => (
              <td key={k} className="px-2 py-2 text-right align-top" data-testid={`t-${k}`}>
                <div className="text-xs font-normal text-muted-foreground" data-testid="t-orig">
                  orig. {formatar(k, total.original[k])}
                </div>
                <div data-testid="t-imob">{formatar(k, total.imobiliaria[k])}</div>
              </td>
            ))}
            {linhas.length ? <td /> : null}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
