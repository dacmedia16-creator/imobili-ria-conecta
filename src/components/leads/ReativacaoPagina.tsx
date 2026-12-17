import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Ban,
  BadgeDollarSign,
  CheckCircle2,
  Hourglass,
  Inbox,
  RotateCcw,
  Send,
  ShoppingBag,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  EmptyState,
  ErrorState,
  KpiTile,
  ListSkeleton,
  PageHeader,
  Pill,
} from "@/components/visual/base";
import { LoteAcoes, LoteAtual, LotePainel } from "@/components/leads/ReativacaoLote";
import { ReativacaoImportarEnviar } from "@/components/leads/ReativacaoImportarEnviar";
import { useReativacaoLote } from "@/components/leads/useReativacaoLote";
import { errorMessage } from "@/lib/errors";
import type { MotivoPerda, Pessoa } from "@/lib/leads";
import { carregarOpcoes, lerIaConfig, listarMotivos } from "@/lib/leads-db";
import { BotaoVerConversa, ReativacaoConversa } from "@/components/leads/ReativacaoConversa";
import {
  agruparReativacao,
  ETIQUETA_REATIVACAO,
  placarPagina,
  situacaoReativacao,
  type ItemReativacao,
  type PlacarReativo,
} from "@/lib/leads-reativo";
import {
  descartarReativo,
  distribuirReativo,
  listarPaginaReativacao,
  placarReativo,
  previaAvisoReativacao,
} from "@/lib/leads-reativo-db";

const SELECT =
  "h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring sm:w-60 sm:flex-none";

const quando = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";

const ICONES = [Send, ThumbsUp, Hourglass, ShoppingBag, BadgeDollarSign];
const PASSO_LISTA = 20;

/**
 * Página "Reativação" (t_a740a3a1, maquete aprovada por Denis em 30/11/2026). Só o dono do Reativo:
 * a rota recusa os outros e o banco repete a trava (lead_reativo_e_dono em todas as RPCs + policy
 * zz_reativo_so_dono). Distribuir usa o fluxo atual (lead_reativo_distribuir): "Novo" do corretor,
 * etiqueta "Reativação" e aviso no WhatsApp.
 */
export function ReativacaoPagina() {
  const lote = useReativacaoLote();
  const [itens, setItens] = useState<ItemReativacao[] | null>(null);
  const [placar, setPlacar] = useState<PlacarReativo | null>(null);
  const [erro, setErro] = useState(false);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState<{ lead: ItemReativacao; corretor: Pessoa } | null>(
    null,
  );
  const [previa, setPrevia] = useState<string | null | undefined>(undefined);
  const [verAguardando, setVerAguardando] = useState(PASSO_LISTA);
  const [conversa, setConversa] = useState<ItemReativacao | null>(null);
  const [assistente, setAssistente] = useState("Victoria");
  // t_bc62f5dc: descartar (etapa "perdido" com motivo da lista de perda da imobiliária).
  const [motivos, setMotivos] = useState<MotivoPerda[]>([]);
  const [descartar, setDescartar] = useState<ItemReativacao | null>(null);
  const [motivoId, setMotivoId] = useState("");
  const [obs, setObs] = useState("");

  const carregar = useCallback(async () => {
    try {
      const [l, p] = await Promise.all([listarPaginaReativacao(), placarReativo()]);
      setItens(l);
      setPlacar(p);
      setErro(false);
    } catch (e) {
      setItens(null);
      setPlacar(null);
      setErro(true);
      toast.error(errorMessage(e, "Não foi possível carregar a Reativação."));
    }
  }, []);

  useEffect(() => {
    void carregar();
    carregarOpcoes()
      .then((o) => setPessoas(o.responsaveis))
      .catch(() => undefined);
    listarMotivos()
      .then(setMotivos)
      .catch(() => undefined);
    lerIaConfig()
      .then((c) => {
        if (c.ia_nome?.trim()) setAssistente(c.ia_nome.trim());
      })
      .catch(() => undefined);
  }, [carregar]);

  const grupos = useMemo(() => agruparReativacao(itens ?? []), [itens]);

  const abrirConfirmacao = (lead: ItemReativacao) => {
    const corretor = pessoas.find((p) => p.id === escolha[lead.id]);
    if (!corretor) return;
    setConfirmar({ lead, corretor });
    setPrevia(undefined);
    void previaAvisoReativacao(lead.id).then(setPrevia);
  };

  const distribuir = async () => {
    if (!confirmar) return;
    const { lead, corretor } = confirmar;
    setBusy(true);
    try {
      await distribuirReativo(lead.id, corretor.id);
      toast.success(
        `${lead.nome} foi para “Novo” de ${corretor.nome}, com a etiqueta ${ETIQUETA_REATIVACAO}. O aviso no WhatsApp entrou na fila de envio.`,
      );
      setConfirmar(null);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível distribuir o lead."));
    } finally {
      setBusy(false);
    }
  };

  const abrirDescarte = (lead: ItemReativacao) => {
    setDescartar(lead);
    setMotivoId("");
    setObs("");
  };

  const confirmarDescarte = async () => {
    if (!descartar || !motivoId) return;
    setBusy(true);
    try {
      await descartarReativo(descartar.id, motivoId, obs);
      toast.success(
        `${descartar.nome} foi descartado e saiu de “Responderam com interesse”. Se o cliente escrever de novo, ele volta para cá e você recebe um aviso.`,
      );
      setDescartar(null);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível descartar o lead."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="reativacao">
      <PageHeader
        icon={RotateCcw}
        title="Reativação"
        description="Clientes antigos da C2S que a assistente está chamando de volta. Só você vê esta página."
        actions={
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:items-end">
            <ReativacaoImportarEnviar onMudou={() => void lote.carregarEstado()} />
            <LoteAcoes c={lote} />
          </div>
        }
      />

      <LoteAtual c={lote} />
      <LotePainel c={lote} />

      {placar && (
        <dl
          className="grid grid-cols-2 gap-3 sm:grid-cols-5"
          aria-label="Placar da reativação"
          data-testid="reativacao-placar"
        >
          {placarPagina(placar).map((x, i) => (
            <div key={x.rotulo} className={i === 0 ? "col-span-2 sm:col-span-1" : undefined}>
              <KpiTile icon={ICONES[i]} tom={x.tom} label={x.rotulo} value={x.valor}>
                <p className="mt-0.5 text-xs text-muted-foreground">{x.dica}</p>
              </KpiTile>
            </div>
          ))}
        </dl>
      )}

      {erro ? (
        <ErrorState onRetry={() => void carregar()}>
          Não foi possível carregar a Reativação. Nada foi mostrado para não exibir números errados.
        </ErrorState>
      ) : itens === null ? (
        <ListSkeleton />
      ) : (
        <>
          <Grupo
            titulo="Responderam com interesse"
            icone={CheckCircle2}
            cor="green"
            total={grupos.interesse.length}
            dica="distribua para um corretor"
            testId="grupo-interesse"
          >
            {grupos.interesse.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">
                Ninguém esperando distribuição agora.
              </p>
            ) : (
              <ul className="divide-y">
                {grupos.interesse.map((l) => (
                  <li key={l.id} className="space-y-2 px-4 py-3" data-testid="reativacao-interesse">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{l.nome}</span>
                      <Pill tom="violet">{ETIQUETA_REATIVACAO}</Pill>
                      <span className="text-xs text-muted-foreground">
                        respondeu {quando(l.respondeu_em)}
                        {l.anuncio_codigo ? ` · Ref. ${l.anuncio_codigo}` : ""}
                      </span>
                    </div>
                    <div className="rounded-md border-l-[3px] border-green-600 bg-muted/50 px-3 py-2 text-sm">
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        O que o cliente disse
                      </span>
                      <span className="whitespace-pre-line">
                        {l.resumo || "Sem resumo da conversa."}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <BotaoVerConversa
                        nome={l.nome}
                        className="w-full sm:w-auto"
                        onClick={() => setConversa(l)}
                      />
                      <select
                        className={SELECT}
                        aria-label={`Corretor para ${l.nome}`}
                        value={escolha[l.id] ?? ""}
                        onChange={(e) => setEscolha((s) => ({ ...s, [l.id]: e.target.value }))}
                      >
                        <option value="">Escolha o corretor</option>
                        {pessoas.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nome}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        className="flex-1 sm:flex-none"
                        disabled={!escolha[l.id] || busy}
                        onClick={() => abrirConfirmacao(l)}
                      >
                        <Send className="mr-1 h-4 w-4" /> Distribuir para corretor
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 text-red-700 hover:text-red-800 sm:flex-none dark:text-red-400"
                        disabled={busy}
                        onClick={() => abrirDescarte(l)}
                        aria-label={`Descartar ${l.nome}`}
                        data-testid="reativacao-descartar"
                      >
                        <XCircle className="mr-1 h-4 w-4" /> Descartar
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Grupo>

          <Grupo
            titulo="Aguardando resposta"
            icone={Hourglass}
            cor="amber"
            total={grupos.aguardando.length}
            dica={`${grupos.enviados} com mensagem enviada · ${grupos.naFila} ainda na fila`}
            testId="grupo-aguardando"
          >
            {grupos.aguardando.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">Ninguém aguardando.</p>
            ) : (
              <ul className="divide-y">
                {grupos.aguardando.slice(0, verAguardando).map((l) => (
                  <LinhaConsulta key={l.id} l={l} onVer={() => setConversa(l)} />
                ))}
                {grupos.aguardando.length > verAguardando && (
                  <li className="px-4 py-2 text-sm">
                    <button
                      type="button"
                      className="font-medium text-primary underline-offset-2 hover:underline"
                      onClick={() => setVerAguardando(grupos.aguardando.length)}
                    >
                      + {grupos.aguardando.length - verAguardando} outros · ver todos
                    </button>
                  </li>
                )}
              </ul>
            )}
          </Grupo>

          <Grupo
            titulo="Sem interesse / pediram para sair"
            icone={Ban}
            cor="slate"
            total={grupos.semInteresse.length}
            dica="só para consulta"
            testId="grupo-sem-interesse"
          >
            <p className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
              Só consulta: a assistente não manda mais mensagem para estes clientes.
            </p>
            {grupos.semInteresse.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">Ninguém por enquanto.</p>
            ) : (
              <ul className="divide-y">
                {grupos.semInteresse.map((l) => (
                  <LinhaConsulta key={l.id} l={l} comResumo onVer={() => setConversa(l)} />
                ))}
              </ul>
            )}
          </Grupo>
          {itens.length === 0 && (
            <EmptyState icon={Inbox}>Nenhum cliente da reativação aqui agora.</EmptyState>
          )}
        </>
      )}

      <ReativacaoConversa
        lead={conversa}
        assistente={assistente}
        onClose={() => setConversa(null)}
      />

      <AlertDialog
        open={descartar !== null}
        onOpenChange={(o) => !o && !busy && setDescartar(null)}
      >
        <AlertDialogContent data-testid="reativacao-descartar-confirmar">
          {descartar && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Descartar {descartar.nome}?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-3 text-sm text-muted-foreground">
                    <p>
                      O lead vai para a etapa <b>“Perdido”</b> e sai de “Responderam com interesse”.
                      A assistente para de responder. Se o cliente escrever de novo, ele volta para
                      esta lista e você recebe um aviso.
                    </p>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-foreground">Motivo da perda</span>
                      <select
                        className="h-10 w-full rounded-md border border-input bg-background px-2 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
                        value={motivoId}
                        onChange={(e) => setMotivoId(e.target.value)}
                        aria-label="Motivo da perda"
                      >
                        <option value="">Escolha o motivo</option>
                        {motivos.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nome}
                          </option>
                        ))}
                      </select>
                    </label>
                    {motivos.length === 0 && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        Nenhum motivo de perda cadastrado nesta imobiliária.
                      </p>
                    )}
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-foreground">
                        Observação (opcional)
                      </span>
                      <textarea
                        className="min-h-16 w-full rounded-md border border-input bg-background px-2 py-1.5 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
                        maxLength={1000}
                        value={obs}
                        onChange={(e) => setObs(e.target.value)}
                        aria-label="Observação"
                      />
                    </label>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-red-700 text-white hover:bg-red-800"
                  disabled={busy || !motivoId}
                  onClick={(e) => {
                    e.preventDefault();
                    void confirmarDescarte();
                  }}
                >
                  Descartar
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmar !== null}
        onOpenChange={(o) => !o && !busy && setConfirmar(null)}
      >
        <AlertDialogContent data-testid="reativacao-confirmar">
          {confirmar && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Distribuir {confirmar.lead.nome} para {confirmar.corretor.nome}?
                </AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2 text-sm text-muted-foreground">
                    <p>
                      O lead <b>sai desta página</b> e entra em <b>“Novo”</b> de{" "}
                      {confirmar.corretor.nome}, já aceito, com a etiqueta{" "}
                      <Pill tom="violet">{ETIQUETA_REATIVACAO}</Pill> e o resumo da conversa.
                    </p>
                    <p>{confirmar.corretor.nome.split(" ")[0]} recebe este aviso no WhatsApp:</p>
                    <div className="max-h-60 overflow-y-auto whitespace-pre-line rounded-md border border-green-200 bg-green-50 p-2 text-xs text-foreground dark:border-green-900 dark:bg-green-950/40">
                      {previa === undefined
                        ? "Carregando a prévia…"
                        : (previa ?? "Prévia indisponível agora; o aviso sai igual ao de sempre.")}
                    </div>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  disabled={busy}
                  onClick={(e) => {
                    e.preventDefault();
                    void distribuir();
                  }}
                >
                  Distribuir
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const COR_GRUPO = {
  green: "bg-green-50 dark:bg-green-950/30",
  amber: "bg-amber-50 dark:bg-amber-950/30",
  slate: "bg-muted/60",
} as const;
const COR_CONTADOR = {
  green: "bg-green-700 text-white",
  amber: "bg-amber-700 text-white",
  slate: "bg-slate-500 text-white",
} as const;

function Grupo({
  titulo,
  icone: Icone,
  cor,
  total,
  dica,
  testId,
  children,
}: {
  titulo: string;
  icone: typeof CheckCircle2;
  cor: keyof typeof COR_GRUPO;
  total: number;
  dica: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card" data-testid={testId}>
      <header
        className={`flex flex-wrap items-center gap-2 border-b px-4 py-2.5 ${COR_GRUPO[cor]}`}
      >
        <Icone className="h-4 w-4" aria-hidden />
        <h2 className="text-sm font-semibold">{titulo}</h2>
        <span className={`rounded-full px-2 text-xs font-semibold ${COR_CONTADOR[cor]}`}>
          {total}
        </span>
        <span className="ml-auto text-xs text-muted-foreground max-sm:basis-full">{dica}</span>
      </header>
      {children}
    </section>
  );
}

function LinhaConsulta({
  l,
  comResumo = false,
  onVer,
}: {
  l: ItemReativacao;
  comResumo?: boolean;
  onVer: () => void;
}) {
  const s = situacaoReativacao(l);
  const data = l.respondeu_em ?? l.lembrete_em ?? l.enviado_em;
  return (
    <li className="space-y-1 px-4 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{l.nome}</span>
        <span className="flex flex-wrap items-center gap-2">
          <Pill tom={s.tom}>{s.texto}</Pill>
          {data && <span className="text-xs text-muted-foreground">{quando(data)}</span>}
          <BotaoVerConversa nome={l.nome} className="h-9 px-2 max-sm:h-10" onClick={onVer} />
        </span>
      </div>
      {comResumo && l.resumo && (
        <p className="line-clamp-2 text-xs text-muted-foreground">{l.resumo}</p>
      )}
    </li>
  );
}
