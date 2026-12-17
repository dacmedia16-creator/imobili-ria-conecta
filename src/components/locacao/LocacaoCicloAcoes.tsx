// F4 da SPEC t_1931a294 (cartão t_d346878e): Excluir, Arquivar e Reabrir no detalhe da ficha.
// O botão só existe quando o BANCO devolveu a ação em `ciclo` para quem está na tela (projeção F1). A tela não
// deduz papel, prova de envio nem causa do encerramento. Cada intenção tem uma operação própria; resposta perdida
// repete OS MESMOS parâmetros ("Verificar situação"); 42501 pede para atualizar, sem revelar nada.
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Archive, ArchiveRestore, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ETAPAS, etapaIndex, type LocacaoDetalhe } from "@/lib/locacao";
import {
  executarCiclo,
  FalhaCiclo,
  lerRecibo,
  novaIntencao,
  type AcaoCiclo,
  type EstadoLimpeza,
  type IntencaoCiclo,
} from "@/lib/locacao-ciclo-acoes";

const ALVO = "min-h-11 px-4 text-base";

type Saida =
  | { tipo: "ok"; texto: string }
  | { tipo: "negado"; texto: string }
  | { tipo: "rede"; texto: string }
  | { tipo: "ocupada"; texto: string }
  | { tipo: "erro"; texto: string };

function textoSucesso(
  acao: AcaoCiclo,
  r: { reativada: boolean },
  d: Pick<LocacaoDetalhe, "etapa">,
  souResponsavel: boolean,
): string {
  if (acao === "arquivar")
    return "Arquivada. Edição, links e envios estão suspensos. O financeiro e a situação do imóvel não mudaram.";
  if (r.reativada)
    return souResponsavel
      ? "Reaberta na Pré-análise. Corrija os dados e reenvie à gestora."
      : "Reaberta na Pré-análise. Agora é a vez do corretor responsável.";
  return `Ficha reaberta. Etapa mantida: ${ETAPAS[etapaIndex(d.etapa)]?.label ?? d.etapa}.`;
}

/** Painel de arquivo + ações do ciclo, no topo do detalhe. */
export function LocacaoCicloAcoes({
  d,
  souResponsavel,
  atualizar,
  aoExcluir,
}: {
  d: LocacaoDetalhe;
  /** Só para escolher o texto após P3 (quem reabriu é o responsável?). Não decide permissão. */
  souResponsavel: boolean;
  /** Relê o detalhe (e a intenção da aba) sem recarregar a página. */
  atualizar: () => Promise<void>;
  aoExcluir: (recibo: string) => void;
}) {
  const c = d.ciclo;
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [saida, setSaida] = useState<Saida | null>(null);
  // A intenção pendente sobrevive a re-render e é a mesma em toda repetição após resposta perdida.
  const pendente = useRef<IntencaoCiclo | null>(null);
  const emCurso = useRef(false);
  const aviso = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (saida) aviso.current?.focus();
  }, [saida]);

  if (!c) return null;

  const rodar = async (x: IntencaoCiclo) => {
    if (emCurso.current) return; // toque duplo: uma chamada por vez
    emCurso.current = true;
    setOcupado(true);
    pendente.current = x;
    try {
      const r = await executarCiclo(x);
      pendente.current = null;
      if (r.situacao === "excluida") {
        aoExcluir(r.recibo);
        return;
      }
      setSaida({ tipo: "ok", texto: textoSucesso(x.acao, r, d, souResponsavel) });
      await atualizar();
    } catch (e) {
      const f = e instanceof FalhaCiclo ? e : new FalhaCiclo("outro", "Não foi possível concluir.");
      if (f.motivo === "rede") {
        setSaida({
          tipo: "rede",
          texto: "Sem resposta do servidor. Confira a situação antes de tentar outra vez.",
        });
      } else {
        pendente.current = null;
        if (f.motivo === "negado")
          setSaida({
            tipo: "negado",
            texto:
              x.acao === "excluir"
                ? "Já foi enviada. Nada foi excluído."
                : "A ficha mudou ou a ação não está disponível. Nada foi alterado.",
          });
        else if (f.motivo === "ocupada")
          setSaida({
            tipo: "ocupada",
            texto: "Há um envio em curso. Tente novamente em instantes.",
          });
        else
          setSaida({
            tipo: "erro",
            texto: "Não foi possível confirmar o histórico. Peça à gestão para conferir.",
          });
      }
    } finally {
      emCurso.current = false;
      setOcupado(false);
    }
  };

  const iniciar = (acao: AcaoCiclo) => {
    setSaida(null);
    try {
      void rodar(novaIntencao(acao, d.id, c.revisao));
    } catch {
      setSaida({ tipo: "negado", texto: "Atualize a ficha antes de continuar." });
    }
  };

  const atualizarFicha = async () => {
    setSaida(null);
    await atualizar();
  };

  const encerrada = d.situacao === "encerrada";
  return (
    <section
      className="space-y-3 rounded-lg border p-3"
      data-testid="locacao-ciclo"
      aria-label="Situação da ficha"
    >
      {c.arquivada && (
        <div className="space-y-1 text-base" data-testid="locacao-ciclo-arquivada">
          <p>
            <b>Arquivada · só consulta</b>
            {c.arquivadaEm
              ? ` desde ${new Date(c.arquivadaEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
              : ""}
            .
          </p>
          <p>Edição, links e envios suspensos. O financeiro e a situação do imóvel não mudaram.</p>
          {c.reabrirPre && (
            <p data-testid="locacao-ciclo-p3">
              Ao reabrir, o corretor poderá corrigir e reenviar. A reprovação ficará no histórico.
            </p>
          )}
        </div>
      )}
      {!c.arquivada && encerrada && c.arquivar && (
        <p className="text-base" data-testid="locacao-ciclo-encerrada">
          Negociação encerrada. Para retomá-la, primeiro arquive a ficha e depois reabra na
          Pré-análise.
        </p>
      )}
      {c.envio === "incerta" && (
        <p className="text-base" data-testid="locacao-ciclo-incerta">
          Não foi possível confirmar o histórico de envio. Peça à gestão para conferir.
        </p>
      )}

      <div
        ref={aviso}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="text-base font-medium outline-none empty:hidden"
        data-testid="locacao-ciclo-msg"
      >
        {saida?.texto}
      </div>
      {saida && saida.tipo !== "ok" && (
        <div className="flex flex-wrap gap-2">
          {saida.tipo === "rede" && pendente.current && (
            <Button
              className={ALVO}
              disabled={ocupado}
              onClick={() => pendente.current && void rodar(pendente.current)}
            >
              Verificar situação
            </Button>
          )}
          {(saida.tipo === "negado" || saida.tipo === "erro" || saida.tipo === "ocupada") && (
            <Button
              variant="outline"
              className={ALVO}
              disabled={ocupado}
              onClick={() => void atualizarFicha()}
            >
              {saida.tipo === "ocupada" ? "Tentar de novo" : "Atualizar ficha"}
            </Button>
          )}
        </div>
      )}

      {(c.excluir || c.arquivar || c.reabrir) && saida?.tipo !== "rede" && (
        <div className="flex flex-wrap gap-2">
          {c.excluir && (
            <Button
              variant="outline"
              className={`${ALVO} border-red-300 text-red-700`}
              disabled={ocupado}
              onClick={() => {
                setSaida(null);
                setConfirmar(true);
              }}
              data-testid="locacao-ciclo-excluir"
            >
              <Trash2 className="mr-1 h-4 w-4" /> Excluir
            </Button>
          )}
          {c.arquivar && (
            <Button
              variant="outline"
              className={ALVO}
              disabled={ocupado}
              onClick={() => iniciar("arquivar")}
              data-testid="locacao-ciclo-arquivar"
            >
              <Archive className="mr-1 h-4 w-4" /> Arquivar
            </Button>
          )}
          {c.reabrir && (
            <Button
              className={ALVO}
              disabled={ocupado}
              onClick={() => iniciar("reabrir")}
              data-testid="locacao-ciclo-reabrir"
            >
              {c.reabrirPre ? (
                <>
                  <RotateCcw className="mr-1 h-4 w-4" /> Reabrir na Pré-análise
                </>
              ) : (
                <>
                  <ArchiveRestore className="mr-1 h-4 w-4" /> Reabrir
                </>
              )}
            </Button>
          )}
        </div>
      )}

      <AlertDialog open={confirmar} onOpenChange={(v) => !ocupado && setConfirmar(v)}>
        <AlertDialogContent data-testid="locacao-ciclo-confirmar">
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {d.codigoInterno}?</AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              A ficha, os anexos e os links serão apagados. Não dá para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus className={ALVO} disabled={ocupado}>
              Cancelar
            </AlertDialogCancel>
            <Button
              variant="destructive"
              className={ALVO}
              disabled={ocupado}
              onClick={() => {
                setConfirmar(false);
                iniciar("excluir");
              }}
              data-testid="locacao-ciclo-excluir-confirmar"
            >
              Excluir definitivamente
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

const TEXTO_LIMPEZA: Record<EstadoLimpeza, string> = {
  pendente: "Limpeza dos arquivos: pendente.",
  em_curso: "Limpeza dos arquivos: em andamento.",
  falhou: "Limpeza dos arquivos: ainda pendente (nova tentativa automática).",
  concluida: "Limpeza dos arquivos: concluída.",
};

/** Tela após a exclusão: a ficha saiu da lista; a limpeza dos arquivos é acompanhada à parte, pelo recibo. */
export function LocacaoExcluida({ codigo, recibo }: { codigo: string; recibo: string }) {
  const [estado, setEstado] = useState<EstadoLimpeza | null | undefined>(undefined);
  const leitura = useRef(0);
  const ler = async () => {
    const minha = ++leitura.current;
    const e = await lerRecibo(recibo);
    if (minha === leitura.current) setEstado(e);
  };
  useEffect(() => {
    void ler();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recibo]);
  return (
    <div className="space-y-3 text-base" data-testid="locacao-excluida">
      <p role="status" aria-live="polite">
        <b>{codigo} excluída.</b> Ela saiu da lista de locações.
      </p>
      <p data-testid="locacao-excluida-limpeza">
        {estado === undefined
          ? "Conferindo a limpeza dos arquivos…"
          : estado === null
            ? "Não foi possível conferir a limpeza dos arquivos agora."
            : TEXTO_LIMPEZA[estado]}
      </p>
      <div className="flex flex-wrap gap-2">
        {estado !== "concluida" && (
          <Button variant="outline" className={ALVO} onClick={() => void ler()}>
            Conferir limpeza
          </Button>
        )}
        <Button asChild className={ALVO}>
          <Link to="/locacoes">Voltar às locações</Link>
        </Button>
      </div>
    </div>
  );
}
