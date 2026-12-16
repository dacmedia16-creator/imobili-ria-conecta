import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { estadoLote, iniciarLote, previaLote } from "@/lib/leads-reativo-db";
import {
  criarSequencia,
  descreverImpedimento,
  DESLIGADO,
  ehEstado,
  ehPrevia,
  ErroLote,
  LIMITE_LOTE,
  mesmoConjunto,
  motivoParaIniciar,
  type EstadoLote,
  type OpcaoLote,
  type PreviaLote,
  type RecusaLote,
} from "@/lib/leads-reativo-lote";

/**
 * Lote da Reativação (F3b, t_fee4419c). A tela só mostra e confirma: quem pode receber, saldo,
 * revisão e trava são do banco. Falha de leitura nunca vira zero; prévia antiga nunca sobrepõe a atual.
 */
export function useReativacaoLote() {
  const [estado, setEstado] = useState<EstadoLote | RecusaLote | null>(null);
  const [erroEstado, setErroEstado] = useState(false);
  const [semAcesso, setSemAcesso] = useState(false);
  const jaTeveAcesso = useRef(false);

  const [aberto, setAberto] = useState(false);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [opcoes, setOpcoes] = useState<OpcaoLote[] | null>(null);
  const [previa, setPrevia] = useState<PreviaLote | null>(null);
  const [idsPrevia, setIdsPrevia] = useState<string[]>([]);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [erroPrevia, setErroPrevia] = useState(false);
  const [consultando, setConsultando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [iniciando, setIniciando] = useState(false);
  const [erroInicio, setErroInicio] = useState<string | null>(null);
  const nomes = useRef<Map<string, string>>(new Map());
  const seq = useRef(criarSequencia());
  const emInicio = useRef(false);
  const seqEstado = useRef(criarSequencia());

  const tratarSemAcesso = useCallback(() => {
    seq.current.invalidar();
    setSemAcesso(true);
    setAberto(false);
    setConfirmando(false);
    setMarcados([]);
    setPrevia(null);
    setOpcoes(null);
    setRecusa(null);
    setConsultando(false);
  }, []);

  /** Lê o estado no servidor (só a consulta; não mexe na seleção). Só a resposta mais recente vale. */
  const carregarEstado = useCallback(async () => {
    const n = seqEstado.current.proximo();
    try {
      const e = await estadoLote();
      if (!seqEstado.current.vale(n)) return null;
      jaTeveAcesso.current = true;
      setSemAcesso(false);
      setEstado(e);
      setErroEstado(false);
      return e;
    } catch (e) {
      if (!seqEstado.current.vale(n)) return null;
      if (e instanceof ErroLote && e.semAcesso) tratarSemAcesso();
      else setErroEstado(true);
      return null;
    }
  }, [tratarSemAcesso]);

  useEffect(() => {
    void carregarEstado();
  }, [carregarEstado]);

  // Lote em andamento: relê o servidor de tempos em tempos (somente leitura).
  const andando =
    estado !== null && ehEstado(estado) && !!estado.lote && estado.estado !== "encerrado";
  useEffect(() => {
    if (!andando) return;
    const t = setInterval(() => void carregarEstado(), 60_000);
    return () => clearInterval(t);
  }, [andando, carregarEstado]);

  const consultar = useCallback(
    async (ids: string[]) => {
      const n = seq.current.proximo();
      setConsultando(true);
      setErroPrevia(false);
      setRecusa(null);
      try {
        const r = await previaLote(ids);
        if (!seq.current.vale(n)) return;
        if (ehPrevia(r)) {
          for (const o of r.opcoes) nomes.current.set(o.id, o.nome);
          setOpcoes(r.opcoes);
          setPrevia(r);
        } else {
          setPrevia(null);
          setRecusa(r.impedimento);
          if (r.impedimento === "lote_fechado") void carregarEstado();
        }
        setIdsPrevia(ids);
      } catch (e) {
        if (!seq.current.vale(n)) return;
        setPrevia(null);
        if (e instanceof ErroLote && e.semAcesso) tratarSemAcesso();
        else setErroPrevia(true);
      } finally {
        if (seq.current.vale(n)) setConsultando(false);
      }
    },
    [carregarEstado, tratarSemAcesso],
  );

  const descartarSelecao = useCallback(() => {
    seq.current.invalidar();
    setMarcados([]);
    setOpcoes(null);
    setPrevia(null);
    setIdsPrevia([]);
    setRecusa(null);
    setErroPrevia(false);
    setConsultando(false);
    setErroInicio(null);
    setConfirmando(false);
  }, []);

  const abrir = () => {
    descartarSelecao();
    setAberto(true);
    void consultar([]);
  };
  const fechar = () => {
    if (emInicio.current) return;
    descartarSelecao();
    setAberto(false);
  };

  // Só cabe o que o banco disse que cabe (saldo da última prévia) e nunca mais de 50: acima disso o
  // banco recusa a chamada. Antes da 1ª prévia vale o teto do lote.
  const limiteMarcar = Math.max(0, Math.min(LIMITE_LOTE, previa ? previa.saldo : LIMITE_LOTE));
  const noLimite = marcados.length >= limiteMarcar;

  const alternar = (id: string) => {
    if (emInicio.current) return;
    if (!marcados.includes(id) && noLimite) return;
    const novos = marcados.includes(id) ? marcados.filter((x) => x !== id) : [...marcados, id];
    setMarcados(novos);
    setErroInicio(null);
    void consultar(novos);
  };
  const conferirNovamente = () => {
    void carregarEstado();
    void consultar(marcados);
  };

  // Marcados que o banco tirou da prévia (reabriram ou deixaram de valer): não voltam em `selecionados`.
  const exclusaoAtiva =
    !consultando && (recusa === "exclusao" || previa?.impedimento === "exclusao");
  const saiu: { id: string; nome: string }[] =
    exclusaoAtiva && previa && mesmoConjunto(marcados, idsPrevia)
      ? marcados
          .filter((id) => !previa.selecionados.some((x) => x.id === id))
          .map((id) => ({ id, nome: nomes.current.get(id) ?? "Cliente" }))
      : [];
  /** Tira de verdade da seleção quem saiu e refaz a prévia com o que sobrou. */
  const tirarSaidos = () => {
    if (emInicio.current) return;
    if (saiu.length === 0) return conferirNovamente();
    const fora = new Set(saiu.map((x) => x.id));
    const novos = marcados.filter((id) => !fora.has(id));
    setMarcados(novos);
    setErroInicio(null);
    void consultar(novos);
  };

  const loteIniciado = estado !== null && ehEstado(estado) && !!estado.lote;
  const impedimentoGeral = estado
    ? ehEstado(estado)
      ? estado.lote
        ? null
        : estado.estado
      : estado.impedimento
    : null;
  const desligado = impedimentoGeral === DESLIGADO;

  const motivoIniciar: string | null = recusa
    ? descreverImpedimento(recusa).motivo
    : erroPrevia
      ? "Não foi possível conferir a seleção. Confira novamente."
      : motivoParaIniciar({
          marcados,
          previa,
          idsDaPrevia: idsPrevia,
          consultando,
          iniciando,
          desligado,
          loteIniciado,
        });

  const pedirConfirmacao = () => {
    if (motivoIniciar || emInicio.current) return;
    setConfirmando(true);
  };

  const confirmarInicio = async () => {
    // Trava síncrona: dois toques seguidos chegam aqui antes de qualquer re-render.
    if (emInicio.current) return;
    const rev = previa?.revisao;
    if (!rev || motivoIniciar) return;
    emInicio.current = true;
    setIniciando(true);
    setErroInicio(null);
    try {
      const r = await iniciarLote(rev);
      if (ehEstado(r) && r.lote) {
        setEstado(r);
        setErroEstado(false);
        descartarSelecao();
        setAberto(false);
        toast.success("Envios iniciados. Eles saem aos poucos; acompanhe em “Lote atual”.");
      } else if (!ehEstado(r)) {
        setConfirmando(false);
        setPrevia(null);
        setRecusa(r.impedimento);
        if (r.impedimento === "lote_fechado") void carregarEstado();
      } else {
        setConfirmando(false);
        setRecusa("revisao");
      }
    } catch (e) {
      setConfirmando(false);
      if (e instanceof ErroLote && e.semAcesso) {
        tratarSemAcesso();
      } else {
        // Resposta perdida: o servidor é quem sabe se o lote começou. Nunca repetir o início às cegas.
        const s = await carregarEstado();
        if (s && ehEstado(s) && s.lote) {
          descartarSelecao();
          setAberto(false);
          toast.success("O lote já tinha começado. Mostrando o estado dele.");
        } else {
          setErroInicio(
            s
              ? "A resposta se perdeu e o lote não começou. Nada foi enviado. Confira a seleção e tente de novo."
              : "Não foi possível confirmar se o lote começou. Confira o lote antes de tentar de novo.",
          );
        }
      }
    } finally {
      emInicio.current = false;
      setIniciando(false);
      setConfirmando(false);
    }
  };

  return {
    estado,
    erroEstado,
    semAcesso,
    jaTeveAcesso: jaTeveAcesso.current,
    aberto,
    marcados,
    opcoes,
    previa,
    idsPrevia,
    recusa,
    erroPrevia,
    consultando,
    confirmando,
    setConfirmando,
    iniciando,
    erroInicio,
    motivoIniciar,
    loteIniciado,
    impedimentoGeral,
    desligado,
    abrir,
    fechar,
    alternar,
    limiteMarcar,
    noLimite,
    saiu,
    tirarSaidos,
    conferirNovamente,
    carregarEstado,
    pedirConfirmacao,
    confirmarInicio,
  };
}

export type ControleLote = ReturnType<typeof useReativacaoLote>;
