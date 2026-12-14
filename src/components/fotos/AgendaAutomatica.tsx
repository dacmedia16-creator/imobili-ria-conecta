import { useState, useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays } from "lucide-react";
import { z } from "zod";
import { PageHeader } from "@/components/visual/base";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { abaFotografo, ehSoFotografo, type AbaFotografo } from "@/lib/fotografo";
import { fotosDb } from "@/lib/vouchers-fotos-module";
import { notifyPhotoSession } from "@/lib/photo-notifications.functions";
import { avisarFoto, type EventoFoto } from "@/lib/photo-notifications";
import {
  chaveDia,
  dinheiro,
  isoSaoPaulo,
  ROTULO_SESSAO,
  somarDias,
  type SessaoFoto,
} from "@/lib/vouchers-fotos";
import { contextoFoto, type AgendaAtual } from "@/lib/agenda-fotografo";
import { cruza, intervaloFoto } from "@/lib/grade-fotos";
import { EstadoFoto, GradeFotos } from "./GradeFotos";
import { BloqueiosFotos, type AlterarBloqueio } from "./BloqueiosFotos";

type Props = {
  dados: AgendaAtual;
  uid: string;
  aba: AbaFotografo;
  onAba: (aba: AbaFotografo) => void;
  onDia: (dia: string) => void;
  signal: AbortSignal;
  iniciar: () => boolean;
  terminar: (msg: string) => void;
};
const respostas = {
  photo_responder: z.enum(["confirmada", "recusada"]),
  photo_marcar_feita: z.object({ valor_congelado: z.number() }),
  photo_desmarcar: z.object({ papel: z.enum(["admin", "fotografo", "corretor"]) }),
  photo_faixa_remover: z.literal(true),
  photo_faixa_salvar: z.uuid(),
  photo_bloquear_dia: z.uuid(),
};
export function AgendaAutomatica({
  dados,
  uid,
  aba,
  onAba,
  onDia,
  signal,
  iniciar,
  terminar,
}: Props) {
  const { roles } = useAuth();
  const notify = useServerFn(notifyPhotoSession);
  const [ocupado, setOcupado] = useState(false);
  const { dia, grade, lista, perfil, historico } = dados;
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (aba === "faixas")
      raiz.current
        ?.querySelector<HTMLButtonElement>("button[data-selected-single=true]")
        ?.focus({ preventScroll: true });
  }, [aba, dia]);
  const agora = Date.parse(grade.agora);
  const pendentes = lista.filter((s) => s.status === "aguardando");
  const reservas = lista.filter((s) => s.status === "confirmada");
  const janela = {
    inicio: isoSaoPaulo(dia, "00:00"),
    fim: isoSaoPaulo(somarDias(dia, 1), "00:00"),
  };
  const blocos = grade.dias.find((d) => d.data === dia)!.blocos;
  const fora = lista.filter(
    (s) => cruza(s, janela) && !blocos.some((b) => Date.parse(b.inicio) === Date.parse(s.inicio)),
  );
  async function salvar(
    fn: keyof typeof respostas,
    args: Record<string, unknown>,
    ok: string,
    evento?: EventoFoto,
  ) {
    if (signal.aborted || !iniciar()) return;
    setOcupado(true);
    let msg =
      "Não foi possível confirmar a alteração. Confira a agenda atualizada antes de tentar novamente.";
    try {
      if ((await contextoFoto(uid, signal)) !== dados.org || signal.aborted) {
        msg = "A imobiliária mudou. Confira a agenda.";
        return;
      }
      const { data, error } = await fotosDb.rpc(fn, args);
      if (error) {
        if (["42501", "22023", "P0002", "55000"].includes(error.code))
          msg = "Não foi possível salvar. Confira seu acesso, o horário e a situação atual.";
        return;
      }
      if (!respostas[fn].safeParse(data).success || (fn === "photo_responder" && data !== evento))
        return;
      msg = ok;
      if (evento && !signal.aborted) void avisarFoto(String(args._session), evento, notify);
    } catch {
      msg = "A resposta não chegou. Confira a agenda atualizada antes de repetir.";
    } finally {
      if (!signal.aborted) terminar(msg);
    }
  }
  function bloquear(a: AlterarBloqueio) {
    if (a.tipo === "remover")
      void salvar("photo_faixa_remover", { _id: a.id }, "Bloqueio retirado.");
    else if (a.tipo === "dia")
      void salvar("photo_bloquear_dia", { _dia: a.dia }, "Dia bloqueado para novos pedidos.");
    else
      void salvar(
        "photo_faixa_salvar",
        { _tipo: "bloqueio", _inicio: a.inicio, _fim: a.fim },
        "Horário bloqueado.",
      );
  }
  function cartao(s: SessaoFoto) {
    const pendente = s.status === "aguardando",
      confirmada = s.status === "confirmada",
      iniciada = Date.parse(s.inicio) <= agora;
    const _session = s.id;
    return (
      <li
        key={s.id}
        className="space-y-2 py-4 [overflow-wrap:anywhere]"
        data-testid="sessao-fotografo"
      >
        <div className="flex flex-wrap items-center gap-2">
          <strong className="tabular-nums">{intervaloFoto(s)}</strong>
          {pendente || confirmada ? (
            <EstadoFoto estado={pendente ? "pendente" : "reservado"} />
          ) : (
            ROTULO_SESSAO[s.status]
          )}
        </div>
        <p>
          {s.imovel ?? "Imóvel não informado"}
          {s.endereco && ` · ${s.endereco}`}
        </p>
        <p className="text-sm">
          Corretor: {s.corretor_nome ?? "—"} {s.corretor_telefone}
        </p>
        <p className="text-sm">
          {s.voucher_id ? "Com voucher · A imobiliária paga" : "Sem voucher · O corretor paga"}
          {s.valor_congelado !== null && ` · ${dinheiro(s.valor_congelado)}`}
        </p>
        {s.motivo_cancelamento && <p>Motivo: {s.motivo_cancelamento}</p>}
        {pendente && (
          <p className="text-sm">
            {iniciada
              ? "Horário já iniciado. Só é possível recusar ou desmarcar."
              : "Ainda não reservado. Só o fotógrafo pode aceitar."}
          </p>
        )}
        {(pendente || confirmada) && (
          <div className="flex flex-wrap gap-2">
            {pendente && !iniciada && dados.aceita && (
              <Button
                disabled={ocupado}
                onClick={() =>
                  void salvar(
                    "photo_responder",
                    { _session, _confirmar: true, _motivo: null },
                    "Reserva confirmada.",
                    "confirmada",
                  )
                }
              >
                Aceitar
              </Button>
            )}
            {pendente && (
              <Decisao
                sessao={s}
                tipo="Recusar"
                ocupado={ocupado}
                salvar={(_motivo) =>
                  void salvar(
                    "photo_responder",
                    { _session, _confirmar: false, _motivo },
                    "Pedido recusado.",
                    "recusada",
                  )
                }
              />
            )}
            {confirmada && iniciada && (
              <Button
                disabled={ocupado}
                onClick={() =>
                  void salvar("photo_marcar_feita", { _session }, "Sessão marcada como feita.")
                }
              >
                Marcar como feita
              </Button>
            )}
            <Decisao
              sessao={s}
              tipo="Desmarcar"
              propria={s.corretor_id === uid}
              ocupado={ocupado}
              salvar={(_motivo) =>
                void salvar(
                  "photo_desmarcar",
                  { _session, _motivo },
                  "Sessão desmarcada.",
                  "desmarcada",
                )
              }
            />
          </div>
        )}
      </li>
    );
  }
  return (
    <div
      ref={raiz}
      data-testid="agenda-automatica"
      className="min-w-0 space-y-4 [&_button]:min-h-11 [&_button]:min-w-11"
    >
      <PageHeader
        title="Agenda do fotógrafo"
        icon={CalendarDays}
        description={`Fotógrafo: ${perfil.fotografo_nome ?? "não definido"} · Horário de São Paulo`}
        actions={
          ehSoFotografo(roles) ? undefined : (
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/agendar-fotos">Agendar fotos</Link>
            </Button>
          )
        }
      />
      {!grade.aberta && (
        <p role="status">
          {grade.fotografo_valido
            ? "Novos pedidos estão pausados."
            : "Fale com a administração para definir o fotógrafo."}
        </p>
      )}
      {ocupado && <p role="status">Salvando…</p>}
      <Tabs value={aba} onValueChange={(v) => onAba(abaFotografo(v) ?? "sessoes")}>
        <TabsList className="flex h-auto w-fit max-w-full flex-wrap justify-start gap-1 [&_button]:px-2">
          <TabsTrigger value="sessoes">Sessões</TabsTrigger>
          <TabsTrigger value="faixas">Dias e horários</TabsTrigger>
          <TabsTrigger value="historico">Histórico</TabsTrigger>
        </TabsList>
        <TabsContent value="sessoes" className="grid items-start gap-4 xl:grid-cols-2">
          {(
            [
              ["Pendentes", pendentes],
              ["Reservadas", reservas],
            ] as const
          ).map(([titulo, itens]) => (
            <section className="min-w-0 rounded-xl border bg-card p-4" key={titulo}>
              <h2 className="text-lg font-semibold">
                {titulo} ({itens.length})
              </h2>
              {itens.length ? (
                <ul className="divide-y">{itens.map(cartao)}</ul>
              ) : (
                <p>Nenhuma sessão.</p>
              )}
            </section>
          ))}
        </TabsContent>
        <TabsContent value="historico" className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Histórico · últimos 90 dias e agenda consultada</h2>
          {historico.length ? (
            <ul className="divide-y">{historico.map(cartao)}</ul>
          ) : (
            <p>Nenhuma sessão no histórico.</p>
          )}
        </TabsContent>
        <TabsContent value="faixas">
          <GradeFotos grade={grade} dia={dia} onDia={onDia}>
            {fora.length > 0 && (
              <section className="space-y-2 border-t pt-3">
                <h3 className="font-semibold">Fora da grade</h3>
                {fora.map((s) => (
                  <div className="flex flex-wrap items-center gap-2" key={s.id}>
                    {chaveDia(s.inicio) < dia && "Continuação · "}
                    <strong>{intervaloFoto(s)}</strong>
                    <EstadoFoto estado={s.status === "aguardando" ? "pendente" : "reservado"} />
                  </div>
                ))}
              </section>
            )}
            <BloqueiosFotos dados={dados} ocupado={ocupado} salvar={bloquear} />
          </GradeFotos>
        </TabsContent>
      </Tabs>
    </div>
  );
}
function Decisao({
  sessao,
  tipo,
  propria,
  ocupado,
  salvar,
}: {
  sessao: SessaoFoto;
  tipo: "Recusar" | "Desmarcar";
  propria?: boolean;
  ocupado: boolean;
  salvar: (m: string | null) => void;
}) {
  const [motivo, setMotivo] = useState("");
  return (
    <Dialog onOpenChange={() => setMotivo("")}>
      <DialogTrigger asChild>
        <Button disabled={ocupado} variant={tipo === "Recusar" ? "outline" : "ghost"}>
          {tipo}
        </Button>
      </DialogTrigger>
      <DialogContent className="[&_button]:min-h-11 [&_button]:min-w-11 [overflow-wrap:anywhere]">
        <DialogTitle className="pr-8">
          {tipo} · {intervaloFoto(sessao)}
        </DialogTitle>
        <DialogDescription>
          {sessao.imovel} · Se houver voucher, ele volta para o corretor. A agenda será recalculada.{" "}
          {propria && "Sua terceira desmarcação em 30 dias impede pedidos por sete dias."}
        </DialogDescription>
        <label>
          Motivo (opcional, visível para o corretor)
          <Textarea
            maxLength={300}
            className="text-base!"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value.slice(0, 300))}
          />
        </label>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Voltar</Button>
          </DialogClose>
          <Button
            disabled={ocupado}
            variant="destructive"
            onClick={() => salvar(motivo.trim() || null)}
          >
            {tipo}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
