import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { CalendarDays, Plus, Undo2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import { periodoAtual } from "@/lib/minha-carreira";
import {
  botoesDiario,
  contagem,
  nomeAtividade,
  normalizarContagens,
  rotuloAtividade,
  type Contagens,
  type TipoHistorico,
} from "@/lib/minha-carreira-diario";
import {
  PAGINA_MES,
  horaSP,
  intervaloMes,
  mesPadrao,
  mesesDisponiveis,
  somarPorTipo,
} from "@/lib/gestao-diaria";
import { meuPlanoEnabled } from "@/lib/meu-plano-2027/modulo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ListSkeleton } from "@/components/visual/base";

// Gestão Diária (t_3fb22707, spec t_b020837b): +1 com um toque, sempre no dia de HOJE (São Paulo), pelo mesmo
// caminho do Diário (INSERT em carreira_diario; o banco preenche user_id e organization_id). Desfazer apaga só o
// último registro do PRÓPRIO usuário feito hoje. Mês anterior é só leitura (soma as próprias linhas, paginando).
const db = supabase as unknown as SupabaseClient;

type Ultimo = { id: string; tipo: string; quantidade: number; created_at: string };

/** Soma as próprias linhas do mês (de 1000 em 1000: um corretor pode passar de 1000 toques no mês). */
async function lerTotaisMes(userId: string, mes: string): Promise<Record<string, number>> {
  const int = intervaloMes(mes);
  if (!int) throw new Error("Mês inválido.");
  const linhas: { tipo: unknown; quantidade: unknown }[] = [];
  for (let de = 0; ; de += PAGINA_MES) {
    const { data, error } = await db
      .from("carreira_diario")
      .select("tipo,quantidade")
      .eq("user_id", userId)
      .gte("dia", int.inicio)
      .lte("dia", int.fim)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(de, de + PAGINA_MES - 1);
    if (error) throw error;
    const pagina = (data ?? []) as { tipo: unknown; quantidade: unknown }[];
    linhas.push(...pagina);
    if (pagina.length < PAGINA_MES) break;
  }
  return somarPorTipo(linhas);
}

export function GestaoDiaria({ userId }: { userId: string }) {
  const hoje = useMemo(() => periodoAtual().hoje, []);
  const meses = useMemo(() => mesesDisponiveis(hoje), [hoje]);
  const atual = mesPadrao(hoje);
  const [mes, setMes] = useState(atual);
  const [novo, setNovo] = useState<boolean | null>(null);
  const [linhas, setLinhas] = useState<Record<string, unknown>[] | null>(null);
  const [ultimo, setUltimo] = useState<Ultimo | null>(null);
  const [totaisMes, setTotaisMes] = useState<Record<string, number> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroMes, setErroMes] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Trava síncrona: dois toques rápidos geram um INSERT por vez (o estado do React só muda no próximo render).
  const ocupado = useRef(false);

  useEffect(() => {
    void meuPlanoEnabled().then(setNovo);
  }, []);

  const carregar = useCallback(async () => {
    const [c, u] = await Promise.all([
      db.rpc("meu_diario_contagens"),
      db
        .from("carreira_diario")
        .select("id,tipo,quantidade,created_at")
        .eq("user_id", userId)
        .eq("dia", hoje)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    const e = c.error ?? u.error;
    if (e) {
      setErro(errorMessage(e, "Não foi possível carregar a Gestão Diária."));
      return;
    }
    setErro(null);
    setLinhas((c.data as Record<string, unknown>[]) ?? []);
    const r = ((u.data ?? []) as Record<string, unknown>[])[0];
    setUltimo(
      r
        ? {
            id: String(r.id),
            tipo: String(r.tipo),
            quantidade: Number(r.quantidade) || 0,
            created_at: String(r.created_at ?? ""),
          }
        : null,
    );
  }, [userId, hoje]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Mês anterior: lê as próprias linhas do mês. Mês atual: usa o \"mes\" de meu_diario_contagens (sem ler a tabela).
  useEffect(() => {
    if (mes === atual) {
      setTotaisMes(null);
      setErroMes(null);
      return;
    }
    let vivo = true;
    setTotaisMes(null);
    lerTotaisMes(userId, mes).then(
      (t) => {
        if (!vivo) return;
        setErroMes(null);
        setTotaisMes(t);
      },
      (e) => {
        if (vivo) setErroMes(errorMessage(e, "Não foi possível carregar o mês."));
      },
    );
    return () => {
      vivo = false;
    };
  }, [mes, atual, userId]);

  const contagens: Contagens | null = useMemo(
    () => (linhas && novo !== null ? normalizarContagens(linhas, novo) : null),
    [linhas, novo],
  );

  async function registrar(tipo: TipoHistorico) {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    try {
      const { error } = await db.from("carreira_diario").insert({ tipo, quantidade: 1, dia: hoje });
      if (error) {
        toast.error(errorMessage(error, "Não foi possível registrar a atividade."));
        return;
      }
      toast.success(`+1 ${nomeAtividade(tipo, 1, novo ?? false)}`);
      await carregar();
    } finally {
      ocupado.current = false;
      setEnviando(false);
    }
  }

  async function desfazer() {
    if (!ultimo || ocupado.current) return;
    const nome = nomeAtividade(ultimo.tipo, ultimo.quantidade, novo ?? false);
    if (
      ultimo.quantidade > 1 &&
      !window.confirm(`O último registro de hoje é de ${ultimo.quantidade} ${nome}. Apagar?`)
    )
      return;
    ocupado.current = true;
    setEnviando(true);
    try {
      const { error } = await db
        .from("carreira_diario")
        .delete()
        .eq("id", ultimo.id)
        .eq("user_id", userId);
      if (error) {
        toast.error(errorMessage(error, "Não foi possível desfazer."));
        return;
      }
      toast.success(`Desfeito: ${ultimo.quantidade} ${nome}`);
      await carregar();
    } finally {
      ocupado.current = false;
      setEnviando(false);
    }
  }

  const doMes = (tipo: string) =>
    mes === atual
      ? contagens
        ? contagem(contagens, tipo as TipoHistorico, "mes")
        : 0
      : (totaisMes?.[tipo] ?? 0);
  const rotuloMesSel = meses.find((m) => m.valor === mes)?.rotulo ?? mes;

  return (
    <Card data-testid="gestao-diaria">
      <CardHeader className="space-y-1">
        <CardTitle className="flex items-center gap-2 text-lg">
          <CalendarDays className="h-5 w-5" aria-hidden /> Gestão Diária
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Toque no +1 a cada atividade feita. Conta sempre para hoje. Só você e a gestão veem.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {erro ? (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        ) : !contagens ? (
          <ListSkeleton />
        ) : (
          <>
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              data-testid="gd-botoes"
            >
              {botoesDiario(!!novo).map((a) => (
                <Button
                  key={a.tipo}
                  type="button"
                  variant="outline"
                  className="h-auto min-h-20 flex-col gap-1 whitespace-normal py-3 text-base"
                  disabled={enviando}
                  onClick={() => void registrar(a.tipo)}
                  data-testid={`gd-mais1-${a.tipo}`}
                  title={a.dica}
                >
                  <span className="text-center font-semibold leading-tight">
                    <Plus className="mr-0.5 inline h-4 w-4 align-[-2px]" aria-hidden />1 {a.rotulo}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    hoje: <b className="tabular-nums">{contagem(contagens, a.tipo, "hoje")}</b>
                  </span>
                </Button>
              ))}
            </div>

            <Button
              type="button"
              variant="ghost"
              className="w-full sm:w-auto"
              disabled={!ultimo || enviando}
              onClick={() => void desfazer()}
              data-testid="gd-desfazer"
            >
              <Undo2 className="mr-1 h-4 w-4" aria-hidden />
              {ultimo
                ? `Desfazer: ${rotuloAtividade(ultimo.tipo, !!novo)}${
                    ultimo.quantidade > 1 ? ` (${ultimo.quantidade})` : ""
                  }, ${horaSP(ultimo.created_at)}`
                : "Desfazer último toque"}
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="gd-mes" className="text-sm font-medium">
                Mês
              </label>
              <select
                id="gd-mes"
                className="h-10 rounded-md border bg-background px-2 text-base sm:text-sm"
                value={mes}
                onChange={(e) => setMes(e.target.value)}
                data-testid="gd-mes"
              >
                {meses.map((m) => (
                  <option key={m.valor} value={m.valor}>
                    {m.rotulo}
                  </option>
                ))}
              </select>
              {mes !== atual ? (
                <span className="text-xs text-muted-foreground" data-testid="gd-so-leitura">
                  Mês anterior: só leitura. O +1 continua lançando hoje.
                </span>
              ) : null}
            </div>

            {erroMes ? (
              <p className="text-sm text-destructive" role="alert">
                {erroMes}
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="gd-contagens">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-1 text-left font-normal">Atividade</th>
                    <th className="py-1 pl-3 text-right font-normal">Hoje</th>
                    <th className="py-1 pl-3 text-right font-normal">Semana</th>
                    <th className="py-1 pl-3 text-right font-normal">{rotuloMesSel}</th>
                  </tr>
                </thead>
                <tbody>
                  {contagens.atividades.map((c) => (
                    <tr key={c.tipo} className="border-t" data-tipo={c.tipo}>
                      <td className="py-1.5">{rotuloAtividade(c.tipo, !!novo)}</td>
                      <td className="py-1.5 text-right font-semibold tabular-nums">{c.hoje}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.semana}</td>
                      <td
                        className="py-1.5 text-right tabular-nums"
                        data-testid={`gd-mes-${c.tipo}`}
                      >
                        {mes !== atual && !totaisMes && !erroMes ? "…" : doMes(c.tipo)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Semana: de segunda a domingo.</p>

            <Button asChild variant="link" className="px-0">
              <Link to="/minha-carreira" search={{ aba: "mais" }} data-testid="gd-ver-diario">
                Ver diário completo (histórico, dias anteriores e equipe)
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
