// Nota do imóvel — F4 (t_57f2fbb5, SPEC t_cdf9952f §7, §8, §9, §13-F4): selo na lista "Minhas captações".
// - Uma ÚNICA chamada a `nota_imovel_dados` ao abrir a tela (sem parâmetro = todas as captações visíveis);
//   a lista casa por capture_id e ignora o que não é dela (gestor/TL recebem também as da equipe).
// - O cálculo é só o `calcularNota` da F1; aqui não há regra de nota.
// - Falha da RPC (ou função ainda não publicada): a lista segue intacta e aparece uma linha discreta com
//   "Tentar de novo" (44 px). Nada de vermelho.
// Nunca vai ao proprietário: nenhum arquivo owner-feedback-* importa este componente (teste garante).
import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { calcularNota, type NotaImovelDados, type ResultadoNota } from "@/lib/nota-imovel";
import { Button } from "@/components/ui/button";

// RPC da migration 20270421120000 (F3), ainda fora de types.ts.
const db = supabase as unknown as SupabaseClient;

export type EstadoNotas = "carregando" | "ok" | "erro" | "tentando";
export type NotasDaLista = {
  estado: EstadoNotas;
  porCaptacao: ReadonlyMap<string, ResultadoNota>;
  tentarDeNovo: () => void;
};

/** Lê as notas de todas as captações visíveis em UMA chamada e calcula cada uma com o módulo da F1. */
export function useNotasDaLista(userId: string | null): NotasDaLista {
  const [estado, setEstado] = useState<EstadoNotas>("carregando");
  const [porCaptacao, setPorCaptacao] = useState<ReadonlyMap<string, ResultadoNota>>(new Map());
  const [rodada, setRodada] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let vivo = true;
    db.rpc("nota_imovel_dados").then(
      ({ data, error }) => {
        if (!vivo) return;
        if (error || !Array.isArray(data)) {
          setEstado("erro");
          return;
        }
        const mapa = new Map<string, ResultadoNota>();
        for (const linha of data as NotaImovelDados[]) {
          if (linha && typeof linha.capture_id === "string")
            mapa.set(linha.capture_id, calcularNota(linha));
        }
        setPorCaptacao(mapa);
        setEstado("ok");
      },
      () => vivo && setEstado("erro"),
    );
    return () => {
      vivo = false;
    };
  }, [userId, rodada]);

  const tentarDeNovo = useCallback(() => {
    setEstado("tentando");
    setRodada((r) => r + 1);
  }, []);

  return { estado, porCaptacao, tentarDeNovo };
}

// Cores da maquete aprovada; Média usa texto escuro para ter contraste no amarelo.
const COR: Record<NonNullable<ResultadoNota["faixa"]>["id"], { fundo: string; texto: string }> = {
  alta: { fundo: "#118a3e", texto: "#ffffff" },
  boa: { fundo: "#4d8f20", texto: "#ffffff" },
  media: { fundo: "#d9a400", texto: "#1f1f1f" },
  baixa: { fundo: "#c95f12", texto: "#ffffff" },
  baixissima: { fundo: "#c62828", texto: "#ffffff" },
};
const LISTRADO =
  "repeating-linear-gradient(45deg,rgba(255,255,255,.22) 0 6px,transparent 6px 12px)";
/** Mesmo tamanho no selo e na reserva de espaço (a tela não pula quando a nota chega). */
const CAIXA = "flex h-[52px] w-[76px] shrink-0 flex-col items-center justify-center rounded-lg";

/**
 * Linhas de minhas_captacoes que podem receber nota (reserva de espaço enquanto carrega). A F3 só devolve
 * captação aprovada; minhas_captacoes mostra como "vendida" a aprovada com venda ligada, que a F3 ainda devolve.
 * Rascunho, em análise, devolvida e finalizada nunca têm nota. Não muda a regra da nota (quem decide é a F3).
 */
export const podeTerNota = (status: string | null | undefined) =>
  status === "aprovada" || status === "vendida";

/** Espaço do selo enquanto a nota carrega. */
export function NotaSeloReserva({ id }: { id: string }) {
  return (
    <div
      className={`${CAIXA} animate-pulse bg-muted`}
      data-testid={`nota-selo-reserva-${id}`}
      aria-hidden
    />
  );
}

/** O selo aparece (há nota calculada). Mesma condição usada pela dica de "sem anúncio" na lista. */
export const temSelo = (nota: ResultadoNota | undefined): nota is ResultadoNota =>
  !!nota && !nota.semNota && !!nota.faixa && nota.total != null;

/** Orientação visível na linha da captação sem anúncio ligado (t_4e14c8ed, item 1). */
// O toque abre a captação, onde ficam o detalhe da nota e a área "Anúncio nos portais" (ligar o anúncio).
export const DICA_SEM_ANUNCIO = "toque na nota para ver o detalhe";

/**
 * Selo da nota: número grande + faixa ("16 · Boa"); provisória = listrado com "9 a 16".
 * Sem nota (não assinada) não desenha nada. Com anúncio ligado, 1 toque abre o Feedback do imóvel;
 * sem anúncio, 1 toque abre a própria captação, que também mostra a nota e onde ligar o anúncio
 * (t_4e14c8ed, item 5).
 */
export function NotaSelo({
  id,
  nota,
  codigo,
}: {
  id: string;
  nota: ResultadoNota | undefined;
  codigo: string | null;
}) {
  if (!temSelo(nota) || !nota.faixa) return null;
  const cor = COR[nota.faixa.id];
  const estilo: CSSProperties = {
    backgroundColor: cor.fundo,
    color: cor.texto,
    ...(nota.provisoria ? { backgroundImage: LISTRADO } : {}),
  };
  const principal = nota.provisoria ? `${nota.total} a ${nota.max}` : String(nota.total);
  const legenda = nota.provisoria ? "provisória" : nota.faixa.nome;
  const descricao = nota.provisoria
    ? `Nota provisória ${principal}: faltam suas respostas`
    : `Nota ${principal} · ${nota.faixa.nome}`;
  const conteudo = (
    <>
      <span className={`font-bold leading-none ${nota.provisoria ? "text-base" : "text-xl"}`}>
        {principal}
      </span>
      <span className="sr-only"> · </span>
      <span className="mt-0.5 text-[11px] font-medium leading-none">{legenda}</span>
    </>
  );
  const comuns = {
    className: `${CAIXA} px-1 text-center`,
    style: estilo,
    "data-testid": `nota-selo-${id}`,
    "data-faixa": nota.faixa.id,
    "data-provisoria": nota.provisoria ? "true" : "false",
  };
  if (!codigo)
    return (
      <Link
        to="/exclusividades/$id"
        params={{ id }}
        {...comuns}
        data-destino="captacao"
        aria-label={`${descricao}. Sem anúncio ligado: ver o detalhe na captação`}
      >
        {conteudo}
      </Link>
    );
  return (
    <Link
      to="/feedback"
      search={{ codigo }}
      {...comuns}
      aria-label={`${descricao}. Ver o detalhe no Feedback do imóvel`}
    >
      {conteudo}
    </Link>
  );
}

/** Linha discreta quando a nota não veio: a lista continua; só oferece tentar de novo. */
export function NotaErroLinha({ estado, onTentar }: { estado: EstadoNotas; onTentar: () => void }) {
  if (estado !== "erro" && estado !== "tentando") return null;
  const tentando = estado === "tentando";
  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
      data-testid="nota-erro"
      role="status"
    >
      <span>Não consegui calcular a nota agora.</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 min-w-11 px-2 text-xs underline"
        onClick={onTentar}
        disabled={tentando}
        data-testid="nota-tentar"
      >
        {tentando ? "Tentando…" : "Tentar de novo"}
      </Button>
    </div>
  );
}
