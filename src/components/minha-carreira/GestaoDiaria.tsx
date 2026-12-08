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
import { InfoDot } from "@/components/dashboard/shared";
import { EXPLICA_GESTAO_DIARIA } from "@/lib/explicacoes-quadros";

// Gestão Diária (t_3fb22707, spec t_b020837b): +1 com um toque, sempre no dia de HOJE (São Paulo), pelo mesmo
// caminho do Diário (INSERT em carreira_diario; o banco preenche user_id e organization_id). Desfazer apaga só o
// último registro do PRÓPRIO usuário feito hoje. Mês anterior é só leitura (soma as próprias linhas, paginando).
const db = supabase as unknown as SupabaseClient;

type Ultimo = { id: string; dia: string; tipo: string; quantidade: number; created_at: string };

/** Dia de HOJE em São Paulo, lido do relógio no momento da chamada (nunca o da montagem). */
const hojeSP = () => periodoAtual().hoje;

/** Último registro próprio do dia (o mesmo filtro do Diário: user_id + dia, mais recente). */
async function lerUltimo(userId: string, dia: string): Promise<Ultimo | null> {
  const { data, error } = await db
    .from("carreira_diario")
    .select("id,tipo,quantidade,created_at")
    .eq("user_id", userId)
    .eq("dia", dia)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  const r = ((data ?? []) as Record<string, unknown>[])[0];
  return r
    ? {
        id: String(r.id),
        dia,
        tipo: String(r.tipo),
        quantidade: Number(r.quantidade) || 0,
        created_at: String(r.created_at ?? ""),
      }
    : null;
}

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
  // "hoje" acompanha o relógio de São Paulo: confere a cada 30 s e ao voltar para a aba. Na virada do dia,
  // as contagens recarregam; na virada do mês, o seletor ganha o mês novo e quem estava no mês atual vai junto.
  const [hoje, setHoje] = useState(hojeSP);
  const meses = useMemo(() => mesesDisponiveis(hoje), [hoje]);
  const atual = mesPadrao(hoje);
  const [mesEscolhido, setMes] = useState(atual);
  // Seleção sempre dentro da janela: se o calendário virou e o mês escolhido saiu dos 12 meses, vale o atual
  // já neste render (seletor, título, consulta e total coerentes, sem um quadro com o mês expirado).
  const mes = meses.some((m) => m.valor === mesEscolhido) ? mesEscolhido : atual;
  const atualAnterior = useRef(atual);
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

  useEffect(() => {
    const conferir = () => setHoje(hojeSP());
    const id = window.setInterval(conferir, 30_000);
    window.addEventListener("focus", conferir);
    document.addEventListener("visibilitychange", conferir);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", conferir);
      document.removeEventListener("visibilitychange", conferir);
    };
  }, []);

  useEffect(() => {
    const antes = atualAnterior.current;
    if (antes === atual) return;
    atualAnterior.current = atual;
    // Quem estava no mês atual vai junto; quem estava num mês que saiu da janela volta ao atual; um mês
    // anterior ainda válido fica como estava.
    setMes((m) => (m === antes || !mesesDisponiveis(hoje).some((x) => x.valor === m) ? atual : m));
  }, [atual, hoje]);

  const carregar = useCallback(async () => {
    try {
      const [c, u] = await Promise.all([db.rpc("meu_diario_contagens"), lerUltimo(userId, hoje)]);
      if (c.error) throw c.error;
      setErro(null);
      setLinhas((c.data as Record<string, unknown>[]) ?? []);
      setUltimo(u);
    } catch (e) {
      setErro(errorMessage(e, "Não foi possível carregar a Gestão Diária."));
    }
  }, [userId, hoje]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Mês anterior: lê as próprias linhas do mês. Mês atual: usa o "mes" de meu_diario_contagens (sem ler a tabela).
  // Falha em qualquer página = total desconhecido ("indisponível"), nunca zero; "Tentar de novo" relê o mês.
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    setTotaisMes(null);
    setErroMes(null);
    if (mes === atual) return;
    let vivo = true;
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
  }, [mes, atual, userId, tentativa]);

  const contagens: Contagens | null = useMemo(
    () => (linhas && novo !== null ? normalizarContagens(linhas, novo) : null),
    [linhas, novo],
  );

  async function registrar(tipo: TipoHistorico) {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    try {
      // O dia é lido AGORA: a aba pode ter ficado aberta desde ontem.
      const dia = hojeSP();
      if (dia !== hoje) setHoje(dia);
      const { error } = await db.from("carreira_diario").insert({ tipo, quantidade: 1, dia });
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
    const mostrado = ultimo;
    if (!mostrado || ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    try {
      // Revalida na hora do toque: o dia de São Paulo e o último registro próprio de HOJE. Se o dia virou ou
      // o último mudou (outro aparelho, Diário completo), não apaga nada e mostra o que vale agora.
      const dia = hojeSP();
      if (dia !== mostrado.dia) {
        setHoje(dia);
        setUltimo(null);
        toast.error("O dia virou. O último toque de ontem não é desfeito por aqui.");
        return;
      }
      let atualUltimo: Ultimo | null;
      try {
        atualUltimo = await lerUltimo(userId, dia);
      } catch (e) {
        toast.error(errorMessage(e, "Não foi possível desfazer."));
        return;
      }
      if (!atualUltimo || atualUltimo.id !== mostrado.id) {
        setUltimo(atualUltimo);
        toast.error("O último registro mudou. Confira o botão e toque de novo.");
        return;
      }
      const nome = nomeAtividade(mostrado.tipo, mostrado.quantidade, novo ?? false);
      if (
        mostrado.quantidade > 1 &&
        !window.confirm(`O último registro de hoje é de ${mostrado.quantidade} ${nome}. Apagar?`)
      )
        return;
      // Revalida o dia DE NOVO, logo antes da exclusão: a consulta e a confirmação podem ter atravessado a
      // meia-noite. Se virou, nenhum DELETE sai (o registro de ontem fica).
      const diaAgora = hojeSP();
      if (diaAgora !== dia) {
        setHoje(diaAgora);
        setUltimo(null);
        toast.error("O dia virou. O último toque de ontem não é desfeito por aqui.");
        return;
      }
      const { error } = await db
        .from("carreira_diario")
        .delete()
        .eq("id", mostrado.id)
        .eq("user_id", userId)
        .eq("dia", dia);
      if (error) {
        toast.error(errorMessage(error, "Não foi possível desfazer."));
        return;
      }
      toast.success(`Desfeito: ${mostrado.quantidade} ${nome}`);
      await carregar();
    } finally {
      ocupado.current = false;
      setEnviando(false);
    }
  }

  /** Total do mês selecionado; null = ainda não se sabe (carregando ou falhou). Nunca vira zero por erro. */
  const doMes = (tipo: string): number | null =>
    mes === atual
      ? contagens
        ? contagem(contagens, tipo as TipoHistorico, "mes")
        : null
      : totaisMes
        ? (totaisMes[tipo] ?? 0)
        : null;
  const rotuloMesSel = meses.find((m) => m.valor === mes)?.rotulo ?? mes;

  return (
    <Card data-testid="gestao-diaria" className="relative">
      <InfoDot text={EXPLICA_GESTAO_DIARIA.geral} label="Como usar a Gestão Diária" />
      <CardHeader className="space-y-1 pr-8">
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
            {/* O "i" de cada botão fica FORA do botão (mesma célula, empilhado no canto): tocar nele nunca lança
                +1. A explicação abre logo abaixo do botão, na largura dele (célula relative), sem sair da tela. */}
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              data-testid="gd-botoes"
            >
              {botoesDiario(!!novo).map((a) => (
                <div key={a.tipo} className="relative grid" data-testid={`gd-celula-${a.tipo}`}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-20 flex-col gap-1 whitespace-normal px-6 py-3 text-base [grid-area:1/1]"
                    disabled={enviando}
                    onClick={() => void registrar(a.tipo)}
                    data-testid={`gd-mais1-${a.tipo}`}
                    title={a.dica}
                  >
                    <span className="text-center font-semibold leading-tight">
                      <Plus className="mr-0.5 inline h-4 w-4 align-[-2px]" aria-hidden />1{" "}
                      {a.rotulo}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      hoje: <b className="tabular-nums">{contagem(contagens, a.tipo, "hoje")}</b>
                    </span>
                  </Button>
                  <div className="m-1.5 self-start justify-self-end [grid-area:1/1]">
                    <InfoDot
                      inline
                      text={EXPLICA_GESTAO_DIARIA.botoes[a.tipo]}
                      label={`O que é ${a.rotulo}`}
                      popClassName="inset-x-0 top-full z-20 mt-1"
                    />
                  </div>
                </div>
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

            <div className="relative flex flex-wrap items-center gap-2">
              <label htmlFor="gd-mes" className="text-sm font-medium">
                Mês
              </label>
              <InfoDot inline text={EXPLICA_GESTAO_DIARIA.mes} label="Sobre o filtro de mês" />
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
              <div className="flex flex-wrap items-center gap-2" data-testid="gd-erro-mes">
                <p className="text-sm text-destructive" role="alert">
                  {erroMes} O total do mês está indisponível.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setTentativa((n) => n + 1)}
                  data-testid="gd-mes-tentar"
                >
                  Tentar de novo
                </Button>
              </div>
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
                        {doMes(c.tipo) ?? (erroMes ? "indisponível" : "…")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Semana: de segunda a domingo.</p>

            <Button asChild variant="link" className="px-0">
              <Link to="/minha-carreira" search={{ aba: "semana" }} data-testid="gd-ver-diario">
                Ver diário completo (histórico, dias anteriores e equipe)
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
