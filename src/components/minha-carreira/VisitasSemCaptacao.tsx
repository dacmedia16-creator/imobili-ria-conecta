import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pill } from "@/components/visual/base";
import { errorMessage } from "@/lib/errors";
import {
  buscarCaptacoesDaVisita,
  dataBR,
  ligarVisita,
  listarVisitasPendentes,
  marcarVisitaDeTerceiro,
  rotuloCandidata,
  textoAlertaVisitas,
  type CaptacaoCandidata,
  type VisitaPendente,
} from "@/lib/visitas-sem-captacao";

/**
 * "O que fazer hoje" (t_ed5bc39b): visitas do Visita MAX sem captação. O banco só devolve as do próprio corretor
 * e as dos liderados dele; módulo/chave desligados = vazio. Falha = nada (não atrapalha o resto do quadro).
 */
export function useVisitasSemCaptacao(userId: string | null) {
  const [itens, setItens] = useState<VisitaPendente[]>([]);
  const recarregar = useCallback(() => {
    if (!userId) return Promise.resolve();
    return listarVisitasPendentes()
      .then(setItens)
      .catch(() => setItens([]));
  }, [userId]);
  useEffect(() => {
    let vivo = true;
    if (!userId) return;
    listarVisitasPendentes()
      .then((r) => vivo && setItens(r))
      .catch(() => vivo && setItens([]));
    return () => {
      vivo = false;
    };
  }, [userId]);
  return { itens, recarregar };
}

export function ItemVisitasSemCaptacao({
  itens,
  onMudou,
}: {
  itens: VisitaPendente[];
  onMudou: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  if (itens.length === 0) return null;
  return (
    <li
      className="flex flex-wrap items-center gap-2 py-2.5"
      data-kind="visita_sem_captacao"
      data-testid="alerta-visita-sem-captacao"
    >
      <Pill tom="amber">Visita sem captação</Pill>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{textoAlertaVisitas(itens)}</p>
        <p className="text-xs text-muted-foreground">
          Ligue à captação certa e as notas vão para o Feedback do proprietário.
        </p>
      </div>
      <Button size="sm" variant="outline" onClick={() => setAberto(true)}>
        Ligar
      </Button>
      {aberto ? (
        <LigarVisitas itens={itens} onFechar={() => setAberto(false)} onMudou={onMudou} />
      ) : null}
    </li>
  );
}

function LigarVisitas({
  itens,
  onFechar,
  onMudou,
}: {
  itens: VisitaPendente[];
  onFechar: () => void;
  onMudou: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Visitas sem captação</DialogTitle>
          <DialogDescription>
            Escolha a captação de cada visita. Se o imóvel não é da nossa carteira, marque “Não é
            captação nossa”.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-4" data-testid="lista-visitas-pendentes">
          {itens.map((v) => (
            <VisitaLinha key={v.fichaId} v={v} onMudou={onMudou} />
          ))}
        </ul>
        {itens.length === 0 ? <p className="text-sm text-muted-foreground">Tudo ligado.</p> : null}
      </DialogContent>
    </Dialog>
  );
}

function VisitaLinha({ v, onMudou }: { v: VisitaPendente; onMudou: () => void }) {
  const [busca, setBusca] = useState("");
  const [lista, setLista] = useState<CaptacaoCandidata[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    let vivo = true;
    const t = setTimeout(
      () => {
        buscarCaptacoesDaVisita(v.fichaId, busca)
          .then((r) => {
            if (vivo) {
              setLista(r);
              setErro(null);
            }
          })
          .catch((e) => vivo && setErro(errorMessage(e, "Não foi possível buscar as captações.")));
      },
      busca ? 300 : 0,
    );
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [v.fichaId, busca]);

  async function agir(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await fn();
      toast.success(ok);
      onMudou();
    } catch (e) {
      setErro(errorMessage(e, "Não foi possível salvar. Tente de novo."));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <li className="space-y-2 rounded-md border p-3" data-testid="visita-pendente">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">
          {dataBR(v.data)} · {v.endereco ?? "Endereço não informado"}
        </p>
        {!v.minha && v.corretorNome ? (
          <span className="text-xs text-muted-foreground">Corretor: {v.corretorNome}</span>
        ) : null}
      </div>
      <Input
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder="Buscar por endereço, bairro ou código"
        aria-label="Buscar captação"
        maxLength={60}
      />
      {erro ? <p className="text-xs text-destructive">{erro}</p> : null}
      {lista === null ? (
        <p className="text-xs text-muted-foreground">Buscando…</p>
      ) : lista.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {busca ? "Nenhuma captação ativa encontrada." : "Sem sugestão. Digite para buscar."}
        </p>
      ) : (
        <ul className="space-y-1">
          {lista.map((c) => (
            <li key={c.captacaoId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">
                {rotuloCandidata(c)}
                {c.sugerida ? (
                  <span className="ml-2 text-xs text-emerald-600">sugerida</span>
                ) : null}
              </span>
              <Button
                size="sm"
                disabled={ocupado}
                onClick={() =>
                  agir(() => ligarVisita(v.fichaId, c.captacaoId), "Visita ligada à captação.")
                }
              >
                Ligar
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={ocupado}
        onClick={() => agir(() => marcarVisitaDeTerceiro(v.fichaId), "Visita tirada do alerta.")}
      >
        Não é captação nossa
      </Button>
    </li>
  );
}
