import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/errors";
import {
  ANTIGO_TITULO,
  MODO_DESCRICAO,
  MODO_TITULO,
  MODOS,
  PRAZOS_CAPTADOR,
  PRAZOS_EQUIPE,
  SELO_TEXTO,
  avisoEquipe,
  avisoFilaGeral,
  camposDoModo,
  ehModoAntigo,
  fluxoDoModo,
  moverNaFila,
  opcoesPrazo,
  prazoRotulo,
  seloDoMembro,
  validarDistribuicao,
  type ConfigDistribuicao,
  type FilaDistribuicao,
  type MembroFila,
  type ModoDistribuicao,
} from "@/lib/leads-distribuicao";
import {
  lerFila,
  ordenarFila,
  pausarCorretor,
  salvarDistribuicao,
} from "@/lib/leads-distribuicao-db";

const SELECT =
  "h-9 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm sm:w-auto sm:max-w-[60%] focus:outline-none focus:ring-2 focus:ring-ring";

const SELO: Record<string, string> = {
  pausado: "bg-muted text-muted-foreground",
  proximo: "bg-amber-100 text-amber-900",
  recebendo: "bg-green-100 text-green-800",
};

/**
 * t_737ad55e: "Distribuição" (SPEC t_f6d0fcc3, maquete aprovada por Denis). Só administrador; o banco confere.
 * 4 cartões de modo, as regras de cada modo, a fila editável (arrastar ou ↑/↓ pelo teclado) e pausar/voltar.
 * Cada botão chama a RPC de verdade. Falha ao carregar (sem permissão ou banco sem a migration) = seção oculta.
 */
export function LeadsDistribuicaoPainel({
  open,
  onSalvo,
  onDisponivel,
}: {
  open: boolean;
  /** Depois de salvar: a tela recarrega a configuração (o prazo de aceite é o mesmo campo). */
  onSalvo?: () => void;
  /** false = sem permissão ou banco sem a migration: o diálogo mostra a escolha antiga. */
  onDisponivel?: (ok: boolean) => void;
}) {
  const [f, setF] = useState<FilaDistribuicao | null>(null);
  const [c, setC] = useState<ConfigDistribuicao | null>(null);
  const [modo, setModo] = useState<ModoDistribuicao | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrastando, setArrastando] = useState<{ lista: string; de: number } | null>(null);

  const carregar = useCallback(async () => {
    const fila = await lerFila().catch(() => null);
    setF(fila);
    onDisponivel?.(!!fila);
    if (fila) {
      setC(fila.config);
      setModo(
        ehModoAntigo(fila.config.distribuicao)
          ? null
          : (fila.config.distribuicao as ModoDistribuicao),
      );
    }
  }, [onDisponivel]);

  useEffect(() => {
    if (open) void carregar();
  }, [open, carregar]);

  if (!f || !c) return null;

  const campos = modo ? camposDoModo(modo) : null;
  const antigo = ehModoAntigo(f.config.distribuicao);

  const salvar = async () => {
    const erro = validarDistribuicao(modo, c);
    if (erro || !modo) return void toast.error(erro ?? "Escolha um modo.");
    setBusy(true);
    try {
      await salvarDistribuicao(modo, c);
      toast.success("Distribuição salva.");
      await carregar();
      onSalvo?.();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível salvar a distribuição."));
    } finally {
      setBusy(false);
    }
  };

  const ordenar = async (teamId: string | null, lista: MembroFila[], de: number, para: number) => {
    const ids = moverNaFila(
      lista.map((m) => m.user_id),
      de,
      para,
    );
    if (ids.join() === lista.map((m) => m.user_id).join()) return;
    setBusy(true);
    try {
      await ordenarFila(teamId, ids);
      toast.success("Ordem da fila salva.");
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível mudar a ordem."));
    } finally {
      setBusy(false);
    }
  };

  const pausar = async (m: MembroFila) => {
    setBusy(true);
    try {
      await pausarCorretor(m.user_id, !m.pausado);
      toast.success(m.pausado ? `${m.nome} voltou a receber.` : `${m.nome} pausado.`);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível pausar."));
    } finally {
      setBusy(false);
    }
  };

  const fila = (chave: string, teamId: string | null, lista: MembroFila[]) => (
    <ol className="space-y-1" data-testid={`fila-${chave}`}>
      {lista.map((m, i) => {
        const selo = seloDoMembro(m);
        return (
          <li
            key={m.user_id}
            draggable={!busy}
            onDragStart={() => setArrastando({ lista: chave, de: i })}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (arrastando?.lista === chave) void ordenar(teamId, lista, arrastando.de, i);
              setArrastando(null);
            }}
            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${selo === "proximo" ? "border border-amber-300 bg-amber-50" : "odd:bg-muted/40"}`}
            data-testid="fila-membro"
          >
            <GripVertical
              className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground"
              aria-hidden
            />
            <span className="w-6 text-xs text-muted-foreground">{i + 1}º</span>
            <span className="min-w-0 flex-1 truncate">{m.nome}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] ${SELO[selo]}`}>
              {SELO_TEXTO[selo]}
            </span>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              disabled={busy || i === 0}
              aria-label={`Subir ${m.nome}`}
              onClick={() => void ordenar(teamId, lista, i, i - 1)}
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              disabled={busy || i === lista.length - 1}
              aria-label={`Descer ${m.nome}`}
              onClick={() => void ordenar(teamId, lista, i, i + 1)}
            >
              <ArrowDown className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              disabled={busy}
              onClick={() => void pausar(m)}
            >
              {m.pausado ? "Voltar" : "Pausar"}
            </Button>
          </li>
        );
      })}
    </ol>
  );

  const avisoGeral = avisoFilaGeral(f.geral);
  const set = (p: Partial<ConfigDistribuicao>) => setC((x) => (x ? { ...x, ...p } : x));

  return (
    <section className="min-w-0 space-y-3 break-words rounded-lg border p-3 text-sm" data-testid="painel-distribuicao">
      <div>
        <h3 className="font-medium">Distribuição: como os leads chegam aos corretores</h3>
        <p className="text-xs text-muted-foreground">
          Só o administrador altera. Vale para todos os portais e entradas ligados.
        </p>
      </div>

      {antigo && (
        <p
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          data-testid="aviso-modo-antigo"
        >
          Hoje está em “{ANTIGO_TITULO}”. Continua valendo até você escolher um dos 4 modos e
          salvar.
        </p>
      )}

      <div
        className="grid gap-2 sm:grid-cols-2"
        role="radiogroup"
        aria-label="Modo de distribuição"
      >
        {MODOS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={modo === m}
            onClick={() => setModo(m)}
            className={`min-w-0 break-words rounded-lg border-2 p-3 text-left transition ${modo === m ? "border-primary ring-2 ring-primary/20" : "border-border"}`}
            data-testid={`modo-${m}`}
          >
            <span className="block font-medium">{MODO_TITULO[m]}</span>
            <span className="block text-xs text-muted-foreground">{MODO_DESCRICAO[m]}</span>
          </button>
        ))}
      </div>

      {modo && campos && (
        <div className="space-y-2" data-testid="regras">
          {(campos.prazoCaptador || campos.prazoRodizio) && (
            <Linha
              id="dist-prazo"
              rotulo={campos.prazoRodizio ? "Prazo para aceitar" : "Prazo para o captador aceitar"}
            >
              <select
                id="dist-prazo"
                className={SELECT}
                value={c.prazo_aceite_min}
                onChange={(e) => set({ prazo_aceite_min: Number(e.target.value) })}
              >
                {opcoesPrazo(PRAZOS_CAPTADOR, c.prazo_aceite_min).map((n) => (
                  <option key={n} value={n}>
                    {prazoRotulo(n)}
                  </option>
                ))}
              </select>
            </Linha>
          )}
          {campos.prazoEquipe && (
            <Linha id="dist-prazo-equipe" rotulo="Prazo para cada colega da equipe aceitar">
              <select
                id="dist-prazo-equipe"
                className={SELECT}
                value={c.prazo_aceite_equipe_min}
                onChange={(e) => set({ prazo_aceite_equipe_min: Number(e.target.value) })}
              >
                {opcoesPrazo(PRAZOS_EQUIPE, c.prazo_aceite_equipe_min).map((n) => (
                  <option key={n} value={n}>
                    {prazoRotulo(n)}
                  </option>
                ))}
              </select>
            </Linha>
          )}
          {campos.fimEquipe && (
            <Linha id="dist-fim-equipe" rotulo="Se ninguém da equipe aceitar">
              <select
                id="dist-fim-equipe"
                className={SELECT}
                value={c.dist_fim_equipe}
                onChange={(e) =>
                  set({ dist_fim_equipe: e.target.value as ConfigDistribuicao["dist_fim_equipe"] })
                }
              >
                <option value="rodizio">Vai para o rodízio geral</option>
                <option value="gestor">Volta para o gestor distribuir</option>
              </select>
            </Linha>
          )}
          {campos.rodizioSemAceite && (
            <Linha id="dist-rodizio-sem" rotulo="Se não aceitar">
              <select
                id="dist-rodizio-sem"
                className={SELECT}
                value={c.dist_rodizio_sem_aceite}
                onChange={(e) =>
                  set({
                    dist_rodizio_sem_aceite: e.target
                      .value as ConfigDistribuicao["dist_rodizio_sem_aceite"],
                  })
                }
              >
                <option value="proximo">Passa para o próximo da fila</option>
                <option value="gestor">Volta para o gestor</option>
              </select>
            </Linha>
          )}
          {campos.captadorSemAceite && (
            <Linha id="dist-captador-sem" rotulo="Se o captador não aceitar">
              <select
                id="dist-captador-sem"
                className={SELECT}
                value={c.dist_captador_sem_aceite}
                onChange={(e) =>
                  set({
                    dist_captador_sem_aceite: e.target
                      .value as ConfigDistribuicao["dist_captador_sem_aceite"],
                  })
                }
              >
                <option value="gestor">Avisa o gestor (vai para o Banco)</option>
                <option value="continua">Continua com o captador</option>
              </select>
            </Linha>
          )}
          {campos.semImovel && (
            <Linha id="dist-sem-imovel" rotulo="Lead sem imóvel identificado vai para">
              <select
                id="dist-sem-imovel"
                className={SELECT}
                value={c.dist_sem_imovel}
                onChange={(e) =>
                  set({ dist_sem_imovel: e.target.value as ConfigDistribuicao["dist_sem_imovel"] })
                }
              >
                <option value="rodizio">Rodízio geral</option>
                <option value="gestor">Gestor distribuir</option>
              </select>
            </Linha>
          )}
          {campos.foraHorario && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="dist-fora-horario">Distribuir fora do horário (20h às 8h)</Label>
                <Switch
                  id="dist-fora-horario"
                  checked={c.dist_fora_horario}
                  onCheckedChange={(v) => set({ dist_fora_horario: v })}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Desligado: o lead da noite entra na fila às 8h e o prazo começa a contar a partir
                daí. O aviso no WhatsApp ao corretor é a chave “Aviso no WhatsApp” das Origens dos
                leads.
              </p>
            </div>
          )}
          <div className="rounded-md bg-muted/40 p-2" data-testid="fluxo">
            <b className="text-xs">Como fica na prática</b>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs">
              {fluxoDoModo(modo, c).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {campos?.fila === "geral" && (
        <div className="space-y-1">
          <h4 className="font-medium">
            {modo === "rodizio" ? "Fila do rodízio (todos)" : "Corretores que recebem"}
          </h4>
          <p className="text-xs text-muted-foreground">
            {modo === "rodizio"
              ? "Arraste (ou use ↑/↓) para mudar a ordem. Quem recebe vai para o fim. Pausados são pulados."
              : "Pause quem não deve receber leads (férias, afastamento)."}
          </p>
          {avisoGeral && (
            <p className="text-xs text-amber-800" data-testid="aviso-fila">
              {avisoGeral}
            </p>
          )}
          {fila("geral", null, f.geral)}
        </div>
      )}

      {campos?.fila === "equipes" && (
        <div className="space-y-2">
          <h4 className="font-medium">Ordem de repasse em cada equipe</h4>
          <p className="text-xs text-muted-foreground">
            O captador sempre recebe primeiro; depois segue esta ordem a partir dele, pulando quem
            estiver pausado.
          </p>
          {f.equipes.length === 0 && (
            <p className="text-xs text-amber-800" data-testid="aviso-sem-equipes">
              Nenhuma equipe cadastrada: o lead vai para o rodízio geral depois do captador.
            </p>
          )}
          {f.equipes.map((e) => {
            const av = avisoEquipe(e, c.dist_fim_equipe);
            return (
              <div key={e.team_id} className="space-y-1">
                <div className="text-xs font-semibold text-primary">{e.nome}</div>
                {av && (
                  <p className="text-xs text-amber-800" data-testid="aviso-equipe">
                    {av}
                  </p>
                )}
                {fila(e.team_id, e.team_id, e.membros)}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex justify-end">
        <Button
          onClick={() => void salvar()}
          disabled={busy || !modo}
          data-testid="salvar-distribuicao"
        >
          Salvar distribuição
        </Button>
      </div>
    </section>
  );
}

function Linha({
  id,
  rotulo,
  children,
}: {
  id: string;
  rotulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-stretch gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
    </div>
  );
}
