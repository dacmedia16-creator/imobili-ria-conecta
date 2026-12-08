import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  listCaptures,
  listUnits,
  setCaptureGeo,
  situacaoVendaLista,
} from "@/lib/exclusive-captures-db";
import { idsVendidas } from "@/lib/captacao-ativa";
import { guardExclusiveRoute } from "@/lib/exclusive-captures-guard";
import {
  formatDateBR,
  validityText,
  VALIDITY_STYLE,
  type Capture,
  type ExclusiveUnit,
} from "@/lib/exclusive-captures";
import {
  applyFilters,
  bairroLabel,
  brl,
  buildDashboard,
  EMPTY_FILTERS,
  geoKey,
  geoQueries,
  SITUATION_COLOR,
  SITUATION_LABEL,
  situation,
  type Filters,
  type Group,
  type Situation,
} from "@/lib/exclusive-captures-dashboard";
import { loadAgencyProfile, type AgencyProfile } from "@/lib/agency-profile";
import { CapturesMap } from "@/components/exclusividades/CapturesMap";
import {
  anuncioComLocal,
  filterSiteListings,
  SITE_COLOR,
  SITE_LABEL,
  textoForaDoMapa,
  textoSemLocalXml,
} from "@/lib/mapa-anuncios-site";
import { useSiteListings } from "@/hooks/use-site-listings";
import { CapturesFilters } from "@/components/exclusividades/CapturesFilters";
import { PorCorretorTab } from "@/components/exclusividades/PorCorretorTab";
import { PendenciasFeedback } from "@/components/exclusividades/PendenciasFeedback";
import { useAuth } from "@/lib/auth";
import { PAPEIS_PAINEL_EQUIPE } from "@/lib/painel-equipe-calc";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/errors";
import { hojeSaoPaulo } from "@/lib/hoje-sao-paulo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { ArrowLeft, MapPinned } from "lucide-react";
import { KpiGridSkeleton, ListSkeleton, PageHeader } from "@/components/visual/base";

type PainelSearch = { aba?: "por-corretor"; equipe?: string };

export const Route = createFileRoute("/_authenticated/exclusividades/painel")({
  head: () => ({ meta: [{ title: "Painel e mapa das captações" }] }),
  validateSearch: (raw: Record<string, unknown>): PainelSearch => ({
    ...(raw.aba === "por-corretor" ? { aba: "por-corretor" as const } : {}),
    ...(typeof raw.equipe === "string" && /^[0-9a-f-]{36}$/i.test(raw.equipe)
      ? { equipe: raw.equipe }
      : {}),
  }),
  beforeLoad: guardExclusiveRoute,
  component: CapturesDashboard,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** OpenStreetMap/Nominatim: só o endereço do imóvel, 1 consulta por segundo (política de uso). */
async function geocode(c: Capture, agency: AgencyProfile | null): Promise<[number, number] | null> {
  for (const q of geoQueries(c, agency ?? undefined)) {
    const url =
      "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=" +
      encodeURIComponent(q);
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    await sleep(1100);
    if (!r.ok) throw new Error(`OpenStreetMap ${r.status}`);
    const [hit] = (await r.json()) as { lat: string; lon: string }[];
    if (hit) return [Number(hit.lat), Number(hit.lon)];
  }
  return null;
}

function Ranking({ title, rows }: { title: string; rows: Group[] }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {rows.length === 0 ? (
          <p className="text-muted-foreground">Sem dados.</p>
        ) : (
          <table className="w-full">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-left font-normal">Nome</th>
                <th className="text-right font-normal">Captações</th>
                <th className="text-right font-normal">Em vigor</th>
                <th className="text-right font-normal">Valor em vigor</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 10).map((g) => (
                <tr key={g.key} className="border-t">
                  <td className="py-1 pr-2">{g.key}</td>
                  <td className="text-right">{g.total}</td>
                  <td className="text-right">{g.aprovadas}</td>
                  <td className="text-right">{g.valor ? brl(g.valor) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

function CapturesDashboard() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const { hasAny } = useAuth();
  // Aba "Por corretor": só quem lidera equipe ou é admin (o banco repete a regra).
  const podePorCorretor = hasAny([...PAPEIS_PAINEL_EQUIPE]);
  const isAdmin = hasAny(["admin", "super_admin"]);
  const aba = podePorCorretor && search.aba === "por-corretor" ? "por-corretor" : "geral";
  const setAba = (v: string) =>
    navigate({
      to: "/exclusividades/painel",
      search: v === "por-corretor" ? { aba: "por-corretor", equipe: search.equipe } : {},
      replace: true,
    });
  const today = hojeSaoPaulo();
  const [captures, setCaptures] = useState<Capture[]>([]);
  // PR2b (D8): ids das captações com venda assinada (mesma RPC dos selos da lista); falha = nenhuma.
  const [vendidas, setVendidas] = useState<ReadonlySet<string>>(new Set());
  const [units, setUnits] = useState<ExclusiveUnit[]>([]);
  const [agency, setAgency] = useState<AgencyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [hidden, setHidden] = useState<Situation[]>([]);
  const [locating, setLocating] = useState<{ done: number; total: number } | null>(null);
  // Camada "anúncios do site RE/MAX" (só venda): desligada por padrão (são centenas de pinos).
  // Mesma carga/regras da tela "Mapa de captações" (hook compartilhado, t_17cb27a7).
  const {
    site,
    erro: siteErro,
    soltos,
    porCaptacao,
    foraDoMapa,
    semLocalXml,
    fonte: siteFonte,
  } = useSiteListings(agency);
  const [siteShown, setSiteShown] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    Promise.all([listCaptures(), listUnits(), loadAgencyProfile(), situacaoVendaLista()])
      .then(([list, unitList, agencyProfile, vendaMap]) => {
        setCaptures(list);
        setVendidas(idsVendidas(vendaMap.values()));
        setUnits(unitList);
        // A camada do site respeita mapa_site_enabled dentro de useSiteListings.
        setAgency(agencyProfile);
      })
      .catch((e) => toast.error(errorMessage(e, "Falha ao carregar captações")))
      .finally(() => setLoading(false));
  }, []);

  // Localiza no mapa as captações cujo endereço ainda não tem coordenada (ou mudou).
  useEffect(() => {
    if (loading || started.current) return;
    const pending = captures.filter((c) => !c.archived_at && geoKey(c) && c.geo_key !== geoKey(c));
    if (!pending.length) return;
    started.current = true;
    void (async () => {
      setLocating({ done: 0, total: pending.length });
      for (const [i, c] of pending.entries()) {
        try {
          const hit = await geocode(c, agency);
          const key = geoKey(c);
          await setCaptureGeo(c.id, key, hit?.[0] ?? null, hit?.[1] ?? null);
          setCaptures((list) =>
            list.map((x) =>
              x.id === c.id
                ? { ...x, geo_key: key, geo_lat: hit?.[0] ?? null, geo_lon: hit?.[1] ?? null }
                : x,
            ),
          );
        } catch {
          break; // serviço indisponível: tenta de novo na próxima visita
        }
        setLocating({ done: i + 1, total: pending.length });
      }
      setLocating(null);
    })();
  }, [loading, captures, agency]);

  const filtered = useMemo(
    () => applyFilters(captures, filters, today, units, vendidas),
    [captures, filters, today, units, vendidas],
  );
  const d = useMemo(
    () => buildDashboard(filtered, today, units, vendidas),
    [filtered, today, units, vendidas],
  );
  const onMap = filtered.filter((c) => !hidden.includes(situation(c, today, vendidas).s));
  const siteOnMap = useMemo(
    () => filterSiteListings(soltos, filters, siteShown),
    [soltos, filters, siteShown],
  );
  const semLocal = filtered.filter(
    (c) => c.geo_lat == null && !anuncioComLocal(porCaptacao.get(c.id)),
  ).length;
  const active = captures.filter((c) => !c.archived_at);

  const kpi = (label: string, value: string | number, color?: string) => (
    <div className="rounded-md border p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {color && <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />}
        {label}
      </div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        icon={MapPinned}
        title="Painel e mapa das captações"
        description="Mostra só as captações que você pode ver. Valores consideram exclusividades em vigor."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/exclusividades">
              <ArrowLeft className="mr-1 h-4 w-4" /> Voltar para a lista
            </Link>
          </Button>
        }
      />

      {podePorCorretor && (
        <Tabs value={aba} onValueChange={setAba}>
          <TabsList>
            <TabsTrigger value="geral">Visão geral e mapa</TabsTrigger>
            <TabsTrigger value="por-corretor">Por corretor</TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      {podePorCorretor && aba === "geral" && <PendenciasFeedback />}

      {aba === "por-corretor" ? (
        loading ? (
          <ListSkeleton rows={5} label="Carregando corretores" />
        ) : (
          <PorCorretorTab
            captures={captures}
            today={today}
            isAdmin={isAdmin}
            equipeInicial={search.equipe}
            onEquipeChange={(id) =>
              navigate({
                to: "/exclusividades/painel",
                search: { aba: "por-corretor", equipe: id },
                replace: true,
              })
            }
          />
        )
      ) : (
        visaoGeral()
      )}
    </div>
  );

  // Função que devolve JSX (não componente): não remonta o mapa a cada renderização.
  function visaoGeral() {
    return (
      <>
        <Card>
          <CardContent className="pt-6">
            <CapturesFilters
              captures={active}
              value={filters}
              onChange={setFilters}
              units={units}
            />
          </CardContent>
        </Card>

        {loading ? (
          <KpiGridSkeleton count={6} className="sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-6" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {kpi("Captações", d.total)}
              {kpi(SITUATION_LABEL.em_vigor, d.porSituacao.em_vigor, SITUATION_COLOR.em_vigor)}
              {kpi(SITUATION_LABEL.vencendo, d.porSituacao.vencendo, SITUATION_COLOR.vencendo)}
              {kpi(SITUATION_LABEL.vencida, d.porSituacao.vencida, SITUATION_COLOR.vencida)}
              {kpi("Em andamento", d.porSituacao.em_andamento, SITUATION_COLOR.em_andamento)}
              {kpi(SITUATION_LABEL.rascunho, d.porSituacao.rascunho, SITUATION_COLOR.rascunho)}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {kpi("Valor dos imóveis em exclusividade", brl(d.valorEmVigor))}
              {kpi("Comissão potencial (pelo % do contrato)", brl(d.comissaoPotencial))}
              {kpi(
                "Média de dias da criação à assinatura",
                d.mediaDiasAteAssinatura === null ? "—" : `${d.mediaDiasAteAssinatura} dias`,
              )}
            </div>
            {d.semValor > 0 && (
              <p className="text-xs text-muted-foreground">
                {d.semValor} exclusividade(s) em vigor sem valor do imóvel preenchido não entram na
                soma.
              </p>
            )}

            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base">Mapa</CardTitle>
                <div className="flex flex-wrap gap-2 text-xs">
                  {(Object.keys(SITUATION_LABEL) as Situation[]).map((s) => {
                    const off = hidden.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() =>
                          setHidden((h) => (off ? h.filter((x) => x !== s) : [...h, s]))
                        }
                        className={`flex items-center gap-1 rounded-full border px-2 py-0.5 ${off ? "opacity-60 line-through" : ""}`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ background: SITUATION_COLOR[s] }}
                        />
                        {SITUATION_LABEL[s]}
                      </button>
                    );
                  })}
                  {soltos.length > 0 && (
                    <button
                      type="button"
                      aria-pressed={siteShown}
                      onClick={() => setSiteShown((x) => !x)}
                      className={`flex items-center gap-1 rounded-full border px-2 py-0.5 ${siteShown ? "" : "opacity-60"}`}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ background: SITE_COLOR }} />
                      {SITE_LABEL} ({soltos.length})
                    </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <CapturesMap
                  captures={onMap}
                  today={today}
                  city={agency?.cidade ?? null}
                  uf={agency?.uf ?? null}
                  onOpen={(id) => navigate({ to: "/exclusividades/$id", params: { id } })}
                  siteListings={siteOnMap}
                  linkedListings={porCaptacao}
                />
                {siteShown && soltos.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {filters.situacao || filters.unidade || filters.mesAssinatura
                      ? "Anúncios do site ocultos: os filtros de situação, unidade e mês de assinatura valem só para captações."
                      : `${siteOnMap.length} anúncio(s) RE/MAX de venda no mapa (pinos vermelhos menores), do ${siteFonte === "xml" ? "XML RE/MAX" : "site RE/MAX"}, coleta de ${site[0] ? formatDateBR(site[0].coleta.slice(0, 10)) : "—"}. Captação com contorno vermelho já está anunciada. ${textoForaDoMapa(foraDoMapa, siteFonte)}`}
                  </p>
                )}
                {siteShown && semLocalXml.length > 0 && (
                  <p className="text-xs text-muted-foreground" data-testid="sem-local-xml">
                    {textoSemLocalXml(semLocalXml)}
                  </p>
                )}
                {siteErro && (
                  <p className="text-xs text-muted-foreground">
                    Anúncios do site RE/MAX indisponíveis no momento.
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {locating
                    ? `Localizando endereços no mapa… ${locating.done}/${locating.total}`
                    : semLocal > 0
                      ? `${semLocal} captação(ões) sem endereço localizável ficam fora do mapa (rascunhos sem endereço ou endereço não encontrado).`
                      : "Todas as captações filtradas estão no mapa."}{" "}
                  Localização aproximada pelo OpenStreetMap.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  Vencimentos (vencidas e próximos 60 dias)
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm">
                {d.proximosVencimentos.length === 0 ? (
                  <p className="text-muted-foreground">
                    Nenhuma exclusividade vencendo nos próximos 60 dias.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {d.proximosVencimentos.map(({ c, v }) => (
                      <li
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <Link
                          to="/exclusividades/$id"
                          params={{ id: c.id }}
                          className="hover:underline"
                        >
                          {c.form_data.imovel?.endereco || "Imóvel"} · {bairroLabel(c)} ·{" "}
                          {c.broker_name}
                        </Link>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${VALIDITY_STYLE[v.level]}`}
                        >
                          {validityText(v)} · assinada em {formatDateBR(v.start)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-3 lg:grid-cols-3">
              <Ranking title="Por corretor" rows={d.porCorretor} />
              <Ranking title="Por bairro" rows={d.porBairro} />
              <Ranking title="Por unidade" rows={d.porUnidade} />
            </div>
          </>
        )}
      </>
    );
  }
}
