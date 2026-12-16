import { Play, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ErrorState, Pill } from "@/components/visual/base";
import type { ControleLote } from "@/components/leads/useReativacaoLote";
import {
  criarSequencia,
  dataCurta,
  descreverImpedimento,
  DESLIGADO,
  ehEstado,
  ehPrevia,
  ErroLote,
  LIMITE_LOTE,
  linhaChip,
  motivoParaIniciar,
  rotuloExclusao,
  situacaoLote,
  type EstadoLote,
  type OpcaoLote,
  type PreviaLote,
  type RecusaLote,
} from "@/lib/leads-reativo-lote";

const REGRA_ENVIO =
  "Até 15 mensagens por chip por dia, contando lembretes. Intervalos de 5 a 9 minutos. Segunda a sábado, das 9h às 18h59, horário de São Paulo.";

/** Botões do PageHeader: + Selecionar arquivados e ▶ Iniciar envios (sempre com o motivo à vista). */
export function LoteAcoes({ c }: { c: ControleLote }) {
  if (c.semAcesso) return null;
  if (c.estado === null && !c.erroEstado) return null; // ainda lendo: nada aparece antes da resposta do banco
  const bloqueadoSelecionar = c.loteIniciado || c.desligado || c.erroEstado;
  const motivoHeader = c.erroEstado
    ? "Não foi possível conferir o lote. Tente de novo antes de selecionar."
    : c.loteIniciado
      ? "O lote já foi iniciado e não pode ser ampliado. Acompanhe em “Lote atual”."
      : c.desligado
        ? descreverImpedimento(DESLIGADO).motivo
        : c.aberto
          ? c.motivoIniciar
          : "Selecione os clientes e confira a mensagem antes de iniciar.";
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end" data-testid="lote-acoes">
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button
          type="button"
          variant="outline"
          className="w-full min-h-11 sm:w-auto"
          disabled={bloqueadoSelecionar}
          onClick={c.abrir}
          data-testid="lote-selecionar"
        >
          <Plus aria-hidden /> Selecionar arquivados
        </Button>
        <Button
          type="button"
          className="w-full min-h-11 sm:w-auto"
          disabled={!c.aberto || !!c.motivoIniciar || c.iniciando}
          onClick={c.pedirConfirmacao}
          aria-describedby="lote-motivo-header"
          data-testid="lote-iniciar-header"
        >
          <Play aria-hidden /> Iniciar envios
        </Button>
      </div>
      {motivoHeader && (
        <p
          id="lote-motivo-header"
          className="text-xs text-muted-foreground sm:max-w-xs sm:text-right"
          data-testid="lote-motivo-header"
        >
          {motivoHeader}
        </p>
      )}
    </div>
  );
}

function Contagem({ rotulo, valor }: { rotulo: string; valor: string | number }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="text-lg font-semibold tabular-nums">{valor}</dd>
    </div>
  );
}

/** Bloco "Lote atual", separado do placar geral. */
export function LoteAtual({ c }: { c: ControleLote }) {
  if (c.semAcesso) {
    return c.jaTeveAcesso ? (
      <p
        role="status"
        className="rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
        data-testid="lote-sem-acesso"
      >
        O lote de envios não está disponível para o seu usuário nesta imobiliária.
      </p>
    ) : null;
  }
  if (c.erroEstado) {
    return (
      <div data-testid="lote-atual">
        <ErrorState onRetry={() => void c.carregarEstado()}>
          Não foi possível conferir o lote. Nada foi mostrado para não exibir números errados.
        </ErrorState>
      </div>
    );
  }
  const e = c.estado;
  if (e === null) return null;
  // Formato real do banco com a chave desligada: estado completo, estado:'desligado' e lote nulo.
  const impedido = !ehEstado(e)
    ? e.impedimento
    : e.estado === DESLIGADO && !e.lote
      ? DESLIGADO
      : null;
  if (impedido) {
    const imp = descreverImpedimento(impedido);
    return (
      <section
        className="space-y-2 rounded-xl border bg-card p-4"
        aria-label="Lote atual"
        data-testid="lote-atual"
      >
        <h2 className="text-sm font-semibold">Lote atual</h2>
        <p className="text-sm" data-testid="lote-impedimento">
          {imp.motivo}
        </p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => void c.carregarEstado()}
        >
          {imp.saida}
        </Button>
      </section>
    );
  }
  const s = situacaoLote(e);
  const parado = s.tom === "red";
  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-4"
      aria-label="Lote atual"
      data-testid="lote-atual"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Lote atual</h2>
        <span className="text-xs text-muted-foreground">C2S · Única</span>
        <Pill
          tom={
            s.tom === "green"
              ? "green"
              : s.tom === "red"
                ? "red"
                : s.tom === "amber"
                  ? "amber"
                  : "slate"
          }
        >
          <span data-testid="lote-situacao">{s.texto}</span>
        </Pill>
      </header>
      <p className="text-sm text-muted-foreground" data-testid="lote-dica">
        {s.dica}
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="lote-contagens">
        <Contagem rotulo="Selecionados" valor={e.total} />
        <Contagem rotulo="Comprometidos" valor={`${e.comprometidos}/${LIMITE_LOTE}`} />
        <Contagem rotulo="Restantes" valor={e.restantes} />
        <Contagem rotulo="Aceites" valor={e.aceitos} />
        <Contagem rotulo="Falhas" valor={e.falhas} />
        <Contagem rotulo="Inconclusivos" valor={e.inconclusivos} />
        <Contagem rotulo="Bloqueados" valor={e.bloqueados} />
      </dl>
      {Object.keys(e.motivos).length > 0 && (
        <p className="text-xs text-muted-foreground">
          Bloqueados:{" "}
          {Object.entries(e.motivos)
            .map(([m, n]) => `${n} ${rotuloExclusao(m)}`)
            .join(" · ")}
        </p>
      )}
      {e.chips.length > 0 && (
        <ul className="text-xs text-muted-foreground" data-testid="lote-chips">
          {e.chips.map((ch, i) => (
            <li key={i}>{linhaChip(ch, i)}</li>
          ))}
        </ul>
      )}
      {parado && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => void c.carregarEstado()}
        >
          Conferir novamente
        </Button>
      )}
    </section>
  );
}

/** Painel lateral: seleção, prévia (texto efetivo por destinatário) e confirmação. */
export function LotePainel({ c }: { c: ControleLote }) {
  const previa = c.previa;
  const atual = previa && c.idsPrevia.length === c.marcados.length && !c.consultando;
  const usados = previa ? LIMITE_LOTE - previa.saldo : null;
  const imp = c.recusa ? descreverImpedimento(c.recusa) : null;
  const impPrevia =
    previa?.impedimento && previa.impedimento !== "vazio"
      ? descreverImpedimento(previa.impedimento)
      : null;
  const mostrarImp = imp ?? (atual ? impPrevia : null);
  return (
    <>
      <Sheet open={c.aberto} onOpenChange={(o) => !o && c.fechar()}>
        <SheetContent
          side="right"
          className="flex w-full max-w-full flex-col gap-3 overflow-y-auto sm:max-w-xl"
          data-testid="lote-painel"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <SheetHeader className="pr-10 text-left">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              C2S · Única · lote atual
            </p>
            <SheetTitle>Selecionar arquivados</SheetTitle>
            <SheetDescription>
              Marque os clientes que a Victoria pode chamar. Nada vem marcado. Fechar descarta a
              seleção.
            </SheetDescription>
          </SheetHeader>

          <p className="text-xs text-muted-foreground">
            Ainda arquivados na C2S · últimos 6 meses, inclusive hoje (São Paulo). Sem repetir quem
            já recebeu a primeira mensagem.
          </p>

          {c.opcoes === null && c.consultando && (
            <p role="status" className="text-sm text-muted-foreground">
              Carregando os arquivados…
            </p>
          )}
          {c.opcoes === null && c.erroPrevia && (
            <ErrorState onRetry={c.conferirNovamente}>
              Não foi possível conferir os arquivados. Nada foi enviado.
            </ErrorState>
          )}
          {c.opcoes !== null && c.opcoes.length === 0 && !c.erroPrevia && (
            <p
              className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground"
              data-testid="lote-sem-opcoes"
            >
              Nenhum cliente arquivado pode receber agora. Nada foi enviado.
            </p>
          )}
          {c.opcoes !== null && c.opcoes.length > 0 && (
            <ul className="divide-y rounded-lg border" data-testid="lote-opcoes">
              {c.opcoes.map((o) => {
                const marcado = c.marcados.includes(o.id);
                const idCb = `lote-op-${o.id}`;
                return (
                  <li key={o.id}>
                    <label
                      htmlFor={idCb}
                      className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 focus-within:ring-2 focus-within:ring-ring"
                    >
                      <Checkbox
                        id={idCb}
                        checked={marcado}
                        onCheckedChange={() => c.alternar(o.id)}
                        disabled={c.iniciando || (!marcado && c.noLimite)}
                        className="h-6 w-6"
                        aria-label={`Selecionar ${o.nome}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{o.nome}</span>
                        <span className="block text-xs text-muted-foreground">
                          {o.data_arquivo
                            ? `Arquivado em ${dataCurta(o.data_arquivo)}`
                            : "Arquivado"}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {marcado ? "Selecionado" : "Não selecionado"}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {c.noLimite && c.opcoes !== null && c.opcoes.length > 0 && (
            <p
              role="status"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
              data-testid="lote-limite"
            >
              {c.limiteMarcar === 0
                ? "O lote não tem mais saldo: não dá para marcar mais clientes."
                : `Cabem só ${c.limiteMarcar} ${c.limiteMarcar === 1 ? "cliente" : "clientes"} neste lote. Desmarque um para trocar.`}
            </p>
          )}

          {c.erroPrevia && c.opcoes !== null && (
            <ErrorState onRetry={c.conferirNovamente}>
              Não foi possível conferir a seleção. Nada foi enviado.
            </ErrorState>
          )}

          {mostrarImp && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
              data-testid="lote-impedimento"
            >
              <p>{mostrarImp.motivo}</p>
              {c.saiu.length > 0 && (
                <ul className="list-disc pl-5" data-testid="lote-saiu">
                  {c.saiu.map((x) => (
                    <li key={x.id}>
                      {x.nome}: voltou a ser atendido, foi tratado ou saiu dos arquivados da C2S.
                      Não dá para enviar para esse cliente.
                    </li>
                  ))}
                </ul>
              )}
              <Button
                type="button"
                variant="outline"
                className="min-h-11 text-foreground"
                data-testid="lote-saida"
                onClick={
                  mostrarImp.saida === "Tirar da seleção" ? c.tirarSaidos : c.conferirNovamente
                }
              >
                {mostrarImp.saida}
              </Button>
              {mostrarImp.saida !== "Conferir novamente" && (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 text-foreground"
                  onClick={c.conferirNovamente}
                >
                  Conferir novamente
                </Button>
              )}
            </div>
          )}

          {c.erroInicio && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
              data-testid="lote-erro-inicio"
            >
              <p>{c.erroInicio}</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 text-foreground"
                onClick={() => void c.carregarEstado()}
              >
                Conferir o lote
              </Button>
            </div>
          )}

          {previa && c.marcados.length > 0 && (
            <section
              className="space-y-3"
              aria-label="Prévia da seleção"
              data-testid="lote-previa"
              aria-busy={!atual}
            >
              <h3 className="text-base font-semibold" data-testid="lote-previa-titulo">
                {previa.selecionados.length === 1
                  ? "1 cliente selecionado"
                  : `${previa.selecionados.length} clientes selecionados`}
              </h3>
              <p className="text-sm font-medium text-green-800 dark:text-green-300">
                Nada foi enviado. Só estes entrarão na rodada.
              </p>
              {usados !== null && (
                <p className="text-sm text-muted-foreground" data-testid="lote-saldo">
                  {usados} de {LIMITE_LOTE} já comprometidos · saldo {previa.saldo}.
                </p>
              )}
              {Object.keys(previa.exclusoes).length > 0 && (
                <details className="text-sm" data-testid="lote-exclusoes">
                  <summary className="min-h-11 cursor-pointer py-2">
                    {Object.values(previa.exclusoes).reduce((a, b) => a + b, 0)} excluídos · ver
                    motivos
                  </summary>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {Object.entries(previa.exclusoes).map(([m, n]) => (
                      <li key={m}>
                        {n} {rotuloExclusao(m)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <h3 className="text-base font-semibold">Mensagem da Victoria</h3>
              <ul className="space-y-3">
                {previa.selecionados.map((s) => (
                  <li
                    key={s.id}
                    className="space-y-1 rounded-lg border p-3"
                    data-testid="lote-destinatario"
                  >
                    <p className="text-sm font-medium">Para {s.nome}</p>
                    <blockquote
                      className="whitespace-pre-line rounded-md border-l-[3px] border-green-600 bg-muted/50 px-3 py-2 text-sm"
                      data-testid="lote-texto-primeira"
                    >
                      {s.primeira}
                    </blockquote>
                    <p
                      className="whitespace-pre-line text-xs text-muted-foreground"
                      data-testid="lote-texto-lembrete"
                    >
                      <b>Lembrete após 2h sem resposta</b> · {s.lembrete}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{REGRA_ENVIO}</p>
            </section>
          )}

          <div className="sticky bottom-0 -mx-6 mt-auto space-y-2 border-t bg-background px-6 py-3">
            {c.motivoIniciar && (
              <p
                id="lote-motivo-painel"
                className="text-xs text-muted-foreground"
                data-testid="lote-motivo-painel"
              >
                {c.motivoIniciar}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={c.fechar}
                disabled={c.iniciando}
                data-testid="lote-fechar"
              >
                Fechar
              </Button>
              <Button
                type="button"
                className="min-h-11"
                disabled={!!c.motivoIniciar || c.iniciando}
                aria-describedby="lote-motivo-painel"
                onClick={c.pedirConfirmacao}
                data-testid="lote-iniciar"
              >
                <Play aria-hidden /> Iniciar envios
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={c.confirmando}
        onOpenChange={(o) => !o && !c.iniciando && c.setConfirmando(false)}
      >
        <AlertDialogContent data-testid="lote-confirmar">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Iniciar envios para {previa?.selecionados.length ?? 0}{" "}
              {previa?.selecionados.length === 1 ? "cliente" : "clientes"}, aos poucos
            </AlertDialogTitle>
            <AlertDialogDescription>
              Serão exatamente os clientes e as mensagens que você conferiu. Depois de iniciar, a
              lista não muda e não dá para trocar nomes. {REGRA_ENVIO}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={c.iniciando}>Voltar</AlertDialogCancel>
            <AlertDialogAction
              disabled={c.iniciando}
              data-testid="lote-confirmar-ok"
              onClick={(e) => {
                e.preventDefault();
                void c.confirmarInicio();
              }}
            >
              {c.iniciando ? "Iniciando…" : "Iniciar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
