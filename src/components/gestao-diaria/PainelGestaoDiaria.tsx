import { Fragment, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarDays, ChevronDown, ChevronRight, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import { periodoAtual } from "@/lib/minha-carreira";
import { mesPadrao, mesesDisponiveis, rotuloMes } from "@/lib/gestao-diaria";
import {
  COLUNAS_PAINEL,
  EMPRESA_TODA,
  agruparPorEquipe,
  argsPainel,
  lerPainelCompleto,
  mostraEmpresaToda,
  somar,
  type LinhaPainel,
  type ModoPainel,
  type Numeros,
} from "@/lib/gestao-diaria-painel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ListSkeleton } from "@/components/visual/base";

// Painel por corretor da Gestão Diária (t_15372fcf, spec t_b020837b; Denis 07/12 e 08/12/2026). SOMENTE LEITURA:
// nenhum botão de lançar (+1) existe aqui. Um único componente nos dois pontos de entrada:
//   - modo "equipe": /painel-equipe (gestor/TL/co-líder), só a própria equipe;
//   - modo "imobiliaria": Minha imobiliária (admin/super_admin), todas as equipes + "Empresa toda".
// Quem vê quem é decidido no banco (gestao_diaria_painel recusa com 42501); a tela só escolhe o que pedir.
const db = supabase as unknown as SupabaseClient;

export type OpcaoEquipe = { id: string; nome: string };

const SELECT_CLS =
  "h-9 w-full rounded-md border bg-background px-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring sm:w-auto";

export function PainelGestaoDiaria({
  modo,
  ehAdm = false,
  equipes: equipesProp,
}: {
  modo: ModoPainel;
  /** admin/super_admin na org atual (habilita "Empresa toda" no modo imobiliária). */
  ehAdm?: boolean;
  /** Equipes que o papel pode ver; sem esta prop o componente busca em painel_equipe_equipes(). */
  equipes?: OpcaoEquipe[] | null;
}) {
  const hoje = periodoAtual().hoje;
  const meses = useMemo(() => mesesDisponiveis(hoje), [hoje]);
  const [mesEscolhido, setMes] = useState(() => mesPadrao(hoje));
  // Seleção sempre derivada da janela atual (mês que saiu da lista volta ao mês atual).
  const mes = meses.some((m) => m.valor === mesEscolhido) ? mesEscolhido : mesPadrao(hoje);
  const empresaToda = mostraEmpresaToda(modo, ehAdm);

  const [equipesBusca, setEquipesBusca] = useState<OpcaoEquipe[] | null>(null);
  const [erroEquipes, setErroEquipes] = useState<string | null>(null);
  const equipes = equipesProp !== undefined ? equipesProp : equipesBusca;
  useEffect(() => {
    if (equipesProp !== undefined) return;
    let vivo = true;
    void db.rpc("painel_equipe_equipes").then(({ data, error }) => {
      if (!vivo) return;
      if (error) setErroEquipes(errorMessage(error, "Não foi possível carregar as equipes."));
      else
        setEquipesBusca(
          ((data ?? []) as { id: string; nome: string }[]).map((e) => ({ id: e.id, nome: e.nome })),
        );
    });
    return () => {
      vivo = false;
    };
  }, [equipesProp]);

  const [equipeEscolhida, setEquipe] = useState<string | null>(null);
  const equipe =
    equipeEscolhida === EMPRESA_TODA && empresaToda
      ? EMPRESA_TODA
      : equipeEscolhida && equipes?.some((e) => e.id === equipeEscolhida)
        ? equipeEscolhida
        : empresaToda
          ? EMPRESA_TODA
          : (equipes?.[0]?.id ?? null);

  const args = argsPainel(modo, mes, equipe);
  const chave = args ? JSON.stringify(args) : null;
  const [estado, setEstado] = useState<{
    chave: string | null;
    linhas: LinhaPainel[] | null;
    erro: string | null;
  }>({ chave: null, linhas: null, erro: null });
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!chave) return;
    let vivo = true;
    const payload = JSON.parse(chave) as Record<string, string>;
    // Leitura completa em páginas (teto de 1000 linhas do PostgREST), com ordem estável igual à da RPC:
    // equipe (sem equipe por último), nome, user_id. Falha em qualquer página = erro na tela, nunca subtotal.
    lerPainelCompleto((de, ate) =>
      db
        .rpc("gestao_diaria_painel", payload)
        .order("equipe_nome", { ascending: true, nullsFirst: false })
        .order("nome", { ascending: true })
        .order("user_id", { ascending: true })
        .range(de, ate),
    ).then(
      (linhas) => {
        if (vivo) setEstado({ chave, linhas, erro: null });
      },
      (error: unknown) => {
        if (vivo)
          setEstado({
            chave,
            linhas: null,
            erro: errorMessage(error, "Não foi possível carregar o painel."),
          });
      },
    );
    return () => {
      vivo = false;
    };
  }, [chave, tentativa]);
  const atual = estado.chave === chave ? estado : { linhas: null, erro: null };

  return (
    <Card data-testid="painel-gestao-diaria" data-modo={modo}>
      <CardHeader className="space-y-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Users className="h-5 w-5" aria-hidden /> Gestão diária por corretor
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Números do mês escolhido, por corretor. Só leitura: cada corretor lança os próprios
          números na Gestão Diária. Venda em pontas (captou = 1, vendeu = 1) pela data da
          assinatura; captação pela data de assinatura da exclusividade.
        </p>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex w-full flex-col gap-1 sm:w-auto">
            <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden /> Mês
            </span>
            <select
              className={SELECT_CLS}
              value={mes}
              onChange={(e) => setMes(e.target.value)}
              data-testid="pgd-mes"
              aria-label="Mês"
            >
              {meses.map((m) => (
                <option key={m.valor} value={m.valor}>
                  {m.rotulo}
                </option>
              ))}
            </select>
          </label>
          {empresaToda || (equipes?.length ?? 0) > 1 ? (
            <label className="flex w-full flex-col gap-1 sm:w-auto">
              <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Users className="h-3.5 w-3.5" aria-hidden /> Equipe
              </span>
              <select
                className={SELECT_CLS}
                value={equipe ?? ""}
                onChange={(e) => setEquipe(e.target.value)}
                data-testid="pgd-equipe"
                aria-label="Equipe"
              >
                {empresaToda ? <option value={EMPRESA_TODA}>Empresa toda</option> : null}
                {(equipes ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nome}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {erroEquipes ? (
          <p className="text-sm text-destructive">{erroEquipes}</p>
        ) : equipes && equipes.length === 0 && !empresaToda ? (
          <p className="text-sm text-muted-foreground" data-testid="pgd-sem-equipe">
            Você não lidera nenhuma equipe nesta imobiliária.
          </p>
        ) : atual.erro ? (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-destructive">{atual.erro}</p>
            <Button size="sm" variant="outline" onClick={() => setTentativa((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        ) : !atual.linhas ? (
          <ListSkeleton />
        ) : atual.linhas.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="pgd-vazio">
            Ninguém nesta seleção em {rotuloMes(mes)}.
          </p>
        ) : (
          <>
            <TabelaDesktop linhas={atual.linhas} mostrarEquipe={equipe === EMPRESA_TODA} />
            <CartoesCelular linhas={atual.linhas} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Celulas({ n, forte = false }: { n: Numeros; forte?: boolean }) {
  return (
    <>
      {COLUNAS_PAINEL.map((c) => (
        <td
          key={c.chave}
          className={`py-1.5 pl-3 text-right tabular-nums ${forte ? "font-semibold" : ""}`}
          data-col={c.chave}
        >
          {n[c.chave]}
        </td>
      ))}
    </>
  );
}

/** Desktop: uma linha por corretor e o total no rodapé. */
function TabelaDesktop({
  linhas,
  mostrarEquipe,
}: {
  linhas: LinhaPainel[];
  mostrarEquipe: boolean;
}) {
  const total = somar(linhas);
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full text-sm" data-testid="pgd-tabela">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="py-1 text-left font-normal">Corretor</th>
            {mostrarEquipe ? <th className="py-1 pl-3 text-left font-normal">Equipe</th> : null}
            {COLUNAS_PAINEL.map((c) => (
              <th key={c.chave} className="py-1 pl-3 text-right font-normal">
                {c.rotulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.user_id} className="border-t" data-testid="pgd-linha">
              <td className="py-1.5">{l.nome}</td>
              {mostrarEquipe ? (
                <td className="py-1.5 pl-3 text-muted-foreground">
                  {l.equipe_nome ?? "Sem equipe"}
                </td>
              ) : null}
              <Celulas n={l} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2" data-testid="pgd-total">
            <td className="py-1.5 font-semibold">Total ({linhas.length})</td>
            {mostrarEquipe ? <td /> : null}
            <Celulas n={total} forte />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Celular: um cartão por equipe com os totais; um toque expande a lista de corretores. */
function CartoesCelular({ linhas }: { linhas: LinhaPainel[] }) {
  const grupos = useMemo(() => agruparPorEquipe(linhas), [linhas]);
  const [aberta, setAberta] = useState<string | null>(
    grupos.length === 1 ? (grupos[0].id ?? "") : null,
  );
  return (
    <ul className="space-y-2 md:hidden" data-testid="pgd-cartoes">
      {grupos.map((g) => {
        const k = g.id ?? "";
        const abre = aberta === k;
        return (
          <li key={k} className="rounded-lg border" data-testid="pgd-cartao">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 p-3 text-left"
              aria-expanded={abre}
              onClick={() => setAberta(abre ? null : k)}
              data-testid="pgd-cartao-abrir"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{g.nome}</span>
                <span className="block text-xs text-muted-foreground">
                  {g.linhas.length} {g.linhas.length === 1 ? "pessoa" : "pessoas"}
                </span>
              </span>
              {abre ? (
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
              )}
            </button>
            <Resumo n={g.total} testid="pgd-cartao-total" />
            {abre ? (
              <ul className="divide-y border-t" data-testid="pgd-cartao-lista">
                {g.linhas.map((l) => (
                  <li key={l.user_id} className="p-3">
                    <p className="text-sm font-medium">{l.nome}</p>
                    <Resumo n={l} />
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Resumo({ n, testid }: { n: Numeros; testid?: string }) {
  return (
    <dl className="grid grid-cols-4 gap-x-2 gap-y-1 px-3 pb-3 text-xs" data-testid={testid}>
      {COLUNAS_PAINEL.map((c) => (
        <Fragment key={c.chave}>
          <div className="flex flex-col">
            <dt className="text-muted-foreground">{c.rotulo}</dt>
            <dd className="font-semibold tabular-nums" data-col={c.chave}>
              {n[c.chave]}
            </dd>
          </div>
        </Fragment>
      ))}
    </dl>
  );
}
