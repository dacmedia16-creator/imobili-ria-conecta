import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  KeyboardSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { AlertTriangle, CalendarClock, ChevronLeft, ChevronRight } from "lucide-react";
import { etapaVizinha, posicaoEtapa, textoEtapasVisiveis } from "@/lib/telas-lote2";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  estadoPrazoTarefa,
  iniciais,
  progressoCartao,
  temTarefaVencida,
  textoPrazoTarefa,
  type ResumoTarefas,
} from "@/lib/crm-tarefas";
import { cn } from "@/lib/utils";
import { seloVenda } from "@/lib/crm-venda-selo";
import type { SaleStatus } from "@/lib/status";
import { SeloVendaLead } from "@/components/crm/SeloVendaLead";
import { ORIGEM_LABEL, type Lead } from "@/lib/leads";
import { ehVenda, prazoContato, proximaAcao, rotulos } from "@/lib/crm-venda";
import type { Venda, Temperatura } from "@/lib/crm-venda-db";

type AcoesVenda = {
  pendentes: Set<string>;
  podeMarcar: (l: Venda) => boolean;
  marcar: (l: Venda, t: Temperatura) => Promise<void>;
  estadoTarefas: "lendo" | "erro" | "ok";
};
import {
  diaMes,
  emAlerta,
  estadoProximo,
  FUNIL,
  nomeEtapa,
  type Etapa,
  type Funil,
} from "@/lib/crm";

const ESTADO_TXT = {
  sem: "Sem próximo passo",
  atrasado: "Atrasado",
  hoje: "Hoje",
  ok: "",
  fim: "",
} as const;

type CartaoProps = {
  venda?: AcoesVenda;
  lead: Lead;
  hoje: string;
  nomeDe: (id: string | null) => string;
  mostrarDono: boolean;
  /** Resumo de tarefas do lead (undefined = sem tarefas). Vem de UMA consulta para o quadro inteiro. */
  tarefas?: ResumoTarefas;
  /** Foto do responsável (lead_opcoes.avatar_url). */
  fotoDe?: (id: string | null) => string | null | undefined;
  /** Status das vendas visíveis (sale_id → status). Vem de UMA consulta para o quadro inteiro. */
  vendas?: Map<string, SaleStatus>;
};

function classeCartao(lead: Lead, hoje: string, tarefas?: ResumoTarefas) {
  const vermelho = emAlerta(estadoProximo(lead, hoje)) || temTarefaVencida(tarefas, hoje);
  return cn(
    // Sem faixa colorida lateral (regra item 17, telas-fase2-cores.test): vermelho = borda + fundo.
    "cursor-pointer touch-manipulation rounded-xl border bg-background p-2.5 text-sm shadow-sm transition hover:shadow-md",
    vermelho && "border-red-500 bg-red-50 dark:bg-red-950/30",
  );
}

/** Foto do responsável; sem foto, as iniciais; no banco, "BD" (maquete t_2928808c). */
function AvatarResp({ lead, nomeDe, fotoDe }: Pick<CartaoProps, "lead" | "nomeDe" | "fotoDe">) {
  const banco = !!lead.no_banco_desde;
  const nome = banco ? "No banco" : nomeDe(lead.responsavel_id);
  const foto = banco ? null : fotoDe?.(lead.responsavel_id);
  return (
    <Avatar
      className="h-7 w-7 ring-2 ring-background ring-offset-1 ring-offset-border"
      title={`Responsável: ${nome}`}
      data-testid="crm-card-avatar"
    >
      {foto && <AvatarImage src={foto} alt={nome} className="object-cover" />}
      <AvatarFallback
        className={cn(
          "text-[11px] font-semibold",
          banco || !lead.responsavel_id
            ? "bg-muted-foreground/60 text-white"
            : "bg-primary text-primary-foreground",
        )}
      >
        {banco ? "BD" : lead.responsavel_id ? iniciais(nome) : "?"}
      </AvatarFallback>
    </Avatar>
  );
}

/** Para o evento no botão: não chega ao cartão (abrir o lead) nem aos sensores do arrasto (dnd-kit). */
const parar = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * Rodapé do cartão (t_cdad291d, SPEC t_cdb7bcae fatia B): "✅ Feito" + "✏️ Editar" quando há próximo contato;
 * sem próximo contato não há o que dar como feito, só "Definir próximo contato". Clique, toque, mouse e teclado
 * nos botões param aqui: não abrem o lead e não pegam o cartão.
 */
function BotoesContato({
  lead,
  onFeito,
  onEditar,
}: {
  lead: Lead;
  onFeito: () => void;
  onEditar: () => void;
}) {
  const botao = (rotulo: string, acao: () => void, principal = false) => (
    <Button
      type="button"
      size="sm"
      variant={principal ? "default" : "outline"}
      className="min-h-11 flex-1 px-2"
      onClick={(e) => {
        e.stopPropagation();
        acao();
      }}
    >
      {rotulo}
    </Button>
  );
  return (
    <div
      className="mt-2 flex flex-auto gap-1.5"
      data-testid="crm-card-contato"
      onPointerDown={parar}
      onMouseDown={parar}
      onTouchStart={parar}
      onKeyDown={parar}
      onClick={parar}
    >
      {lead.proximo_contato_em ? (
        <>
          {botao("✅ Feito", onFeito, true)}
          {botao("✏️ Editar", onEditar)}
        </>
      ) : (
        botao("Definir próximo contato", onEditar)
      )}
    </div>
  );
}

function Cartao({
  celular,
  arrastavel,
  onOpen,
  contato,
  mover,
  ...p
}: CartaoProps & {
  mover?: (e: Etapa) => void;
  celular: boolean;
  arrastavel: boolean;
  onOpen: () => void;
  /** Botões do próximo contato (só quando a página libera: mesmo podeMexer de hoje + lead aberto). */
  contato?: { onFeito: () => void; onEditar: () => void };
}) {
  // O cartão em si fica parado (meio apagado) enquanto o "cartão flutuante" (DragOverlay) segue o
  // ponteiro: assim ele não é cortado pela rolagem da coluna e o quadro pode rolar sozinho.
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: celular ? `cel-${p.lead.id}` : p.lead.id,
    data: { leadId: p.lead.id },
    disabled: !arrastavel,
  });
  // Teclado (item 11 t_532125eb): Enter abre o lead; Espaço pega/solta o cartão para mover com as
  // setas (o KeyboardSensor do quadro só começa arrasto com Espaço).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" && e.target === e.currentTarget && !isDragging) {
      e.preventDefault();
      onOpen();
      return;
    }
    listeners?.onKeyDown?.(e);
  };
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      aria-disabled={undefined}
      onKeyDown={onKeyDown}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button,select,a")) onOpen();
      }}
      aria-label={`Lead ${p.lead.nome}. Enter abre; Espaço pega para mover com as setas.`}
      data-testid="crm-cartao"
      className={cn(
        p.venda
          ? "cursor-pointer touch-manipulation rounded-xl border bg-card p-3 text-sm shadow-sm transition hover:shadow-md [overflow-wrap:anywhere]"
          : classeCartao(p.lead, p.hoje, p.tarefas),
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        isDragging && "opacity-40",
      )}
    >
      <ConteudoCartao {...p} />
      <div
        className="flex flex-wrap items-end gap-1"
        onMouseDown={parar}
        onTouchStart={parar}
        onKeyDown={parar}
        onClick={parar}
      >
        {mover && arrastavel && (
          <select
            value=""
            aria-label={`Mover ${p.lead.nome}`}
            className="mt-2 h-11 w-24 flex-auto rounded-md border bg-background px-1 text-sm font-medium"
            onChange={(e) => {
              if (e.target.value) mover(e.target.value as Etapa);
            }}
          >
            <option value="">Mover</option>
            {FUNIL.venda.etapas
              .filter((e) => e !== p.lead.etapa)
              .map((e) => (
                <option key={e} value={e}>
                  {nomeEtapa("venda", e)}
                </option>
              ))}
          </select>
        )}
        {contato && <BotoesContato lead={p.lead} {...contato} />}
      </div>
    </div>
  );
}

function Fogo({ lead, acoes }: { lead: Venda; acoes: AcoesVenda }) {
  const quente = lead.temperatura === "quente";
  const pendente = acoes.pendentes.has(lead.id);
  const texto = lead.temperatura ? rotulos[lead.temperatura] : "Sem classificação";
  const classe = cn(
    "inline-flex items-center gap-1 rounded-full px-2 text-xs font-semibold",
    quente
      ? "bg-orange-100 text-orange-900"
      : lead.temperatura === "frio"
        ? "bg-sky-100 text-sky-900"
        : lead.temperatura === "morno"
          ? "bg-amber-100 text-amber-900"
          : "bg-muted text-muted-foreground",
  );
  return acoes.podeMarcar(lead) ? (
    <button
      type="button"
      className={classe}
      aria-label={quente ? "Desmarcar quente" : "Marcar como quente"}
      aria-pressed={quente}
      disabled={pendente}
      onPointerDown={parar}
      onMouseDown={parar}
      onTouchStart={parar}
      onKeyDown={parar}
      onClick={(e) => {
        parar(e);
        void acoes.marcar(lead, quente ? null : "quente");
      }}
    >
      <span aria-hidden className="text-lg">
        🔥
      </span>
      <span role="status">{pendente ? "Salvando…" : texto}</span>
    </button>
  ) : (
    <span className={cn(classe, "py-1")}>{texto}</span>
  );
}
function ConteudoCartao({
  lead,
  hoje,
  nomeDe,
  mostrarDono,
  tarefas,
  fotoDe,
  vendas,
  venda,
}: CartaoProps) {
  const est = estadoProximo(lead, hoje);
  const alerta = emAlerta(est);
  const prog = progressoCartao(lead, tarefas);
  const prazo = tarefas?.proximo_prazo ?? null;
  const estPrazo = prazo ? estadoPrazoTarefa(prazo, hoje) : null;
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words font-semibold [overflow-wrap:anywhere]">
          {lead.nome}
        </div>
        <AvatarResp lead={lead} nomeDe={nomeDe} fotoDe={fotoDe} />
      </div>
      {venda && ehVenda(lead) && (
        <>
          {lead.imovel_interesse?.trim() && (
            <p className="my-1 whitespace-pre-wrap text-muted-foreground">
              {lead.imovel_interesse}
            </p>
          )}
          {lead.capture_id && <p>Imóvel vinculado</p>}
          {lead.anuncio_codigo && <p>Código: {lead.anuncio_codigo}</p>}
          <div className="my-2 flex flex-wrap items-center gap-2">
            <Fogo lead={lead} acoes={venda} />
            <span className="text-xs text-muted-foreground">{ORIGEM_LABEL[lead.origem]}</span>
            {lead.no_banco_desde && <span>No banco</span>}
          </div>
        </>
      )}
      {mostrarDono && (
        <div className="text-xs text-muted-foreground">
          {lead.no_banco_desde ? "No banco" : nomeDe(lead.responsavel_id)}
        </div>
      )}
      {!lead.aceito_em && lead.responsavel_id && est !== "fim" && (
        <div className="text-xs text-blue-700 dark:text-blue-300">Aguardando aceite</div>
      )}
      {!venda && est !== "fim" && (
        <div
          className={cn(
            "mt-1 flex items-center gap-1 text-xs",
            alerta ? "font-medium text-red-700 dark:text-red-300" : "text-muted-foreground",
          )}
        >
          {alerta && <AlertTriangle className="h-3 w-3" aria-hidden />}
          {lead.proximo_contato_em
            ? `${ESTADO_TXT[est] ? `${ESTADO_TXT[est]} · ` : ""}${diaMes(lead.proximo_contato_em)} — ${lead.proximo_contato_motivo ?? ""}`
            : ESTADO_TXT.sem}
        </div>
      )}
      {lead.sale_id ? (
        // Selo da esteira de venda (t_0a1a69a3): status atual; clicar abre a venda.
        <div className="mt-1 flex min-w-0">
          <SeloVendaLead selo={seloVenda(lead.sale_id, vendas)!} />
        </div>
      ) : (
        lead.capture_convertida_id && (
          <div className="text-xs text-green-700 dark:text-green-300">Captação vinculada</div>
        )
      )}
      {/* Barra (t_e2f9a8f3): "x de y" tarefas; sem tarefas, volta para a etapa do funil + "sem tarefas". */}
      {venda && venda.estadoTarefas !== "ok" ? (
        <p role="status">
          {venda.estadoTarefas === "erro" ? "Tarefas indisponíveis" : "Carregando tarefas…"}
        </p>
      ) : (
        <div className="mt-2" data-testid="crm-card-progresso" data-tipo={prog.tipo}>
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="min-w-0 break-words font-medium text-foreground/80">{prog.texto}</span>
            {prog.aviso ? (
              <span className="shrink-0 italic" data-testid="crm-card-sem-tarefas">
                {prog.aviso}
              </span>
            ) : (
              <span className="shrink-0 tabular-nums">{prog.pct}%</span>
            )}
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={prog.pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={prog.texto}
          >
            <div
              className={cn("h-full rounded-full transition-all", prog.cor)}
              style={{ width: `${prog.pct}%` }}
            />
          </div>
        </div>
      )}
      {prazo && estPrazo && (
        <div
          className={cn(
            "mt-2 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
            estPrazo === "vencida" && "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
            estPrazo === "hoje" &&
              "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
            estPrazo === "amanha" &&
              "bg-yellow-100 text-yellow-800 dark:bg-yellow-950 dark:text-yellow-200",
            estPrazo === "ok" && "bg-muted text-muted-foreground",
          )}
          data-testid="crm-card-prazo-tarefa"
          data-estado={estPrazo}
        >
          {estPrazo === "vencida" ? (
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          ) : (
            <CalendarClock className="h-3 w-3 shrink-0" aria-hidden />
          )}
          <span className="min-w-0 break-words">{textoPrazoTarefa(prazo, hoje)}</span>
        </div>
      )}
      {venda && est !== "fim" && (
        <div
          className={cn(
            "mt-3 rounded-lg px-2 py-1.5",
            alerta ? "bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-100" : "bg-muted",
          )}
        >
          <p className="text-xs font-semibold">
            {prazoContato(lead.proximo_contato_em, hoje)}
            {lead.proximo_contato_em && ` · ${diaMes(lead.proximo_contato_em)}`}
          </p>
          <p>{lead.proximo_contato_motivo?.trim() || `Sugestão: ${proximaAcao(lead)}`}</p>
        </div>
      )}
    </>
  );
}

function Coluna({
  funil,
  etapa,
  children,
  qtd,
}: {
  funil: Funil;
  etapa: Etapa;
  children: React.ReactNode;
  qtd: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: etapa });
  return (
    <div
      ref={setNodeRef}
      data-testid={`crm-coluna-${etapa}`}
      data-coluna-n={posicaoEtapa(funil, etapa).n}
      className={cn(
        "flex h-full min-h-0 w-64 shrink-0 flex-col gap-2 rounded-lg border bg-muted/40 p-2",
        funil === "venda" && "w-72 border-t-4 border-t-primary",
        funil === "venda" && etapa === "em_atendimento" && "border-t-cyan-600",
        funil === "venda" && etapa === "visita_agendada" && "border-t-violet-500",
        funil === "venda" && etapa === "proposta" && "border-t-amber-500",
        funil === "venda" && etapa === "ganho" && "border-t-green-600",
        funil === "venda" && etapa === "perdido" && "border-t-slate-400",
        isOver && "border-primary bg-primary/5",
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-1 text-sm font-medium">
        <span className="flex min-w-0 items-center gap-1.5">
          {/* Número da etapa (t_29b7cd5e): o corretor sabe onde está no funil mesmo com colunas fora da tela. */}
          <span
            className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-background px-1 text-[11px] font-semibold tabular-nums text-muted-foreground ring-1 ring-border"
            aria-hidden
          >
            {posicaoEtapa(funil, etapa).n}
          </span>
          <span className="truncate">{nomeEtapa(funil, etapa)}</span>
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">{qtd}</span>
      </div>
      {/* Cada coluna rola os próprios cartões; o quadro não cresce além da tela. */}
      <div className="-mr-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
        {children}
      </div>
    </div>
  );
}

/**
 * Quadro de arrastar (dnd-kit). Desktop: colunas lado a lado. Celular: abas de etapa + "Mover para…"
 * no detalhe (o toque longo de 250 ms também arrasta). Soltar só PEDE a mudança: a tela abre o
 * diálogo certo (próximo contato, perda ou fechar) e o banco decide.
 */
export function CrmQuadro({
  funil,
  leads,
  hoje,
  nomeDe,
  mostrarDono,
  podeArrastar,
  onSoltar,
  onOpen,
  tarefas,
  fotoDe,
  vendas,
  podeContato,
  onFeito,
  onEditar,
  venda,
}: {
  venda?: AcoesVenda;
  funil: Funil;
  leads: Lead[];
  hoje: string;
  nomeDe: (id: string | null) => string;
  mostrarDono: boolean;
  podeArrastar: (l: Lead) => boolean;
  onSoltar: (l: Lead, para: Etapa) => void;
  onOpen: (l: Lead) => void;
  /** Mostra "✅ Feito"/"✏️ Editar" no cartão (t_cdad291d). Sem esta função, o cartão fica sem botões. */
  podeContato?: (l: Lead) => boolean;
  onFeito?: (l: Lead) => void;
  onEditar?: (l: Lead) => void;
  /** Resumo de tarefas por lead (uma consulta para o quadro inteiro). */
  tarefas?: Map<string, ResumoTarefas>;
  fotoDe?: (id: string | null) => string | null | undefined;
  /** Status das vendas vinculadas (uma consulta para o quadro inteiro). */
  vendas?: Map<string, SaleStatus>;
}) {
  const etapas = FUNIL[funil].etapas;
  const [abaCel, setAbaCel] = useState<Etapa>(etapas[0]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const porEtapa = (e: Etapa) => leads.filter((l) => l.etapa === e);
  const [arrastando, setArrastando] = useState<Lead | null>(null);

  // Quadro do computador: altura = do topo do quadro até o fim da tela, para a barra de rolagem
  // horizontal ficar sempre visível logo abaixo das colunas (antes ela ficava no fim da coluna
  // mais comprida, fora da tela).
  const quadroRef = useRef<HTMLDivElement>(null);
  const [altura, setAltura] = useState<number | null>(null);
  const [lado, setLado] = useState({ esq: false, dir: false });
  // Etapas que aparecem inteiras na tela do computador (indicador "Etapas 1–4 de 6").
  const [visiveis, setVisiveis] = useState({ de: 1, ate: etapas.length });

  const medir = useCallback(() => {
    const el = quadroRef.current;
    if (!el || el.offsetParent === null) return; // escondido (celular ou outra aba)
    const topoNoDocumento = el.getBoundingClientRect().top + window.scrollY;
    setAltura(Math.max(360, Math.round(window.innerHeight - topoNoDocumento - 24)));
    const max = el.scrollWidth - el.clientWidth;
    setLado({ esq: el.scrollLeft > 2, dir: el.scrollLeft < max - 2 });
    const caixa = el.getBoundingClientRect();
    const inteiras = [...el.querySelectorAll<HTMLElement>("[data-coluna-n]")]
      .filter((c) => {
        const r = c.getBoundingClientRect();
        return r.left >= caixa.left - 2 && r.right <= caixa.right + 2;
      })
      .map((c) => Number(c.dataset.colunaN));
    if (inteiras.length) setVisiveis({ de: Math.min(...inteiras), ate: Math.max(...inteiras) });
  }, []);

  useEffect(() => {
    medir();
    const el = quadroRef.current;
    window.addEventListener("resize", medir);
    el?.addEventListener("scroll", medir, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(medir) : null;
    if (ro && el) ro.observe(el);
    return () => {
      window.removeEventListener("resize", medir);
      el?.removeEventListener("scroll", medir);
      ro?.disconnect();
    };
  }, [medir, leads.length]);

  const irParaColuna = (e: Etapa) => {
    const el = quadroRef.current;
    const col = el?.querySelector<HTMLElement>(`[data-testid="crm-coluna-${e}"]`);
    if (!el || !col) return;
    const x = col.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    el.scrollTo({ left: Math.max(0, x - 8), behavior: "smooth" });
  };

  const andar = (sentido: -1 | 1) => {
    const el = quadroRef.current;
    if (!el) return;
    el.scrollBy({ left: sentido * Math.max(268, el.clientWidth * 0.75), behavior: "smooth" });
  };

  const posCel = posicaoEtapa(funil, abaCel);
  const antCel = etapaVizinha(funil, abaCel, -1);
  const proxCel = etapaVizinha(funil, abaCel, 1);

  const inicio = (ev: DragStartEvent) =>
    setArrastando(leads.find((l) => l.id === ev.active.data.current?.leadId) ?? null);

  const fim = (ev: DragEndEvent) => {
    setArrastando(null);
    const lead = leads.find((l) => l.id === ev.active.data.current?.leadId);
    const para = (ev.over?.id === "arquivo-cel" ? "perdido" : ev.over?.id) as Etapa | undefined;
    if (lead && para && para !== lead.etapa) onSoltar(lead, para);
  };

  // O recorte é integral; limitar só a montagem inicial do DOM nas duas vistas.
  const [limites, setLimites] = useState<Partial<Record<Etapa, number>>>({});
  const cartoes = (e: Etapa, celular = false) => {
    const lista = porEtapa(e);
    const limite = venda ? (limites[e] ?? 40) : lista.length;
    return (
      <>
        {lista.slice(0, limite).map((l) => (
          <Cartao
            venda={venda}
            mover={venda ? (etapa) => onSoltar(l, etapa) : undefined}
            celular={celular}
            key={l.id}
            lead={l}
            hoje={hoje}
            nomeDe={nomeDe}
            mostrarDono={mostrarDono}
            tarefas={tarefas?.get(l.id)}
            fotoDe={fotoDe}
            vendas={vendas}
            arrastavel={podeArrastar(l)}
            onOpen={() => onOpen(l)}
            contato={
              onFeito && onEditar && podeContato?.(l)
                ? { onFeito: () => onFeito(l), onEditar: () => onEditar(l) }
                : undefined
            }
          />
        ))}
        {lista.length > limite && (
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => setLimites((a) => ({ ...a, [e]: limite + 40 }))}
          >
            Ver mais ({lista.length - limite})
          </Button>
        )}
      </>
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) =>
        String(args.active.id).startsWith("cel-") && funil === "venda"
          ? pointerWithin(args)
          : rectIntersection(args)
      }
      onDragStart={inicio}
      onDragEnd={fim}
      onDragCancel={() => setArrastando(null)}
      // Levar o cartão até a borda esquerda/direita do quadro rola as colunas sozinho.
      autoScroll={{ threshold: { x: 0.12, y: 0.15 }, acceleration: 12 }}
    >
      {/* Celular (t_29b7cd5e): uma coluna por vez. Seletor "Etapa 2 de 6" com setas e a lista de
          etapas; a faixa de pontos mostra onde o corretor está no funil. Mover de etapa continua no
          "Mover para…" do lead ou segurando o cartão. */}
      <div className="md:hidden" data-testid="crm-celular">
        {arrastando && funil === "venda" && <DestinoArquivoCelular />}
        <div className="mb-2 rounded-lg border bg-muted/40 p-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-10 w-10 shrink-0"
              disabled={!antCel}
              aria-label={antCel ? `Etapa anterior: ${nomeEtapa(funil, antCel)}` : "Primeira etapa"}
              onClick={() => antCel && setAbaCel(antCel)}
              data-testid="crm-etapa-anterior"
            >
              <ChevronLeft className="h-5 w-5" />
            </Button>
            <label className="min-w-0 flex-1">
              <span
                className="block px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                data-testid="crm-etapa-posicao"
              >
                Etapa {posCel.n} de {posCel.total}
              </span>
              <select
                value={abaCel}
                onChange={(ev) => setAbaCel(ev.target.value as Etapa)}
                aria-label="Escolher etapa"
                data-testid="crm-etapa-select"
                className="h-11 w-full truncate rounded-md border border-input bg-background px-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {etapas.map((e, i) => (
                  <option key={e} value={e}>
                    {i + 1}. {nomeEtapa(funil, e)} ({porEtapa(e).length})
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-10 w-10 shrink-0"
              disabled={!proxCel}
              aria-label={proxCel ? `Próxima etapa: ${nomeEtapa(funil, proxCel)}` : "Última etapa"}
              onClick={() => proxCel && setAbaCel(proxCel)}
              data-testid="crm-etapa-proxima"
            >
              <ChevronRight className="h-5 w-5" />
            </Button>
          </div>
          <div className="mt-2 flex gap-1" aria-hidden>
            {etapas.map((e) => (
              <span
                key={e}
                className={cn(
                  "h-1.5 flex-1 rounded-full transition-colors",
                  e === abaCel ? "bg-primary" : porEtapa(e).length ? "bg-primary/30" : "bg-border",
                )}
              />
            ))}
          </div>
        </div>
        <div className="grid gap-2" data-testid="crm-coluna-celular">
          {porEtapa(abaCel).length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
              Nenhum lead em “{nomeEtapa(funil, abaCel)}”.
              {venda && leads[0] && (
                <Button variant="link" onClick={() => setAbaCel(leads[0].etapa)}>
                  Ver {nomeEtapa(funil, leads[0].etapa)}
                </Button>
              )}
            </p>
          ) : (
            cartoes(abaCel, true)
          )}
        </div>
      </div>
      {/* Desktop: colunas (altura limitada à tela, rolagem lateral + setas) */}
      <div className="relative hidden md:block">
        {/* Etapas visíveis (t_29b7cd5e): régua com todas as etapas; clicar leva até a coluna. */}
        <div className="mb-2 flex items-center gap-3" data-testid="crm-regua">
          <span
            className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground"
            data-testid="crm-etapas-visiveis"
          >
            {textoEtapasVisiveis(visiveis.de, visiveis.ate, etapas.length)}
          </span>
          <ol
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
            aria-label="Etapas do funil"
          >
            {etapas.map((e, i) => {
              const dentro = i + 1 >= visiveis.de && i + 1 <= visiveis.ate;
              return (
                <li key={e} className="flex shrink-0 items-center gap-1">
                  {i > 0 && <span className="h-px w-3 bg-border" aria-hidden />}
                  <button
                    type="button"
                    onClick={() => irParaColuna(e)}
                    aria-label={`Ir para a etapa ${i + 1}: ${nomeEtapa(funil, e)}`}
                    data-testid={`crm-regua-${e}`}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      dentro
                        ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                    )}
                  >
                    <span className="tabular-nums">{i + 1}</span> {nomeEtapa(funil, e)}{" "}
                    <span className="tabular-nums text-muted-foreground">{porEtapa(e).length}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div
          ref={quadroRef}
          data-testid="crm-quadro"
          style={{ height: altura ?? undefined }}
          className="flex h-[calc(100dvh-16rem)] min-h-[360px] gap-3 overflow-x-auto overflow-y-hidden pb-3"
        >
          {etapas.map((e) => (
            <Coluna key={e} funil={funil} etapa={e} qtd={porEtapa(e).length}>
              {cartoes(e)}
            </Coluna>
          ))}
        </div>
        {lado.esq && (
          <Button
            type="button"
            size="icon"
            variant="secondary"
            aria-label="Ver colunas da esquerda"
            title="Ver etapas anteriores"
            data-testid="crm-seta-esq"
            onClick={() => andar(-1)}
            className="absolute left-1 top-1/2 z-10 h-10 w-10 -translate-y-1/2 rounded-full border shadow-md"
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
        )}
        {lado.dir && (
          <Button
            type="button"
            size="icon"
            variant="secondary"
            aria-label="Ver colunas da direita"
            title="Ver próximas etapas"
            data-testid="crm-seta-dir"
            onClick={() => andar(1)}
            className="absolute right-1 top-1/2 z-10 h-10 w-10 -translate-y-1/2 rounded-full border shadow-md"
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {arrastando ? (
          <div
            className={cn(
              classeCartao(arrastando, hoje, tarefas?.get(arrastando.id)),
              "w-60 cursor-grabbing shadow-lg",
            )}
          >
            <ConteudoCartao
              venda={venda}
              lead={arrastando}
              hoje={hoje}
              nomeDe={nomeDe}
              mostrarDono={mostrarDono}
              tarefas={tarefas?.get(arrastando.id)}
              fotoDe={fotoDe}
              vendas={vendas}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

// No celular só há uma coluna visível. Durante o arraste ofereça a etapa 6 sem trocar a origem.
function DestinoArquivoCelular() {
  const { setNodeRef, isOver } = useDroppable({ id: "arquivo-cel" });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "fixed inset-x-4 bottom-6 z-50 rounded-lg border-2 border-primary bg-background p-5 text-center font-semibold shadow-lg",
        isOver && "bg-primary text-primary-foreground",
      )}
    >
      Solte aqui: 6. Arquivado
    </div>
  );
}
