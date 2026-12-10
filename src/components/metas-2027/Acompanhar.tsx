/**
 * Metas 2027 · Acompanhar — tela (fatia F3; SPEC t_b487d1eb §5, §7, §8; maquete aprovada por Denis em 10/12/2026).
 * Níveis: imobiliária inteira (só diretoria) → equipe → corretor. Gestor/TL abrem direto na própria equipe e não têm o
 * nível "imobiliária" (o banco já devolve só a equipe deles). Corretor nem chega aqui (guarda da rota + 42501 no banco).
 * A tela não calcula meta, ritmo nem farol: lê (AcompanharDados) e mostra o que sai de acompanhar.ts (F2).
 * Erro de leitura = aviso + "Tentar de novo", nunca 0. Antes de 01/01/2027: ⚪, só a meta, sem % nem barra.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronLeft, ChevronRight, Target, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { hojeSaoPaulo } from "@/lib/hoje-sao-paulo";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import {
  acompanharGrupo,
  ORDEM_CARTOES,
  ROTULO_CARTAO,
  type AcompanharGrupo,
  type AcompanharPessoa,
  type PessoaAcompanhar,
} from "@/lib/metas-2027/acompanhar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/visual/base";
import { CartoesAcompanhar, Farol } from "./AcompanharCartoes";
import { ListaTodos, type LinhaTodos } from "./AcompanharTodos";

const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
import { ErroLeitura, lerAcompanhar, type DadosAcompanhar } from "./AcompanharDados";

const db = supabase as unknown as SupabaseClient;
const SEM_EQUIPE = "sem-equipe";
const ALVO =
  "flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border bg-card p-3 text-left shadow-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const VOLTAR =
  "inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary hover:bg-muted";

type Estado =
  | { fase: "carregando" }
  | { fase: "erro"; texto: string; tentando: boolean }
  | { fase: "ok"; dados: DadosAcompanhar };

/**
 * Onde a pessoa está: imobiliária inteira, uma equipe, ou um corretor (dentro de uma equipe). `deTodos` = o corretor
 * foi aberto pela lista "Todos os corretores" (F4): Voltar devolve para a lista, com a mesma busca.
 */
type Caminho = { equipe: string | null; corretor: string | null; deTodos?: boolean };
/** "Ver por" (F4): equipes/corretores da equipe (padrão) ou a lista única "Todos os corretores". */
type Visao = "equipes" | "todos";

function textoErro(e: unknown): string {
  if (e instanceof ErroLeitura && e.code === "42501")
    return "Esta aba é para a diretoria, o gestor e o Team Leader.";
  return "Não foi possível carregar o Acompanhar. Nenhum número foi mostrado para não confundir com zero.";
}

export function Acompanhar() {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [caminho, setCaminho] = useState<Caminho>({ equipe: null, corretor: null });
  // Visão e busca ficam aqui, acima dos níveis, para continuarem iguais quando a pessoa volta do corretor.
  const [visao, setVisao] = useState<Visao>("equipes");
  const [busca, setBusca] = useState("");
  const seq = useRef(0);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    // "Hoje" de São Paulo recalculado a cada leitura (a aba pode atravessar a meia-noite).
    const hoje = hojeSaoPaulo();
    try {
      const dados = await lerAcompanhar(db, hoje);
      if (minha !== seq.current) return;
      setEstado({ fase: "ok", dados });
    } catch (e) {
      if (minha !== seq.current) return;
      setEstado({ fase: "erro", texto: textoErro(e), tentando: false });
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const tentarDeNovo = () => {
    setEstado((s) => (s.fase === "erro" ? { ...s, tentando: true } : s));
    void carregar();
  };

  return (
    <Card>
      <CardHeader className="px-3 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-lg" data-testid="acomp-titulo">
          <Target className="h-5 w-5" aria-hidden /> Acompanhar
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Meta da imobiliária × o que já foi feito em {ANO_PLANO}. Sem ajuste, vale a meta que o
          corretor colocou no Meu Plano.
        </p>
      </CardHeader>
      <CardContent className="space-y-4 px-3 sm:px-6" data-testid="acomp">
        {estado.fase === "carregando" ? (
          <div data-testid="acomp-carregando">
            <ListSkeleton rows={4} label="Carregando o Acompanhar" />
          </div>
        ) : estado.fase === "erro" ? (
          <div data-testid="acomp-erro">
            <ErrorState onRetry={tentarDeNovo} retrying={estado.tentando}>
              {estado.texto}
            </ErrorState>
          </div>
        ) : (
          <Conteudo
            dados={estado.dados}
            caminho={caminho}
            setCaminho={setCaminho}
            visao={visao}
            setVisao={setVisao}
            busca={busca}
            setBusca={setBusca}
          />
        )}
      </CardContent>
    </Card>
  );
}

type Grupo = { id: string; nome: string; pessoas: PessoaAcompanhar[] };

function Conteudo({
  dados,
  caminho,
  setCaminho,
  visao,
  setVisao,
  busca,
  setBusca,
}: {
  dados: DadosAcompanhar;
  caminho: Caminho;
  setCaminho: (c: Caminho) => void;
  visao: Visao;
  setVisao: (v: Visao) => void;
  busca: string;
  setBusca: (t: string) => void;
}) {
  const { hoje, todas } = dados;
  const grupos = useMemo<Grupo[]>(() => {
    const ids = new Set(dados.equipes.map((e) => e.id));
    const lista: Grupo[] = dados.equipes.map((e) => ({
      id: e.id,
      nome: e.nome,
      pessoas: dados.pessoas.filter((p) => p.teamId === e.id),
    }));
    // "Sem equipe" só para a diretoria (gestor/TL recebem só a própria equipe do banco).
    const sem = dados.pessoas.filter((p) => !p.teamId || !ids.has(p.teamId));
    if (todas && sem.length) lista.push({ id: SEM_EQUIPE, nome: "Sem equipe", pessoas: sem });
    return lista;
  }, [dados, todas]);
  const calc = useCallback(
    (pessoas: readonly PessoaAcompanhar[]) =>
      acompanharGrupo(pessoas, dados.real, dados.andamento, hoje),
    [dados, hoje],
  );

  // Gestor/TL com uma equipe só: abre direto nela (não existe nível "imobiliária" para eles).
  const fixa = !todas && grupos.length === 1 ? grupos[0].id : null;
  const equipeId = caminho.equipe ?? fixa;
  const grupo = equipeId ? (grupos.find((g) => g.id === equipeId) ?? null) : null;

  // "Todos os corretores" (F4): uma linha por pessoa do escopo devolvido pelo banco, com o nome da equipe dela. Os
  // números saem de acompanharGrupo (a mesma conta dos outros níveis); ordem e busca, de acompanhar.ts (ListaTodos).
  const linhasTodos = useMemo<LinhaTodos[]>(() => {
    const pessoas = grupos.flatMap((g) => g.pessoas);
    const grupoDe = new Map(grupos.flatMap((g) => g.pessoas.map((p) => [p.userId, g] as const)));
    return acompanharGrupo(pessoas, dados.real, dados.andamento, hoje).pessoas.map((p) => ({
      pessoa: p,
      equipe: grupoDe.get(p.userId)?.nome ?? "Sem equipe",
      grupoId: grupoDe.get(p.userId)?.id ?? SEM_EQUIPE,
    }));
  }, [grupos, dados, hoje]);
  const verPor = (
    <div className="grid grid-cols-2 gap-2 pt-2" role="group" aria-label="Ver por">
      {(
        [
          ["equipes", fixa ? "Corretores da equipe" : "Equipes"],
          ["todos", "Todos os corretores"],
        ] as const
      ).map(([v, rotulo]) => (
        <button
          key={v}
          type="button"
          aria-pressed={visao === v}
          data-testid={`acomp-ver-${v}`}
          onClick={() => setVisao(v)}
          className={`min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            visao === v
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-background hover:bg-muted"
          }`}
        >
          {rotulo}
        </button>
      ))}
    </div>
  );
  const listaTodos = (
    <ListaTodos
      linhas={linhasTodos}
      busca={busca}
      setBusca={setBusca}
      renderItem={(l, marca) => (
        <Item
          id={`acomp-todos-item-${l.pessoa.userId}`}
          nome={l.pessoa.nome}
          r={l.pessoa}
          extra={marca}
          vigente={dados.vigente}
          onClick={() =>
            setCaminho({ equipe: l.grupoId, corretor: l.pessoa.userId, deTodos: true })
          }
        />
      )}
    />
  );

  const topo = (
    <>
      <p className="text-xs text-muted-foreground" data-testid="acomp-escopo">
        🔒 {todas ? "Você vê a imobiliária inteira." : "Você vê só a(s) equipe(s) que lidera."}
      </p>
      {!dados.vigente ? (
        <p
          data-testid="acomp-antes-jan"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          ⚪ As metas começam a contar em janeiro de {ANO_PLANO}. Até lá aparecem só as metas, sem %
          nem barra.
        </p>
      ) : null}
    </>
  );

  if (!todas && grupos.length === 0)
    return (
      <>
        {topo}
        <div data-testid="acomp-sem-equipe">
          <EmptyState icon={Users}>
            Você ainda não lidera nenhuma equipe. O Acompanhar mostra só as equipes que você lidera.
          </EmptyState>
        </div>
      </>
    );

  // ---------------------------------------------------------------- corretor
  if (grupo && caminho.corretor) {
    const p = grupo.pessoas.find((x) => x.userId === caminho.corretor);
    const r = p ? calc([p]).pessoas[0] : null;
    return (
      <>
        {topo}
        <button
          type="button"
          className={VOLTAR}
          data-testid="acomp-voltar"
          onClick={() =>
            setCaminho(
              caminho.deTodos
                ? { equipe: fixa ? grupo.id : null, corretor: null }
                : { equipe: grupo.id, corretor: null },
            )
          }
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />{" "}
          {caminho.deTodos ? "Voltar para Todos os corretores" : `Voltar para ${grupo.nome}`}
        </button>
        <Nivel titulo={r?.nome ?? "Corretor"} nivel="corretor" />
        {!r ? (
          <EmptyState>Este corretor não está mais nesta equipe.</EmptyState>
        ) : (
          <>
            <p className="text-sm text-muted-foreground" data-testid="acomp-marca-ajuste">
              {r.ajustado
                ? "Meta ajustada pela imobiliária."
                : "Sem ajuste: usa a meta que ele colocou."}
            </p>
            {r.semMeta ? (
              <p
                data-testid="acomp-pessoa-sem-meta"
                className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground"
              >
                Sem meta: este corretor ainda não preencheu o Meu Plano e não tem ajuste.
              </p>
            ) : null}
            <CartoesAcompanhar cartoes={r.cartoes} />
          </>
        )}
        <ComoLer />
      </>
    );
  }

  // ---------------------------------------------------------------- equipe
  if (grupo) {
    const g = calc(grupo.pessoas);
    return (
      <>
        {topo}
        {todas || (!fixa && grupos.length > 1) ? (
          <button
            type="button"
            className={VOLTAR}
            data-testid="acomp-voltar"
            onClick={() => setCaminho({ equipe: null, corretor: null })}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />{" "}
            {todas ? "Voltar para a imobiliária" : "Voltar para as minhas equipes"}
          </button>
        ) : null}
        <Nivel titulo={grupo.nome} nivel="equipe" />
        {grupo.pessoas.length === 0 ? (
          <div data-testid="acomp-equipe-vazia">
            <EmptyState icon={Users}>Nenhum corretor nesta equipe.</EmptyState>
          </div>
        ) : (
          <>
            <Legenda g={g} />
            <CartoesAcompanhar cartoes={g.cartoes} />
            {fixa ? verPor : <h3 className="pt-2 text-sm font-semibold">Corretores da equipe</h3>}
            {fixa && visao === "todos" ? (
              listaTodos
            ) : (
              <div className="space-y-2">
                {g.pessoas.map((p) => (
                  <Item
                    key={p.userId}
                    id={`acomp-corretor-${p.userId}`}
                    nome={p.nome}
                    r={p}
                    extra={
                      p.semMeta
                        ? "Sem meta"
                        : p.ajustado
                          ? "Meta ajustada pela imobiliária"
                          : "Sem ajuste: usa a meta que ele colocou"
                    }
                    vigente={dados.vigente}
                    onClick={() => setCaminho({ equipe: grupo.id, corretor: p.userId })}
                  />
                ))}
              </div>
            )}
          </>
        )}
        <ComoLer />
      </>
    );
  }

  // ---------------------------------------------------------------- imobiliária inteira (diretoria) / minhas equipes
  const total = todas ? calc(dados.pessoas) : null;
  return (
    <>
      {topo}
      <Nivel titulo={todas ? "Imobiliária inteira" : "Minhas equipes"} nivel="imobiliaria" />
      {total ? (
        dados.pessoas.length === 0 ? (
          <EmptyState icon={Users}>Nenhum corretor com meta na imobiliária.</EmptyState>
        ) : (
          <>
            <Legenda g={total} />
            <CartoesAcompanhar cartoes={total.cartoes} />
          </>
        )
      ) : null}
      {verPor}
      {visao === "todos" ? (
        listaTodos
      ) : (
        <div className="space-y-2">
          {grupos.map((gr) => {
            const g = calc(gr.pessoas);
            return (
              <Item
                key={gr.id}
                id={`acomp-equipe-${gr.id}`}
                nome={gr.nome}
                r={g}
                extra={`${gr.pessoas.length} ${gr.pessoas.length === 1 ? "corretor" : "corretores"}`}
                vigente={dados.vigente}
                onClick={() => setCaminho({ equipe: gr.id, corretor: null })}
              />
            );
          })}
        </div>
      )}
      <ComoLer />
    </>
  );
}

function Nivel({ titulo, nivel }: { titulo: string; nivel: string }) {
  return (
    <h2 className="text-base font-bold" data-testid="acomp-nivel" data-nivel={nivel}>
      {titulo}
    </h2>
  );
}

/** Legenda curta (SPEC §12): o realizado considera só quem tem meta neste grupo. */
function Legenda({ g }: { g: AcompanharGrupo }) {
  return (
    <p className="text-xs text-muted-foreground" data-testid="acomp-legenda">
      O concluído considera só as pessoas com meta aqui.
      {g.qtdSemMeta > 0
        ? ` ${g.qtdSemMeta} ${g.qtdSemMeta === 1 ? "pessoa sem meta fica" : "pessoas sem meta ficam"} fora.`
        : ""}
    </p>
  );
}

function Item({
  id,
  nome,
  r,
  extra,
  vigente,
  onClick,
}: {
  id: string;
  nome: string;
  r: Pick<AcompanharPessoa, "cartoes" | "farol">;
  extra: string;
  vigente: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={ALVO} data-testid={id} onClick={onClick}>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{nome}</span>
          <Farol f={r.farol} testid="item-farol" />
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {ORDEM_CARTOES.map((k) => (
            <span key={k}>
              {ROTULO_CARTAO[k]}: {vigente ? pct(r.cartoes[k].pctConcluido) : "–"}
            </span>
          ))}
        </span>
        <span className="block text-xs text-muted-foreground">{extra}</span>
      </span>
      <span className="flex shrink-0 items-center text-xs text-primary">
        Ver <ChevronRight className="h-4 w-4" aria-hidden />
      </span>
    </button>
  );
}

function ComoLer() {
  return (
    <p
      className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"
      data-testid="acomp-como-ler"
    >
      <b>Como ler:</b> a barra colorida é o que já foi concluído; a parte azul clara é o que está em
      andamento; o risco escuro (▮) é onde deveria estar hoje. 🟢 No ritmo (100% ou mais do
      esperado) · 🟡 Atenção (80–99%) · 🔴 Atrás (menos de 80%) · ⚪ ainda não começou ou sem meta.
    </p>
  );
}
