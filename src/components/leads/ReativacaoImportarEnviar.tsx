// t_ce96f5bf (Fatia 2): botões "Importar lote" e "Enviar" da Reativação. A tela só chama e mostra; a regra
// (≤300 pendentes, ≤50 por clique, chips e histórico) é do banco e do servidor.
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Send, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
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
import { enviarReativo, estadoImportar, type EstadoImportar } from "@/lib/leads-reativo-db";
import { lerEnviar, linhasDescarte } from "@/lib/leads-reativo-enviar";
import {
  importarDesfazerFn,
  importarGravarFn,
  importarPassoFn,
} from "@/lib/reativo-importar.functions";
import type { ResumoGravar } from "@/lib/reativo-importar.server";

type Resp<T> = { ok: T } | { erro: string; codigo: string };

// t_25f59705: C2S lenta. Timeout/5xx/queda de rede no passo = espera crescente e tenta de novo sozinho, até ~5 min
// de espera somados; só então mostra o erro. 401/403 (codigo "sem_chave") e erros do banco param na hora.
export const ESPERAS_MS = [5_000, 15_000, 30_000];
export const ESPERA_TOTAL_MS = 300_000;
/** Espera da n-ésima nova tentativa seguida (0 = primeira); null = estourou o total e deve mostrar o erro. */
export function esperaDaTentativa(n: number): number | null {
  let gasto = 0;
  for (let i = 0; i < n; i++) gasto += ESPERAS_MS[Math.min(i, ESPERAS_MS.length - 1)];
  const e = ESPERAS_MS[Math.min(n, ESPERAS_MS.length - 1)];
  return gasto + e > ESPERA_TOTAL_MS ? null : e;
}
const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function ReativacaoImportarEnviar({
  onMudou,
  espera = dormir,
}: {
  onMudou?: () => void;
  /** Só para teste: troca a espera real. */
  espera?: (ms: number) => Promise<void>;
}) {
  const passo = useServerFn(importarPassoFn) as unknown as (a: {
    data: { recomecar?: boolean };
  }) => Promise<
    Resp<{
      concluido: boolean;
      completo: boolean;
      lenta?: boolean;
      importacao: string | null;
      baixados: number;
      pagina: number;
    }>
  >;
  const gravar = useServerFn(importarGravarFn) as unknown as (a: {
    data: { importacao: string };
  }) => Promise<Resp<ResumoGravar>>;
  const desfazer = useServerFn(importarDesfazerFn) as unknown as (a: {
    data: { importacao: string };
  }) => Promise<Resp<{ removidos: number; mantidos_ja_usados: number }>>;

  const [estado, setEstado] = useState<EstadoImportar | null>(null);
  const [erroEstado, setErroEstado] = useState(false);
  const [ocupado, setOcupado] = useState<null | "importar" | "enviar" | "desfazer">(null);
  const [progresso, setProgresso] = useState<string | null>(null);
  const [resumo, setResumo] = useState<ResumoGravar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<null | "enviar" | "desfazer">(null);
  const emCurso = useRef(false);

  const carregar = useCallback(async () => {
    try {
      setEstado(await estadoImportar());
      setErroEstado(false);
    } catch {
      setErroEstado(true);
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const importar = async () => {
    if (emCurso.current) return;
    emCurso.current = true;
    setOcupado("importar");
    setErro(null);
    setResumo(null);
    try {
      let id: string | null = null;
      let falhas = 0; // falhas seguidas por C2S lenta; zera a cada passo que dá certo
      let lidos = 0;
      // O servidor baixa um trecho por chamada (limite de tempo do Worker); repete até terminar.
      for (let volta = 0; volta < 1000; volta++) {
        let r: Awaited<ReturnType<typeof passo>> | null = null;
        let rede = false;
        try {
          r = await passo({ data: {} });
        } catch {
          rede = true; // timeout do próprio Worker / rede caiu: tenta de novo como a C2S lenta
        }
        if (r && "erro" in r && r.codigo !== "c2s_falhou") {
          setErro(r.erro); // chave recusada (401/403), permissão, banco: para na hora
          return;
        }
        if (rede || (r && "erro" in r)) {
          const e = esperaDaTentativa(falhas);
          if (e === null) {
            setErro(
              r && "erro" in r
                ? r.erro
                : "Não foi possível importar agora. O que já foi baixado está salvo; toque de novo.",
            );
            return;
          }
          falhas++;
          setProgresso(`C2S lenta, tentando de novo… ${lidos} baixados até agora`);
          await espera(e);
          continue;
        }
        if (!r || "erro" in r) return;
        if (r.ok.completo) {
          setErro("Já há 300 clientes esperando envio. Envie antes de importar mais.");
          return;
        }
        id = r.ok.importacao;
        if (r.ok.baixados > lidos) falhas = 0; // a C2S lenta mas avançando não esgota os ~5 min
        lidos = r.ok.baixados;
        if (r.ok.lenta) {
          falhas++; // a C2S travou no meio do passo; o progresso salvo já veio na resposta
          const e = esperaDaTentativa(falhas - 1);
          if (e === null) {
            setErro(
              `A C2S não respondeu agora. ${lidos} baixados até agora; o que já foi baixado está salvo.`,
            );
            return;
          }
          setProgresso(`C2S lenta, tentando de novo… ${lidos} baixados até agora`);
          await espera(e);
          continue;
        }
        falhas = 0;
        setProgresso(`Baixando da C2S… ${lidos} lidos`);
        if (r.ok.concluido) break;
      }
      if (!id) return;
      setProgresso("Gravando…");
      const g = await gravar({ data: { importacao: id } });
      if ("erro" in g) {
        setErro(g.erro);
        return;
      }
      setResumo(g.ok);
      toast.success(`${g.ok.gravou} clientes importados.`);
      onMudou?.();
    } catch {
      setErro("Não foi possível importar agora. O que já foi baixado está salvo; toque de novo.");
    } finally {
      emCurso.current = false;
      setOcupado(null);
      setProgresso(null);
      void carregar();
    }
  };

  const enviar = async () => {
    setConfirmar(null);
    if (emCurso.current) return;
    emCurso.current = true;
    setOcupado("enviar");
    setErro(null);
    try {
      const r = lerEnviar(await enviarReativo(50));
      if (r.ok)
        toast.success(
          r.enviando > 0 ? `Envio liberado para ${r.enviando} clientes.` : "Envio renovado.",
        );
      else setErro(r.motivo);
      onMudou?.();
    } catch {
      setErro("Não foi possível enviar agora. Nada foi enviado.");
    } finally {
      emCurso.current = false;
      setOcupado(null);
      void carregar();
    }
  };

  const desfazerUltima = async () => {
    setConfirmar(null);
    const id = estado?.ultima?.id;
    if (!id || emCurso.current) return;
    emCurso.current = true;
    setOcupado("desfazer");
    setErro(null);
    try {
      const r = await desfazer({ data: { importacao: id } });
      if ("erro" in r) setErro(r.erro);
      else {
        toast.success(
          `${r.ok.removidos} clientes tirados. ${r.ok.mantidos_ja_usados} já usados foram mantidos.`,
        );
        setResumo(null);
        onMudou?.();
      }
    } catch {
      setErro("Não foi possível desfazer agora.");
    } finally {
      emCurso.current = false;
      setOcupado(null);
      void carregar();
    }
  };

  const pend = estado?.pendentes ?? 0;
  const podeEnviar = !ocupado && !erroEstado && pend > 0;
  const podeDesfazer = !ocupado && estado?.ultima != null;

  return (
    <div
      className="flex w-full flex-col gap-2 sm:w-auto sm:items-end"
      data-testid="reativo-importar-enviar"
    >
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button
          type="button"
          variant="outline"
          className="w-full min-h-11 sm:w-auto"
          disabled={!!ocupado}
          onClick={() => void importar()}
          data-testid="reativo-importar"
        >
          <Download aria-hidden /> {ocupado === "importar" ? "Importando…" : "Importar lote"}
        </Button>
        <Button
          type="button"
          className="w-full min-h-11 sm:w-auto"
          disabled={!podeEnviar}
          onClick={() => setConfirmar("enviar")}
          data-testid="reativo-enviar"
        >
          <Send aria-hidden /> {ocupado === "enviar" ? "Enviando…" : "Enviar"}
        </Button>
      </div>
      <p
        className="text-xs text-muted-foreground sm:max-w-xs sm:text-right"
        data-testid="reativo-pendentes"
      >
        {erroEstado
          ? "Não foi possível conferir a fila agora."
          : estado
            ? `${pend} clientes esperando envio.`
            : "Conferindo a fila…"}
      </p>
      {progresso && (
        <p role="status" className="text-xs" data-testid="reativo-progresso">
          {progresso}
        </p>
      )}
      {erro && (
        <p
          role="alert"
          className="text-sm text-destructive sm:max-w-xs sm:text-right"
          data-testid="reativo-erro"
        >
          {erro}
        </p>
      )}
      {resumo && (
        <div
          className="rounded-lg border bg-card p-3 text-xs sm:max-w-xs"
          data-testid="reativo-resumo"
        >
          <p className="font-medium">
            Baixados da C2S: {resumo.baixou} · Gravados: {resumo.gravou} · Na fila:{" "}
            {resumo.pendentes}
          </p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {linhasDescarte(resumo.descartes).map((l) => (
              <li key={l.motivo}>
                {l.n} {l.rotulo}
              </li>
            ))}
          </ul>
        </div>
      )}
      {podeDesfazer && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11"
          onClick={() => setConfirmar("desfazer")}
          data-testid="reativo-desfazer"
        >
          <Undo2 aria-hidden /> Desfazer última importação
        </Button>
      )}

      <AlertDialog open={confirmar !== null} onOpenChange={(o) => !o && setConfirmar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmar === "enviar"
                ? `Enviar ${Math.min(50, pend)} mensagens agora?`
                : "Desfazer a última importação?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmar === "enviar"
                ? "As mensagens saem aos poucos, de segunda a sábado, das 9h às 19h, pelos chips da imobiliária."
                : "Tira da fila só quem ainda não recebeu mensagem. Quem já foi usado fica."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void (confirmar === "enviar" ? enviar() : desfazerUltima())}
              data-testid="reativo-confirmar"
            >
              {confirmar === "enviar" ? "Enviar" : "Desfazer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
