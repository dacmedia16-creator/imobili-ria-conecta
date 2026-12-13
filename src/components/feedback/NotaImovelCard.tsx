import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  calcularNota,
  OPCOES_T3,
  OPCOES_T5,
  type NotaImovelDados,
  type ResultadoNota,
  type TopicoNota,
} from "@/lib/nota-imovel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Nota do imóvel (SPEC t_cdf9952f §7/§8, fatia F5): detalhe dentro do Feedback do imóvel, só para o corretor e a
 * gestão. Lê os agregados de `nota_imovel_dados` (F3), calcula com o módulo puro (F1) e grava T3/T5 por
 * `nota_imovel_responder` (F2). Nada daqui entra no PDF nem na mensagem ao proprietário.
 */
const db = supabase as unknown as SupabaseClient;

export const NOTA_CABECALHO = "Só para você e a gestão — não vai para o proprietário";
export const NOTA_SEM_RESPOSTA_GESTOR = "O corretor ainda não respondeu";
export const NOTA_ERRO_SALVAR = "Não salvou. Tentar de novo";
export const NOTA_ERRO_LEITURA = "Não consegui calcular a nota agora.";
export const NOTA_ERRO_CONFIRMAR = "Não consegui confirmar se você pode responder.";
/** Origem de T3/T5 sem resposta: quem responde lê "sua"; a gestão só leitura lê "do corretor" (t_4e14c8ed). */
export const NOTA_FALTA_SUA = "Falta a sua resposta (1 toque)";
export const NOTA_FALTA_CORRETOR = "Falta a resposta do corretor";
/** T4: o % aparece com 1 casa; a nota usa o valor exato (20,01% aparece como 20,0% e recebe 2). */
export const NOTA_PCT_ARREDONDADO = "(arredondado; a nota usa o valor exato)";

/** Texto da nota provisória conforme quem lê (dono/admin que responde × gestão só leitura). */
export function textoFaltam(faltam: number, podeResponder: boolean): string {
  if (podeResponder)
    return faltam === 1 ? "falta 1 resposta sua" : `faltam ${faltam} respostas suas`;
  return faltam === 1 ? "falta 1 resposta do corretor" : `faltam ${faltam} respostas do corretor`;
}

type Campo = "t3" | "t5";
type Estado =
  | { fase: "carregando" }
  | { fase: "erro" }
  | {
      fase: "ok";
      dados: NotaImovelDados | null;
      podeResponder: boolean;
      /** A leitura de quem é o captor falhou: nada grava até confirmar (não é falta de permissão). */
      confirmar: boolean;
    };

/** DD/MM no fuso de São Paulo (a resposta gravada às 23h30 de SP continua no mesmo dia). */
function diaMes(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
  }).format(d);
}

function dataBr(dia: string | null): string | null {
  const m = dia ? /^(\d{4})-(\d{2})-(\d{2})/.exec(dia) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

const num = (x: unknown) => {
  const v = typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0;
  return v.toLocaleString("pt-BR");
};
const plural = (x: unknown, um: string, varios: string) =>
  `${num(x)} ${typeof x === "number" && Math.floor(x) === 1 ? um : varios}`;

const COR_FAIXA: Record<string, string> = {
  alta: "bg-emerald-600 text-white",
  boa: "bg-green-600 text-white",
  media: "bg-amber-500 text-black",
  baixa: "bg-orange-600 text-white",
  baixissima: "bg-red-700 text-white",
};
const LISTRADO = {
  backgroundImage:
    "repeating-linear-gradient(135deg, rgba(255,255,255,.35) 0 6px, rgba(255,255,255,0) 6px 12px)",
};

export function NotaImovelCard({ captureId }: { captureId: string }) {
  const { user, hasAny } = useAuth();
  const admin = hasAny(["admin", "super_admin"]);
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [tick, setTick] = useState(0);
  // Escolha do corretor que ainda não foi confirmada pelo banco (fica na tela se a gravação falhar).
  const [escolha, setEscolha] = useState<Partial<Record<Campo, number>>>({});
  const [erroSalvar, setErroSalvar] = useState<Partial<Record<Campo, boolean>>>({});
  const [salvando, setSalvando] = useState<Campo | null>(null);
  const [editando, setEditando] = useState<Partial<Record<Campo, boolean>>>({});
  const [confirmando, setConfirmando] = useState(false);

  // Quem é o captor (RLS de exclusive_captures = exclusive_can_view). Erro ≠ "não é o captor".
  const lerCaptor = useCallback(async (): Promise<{ ehCaptor: boolean; erro: boolean }> => {
    try {
      const cap = await db
        .from("exclusive_captures")
        .select("captor_id")
        .eq("id", captureId)
        .maybeSingle();
      if (cap.error) return { ehCaptor: false, erro: true };
      const captor = (cap.data as { captor_id?: string } | null)?.captor_id ?? null;
      return { ehCaptor: !!user?.id && captor === user.id, erro: false };
    } catch {
      return { ehCaptor: false, erro: true };
    }
  }, [captureId, user?.id]);

  useEffect(() => {
    let vivo = true;
    setEstado({ fase: "carregando" });
    (async () => {
      const [nota, cap] = await Promise.all([
        db.rpc("nota_imovel_dados", { _capture: captureId }),
        admin ? Promise.resolve({ ehCaptor: false, erro: false }) : lerCaptor(),
      ]);
      if (!vivo) return;
      if (nota.error) return setEstado({ fase: "erro" });
      const linhas = (nota.data ?? []) as NotaImovelDados[];
      const dados = linhas.find((l) => l.capture_id === captureId) ?? null;
      setEstado({
        fase: "ok",
        dados,
        podeResponder: admin || cap.ehCaptor,
        confirmar: !admin && cap.erro,
      });
    })().catch(() => vivo && setEstado({ fase: "erro" }));
    return () => {
      vivo = false;
    };
  }, [captureId, tick, admin, lerCaptor]);

  // "Tentar de novo" da confirmação: relê só o captor, sem recarregar nem remontar o card.
  const reconfirmar = useCallback(async () => {
    if (confirmando) return;
    setConfirmando(true);
    const cap = await lerCaptor();
    setConfirmando(false);
    setEstado((s) =>
      s.fase === "ok"
        ? { ...s, podeResponder: admin || cap.ehCaptor, confirmar: !admin && cap.erro }
        : s,
    );
  }, [confirmando, lerCaptor, admin]);

  const dados = estado.fase === "ok" ? estado.dados : null;
  const r = useMemo(() => (dados ? calcularNota(dados) : null), [dados]);

  const responder = useCallback(
    async (campo: Campo, n: number) => {
      if (estado.fase !== "ok" || !estado.dados || !estado.podeResponder || salvando) return;
      const anterior = estado.dados;
      const col = campo === "t3" ? "t3_posicao_preco" : "t5_posicionamento";
      setEscolha((e) => ({ ...e, [campo]: n }));
      setErroSalvar((e) => ({ ...e, [campo]: false }));
      setSalvando(campo);
      // Recalcula na hora; se o banco recusar, volta ao estado anterior.
      setEstado({
        ...estado,
        dados: { ...anterior, [col]: n, [`${campo}_em`]: new Date().toISOString() },
      });
      const { error } = await db.rpc("nota_imovel_responder", {
        _capture: captureId,
        [campo === "t3" ? "_t3" : "_t5"]: n,
      });
      setSalvando(null);
      if (error) {
        setEstado((s) => (s.fase === "ok" ? { ...s, dados: anterior } : s));
        setErroSalvar((e) => ({ ...e, [campo]: true }));
        return;
      }
      setEscolha((e) => ({ ...e, [campo]: undefined }));
      setEditando((e) => ({ ...e, [campo]: false }));
    },
    [estado, salvando, captureId],
  );

  return (
    <Card data-testid="nota-imovel" className="min-w-0">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Nota do imóvel</CardTitle>
        <p className="text-xs font-medium text-blue-800 dark:text-blue-300">{NOTA_CABECALHO}</p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {estado.fase === "carregando" && (
          <div aria-label="Carregando a nota do imóvel" className="space-y-2" role="status">
            <div className="h-14 animate-pulse rounded-md bg-muted" />
            <div className="h-24 animate-pulse rounded-md bg-muted" />
          </div>
        )}
        {estado.fase === "erro" && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>{NOTA_ERRO_LEITURA}</span>
            <Button variant="outline" className="min-h-11" onClick={() => setTick((t) => t + 1)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {estado.fase === "ok" && (!r || r.semNota) && (
          <p className="text-muted-foreground" data-testid="nota-vazia">
            Nota disponível depois da assinatura
          </p>
        )}
        {estado.fase === "ok" && r && !r.semNota && dados && (
          <Detalhe
            r={r}
            d={dados}
            podeResponder={estado.podeResponder}
            confirmar={estado.confirmar}
            confirmando={confirmando}
            onConfirmar={reconfirmar}
            escolha={escolha}
            erroSalvar={erroSalvar}
            salvando={salvando}
            editando={editando}
            onResponder={responder}
            onEditar={(c) => setEditando((e) => ({ ...e, [c]: true }))}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Detalhe({
  r,
  d,
  podeResponder,
  confirmar,
  confirmando,
  onConfirmar,
  escolha,
  erroSalvar,
  salvando,
  editando,
  onResponder,
  onEditar,
}: {
  r: ResultadoNota;
  d: NotaImovelDados;
  podeResponder: boolean;
  confirmar: boolean;
  confirmando: boolean;
  onConfirmar: () => void;
  escolha: Partial<Record<Campo, number>>;
  erroSalvar: Partial<Record<Campo, boolean>>;
  salvando: Campo | null;
  editando: Partial<Record<Campo, boolean>>;
  onResponder: (c: Campo, n: number) => void;
  onEditar: (c: Campo) => void;
}) {
  const faixa = r.faixa!;
  const consultas = d.leads30 > 0 ? d.leads30 : d.contatos_portal30;
  const resposta = (campo: Campo, t: TopicoNota) => {
    const opcoes = campo === "t3" ? OPCOES_T3 : OPCOES_T5;
    const em = diaMes(campo === "t3" ? d.t3_em : d.t5_em);
    const aberto = podeResponder && (t.n === null || editando[campo] || erroSalvar[campo]);
    const marcada = escolha[campo] ?? t.n;
    return (
      <div className="mt-2 space-y-2">
        {t.n !== null && !aberto && (
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{em ? `respondido em ${em}` : "respondido"}</span>
            {podeResponder && (
              <>
                <span aria-hidden>·</span>
                <Button variant="link" className="min-h-11 px-1" onClick={() => onEditar(campo)}>
                  Atualizar
                </Button>
              </>
            )}
          </div>
        )}
        {!podeResponder && !confirmar && t.n === null && (
          <p className="text-xs italic text-muted-foreground">{NOTA_SEM_RESPOSTA_GESTOR}</p>
        )}
        {aberto && (
          <div
            className="grid grid-cols-1 gap-2"
            role="group"
            aria-label={campo === "t3" ? "Posição do preço" : "Posicionamento"}
          >
            {opcoes.map((o) => (
              <Button
                key={o.n}
                type="button"
                variant={marcada === o.n ? "default" : "outline"}
                aria-pressed={marcada === o.n}
                disabled={salvando !== null}
                className="h-auto min-h-11 w-full whitespace-normal text-left"
                onClick={() => onResponder(campo, o.n)}
              >
                {o.texto}
              </Button>
            ))}
          </div>
        )}
        {erroSalvar[campo] && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-red-700 dark:text-red-400"
          >
            <span>Não salvou.</span>{" "}
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => escolha[campo] != null && onResponder(campo, escolha[campo]!)}
            >
              Tentar de novo
            </Button>
          </div>
        )}
      </div>
    );
  };
  const pctArredondado = Math.round(r.t4.pct * 10) / 10 !== r.t4.pct;
  const semResposta = confirmar
    ? "Sem resposta ainda"
    : podeResponder
      ? NOTA_FALTA_SUA
      : NOTA_FALTA_CORRETOR;
  const linhas: {
    k: "t1" | "t2" | "t3" | "t4" | "t5";
    titulo: string;
    max: number;
    frase: string;
    origem: string | null;
    extra?: ReactNode;
  }[] = [
    {
      k: "t1",
      titulo: "1. Consultas e visitas (30 dias)",
      max: 5,
      frase: r.t1.texto,
      origem: `${r.t1.origem}: ${plural(consultas, "consulta", "consultas")} · ${plural(d.visitas30, "visita", "visitas")} · ${plural(d.propostas30, "proposta", "propostas")}`,
      extra: r.t1.limitacao ? (
        <p className="text-xs text-amber-800 dark:text-amber-300">{r.t1.limitacao}</p>
      ) : null,
    },
    {
      k: "t2",
      titulo: "2. Tempo da gestão",
      max: 5,
      frase: `${r.t2.texto} — ${plural(d.dias_gestao, "dia", "dias")}`,
      origem: `${r.t2.origem}${dataBr(d.signed_on) ? ` (${dataBr(d.signed_on)})` : ""}`,
    },
    {
      k: "t3",
      titulo: "3. Posição do preço",
      max: 5,
      frase: r.t3.n === null ? "Onde está o preço do imóvel?" : r.t3.texto,
      origem: r.t3.origem ?? semResposta,
      extra: resposta("t3", r.t3),
    },
    {
      k: "t4",
      titulo: "4. Plano de marketing",
      max: 5,
      frase: `${r.t4.pctTexto}${pctArredondado ? ` ${NOTA_PCT_ARREDONDADO}` : ""} — ${r.t4.texto}`,
      origem: `${r.t4.origem}: ${num(Math.min(d.plano_pontos_feitos_vencidos, d.plano_pontos_vencidos))} de ${num(d.plano_pontos_vencidos)} pontos · ${plural(d.plano_essenciais_atrasadas, "essencial atrasada", "essenciais atrasadas")}`,
    },
    {
      k: "t5",
      titulo: "5. Posicionamento (sua área)",
      max: 4,
      frase: r.t5.n === null ? "Onde fica o imóvel em relação à sua área?" : r.t5.texto,
      origem: r.t5.origem ?? semResposta,
      extra: resposta("t5", r.t5),
    },
  ];
  return (
    <>
      {confirmar && (
        <div
          role="alert"
          data-testid="nota-confirmar-erro"
          className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
        >
          <span>{NOTA_ERRO_CONFIRMAR}</span>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={confirmando}
            onClick={onConfirmar}
          >
            Tentar de novo
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <div
          data-testid="nota-imovel-selo"
          data-faixa={faixa.id}
          data-provisoria={r.provisoria ? "sim" : "nao"}
          className={`flex min-w-24 flex-col items-center rounded-lg px-3 py-2 ${COR_FAIXA[faixa.id]}`}
          style={r.provisoria ? LISTRADO : undefined}
        >
          <span className="text-2xl font-bold tabular-nums leading-none">{r.totalTexto}</span>
          <span className="text-xs font-medium">{faixa.nome}</span>
        </div>
        <div className="min-w-0 flex-1 text-xs text-muted-foreground">
          {r.provisoria
            ? `Nota provisória: ${textoFaltam(r.faltam, podeResponder || confirmar)}.`
            : `Total ${r.total} de 24.`}
          <br />
          21–24 alta · 16–20 boa · 11–15 média · 6–10 baixa · 5 baixíssima
        </div>
      </div>
      <ul className="space-y-3">
        {linhas.map((l) => {
          const n = r[l.k].n;
          return (
            <li key={l.k} data-topico={l.k} className="min-w-0 border-t pt-2">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium">{l.titulo}</span>
                <span className="shrink-0 tabular-nums font-semibold" data-nota>
                  {n === null ? "?" : n} / {l.max}
                </span>
              </div>
              <p className="break-words">{l.frase}</p>
              <p className="break-words text-xs text-muted-foreground" data-origem>
                De onde veio: {l.origem}
              </p>
              {l.extra}
            </li>
          );
        })}
      </ul>
      <div
        className="rounded-md border border-blue-200 bg-blue-50 p-3 text-blue-950 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-100"
        data-testid="nota-passos"
      >
        <div className="mb-1 font-semibold">Próximos passos</div>
        <ul className="list-disc space-y-1 pl-5">
          {r.passos.slice(0, 3).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
