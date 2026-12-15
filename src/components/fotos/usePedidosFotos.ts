import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { notifyPhotoSession } from "@/lib/photo-notifications.functions";
import { avisarFoto } from "@/lib/photo-notifications";
import { contextoFoto } from "@/lib/agenda-fotografo";
import { fotosDb } from "@/lib/vouchers-fotos-module";
import {
  agoraSP,
  lerPedidos,
  reconciliar,
  type Acao,
  type AgendaPessoal,
  type Conferencia,
} from "@/lib/pedidos-fotos";
import { isoSaoPaulo, somarDias } from "@/lib/vouchers-fotos";

const desmarcada = z.object({
  papel: z.literal("corretor"),
  bloqueado_ate: z.string().nullable(),
  desmarcacoes_30d: z.number(),
});
export function usePedidosFotos(uid: string, orgEsperada?: string) {
  const notify = useServerFn(notifyPhotoSession);
  const [agenda, setAgenda] = useState<AgendaPessoal>();
  const [aba, setAba] = useState("agendar");
  const [mensagem, informar] = useState("");
  const [fase, setFase] = useState<"lendo" | "gravando" | "erro" | "pronta">("lendo");
  const contexto = useRef<string | undefined>(orgEsperada);
  const dia = useRef<string | null>(null);
  const leitura = useRef<AbortController | null>(null);
  const escrita = useRef<AbortController | null>(null);
  const pendente = useRef<Conferencia | null>(null);
  const [reinicio, reiniciar] = useState(0);
  const carregar = useCallback(
    async (escolha = dia.current) => {
      if (escrita.current) return;
      leitura.current?.abort();
      const ctl = new AbortController();
      leitura.current = ctl;
      dia.current = escolha;
      setFase("lendo");
      try {
        const nova = await lerPedidos(uid, escolha, ctl.signal);
        if (ctl.signal.aborted) return;
        if (contexto.current && contexto.current !== nova.org) throw Error("Contexto alterado");
        contexto.current = nova.org;
        if (pendente.current) {
          informar(reconciliar(pendente.current, nova.resumo));
          pendente.current = null;
          setAba("agenda");
          reiniciar((i) => i + 1);
        }
        dia.current = nova.dia;
        setAgenda(nova);
        setFase("pronta");
      } catch {
        if (!ctl.signal.aborted) setFase("erro");
      } finally {
        if (leitura.current === ctl) leitura.current = null;
      }
    },
    [uid],
  );
  useEffect(() => {
    void carregar();
    return () => {
      leitura.current?.abort();
      escrita.current?.abort();
    };
  }, [carregar]);
  useEffect(() => {
    if (!agenda?.grade.automatica) return;
    const aoVoltar = () => {
      void carregar();
    };
    window.addEventListener("focus", aoVoltar);
    // O relógio é o do servidor. Na virada de minuto, inclusive meia-noite,
    // a prévia pode caducar mesmo sem nenhum clique ou evento de foco.
    const agora = agoraSP(agenda);
    const virada = Date.parse(isoSaoPaulo(somarDias(agenda.grade.hoje, 1), "00:00"));
    const timer =
      fase === "pronta"
        ? window.setTimeout(
            aoVoltar,
            Math.max(100, Math.min(60000 - (agora % 60000), virada - agora) + 50),
          )
        : undefined;
    return () => {
      window.removeEventListener("focus", aoVoltar);
      clearTimeout(timer);
    };
  }, [agenda, fase, carregar]);
  async function agir(acao: Acao) {
    if (!agenda || fase !== "pronta" || leitura.current || escrita.current || pendente.current)
      return;
    const ctl = new AbortController();
    escrita.current = ctl;
    setFase("gravando");
    informar("");
    try {
      if ((await contextoFoto(uid, ctl.signal)) !== agenda.org || ctl.signal.aborted)
        throw Error("Contexto alterado");
      if ("pedido" in acao && Date.parse(acao.pedido._inicio) <= agoraSP(agenda)) {
        informar("Escolha um horário futuro.");
        return;
      }
      const tentativa: Conferencia = {
        acao,
        id: null,
        anteriores: new Set(agenda.resumo.minhas_sessoes.map((s) => s.id)),
      };
      pendente.current = tentativa;
      const { data, error } = await (
        "pedido" in acao
          ? fotosDb.rpc("photo_agendar", acao.pedido)
          : fotosDb.rpc("photo_desmarcar", { _session: acao.desmarcar, _motivo: null })
      ).abortSignal(ctl.signal);
      if (ctl.signal.aborted) return;
      if (error && ["23P01", "23505", "22023", "42501", "55000", "P0002"].includes(error.code)) {
        pendente.current = null;
        informar(
          error.code === "23P01" && "pedido" in acao
            ? acao.personalizado
              ? "Não há duas horas livres a partir desse horário. Tente outro início ou escolha outra data."
              : "Esse horário não está mais livre. Escolha outro."
            : "Não foi possível salvar. Confira sua agenda, o imóvel e o pagamento.",
        );
        return;
      }
      if (!error) {
        tentativa.id =
          "pedido" in acao ? z.uuid().parse(data) : (desmarcada.parse(data), acao.desmarcar);
        void avisarFoto(tentativa.id, "pedido" in acao ? "marcada" : "desmarcada", notify);
      }
    } catch {
      if (!pendente.current)
        informar("Não foi possível conferir seu acesso. Confira a agenda antes de continuar.");
    } finally {
      if (!ctl.signal.aborted) {
        escrita.current = null;
        if (pendente.current)
          informar(
            pendente.current.id
              ? "Alteração salva. Falta atualizar Minha agenda."
              : "Resposta perdida. Verifique Minha agenda antes de tentar novamente.",
          );
        void carregar();
      }
    }
  }
  return { agenda, fase, aba, setAba, mensagem, informar, agir, carregar, reinicio };
}
