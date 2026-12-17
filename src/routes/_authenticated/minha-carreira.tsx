import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { PapeisRestritos, useAuth } from "@/lib/auth";
import { papeisNaCarreira, podeVerMinhaCarreira } from "@/lib/minha-imobiliaria/acesso";
import { guardaMinhaCarreira } from "@/lib/minha-carreira-guarda";
import { errorMessage } from "@/lib/errors";
import { opportunitiesEnabled } from "@/lib/oportunidades-module";
import {
  captureCandidate,
  faixaTexto,
  isExpired,
  pairKey,
  type CaptureCandidate,
  type OpportunityPost,
} from "@/lib/oportunidades";
import {
  PARADO_DIAS,
  PARADO_MIN_VIEWS,
  ROTULO_PENDENCIA,
  filtrarCaptacoes,
  oportunidadesParaMim,
  ordenarPendencias,
  periodoAtual,
  textoDias,
  textoNumerosPortal,
  type FiltroCaptacoes,
  type MinhaCaptacao,
  type Pendencia,
  type PendenciaKind,
} from "@/lib/minha-carreira";
import { seloFinalizada } from "@/lib/captacao-finalizar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, ListSkeleton, PageHeader, Pill, type Tom } from "@/components/visual/base";
import { PainelMetasCorretor } from "@/components/minha-carreira/PainelMetasCorretor";
import { MeuPlanoCartao } from "@/components/minha-carreira/MeuPlanoCartao";
import { MeuDinheiro } from "@/components/minha-carreira/MeuDinheiro";
import { Conquistas } from "@/components/minha-carreira/Conquistas";
import { Diario } from "@/components/minha-carreira/Diario";
import { GestaoDiaria } from "@/components/minha-carreira/GestaoDiaria";
import {
  NotaErroLinha,
  NotaSelo,
  NotaSeloReserva,
  DICA_SEM_ANUNCIO,
  podeTerNota,
  temSelo,
  useNotasDaLista,
} from "@/components/minha-carreira/NotaSelo";
import { ABAS_CARREIRA, ROTULO_ABA, abaCarreira, type AbaCarreira } from "@/lib/gestao-diaria";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { VouchersCarreira } from "@/components/fotos/VouchersCarreira";
import {
  MeuTermometro,
  MinhaProxima1a1,
  OndePerdeMais,
  useMinhaGestao,
} from "@/components/gestao/MinhaGestao";
import { ROTULO_EXTRA } from "@/lib/inteligencia-gestao-tela";
import { ItemPendenciaProposta } from "@/components/proposta-compra/PendenciasPropostas";
import { usePendenciasPropostas } from "@/components/proposta-compra/usePendenciasPropostas";
import {
  ItemVisitasSemCaptacao,
  useVisitasSemCaptacao,
} from "@/components/minha-carreira/VisitasSemCaptacao";
import { InfoDot } from "@/components/dashboard/shared";
import { EXPLICA_QUADRO } from "@/lib/explicacoes-quadros";
import { CheckCircle2, ListTodo, Radar, Sprout, Building2 } from "lucide-react";

// Minha carreira, PR 1 (card t_07d196a7): só leitura. Blocos 1 (O que fazer hoje), 4 (Minhas
// captações) e 5 (Oportunidades para mim). Tudo do corretor logado na imobiliária ativa: as RPCs
// filtram por auth.uid() e current_org_id() no banco; a tela não recebe dado de colega.
export const Route = createFileRoute("/_authenticated/minha-carreira")({
  head: () => ({ meta: [{ title: "Minha carreira" }] }),
  // Gestão Diária (t_3fb22707): subaba na URL; sem ?aba= ou inválida abre sempre a Gestão Diária.
  validateSearch: (s: Record<string, unknown>): { aba?: AbaCarreira } => ({
    aba: abaCarreira(s.aba),
  }),
  // Admin/super_admin puro vai para "Minha imobiliária"; quem acumula admin com corretor/gestor/TL fica
  // (D1 de Denis 07/12, t_3fb22707). Regra em guardaMinhaCarreira (testada executando).
  beforeLoad: guardaMinhaCarreira,
  component: MinhaCarreiraPage,
});

// RPCs da migração 20261016100000 (ainda fora de types.ts).
const db = supabase as unknown as SupabaseClient;

const TOM: Record<PendenciaKind, Tom> = {
  devolvida: "amber",
  vencendo: "amber",
  atrasada: "amber",
  documentos: "blue",
  sem_anuncio: "slate",
};

type PostRow = Omit<OpportunityPost, "valor_min" | "valor_max" | "valor"> & {
  valor_min: number | string | null;
  valor_max: number | string | null;
  valor: number | string | null;
};
const num = (v: number | string | null) => (v == null ? null : Number(v));

type Estado<T> = { data: T | null; error: string | null };
const CARREGANDO = { data: null, error: null };

/**
 * Devolução 2 da revisão (t_3fb22707): dentro de Minha carreira valem só os papéis de carreira. Quem acumula
 * admin/super_admin com corretor não herda aqui a visão de equipe (Diário da equipe, 1:1, planos da equipe);
 * gestor/TL continuam com o escopo deles. Minha imobiliária segue com os papéis inteiros.
 */
function MinhaCarreiraPage() {
  const { roles, loading } = useAuth();
  const restritos = useMemo(() => papeisNaCarreira(roles), [roles]);
  // Papéis ainda carregando: nada monta (nem a Gestão Diária, nem o conteúdo de "Mais").
  if (loading) return <ListSkeleton />;
  return (
    <PapeisRestritos roles={restritos}>
      <MinhaCarreiraConteudo />
    </PapeisRestritos>
  );
}

function MinhaCarreiraConteudo() {
  const { user, roles } = useAuth();
  const userId = user?.id ?? null;
  // A Gestão Diária só existe para quem tem corretor, gestor ou TL na org atual. Os demais papéis que a rota
  // já deixava entrar (ex.: financeiro) seguem com o conteúdo de antes (as outras subabas), mesmo com ?aba=gestao.
  // PR B (t_15372fcf, Denis 08/12): NENHUMA subaba de equipe aqui, para nenhum papel; só os números da pessoa.
  const temGestao = podeVerMinhaCarreira(roles);
  const abas = useMemo(() => ABAS_CARREIRA.filter((a) => temGestao || a !== "gestao"), [temGestao]);
  const abaUrl = abaCarreira(Route.useSearch().aba);
  const aba: AbaCarreira = abas.includes(abaUrl) ? abaUrl : abas[0];
  const navigate = useNavigate();
  const [pend, setPend] = useState<Estado<Pendencia[]>>(CARREGANDO);
  const [caps, setCaps] = useState<Estado<MinhaCaptacao[]>>(CARREGANDO);
  const [opps, setOpps] = useState<
    Estado<{ post: OpportunityPost; capture: CaptureCandidate }[]> & { off?: boolean }
  >(CARREGANDO);
  const [filtroCaps, setFiltroCaps] = useState<FiltroCaptacoes>("todas");
  const gestao = useMinhaGestao(userId);
  // Proposta de compra (t_da0dac53): só com o módulo proposta_compra ligado (o banco devolve vazio se não).
  const propostas = usePendenciasPropostas(userId);
  // Visita do Visita MAX sem captação (t_ed5bc39b): só o corretor da visita e o líder (o banco confere).
  const visitasSem = useVisitasSemCaptacao(userId);
  // Nota do imóvel F4 (t_57f2fbb5): 1 chamada a nota_imovel_dados, ao lado de minhas_captacoes.
  const notas = useNotasDaLista(userId);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    db.rpc("minhas_pendencias").then(({ data, error }) => {
      if (!alive) return;
      setPend(
        error
          ? { data: null, error: errorMessage(error, "Não foi possível carregar as pendências.") }
          : { data: (data ?? []) as Pendencia[], error: null },
      );
    });
    db.rpc("minhas_captacoes", { _dias: PARADO_DIAS, _min_views: PARADO_MIN_VIEWS }).then(
      ({ data, error }) => {
        if (!alive) return;
        setCaps(
          error
            ? { data: null, error: errorMessage(error, "Não foi possível carregar as captações.") }
            : { data: (data ?? []) as MinhaCaptacao[], error: null },
        );
      },
    );
    (async () => {
      if (!(await opportunitiesEnabled())) {
        if (alive) setOpps({ data: [], error: null, off: true });
        return;
      }
      const desde = new Date(Date.now() - 9 * 86_400_000).toISOString();
      const [p, h, c] = await Promise.all([
        db
          .from("opportunity_posts")
          .select(
            "id,kind,tipo,finalidade,bairro,valor_min,valor_max,valor,corretor,texto,posted_at",
          )
          .eq("kind", "procura")
          .gte("posted_at", desde)
          .order("posted_at", { ascending: false })
          .limit(500),
        db.from("opportunity_hidden_pairs").select("post_id,target_id"),
        db.rpc("opportunity_capture_candidates"),
      ]);
      if (!alive) return;
      const erro = p.error ?? c.error;
      if (erro) {
        setOpps({
          data: null,
          error: errorMessage(erro, "Não foi possível carregar as oportunidades."),
        });
        return;
      }
      const posts = ((p.data ?? []) as PostRow[])
        .map((r) => ({
          ...r,
          valor_min: num(r.valor_min),
          valor_max: num(r.valor_max),
          valor: num(r.valor),
        }))
        .filter((x) => !isExpired(x.posted_at));
      const hidden = new Set(
        ((h.data ?? []) as { post_id: string; target_id: string }[]).map((x) =>
          pairKey(x.post_id, x.target_id),
        ),
      );
      const captures = ((c.data ?? []) as Parameters<typeof captureCandidate>[0][]).map(
        captureCandidate,
      );
      setOpps({ data: oportunidadesParaMim(posts, captures, hidden, userId), error: null });
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const pendencias = useMemo(() => (pend.data ? ordenarPendencias(pend.data) : null), [pend.data]);
  const captacoes = useMemo(
    () => (caps.data ? filtrarCaptacoes(caps.data, filtroCaps) : null),
    [caps.data, filtroCaps],
  );
  const paradas = caps.data ? filtrarCaptacoes(caps.data, "paradas").length : 0;
  const finalizadas = caps.data ? filtrarCaptacoes(caps.data, "finalizadas").length : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Sprout}
        title="Minha carreira"
        description="Só o que é seu: pendências, captações e pedidos que encaixam nos seus imóveis."
      />

      {/* Gestão Diária (t_3fb22707): 1ª subaba e padrão. "Mais" = todo o conteúdo de antes, sem mexer. */}
      <Tabs
        value={aba}
        onValueChange={(v) =>
          void navigate({ to: ".", search: { aba: abaCarreira(v) }, replace: true })
        }
      >
        <TabsList
          className="flex h-auto w-full justify-start overflow-x-auto sm:inline-flex sm:w-auto"
          data-testid="abas-carreira"
        >
          {abas.map((a) => (
            <TabsTrigger key={a} value={a} data-testid={`aba-${a}`} className="shrink-0">
              {ROTULO_ABA[a]}
            </TabsTrigger>
          ))}
        </TabsList>
        {temGestao ? (
          <TabsContent value="gestao" className="mt-4">
            {userId ? <GestaoDiaria userId={userId} /> : null}
          </TabsContent>
        ) : null}

        {/* Minha semana: Diário completo (histórico, dias anteriores) + termômetro e 1:1 da própria pessoa. */}
        <TabsContent value="semana" className="mt-4 space-y-6">
          {/* Inteligência de gestão (t_01d580b6): só com o módulo inteligencia_gestao ligado. */}
          {gestao.on && gestao.linha ? <MeuTermometro linha={gestao.linha} /> : null}
          {gestao.on ? <MinhaProxima1a1 ultima={gestao.ultima} hoje={periodoAtual().hoje} /> : null}
          {userId ? (
            <Diario
              userId={userId}
              extraSemana={gestao.gargalo ? <OndePerdeMais g={gestao.gargalo} /> : undefined}
            />
          ) : null}
        </TabsContent>

        {/* Painel de metas 2027 (t_2fa76ce2): substitui o "Meu mês" (decisão de Denis, 19/11). */}
        <TabsContent value="metas" className="mt-4 space-y-6">
          {userId ? <PainelMetasCorretor userId={userId} /> : null}
        </TabsContent>

        <TabsContent value="dinheiro" className="mt-4 space-y-6">
          {userId ? <MeuDinheiro userId={userId} /> : null}
        </TabsContent>

        <TabsContent value="conquistas" className="mt-4 space-y-6">
          {userId ? <Conquistas userId={userId} /> : null}
        </TabsContent>

        {/* Meu Plano 2027 (t_1ac2e95d): só com o módulo meu_plano_2027 ligado. */}
        <TabsContent value="plano" className="mt-4 space-y-6">
          {userId ? <MeuPlanoCartao userId={userId} /> : null}
        </TabsContent>

        {/* Pendências e captações: O que fazer hoje, Minhas captações, Oportunidades e vouchers de fotos. */}
        <TabsContent value="pendencias" className="mt-4 space-y-6">
          <Card className="relative">
            <InfoDot label="O que é este quadro" text={EXPLICA_QUADRO.oQueFazerHoje} />
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ListTodo className="h-5 w-5" aria-hidden /> O que fazer hoje
              </CardTitle>
              <p className="text-sm text-muted-foreground">Da mais urgente para a menos urgente.</p>
            </CardHeader>
            <CardContent>
              {pend.error ? (
                <p className="text-sm text-destructive">{pend.error}</p>
              ) : !pendencias ? (
                <ListSkeleton />
              ) : pendencias.length === 0 &&
                gestao.extras.length === 0 &&
                propostas.length === 0 &&
                visitasSem.itens.length === 0 ? (
                <EmptyState icon={CheckCircle2}>Nenhuma pendência. Tudo em dia.</EmptyState>
              ) : (
                <ul className="divide-y" data-testid="minhas-pendencias">
                  <ItemVisitasSemCaptacao
                    itens={visitasSem.itens}
                    onMudou={visitasSem.recarregar}
                  />
                  {propostas.map((p) => (
                    <ItemPendenciaProposta key={`${p.kind}-${p.propostaId}`} p={p} />
                  ))}
                  {/* Inteligência de gestão (t_01d580b6): itens a mais, só com o módulo ligado. */}
                  {gestao.extras.map((x) => {
                    const imovel = x.capture_id
                      ? (caps.data?.find((c) => c.capture_id === x.capture_id)?.imovel ?? null)
                      : null;
                    return (
                      <li
                        key={x.chave}
                        className="flex flex-wrap items-center gap-2 py-2.5"
                        data-kind={x.kind}
                      >
                        <Pill tom={x.kind === "reuniao_45" ? "amber" : "violet"}>
                          {ROTULO_EXTRA[x.kind]}
                        </Pill>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">{x.detalhe}</p>
                          {x.kind === "reuniao_45" ? (
                            <p className="text-xs text-muted-foreground">
                              {imovel ?? "Imóvel sem descrição"}
                            </p>
                          ) : null}
                        </div>
                        <Button asChild size="sm" variant="outline">
                          {x.capture_id ? (
                            <Link to="/exclusividades/$id" params={{ id: x.capture_id }}>
                              Abrir
                            </Link>
                          ) : x.kind === "lead_sem_resposta" ? (
                            <Link to="/meus-leads">Abrir</Link>
                          ) : (
                            <Link to="/painel-equipe">Abrir</Link>
                          )}
                        </Button>
                      </li>
                    );
                  })}
                  {pendencias.map((p, i) => (
                    <li
                      key={`${p.kind}-${p.capture_id}-${i}`}
                      className="flex flex-wrap items-center gap-2 py-2.5"
                    >
                      <Pill tom={TOM[p.kind]}>{ROTULO_PENDENCIA[p.kind]}</Pill>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{p.detalhe}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.imovel ?? "Imóvel sem descrição"}
                          {textoDias(p) ? ` · ${textoDias(p)}` : ""}
                        </p>
                      </div>
                      <Button asChild size="sm" variant="outline">
                        <Link to="/exclusividades/$id" params={{ id: p.capture_id }}>
                          Abrir
                        </Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Vouchers de fotos (t_d86ab990): só com o módulo Agendar fotos ligado. */}
          {userId ? <VouchersCarreira /> : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Building2 className="h-5 w-5" aria-hidden /> Minhas captações
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Últimos {PARADO_DIAS} dias nos portais. “Parado” = menos de {PARADO_MIN_VIEWS}{" "}
                visualizações e nenhum contato no período.
              </p>
              <div className="flex gap-2 pt-1" role="group" aria-label="Filtro de captações">
                <Button
                  size="sm"
                  variant={filtroCaps === "todas" ? "default" : "outline"}
                  onClick={() => setFiltroCaps("todas")}
                >
                  Todas
                </Button>
                <Button
                  size="sm"
                  variant={filtroCaps === "paradas" ? "default" : "outline"}
                  onClick={() => setFiltroCaps("paradas")}
                >
                  Só paradas ({paradas})
                </Button>
                <Button
                  size="sm"
                  variant={filtroCaps === "finalizadas" ? "default" : "outline"}
                  onClick={() => setFiltroCaps("finalizadas")}
                  data-testid="filtro-finalizadas"
                >
                  Finalizadas ({finalizadas})
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {caps.error ? (
                <p className="text-sm text-destructive">{caps.error}</p>
              ) : !captacoes ? (
                <ListSkeleton />
              ) : captacoes.length === 0 ? (
                filtroCaps === "paradas" ? (
                  <EmptyState>Nenhum imóvel parado.</EmptyState>
                ) : filtroCaps === "finalizadas" ? (
                  <EmptyState>Nenhuma captação finalizada.</EmptyState>
                ) : (
                  // A rota só abre com o módulo de captação ligado (beforeLoad), então o botão
                  // aparece apenas quando o módulo está ativo.
                  <EmptyState
                    icon={Building2}
                    action={
                      <Button asChild size="sm">
                        <Link to="/exclusividades">Nova captação</Link>
                      </Button>
                    }
                  >
                    Cadastre sua primeira captação exclusiva.
                  </EmptyState>
                )
              ) : (
                <>
                  <NotaErroLinha estado={notas.estado} onTentar={notas.tentarDeNovo} />
                  <ul className="divide-y" data-testid="minhas-captacoes">
                    {captacoes.map((c) => (
                      <li key={c.capture_id} className="flex flex-wrap items-center gap-2 py-2.5">
                        {/* Nota do imóvel F4 (t_57f2fbb5): selo ou o espaço dele enquanto carrega. */}
                        {notas.estado === "carregando" && podeTerNota(c.status) ? (
                          <NotaSeloReserva id={c.capture_id} />
                        ) : notas.estado === "ok" ? (
                          <NotaSelo
                            id={c.capture_id}
                            nota={notas.porCaptacao.get(c.capture_id)}
                            codigo={c.listing_code}
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">
                            {c.imovel ?? "Imóvel sem descrição"}
                            {c.listing_code ? (
                              <span className="text-muted-foreground"> · {c.listing_code}</span>
                            ) : null}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {textoNumerosPortal(c)}
                            {c.dias_restantes != null
                              ? c.dias_restantes < 0
                                ? ` · exclusividade vencida há ${-c.dias_restantes} dias`
                                : ` · exclusividade: faltam ${c.dias_restantes} dias`
                              : ""}
                            {/* t_4e14c8ed item 1: sem anúncio ligado, a orientação aparece na tela (não só no leitor). */}
                            {/* Já aparece junto da reserva do selo (sem salto quando a nota chega). */}
                            {!c.listing_code &&
                            (notas.estado === "carregando"
                              ? podeTerNota(c.status)
                              : notas.estado === "ok" &&
                                temSelo(notas.porCaptacao.get(c.capture_id))) ? (
                              <span data-testid={`nota-dica-${c.capture_id}`}>
                                {" · "}
                                {DICA_SEM_ANUNCIO}
                              </span>
                            ) : null}
                          </p>
                        </div>
                        {c.status === "finalizada" ? (
                          // t_bea96dd2: finalizada com motivo — encerrada, sem cobrança (reabre no dossiê).
                          <Pill tom="slate">
                            {seloFinalizada(c.finalizada_motivo, c.finalizada_descricao)}
                          </Pill>
                        ) : c.status === "vendida" ? (
                          // t_b7ee343b: vendida pela venda ligada — encerrada, sem cobrança.
                          <Pill tom="violet">Vendida</Pill>
                        ) : c.status !== "aprovada" ? (
                          <Pill tom={c.status === "devolvida" ? "amber" : "slate"}>
                            {c.status === "devolvida"
                              ? "Devolvida"
                              : c.status === "rascunho"
                                ? "Rascunho"
                                : "Em análise"}
                          </Pill>
                        ) : c.parado === true ? (
                          <Pill tom="red">Parado</Pill>
                        ) : c.parado === false ? (
                          <Pill tom="green">Com movimento</Pill>
                        ) : (
                          <Pill tom="slate">Sem dado</Pill>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Radar className="h-5 w-5" aria-hidden /> Oportunidades para mim
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Pedidos de clientes do grupo que encaixam nas suas captações.
              </p>
            </CardHeader>
            <CardContent>
              {opps.off ? (
                <p className="text-sm text-muted-foreground">
                  O módulo Oportunidades não está ligado nesta imobiliária.
                </p>
              ) : opps.error ? (
                <p className="text-sm text-destructive">{opps.error}</p>
              ) : !opps.data ? (
                <ListSkeleton />
              ) : opps.data.length === 0 ? (
                <EmptyState icon={Radar}>
                  {caps.data && caps.data.length === 0
                    ? "As oportunidades aparecem aqui quando você tiver captações: mostramos os pedidos de clientes do grupo que encaixam nos seus imóveis."
                    : "Nenhum pedido encaixa nas suas captações agora."}
                </EmptyState>
              ) : (
                <ul className="divide-y" data-testid="minhas-oportunidades">
                  {opps.data.slice(0, 10).map(({ post, capture }) => (
                    <li key={`${post.id}-${capture.id}`} className="py-2.5">
                      <p className="text-sm font-medium">
                        {post.corretor} procura {post.tipo ?? "imóvel"}
                        {post.bairro ? ` no ${post.bairro}` : ""} · {faixaTexto(post)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Encaixa na sua captação: {capture.tipo ?? "imóvel"}
                        {capture.bairro ? ` — ${capture.bairro}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {opps.data && opps.data.length > 0 ? (
                <Button asChild size="sm" variant="outline" className="mt-3">
                  <Link to="/oportunidades">Ver no mural</Link>
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
