import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { Inbox, KanbanSquare, Plus, Trophy, Users, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AjudaInfo } from "@/components/visual/AjudaInfo";
import { EmptyState, ListSkeleton, PageHeader, Pill, TOM_PILL } from "@/components/visual/base";
import { gruposDaFila, tituloHoje } from "@/lib/telas-lote1";
import {
  contarSituacoes,
  filtrarQuadro,
  filtroAtivo,
  FILTRO_VAZIO,
  origensPresentes,
  type FiltroQuadro,
  type Situacao,
} from "@/lib/telas-lote2";
import { LeadDetalhe } from "@/components/leads/LeadDetalhe";

import { NovoLeadDialog } from "@/components/leads/NovoLeadDialog";
import { CrmQuadro } from "@/components/crm/CrmQuadro";
import { BotaoNovoLead } from "@/components/crm/BotaoNovoLead";
import { CrmMoverDialog, type PedidoMover } from "@/components/crm/CrmMoverDialog";
import { CrmFeitoDialog } from "@/components/crm/CrmFeitoDialog";
import {
  aguardandoMeuAceite,
  CONFIG_PADRAO,
  podeCadastrarLead,
  ORIGEM_LABEL,
  type CapturaOpcao,
  type Lead,
  type LeadConfig,
  type MotivoPerda,
  type Origem,
  type Pessoa,
} from "@/lib/leads";
import { carregarOpcoes, lerConfig, listarMotivos } from "@/lib/leads-db";
import { exclusiveEnabled, listUnits } from "@/lib/exclusive-captures-db";
import type { ExclusiveUnit } from "@/lib/exclusive-captures";
import {
  diaMes,
  FUNIL,
  FUNIS,
  filaDoDia,
  funilDe,
  hojeSP,
  nomeEtapa,
  pedidoAoMover,
  type Etapa,
  type Funil,
} from "@/lib/crm";
import { definirFunil, listarLeadsCrm, resumoTarefas, statusVendas } from "@/lib/crm-db";
import { seloVenda } from "@/lib/crm-venda-selo";
import type { SaleStatus } from "@/lib/status";
import { SeloVendaLead } from "@/components/crm/SeloVendaLead";
import { mapaResumo, type ResumoTarefas } from "@/lib/crm-tarefas";

import type { Venda, Temperatura } from "@/lib/crm-venda-db";
import { estaQuente, ehVenda, prioridade } from "@/lib/crm-venda";
import { ouvirTrocaEmOutraAba } from "@/lib/unidade-ativa";
import { Classificacao } from "./Classificacao";
import { podeAtenderLeads } from "@/lib/leads";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

// Textos do ícone "i" (Denis 29/11, t_4dff2cda): o que é e para que serve, em linguagem de corretor.
const AJUDA = {
  etapa: "Em que fase do atendimento o lead está neste funil.",
  proximo:
    "Quando você vai falar de novo com esse cliente. Todo lead em andamento precisa ter um; sem ele (ou atrasado), o card fica vermelho.",
  mover: "Muda o lead de etapa no funil quando o atendimento avança ou para.",
  trocar:
    "Use se o cliente quer outra coisa: comprar (Venda), vender/anunciar (Captação) ou alugar (Locação). Troca o lead para o funil certo.",
} as const;
const AJUDA_CONV: Record<Funil, string> = {
  venda: "Use quando o negócio fechar: cria a venda já preenchida a partir deste lead.",
  captacao:
    "Use quando o proprietário fechar: cria a captação exclusiva a partir deste lead, com você como captador.",
  locacao: "",
};

// Texto do botão "É …? Trocar de funil" para cada funil de destino.
const TROCA_TXT: Record<Funil, string> = {
  venda: "comprador (Venda)",
  captacao: "proprietário (Captação)",
  locacao: "locação (Locação)",
};

type Pedido = PedidoMover | { lead: Lead; para: null; tipo: "proximo" } | null;

/**
 * CRM com três funis (Venda, Captação e Locação — t_d4c8b724) e fila do dia. Individual para todos os papéis (Denis 24/11,
 * t_b855dbb8): só os leads em que o usuário é o responsável. Visão de equipe fica no painel Leads.
 */
export function CrmPagina() {
  const { user, roles, platformContext, impersonation, loading, session } = useAuth();
  const [unidade, setUnidade] = useState(0);
  useEffect(() => ouvirTrocaEmOutraAba(() => setUnidade((v) => v + 1)), []);
  if (loading) return <ListSkeleton />;
  if (!user || platformContext || !podeAtenderLeads(roles))
    return <p role="alert">CRM indisponível para este acesso.</p>;
  // Troca de identidade desmonta a carteira e os formulários no próprio render.
  const identidade = JSON.stringify([
    unidade,
    user.id,
    roles,
    user.app_metadata?.organization_id,
    !!impersonation,
    session?.expires_at,
  ]);
  return <Carteira key={identidade} />;
}

function Carteira() {
  const { user, hasAny, impersonation } = useAuth();
  const gestor = hasAny(["admin", "super_admin", "gestor"]);
  // t_b9bc4578: corretor e team leader também cadastram lead (para si); o diálogo esconde o Responsável.
  const podeNovo = podeCadastrarLead(hasAny);
  const meuId = user?.id;
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [tarefas, setTarefas] = useState<Map<string, ResumoTarefas>>(() => new Map());
  const [vendas, setVendas] = useState<Map<string, SaleStatus>>(() => new Map());
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [capturas, setCapturas] = useState<CapturaOpcao[]>([]);
  const [motivos, setMotivos] = useState<MotivoPerda[]>([]);
  const [config, setConfig] = useState<LeadConfig>(CONFIG_PADRAO);
  const [captacaoLigada, setCaptacaoLigada] = useState(false);
  const [unidades, setUnidades] = useState<ExclusiveUnit[]>([]);
  const [aba, setAba] = useState<string>("venda");
  const [abertoId, setAbertoId] = useState<string | null>(null);
  const [pedido, setPedido] = useState<Pedido>(null);
  const [feito, setFeito] = useState<Lead | null>(null);
  // Sobe a cada "✅ Feito" salvo: o painel aberto relê a linha do tempo sem fechar/reabrir (revisão t_32c9eb41).
  const [eventosVersao, setEventosVersao] = useState(0);
  const [novo, setNovo] = useState(false);
  const [busy, setBusy] = useState(false);
  // Filtros rápidos por funil (t_29b7cd5e): só filtram o que já veio da mesma consulta.
  const [filtros, setFiltros] = useState<Record<Funil, FiltroQuadro>>({
    venda: FILTRO_VAZIO,
    captacao: FILTRO_VAZIO,
    locacao: FILTRO_VAZIO,
  });
  const mudarFiltro = (f: Funil, novo: Partial<FiltroQuadro>) =>
    setFiltros((atual) => ({ ...atual, [f]: { ...atual[f], ...novo } }));
  const [hoje, setHoje] = useState(() => hojeSP());
  const [erro, setErro] = useState(false);
  const [estadoTarefas, setEstadoTarefas] = useState<"lendo" | "erro" | "ok">("lendo");
  const geracao = useRef(0);
  const vivo = useRef(true);
  const [aviso, setAviso] = useState("");
  const [saiu, setSaiu] = useState(false);
  const gravando = useRef(new Map<string, "enviando" | "relendo">());
  const [pendentes, setPendentes] = useState(new Set<string>());
  const carregar = useCallback(async () => {
    if (!meuId || !vivo.current) return;
    const vez = ++geracao.current;
    const atual = () => vez === geracao.current && vivo.current;
    setErro(false);
    setHoje(hojeSP());
    let lista: Lead[];
    try {
      for (let tentativa = 0; ; tentativa++) {
        const inicio = hojeSP();
        try {
          lista = await listarLeadsCrm(meuId);
          if (!atual()) return;
          if (inicio !== hojeSP()) throw new Error("virada");

          break;
        } catch (e) {
          if (!tentativa && inicio !== hojeSP() && atual()) continue;
          throw e;
        }
      }
      setHoje(hojeSP());
      setLeads(lista);
      setVendas(new Map());
      setEstadoTarefas("lendo");
      setTarefas(new Map());
      const presente = (id: string) => lista.some((l) => l.id === id);
      setAbertoId((id) => (id && presente(id) ? id : null));
      const vigente = (anterior: Lead) =>
        lista.some(
          (l) =>
            l.id === anterior.id &&
            l.funil === anterior.funil &&
            l.etapa === anterior.etapa &&
            l.atribuido_em === anterior.atribuido_em &&
            l.aceito_em === anterior.aceito_em,
        );
      setPedido((p) => (p && vigente(p.lead) ? p : null));
      setFeito((l) => (l && vigente(l) ? l : null));
    } catch {
      if (!atual()) return;
      setLeads(null);
      setErro(true);
      setAbertoId(null);
      setPedido(null);
      setFeito(null);
      return;
    } finally {
      // Só a carga vigente pode liberar o próximo toque. Se ela falhou, a
      // carteira já está oculta até o retry; escritas em trânsito ficam travadas.
      if (atual() && gravando.current.size) {
        for (const [id, fase] of gravando.current)
          if (fase === "relendo") gravando.current.delete(id);
        setPendentes(new Set(gravando.current.keys()));
      }
    }
    void resumoTarefas(lista.map((l) => l.id))
      .then((rs) => {
        if (atual()) {
          setTarefas(mapaResumo(rs));
          setEstadoTarefas("ok");
        }
      })
      .catch(() => {
        if (atual()) setEstadoTarefas("erro");
      });
    void statusVendas(lista.map((l) => l.sale_id ?? ""))
      .then((m) => {
        if (atual()) setVendas(m);
      })
      .catch(() => {
        if (atual()) setVendas(new Map());
      });
  }, [meuId]);

  useEffect(() => {
    vivo.current = true;
    let timer: number;
    function atualizar() {
      window.clearTimeout(timer);
      void carregar();
      // Dia civil de São Paulo. Ao voltar do segundo plano também refazemos o relógio.
      const agora = Date.now();
      let limite = agora + 27 * 3600000,
        inicio = agora;
      const dia = hojeSP(new Date(agora));
      while (limite - inicio > 1) {
        const meio = Math.floor((inicio + limite) / 2);
        if (hojeSP(new Date(meio)) === dia) inicio = meio;
        else limite = meio;
      }
      timer = window.setTimeout(atualizar, limite - agora);
    }
    function voltar() {
      if (!document.hidden) {
        atualizar();
        setEventosVersao((v) => v + 1);
      }
    }
    atualizar();
    window.addEventListener("focus", voltar);
    document.addEventListener("visibilitychange", voltar);
    return () => {
      vivo.current = false;
      geracao.current++;
      window.clearTimeout(timer);
      window.removeEventListener("focus", voltar);
      document.removeEventListener("visibilitychange", voltar);
    };
  }, [carregar]);

  useEffect(() => {
    carregarOpcoes()
      .then((o) => {
        setPessoas(o.responsaveis);
        setCapturas(o.capturas);
      })
      .catch(() => undefined);
    listarMotivos()
      .then(setMotivos)
      .catch(() => undefined);
    lerConfig()
      .then(setConfig)
      .catch(() => undefined);
    exclusiveEnabled()
      .then((on) => {
        setCaptacaoLigada(on);
        if (on)
          void listUnits()
            .then(setUnidades)
            .catch(() => undefined);
      })
      .catch(() => undefined);
  }, [carregar]);

  const nomeDe = useCallback(
    (id: string | null) =>
      id ? (pessoas.find((p) => p.id === id)?.nome ?? "Pessoa") : "Sem responsável",
    [pessoas],
  );
  const fotoDe = useCallback(
    (id: string | null) => (id ? (pessoas.find((p) => p.id === id)?.avatar_url ?? null) : null),
    [pessoas],
  );
  const doFunil = (f: Funil) => (leads ?? []).filter((l) => funilDe(l) === f);
  const fila = useMemo(() => filaDoDia(leads ?? [], hoje, user?.id), [leads, hoje, user?.id]);
  const grupos = useMemo(() => gruposDaFila(fila), [fila]);
  const aberto = leads?.find((l) => l.id === abertoId) ?? null;

  const filtroAtual = useRef(filtros.venda);
  useEffect(() => {
    filtroAtual.current = filtros.venda;
    setSaiu(false);
  }, [filtros.venda]);
  const podeMarcar = (l: Venda) =>
    l.pode_classificar && hasAny(["corretor"]) && !impersonation && l.responsavel_id === meuId;
  const marcar = async (l: Venda, valor: Temperatura) => {
    if (!podeMarcar(l) || gravando.current.has(l.id)) return;
    gravando.current.set(l.id, "enviando");
    setPendentes(new Set(gravando.current.keys()));
    setAviso("");
    setHoje(hojeSP());
    try {
      const { classificar } = await import("@/lib/crm-venda-db");
      if (!vivo.current) return;
      const confirmado = await classificar(l, valor);
      if (!vivo.current) return;
      const filtro = filtroAtual.current;
      if (
        filtro.situacao === "quentes" &&
        (!filtro.origem || filtro.origem === l.origem) &&
        l.temperatura === "quente" &&
        confirmado.temperatura !== "quente"
      )
        setSaiu(true);
    } catch (e) {
      if (!vivo.current) return;
      const codigo = e instanceof Error && "codigo" in e ? e.codigo : "";
      if (codigo === "42501") {
        setAbertoId(null);
        setPedido(null);
        setFeito(null);
        setLeads(null);
      }
      setAviso(
        codigo === "40001"
          ? "Este lead mudou. Atualize para continuar."
          : codigo === "42501"
            ? "Este lead não está mais disponível."
            : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      // Mesmo com resposta perdida não habilitar outro toque antes da releitura.
      gravando.current.set(l.id, "relendo");
      await carregar();
    }
  };
  const podeMexer = (l: Lead) =>
    !(l.funil === "venda" && l.no_banco_desde) &&
    !aguardandoMeuAceite(l, user?.id) &&
    (gestor || l.responsavel_id === user?.id) &&
    (gestor || (l.etapa !== "ganho" && l.etapa !== "perdido"));

  // t_cdad291d (fatia B): botões do próximo contato no cartão = mesmo podeMexer do painel + lead aberto
  // (gestor em lead ganho/perdido não vê, igual ao painel). Ninguém passa a mexer em mais leads.
  const podeContato = (l: Lead) => podeMexer(l) && l.etapa !== "ganho" && l.etapa !== "perdido";
  const editarProximo = (l: Lead) => setPedido({ lead: l, para: null, tipo: "proximo" });

  // Só retirar após confirmação. Invalidar também qualquer leitura anterior.
  const arquivado = (id: string) => {
    setPedido(null);
    setAbertoId(null);
    setLeads((lista) => lista?.filter((l) => l.id !== id) ?? null);
    void carregar();
  };

  const pedirMover = (l: Lead, para: Etapa) => {
    if (l.funil === "venda" && l.no_banco_desde) return;
    const p = pedidoAoMover(l, para, {
      gestor,
      aguardandoAceite: aguardandoMeuAceite(l, user?.id),
    });
    if (p === "nada") return;
    if (p === "bloqueado") {
      toast.error(
        aguardandoMeuAceite(l, user?.id)
          ? "Aceite o lead antes de movê-lo."
          : "Este lead não pode ir para essa etapa.",
      );
      return;
    }
    setPedido({ lead: l, para, tipo: p });
  };

  const trocarFunil = async (l: Lead, f: Funil) => {
    setBusy(true);
    try {
      await definirFunil(l.id, f);
      toast.success(`Lead movido para o ${FUNIL[f].nome}.`);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível trocar o funil."));
    } finally {
      setBusy(false);
    }
  };

  const blocoCrm = (l: Lead) => {
    const f = funilDe(l);
    const mexe = podeMexer(l);
    const aberta = l.etapa !== "ganho" && l.etapa !== "perdido";
    const convertido = l.sale_id || l.capture_convertida_id;
    return (
      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="flex items-center gap-1 font-medium">
          CRM · {FUNIL[f].nome}
          <AjudaInfo texto={AJUDA.etapa} />
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tom="slate">{nomeEtapa(f, l.etapa as Etapa)}</Pill>
          {convertido &&
            (l.sale_id ? (
              <SeloVendaLead selo={seloVenda(l.sale_id, vendas)!} />
            ) : (
              <Pill tom="green">Captação vinculada</Pill>
            ))}
        </div>
        {ehVenda(l) && (
          <Classificacao
            key={`${l.id}:${l.revisao}:${l.atribuido_em}`}
            lead={l}
            pode={podeMarcar(l)}
            ocupado={pendentes.has(l.id)}
            onSalvar={marcar}
          />
        )}
        {aviso && <p role="alert">{aviso}</p>}
        {aberta && (
          <p className={l.proximo_contato_em ? "" : "font-medium text-red-700 dark:text-red-300"}>
            Próximo contato:{" "}
            {l.proximo_contato_em
              ? `${diaMes(l.proximo_contato_em)} — ${l.proximo_contato_motivo ?? ""}`
              : "sem próximo passo"}{" "}
            <AjudaInfo texto={AJUDA.proximo} />
          </p>
        )}
        {mexe && (
          <div className="space-y-2">
            {/* t_32c9eb41: com próximo contato, "Feito" (registra + novo próximo) e "Editar" lado a lado; sem
                próximo contato não há o que dar como feito: só "Definir próximo contato" (decisão 1). */}
            {aberta &&
              (l.proximo_contato_em ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setFeito(l)}>
                    ✅ Feito
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPedido({ lead: l, para: null, tipo: "proximo" })}
                  >
                    ✏️ Editar data/motivo
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPedido({ lead: l, para: null, tipo: "proximo" })}
                >
                  Definir próximo contato
                </Button>
              ))}
            <div className="flex items-center gap-1">
              <select
                className={SELECT}
                value=""
                onChange={(e) => e.target.value && pedirMover(l, e.target.value as Etapa)}
                aria-label="Mover para"
              >
                <option value="">Mover para…</option>
                {FUNIL[f].etapas
                  .filter((e) => e !== l.etapa)
                  .map((e) => (
                    <option key={e} value={e}>
                      {nomeEtapa(f, e)}
                    </option>
                  ))}
              </select>
              <AjudaInfo texto={AJUDA.mover} />
            </div>
            {!convertido &&
              l.etapa !== "perdido" &&
              (f === "venda" || (f === "captacao" && captacaoLigada)) && (
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    onClick={() => setPedido({ lead: l, para: "ganho", tipo: "fechar" })}
                  >
                    {FUNIL[f].conv}
                  </Button>
                  <AjudaInfo texto={AJUDA_CONV[f]} />
                </div>
              )}
            {(l.etapa === "novo" || l.etapa === "em_atendimento") && (
              <div className="flex flex-wrap items-center gap-1">
                {FUNIS.filter((o) => o !== f).map((o) => (
                  <Button
                    key={o}
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void trocarFunil(l, o)}
                  >
                    É {TROCA_TXT[o]}? Trocar de funil
                  </Button>
                ))}
                <AjudaInfo texto={AJUDA.trocar} />
              </div>
            )}
          </div>
        )}
      </section>
    );
  };

  const SITUACOES: { valor: Situacao; rotulo: string }[] = [
    { valor: "todos", rotulo: "Todos" },
    { valor: "atrasados", rotulo: "Atrasados" },
    { valor: "sem", rotulo: "Sem próximo passo" },
  ];

  const quadro = (f: Funil) => {
    const todos = doFunil(f);
    const filtro = filtros[f];
    const conta = {
      ...contarSituacoes(todos, filtro.origem, hoje),
      hoje: filtrarQuadro(todos, { ...filtro, situacao: "hoje" }, hoje).length,
      quentes: todos.filter((l) => (!filtro.origem || filtro.origem === l.origem) && estaQuente(l))
        .length,
    };
    const situacoes = [...SITUACOES];
    if (f === "venda")
      situacoes.splice(
        2,
        0,
        { valor: "hoje", rotulo: "Hoje" },
        { valor: "quentes", rotulo: "Quentes" },
      );
    const origens = origensPresentes(todos);
    const filtrados = filtrarQuadro(todos, filtro, hoje);
    if (f === "venda") filtrados.sort(prioridade(hoje));
    if (leads === null) return <TabsContent value={f}>{!erro && <ListSkeleton />}</TabsContent>;
    return (
      <TabsContent value={f} className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {FUNIL[f].nome}: leads de {FUNIL[f].publico}. Arraste o cartão para mudar de etapa (no
          celular: segure o cartão ou use “Mover para…” no lead). Vermelho = sem próximo passo ou
          atrasado.
        </p>
        {/* Filtros rápidos (t_29b7cd5e). Cor + texto + número, como no resto do ADM MAX. */}
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filtros rápidos"
          data-testid={`crm-filtros-${f}`}
        >
          {situacoes.map((o) => {
            const ativo = filtro.situacao === o.valor;
            const n = conta[o.valor];
            const alerta = (o.valor === "atrasados" || o.valor === "sem") && n > 0;
            return (
              <button
                key={o.valor}
                type="button"
                aria-pressed={ativo}
                data-testid={`crm-filtro-${f}-${o.valor}`}
                onClick={() => mudarFiltro(f, { situacao: o.valor })}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  ativo
                    ? alerta
                      ? TOM_PILL.red + " ring-1 ring-rose-500/40"
                      : "border-primary bg-primary text-primary-foreground"
                    : alerta
                      ? "border-rose-500/30 bg-background text-rose-700 hover:bg-rose-500/5 dark:text-rose-300"
                      : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {o.rotulo}
                <span className="tabular-nums opacity-80">{n}</span>
              </button>
            );
          })}
          <select
            className="h-8 rounded-full border border-input bg-background px-3 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            value={filtro.origem}
            onChange={(e) => mudarFiltro(f, { origem: e.target.value as Origem | "" })}
            aria-label="Filtrar por origem"
            data-testid={`crm-filtro-${f}-origem`}
            disabled={origens.length === 0}
          >
            <option value="">Todas as origens</option>
            {filtro.origem && !origens.some((o) => o.valor === filtro.origem) && (
              <option value={filtro.origem}>{ORIGEM_LABEL[filtro.origem]}</option>
            )}
            {origens.map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.rotulo}
              </option>
            ))}
          </select>
          {filtroAtivo(filtro) && (
            <button
              type="button"
              onClick={() => mudarFiltro(f, FILTRO_VAZIO)}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              data-testid={`crm-filtro-${f}-limpar`}
            >
              <X className="h-3.5 w-3.5" aria-hidden /> Limpar filtros
              <span className="sr-only">
                (mostrando {filtrados.length} de {todos.length})
              </span>
            </button>
          )}
          {filtroAtivo(filtro) && (
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Mostrando {filtrados.length} de {todos.length}
            </span>
          )}
        </div>
        {f === "venda" && (saiu || (!filtrados.length && filtroAtivo(filtro))) && (
          <div role="status">
            {saiu ? "O lead saiu do filtro. " : ""}
            {!filtrados.length ? "Nenhum resultado · " : ""}
            <Button variant="outline" onClick={() => mudarFiltro(f, FILTRO_VAZIO)}>
              Ver todos
            </Button>
          </div>
        )}
        {f === "venda" && !todos.length && !filtroAtivo(filtro) ? (
          <p>Nenhum lead de Venda na sua carteira.</p>
        ) : (
          <CrmQuadro
            key={f}
            funil={f}
            venda={f === "venda" ? { pendentes, podeMarcar, marcar, estadoTarefas } : undefined}
            leads={filtrados}
            hoje={hoje}
            nomeDe={nomeDe}
            mostrarDono={false}
            podeArrastar={podeMexer}
            onSoltar={pedirMover}
            onOpen={(l) => setAbertoId(l.id)}
            podeContato={podeContato}
            onFeito={setFeito}
            onEditar={editarProximo}
            tarefas={tarefas}
            vendas={vendas}
            fotoDe={fotoDe}
          />
        )}
      </TabsContent>
    );
  };

  return (
    <div
      data-testid="crm-carteira"
      className="space-y-4 [&_button]:min-h-11 [&_button]:min-w-11 [&_select]:min-h-11 [&_button]:whitespace-normal"
    >
      <PageHeader
        icon={KanbanSquare}
        title="CRM"
        description="Funil de Venda (compradores), Funil de Captação (proprietários) e Funil de Locação (aluguel). Todo lead em andamento precisa de um próximo contato."
        actions={podeNovo ? <BotaoNovoLead onClick={() => setNovo(true)} /> : undefined}
      />

      {erro && (
        <p role="alert">
          Não foi possível carregar a carteira.{" "}
          <Button onClick={() => void carregar()}>Tentar de novo</Button>
        </p>
      )}
      {aviso && <p role="alert">{aviso}</p>}
      {leads && estadoTarefas === "erro" && (
        <p role="alert">
          Tarefas indisponíveis. <Button onClick={() => void carregar()}>Tentar de novo</Button>
        </p>
      )}
      {leads?.some((l) => l.contatoIndisponivel) && (
        <p role="alert">
          Não foi possível carregar o contato.{" "}
          <Button onClick={() => void carregar()}>Tentar de novo</Button>
        </p>
      )}
      <Tabs value={aba} onValueChange={setAba}>
        {/* Celular (t_d97f306e, item 9): nomes curtos e contador pequeno, as 4 abas numa linha. */}
        <TabsList className="grid h-auto w-full grid-cols-4 sm:flex sm:w-auto sm:flex-wrap sm:justify-start">
          {(
            [
              { v: "venda", longo: "Funil de Venda", curto: "Venda", n: doFunil("venda").length },
              {
                v: "captacao",
                longo: "Funil de Captação",
                curto: "Captação",
                n: doFunil("captacao").length,
              },
              {
                v: "locacao",
                longo: "Funil de Locação",
                curto: "Locação",
                n: doFunil("locacao").length,
              },
              { v: "fila", longo: "Minha fila do dia", curto: "Fila", n: fila.length },
            ] as const
          ).map((a) => (
            <TabsTrigger
              key={a.v}
              value={a.v}
              aria-label={leads ? `${a.longo} (${a.n})` : a.longo}
              className="max-sm:flex-col max-sm:gap-0 gap-1 px-1.5 text-xs sm:px-3 sm:text-sm"
            >
              <span className="sm:hidden">{a.curto}</span>
              <span className="max-sm:hidden">{a.longo}</span>
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground sm:text-[11px]">
                {leads ? a.n : "—"}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>

        {quadro("venda")}
        {quadro("captacao")}
        {quadro("locacao")}

        <TabsContent value="fila" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight" data-testid="fila-titulo">
              {tituloHoje(hoje)}
            </h2>
            <p className="text-xs text-muted-foreground">
              Ordem: aceite → atrasados → sem próximo passo → para hoje.
            </p>
          </div>
          {leads === null ? (
            erro ? null : (
              <ListSkeleton />
            )
          ) : (
            <>
              {/* Contadores dos 4 grupos, com cor + texto (regra de Denis). Fila vazia: só o estado vazio. */}
              {fila.length > 0 && (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="fila-contadores">
                  {grupos.map((g) => (
                    <li key={g.motivo}>
                      <a
                        href={`#fila-${g.motivo}`}
                        onClick={(e) => {
                          if (!g.total) e.preventDefault();
                        }}
                        aria-disabled={!g.total}
                        className={`flex h-full flex-col rounded-lg border p-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          g.total
                            ? `${TOM_PILL[g.tom]} hover:shadow-sm`
                            : "bg-card text-muted-foreground"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium">{g.titulo}</span>
                          <span className="text-2xl font-semibold tabular-nums">{g.total}</span>
                        </span>
                        <span className="mt-0.5 text-xs opacity-90">
                          {g.total ? g.explica : "Nada aqui."}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}

              {fila.length === 0 ? (
                <EmptyState
                  icon={Trophy}
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      {podeNovo && (
                        <Button size="sm" onClick={() => setNovo(true)}>
                          <Plus className="mr-1 h-4 w-4" /> Novo lead
                        </Button>
                      )}
                      <Button size="sm" variant="outline" asChild>
                        <Link to={gestor ? "/painel-leads" : "/meus-leads"} hash="banco">
                          <Inbox className="mr-1 h-4 w-4" /> Ver Banco da imobiliária
                        </Link>
                      </Button>
                    </div>
                  }
                >
                  {(leads ?? []).length === 0
                    ? "Você ainda não tem leads no CRM. Pegue um no Banco da imobiliária para começar."
                    : "Tudo em dia: nenhum lead pendente para hoje."}
                </EmptyState>
              ) : (
                grupos
                  .filter((g) => g.total > 0)
                  .map((g) => (
                    <section
                      key={g.motivo}
                      id={`fila-${g.motivo}`}
                      className="scroll-mt-4 space-y-1.5"
                      aria-labelledby={`fila-${g.motivo}-titulo`}
                      data-testid={`fila-grupo-${g.motivo}`}
                    >
                      <h3
                        id={`fila-${g.motivo}-titulo`}
                        className="flex items-center gap-2 text-sm font-semibold"
                      >
                        <Pill tom={g.tom}>{g.titulo}</Pill>
                        <span className="tabular-nums text-muted-foreground">{g.total}</span>
                      </h3>
                      <ul className="divide-y rounded-lg border bg-card">
                        {g.itens.map(({ lead: l, motivo }) => {
                          const f = funilDe(l);
                          return (
                            <li
                              key={l.id}
                              className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                            >
                              <button
                                type="button"
                                className="min-w-0 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => setAbertoId(l.id)}
                                aria-label={`Abrir lead ${l.nome}`}
                              >
                                <div className="truncate font-medium">{l.nome}</div>
                                <div className="truncate text-xs text-muted-foreground">
                                  {FUNIL[f].nome} · {nomeEtapa(f, l.etapa as Etapa)} ·{" "}
                                  {ORIGEM_LABEL[l.origem]}
                                  {l.proximo_contato_em
                                    ? ` · ${diaMes(l.proximo_contato_em)} — ${l.proximo_contato_motivo ?? ""}`
                                    : ""}
                                </div>
                              </button>
                              <div className="flex flex-wrap gap-1.5 sm:justify-end">
                                {motivo === "aceite" ? (
                                  <Button size="sm" onClick={() => setAbertoId(l.id)}>
                                    Abrir e aceitar
                                  </Button>
                                ) : (
                                  <>
                                    {/* t_cdad291d: "Remarcar" virou "✅ Feito" + "✏️ Editar"; sem próximo
                                        contato, só "Definir próximo contato". */}
                                    {podeContato(l) &&
                                      (l.proximo_contato_em ? (
                                        <>
                                          <Button size="sm" onClick={() => setFeito(l)}>
                                            ✅ Feito
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => editarProximo(l)}
                                          >
                                            ✏️ Editar
                                          </Button>
                                        </>
                                      ) : (
                                        <Button
                                          size="sm"
                                          variant={motivo === "hoje" ? "outline" : "default"}
                                          onClick={() => editarProximo(l)}
                                        >
                                          Definir próximo contato
                                        </Button>
                                      ))}
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setAbertoId(l.id)}
                                    >
                                      Abrir
                                    </Button>
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))
              )}
            </>
          )}
        </TabsContent>
      </Tabs>

      <LeadDetalhe
        key={aberto?.id}
        lead={aberto}
        onArchived={arquivado}
        gestor={gestor}
        userId={user?.id}
        config={config}
        pessoas={pessoas}
        capturas={capturas}
        motivos={motivos}
        onClose={() => setAbertoId(null)}
        onChanged={() => void carregar()}
        crm={aberto ? blocoCrm(aberto) : undefined}
        eventosVersao={eventosVersao}
      />
      <CrmMoverDialog
        pedido={pedido}
        onArchived={arquivado}
        motivos={motivos}
        captacaoLigada={captacaoLigada}
        unidades={unidades}
        onClose={() => setPedido(null)}
        onDone={() => void carregar()}
      />
      <CrmFeitoDialog
        lead={feito}
        onClose={() => setFeito(null)}
        onDone={() => {
          setEventosVersao((v) => v + 1);
          void carregar();
        }}
      />
      {podeNovo && (
        <NovoLeadDialog
          open={novo}
          onOpenChange={setNovo}
          pessoas={pessoas}
          gestor={gestor}
          // t_d0b4389b: pré-marca o funil da aba aberta (fila ou outra = Venda); ao salvar, vai para a aba criada.
          funilInicial={aba === "captacao" || aba === "locacao" ? aba : "venda"}
          onCreated={(f) => {
            setAba(f);
            void carregar();
          }}
          // t_bfdac791 (resposta 3): "Você já tem esse lead" abre o lead existente pelo mesmo caminho dos cartões.
          onLeadExistente={(id) => {
            setAbertoId(id);
            void carregar();
          }}
        />
      )}
      {/* Na fila do dia o estado vazio é um só, com botões (t_7bd432c2). */}
      {leads !== null && leads.length === 0 && aba !== "fila" && aba !== "venda" && (
        <EmptyState icon={Users}>Nenhum lead ainda.</EmptyState>
      )}
    </div>
  );
}
