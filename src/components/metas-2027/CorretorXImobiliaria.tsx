import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { History, Pencil, RefreshCw, Scale, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import type { PlanosRpc } from "@/lib/metas-2027/painel-gestor";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState, ListSkeleton, Pill, type Tom } from "@/components/visual/base";
import {
  COLUNAS,
  NOME_ABA,
  diferenca,
  formatar,
  montarQuadro,
  normalizarAjustesRpc,
  textoUltimoAjuste,
  validarPlanosRpc,
  type AjusteRpc,
  type Coluna,
  type GrupoQuadro,
  type LinhaCorretor,
  type Quadro,
  type StatusLinha,
  type Totais,
} from "./CorretorXImobiliariaCalc";
import {
  ajustarMeta,
  lerHistorico,
  lerNumeroBr,
  paraCampo,
  textoItemHistorico,
  type ErroGravar,
  type ItemHistorico,
} from "./CorretorXImobiliariaAjuste";

// Metas 2027 — Corretor × Imobiliária. F2 (cartão t_7818adca): leitura. F3 (cartão t_eb423a31): edição + histórico.
// Lê o original (metas_equipe_planos) e o valor da imobiliária (metas_quadro_ajustes_ler, F1) e junta aqui.
// O banco decide o escopo: diretoria vê (e ajusta) todas as equipes; gestor/TL só a dele; os demais recebem 42501.
// Gravar = metas_quadro_ajustar (F1). VGV/VGC são recalculados pelo SERVIDOR (decisão de Denis 09/12); a tela não
// refaz conta nenhuma e não compara VGV com transações × ticket (sem aviso; SPEC, seção final).
const db = supabase as unknown as SupabaseClient;

const STATUS: Record<
  Exclude<StatusLinha, "preencheu">,
  { texto: string; tom: Tom; faixa: string; linha: string }
> = {
  nao_preencheu: {
    texto: "Não preencheu",
    tom: "red",
    faixa: "border-red-400 bg-red-50/60 dark:bg-red-950/20",
    linha: "bg-red-50/60 dark:bg-red-950/20",
  },
  em_preenchimento: {
    texto: "Em preenchimento · sem meta oficial",
    tom: "amber",
    faixa: "border-amber-400 bg-amber-50/60 dark:bg-amber-950/20",
    linha: "bg-amber-50/60 dark:bg-amber-950/20",
  },
  a_conferir: {
    texto: "Meta a conferir · fora da soma original",
    tom: "red",
    faixa: "border-red-300",
    linha: "",
  },
};

type Dados = { planos: PlanosRpc; ajustes: Map<string, AjusteRpc> };
type Estado =
  { fase: "carregando" } | { fase: "erro"; texto: string } | { fase: "ok"; dados: Dados };

/** Edição (F3): oferecida em toda linha que o banco devolveu a quem vê; o banco confere o escopo a cada gravação. */
type Edicao = { salvar: (uid: string, k: Coluna, valor: number | null) => Promise<void> };
const EdicaoCtx = createContext<Edicao | null>(null);

export function CorretorXImobiliaria() {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const estadoRef = useRef(estado);
  estadoRef.current = estado;
  const [avisoReler, setAvisoReler] = useState(false);
  const seq = useRef(0);
  // Só a releitura de ajustes mais recente vale (uma gravação nova descarta a que estava em voo).
  const seqAj = useRef(0);

  const reler = useCallback(async () => {
    const minha = ++seqAj.current;
    try {
      const { data, error } = await db.rpc("metas_quadro_ajustes_ler", { _ano: ANO_PLANO });
      if (error) throw error;
      const ajustes = normalizarAjustesRpc(data);
      if (minha !== seqAj.current) return;
      setAvisoReler(false);
      setEstado((s) => (s.fase === "ok" ? { fase: "ok", dados: { ...s.dados, ajustes } } : s));
    } catch {
      // R11: a releitura falhou. A tela fica com o que o banco devolveu ao gravar; avisa e oferece de novo.
      if (minha === seqAj.current) setAvisoReler(true);
    }
  }, []);

  const salvar = useCallback(
    async (uid: string, k: Coluna, valor: number | null) => {
      seqAj.current++; // invalida releitura anterior a esta gravação
      const atual = estadoRef.current;
      const conhecido = atual.fase === "ok" ? atual.dados.ajustes.get(uid) : undefined;
      // lança ErroGravar: o campo mantém o valor digitado. A autoria só vira "Você" se ESTA chamada gravou.
      const linha = await ajustarMeta(db, uid, k, valor, conhecido);
      if (linha) {
        setEstado((s) => {
          if (s.fase !== "ok") return s;
          const ajustes = new Map(s.dados.ajustes);
          ajustes.set(uid, linha as AjusteRpc);
          return { fase: "ok", dados: { ...s.dados, ajustes } };
        });
      }
      // Relê do banco: nome de quem ajustou e o VGV/VGC recalculado pelo servidor.
      await reler();
    },
    [reler],
  );
  const edicao = useMemo<Edicao>(() => ({ salvar }), [salvar]);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    seqAj.current++;
    setAvisoReler(false);
    setEstado({ fase: "carregando" });
    try {
      const [pl, aj] = await Promise.all([
        db.rpc("metas_equipe_planos", { _ano: ANO_PLANO }),
        db.rpc("metas_quadro_ajustes_ler", { _ano: ANO_PLANO }),
      ]);
      const e = pl.error ?? aj.error;
      if (e) throw e;
      // Contratos conferidos aqui (o normalizador legado do painel antigo aceita null/{} como lista vazia).
      const dados: Dados = {
        planos: validarPlanosRpc(pl.data),
        ajustes: normalizarAjustesRpc(aj.data),
      };
      montarQuadro(dados.planos, dados.ajustes); // monta uma vez antes de mostrar
      if (minha === seq.current) setEstado({ fase: "ok", dados });
    } catch (e) {
      if (minha !== seq.current) return;
      // R11: falha ao ler NUNCA vira zero; mostra o erro e "Tentar de novo".
      const code = (e as { code?: string } | null)?.code;
      setEstado({
        fase: "erro",
        texto:
          code === "42501"
            ? "Esta aba é para a diretoria, o gestor e o Team Leader."
            : "Não consegui carregar as metas agora. Nenhum número foi mostrado para não confundir.",
      });
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <Card data-testid="cxi">
      <CardHeader className="px-3 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Scale className="h-5 w-5 shrink-0" aria-hidden />
          <span data-testid="cxi-titulo">{NOME_ABA}</span>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          <b>Original</b> = o que o corretor gravou no Meu Plano. <b>Imobiliária</b> = o que a
          imobiliária acredita que ele vai bater; vazio = igual ao original.
        </p>
        {estado.fase === "ok" ? (
          <p className="text-xs text-muted-foreground" data-testid="cxi-ajuda-editar">
            Toque no valor da imobiliária para ajustar. Ao mudar transações ou ticket, o sistema
            recalcula VGV e VGC pela regra do Meu Plano.
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4 px-3 sm:px-6">
        {estado.fase === "carregando" ? (
          <ListSkeleton rows={4} label="Carregando metas" />
        ) : estado.fase === "erro" ? (
          <div
            role="alert"
            data-testid="cxi-erro"
            className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <p className="text-destructive">{estado.texto}</p>
            <Button className="min-h-11" variant="outline" onClick={() => void carregar()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Tentar de novo
            </Button>
          </div>
        ) : (
          <EdicaoCtx.Provider value={edicao}>
            {avisoReler ? (
              <div
                role="alert"
                data-testid="cxi-aviso-reler"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20"
              >
                <span>Salvo, mas não consegui atualizar a lista agora.</span>
                <Button className="min-h-11" variant="outline" onClick={() => void reler()}>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Tentar de novo
                </Button>
              </div>
            ) : null}
            <ConteudoDados dados={estado.dados} />
          </EdicaoCtx.Provider>
        )}
      </CardContent>
    </Card>
  );
}

function ConteudoDados({ dados }: { dados: Dados }) {
  const quadro = useMemo(() => montarQuadro(dados.planos, dados.ajustes), [dados]);
  return <Conteudo quadro={quadro} />;
}

const TODAS = "__todas__";

function Conteudo({ quadro }: { quadro: Quadro }) {
  const [sel, setSel] = useState(TODAS);
  if (quadro.grupos.length === 0) {
    return (
      <div data-testid="cxi-sem-equipe">
        <EmptyState icon={Users}>
          {quadro.todas
            ? "Ninguém com meta para mostrar ainda."
            : "Você ainda não lidera nenhuma equipe. Aqui aparecem só as equipes que você lidera."}
        </EmptyState>
      </div>
    );
  }
  const grupos = sel === TODAS ? quadro.grupos : quadro.grupos.filter((g) => (g.id ?? "") === sel);
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground" data-testid="cxi-escopo">
        🔒{" "}
        {quadro.todas
          ? "Você vê todas as equipes da imobiliária."
          : "Você vê só a(s) equipe(s) que lidera."}{" "}
        <span data-testid="cxi-preencheram">
          {quadro.preencheram} de {quadro.pessoas} preencheram a meta no Meu Plano.
        </span>
      </p>
      {quadro.grupos.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Equipe">
          {[
            { id: TODAS, nome: "Todas" },
            ...quadro.grupos.map((g) => ({ id: g.id ?? "", nome: g.nome })),
          ].map((o) => (
            <Button
              key={o.id || "sem"}
              role="tab"
              aria-selected={sel === o.id}
              size="sm"
              className="min-h-11"
              variant={sel === o.id ? "default" : "outline"}
              onClick={() => setSel(o.id)}
            >
              {o.nome}
            </Button>
          ))}
        </div>
      ) : null}
      {grupos.map((g) => (
        <Grupo key={g.id ?? "sem-equipe"} g={g} />
      ))}
      {quadro.empresa && sel === TODAS ? (
        <>
          <div className="lg:hidden">
            <BlocoTotal titulo="Total da empresa" t={quadro.empresa} testid="cxi-total-empresa" />
          </div>
          <TabelaGrupo
            titulo="Total da empresa"
            linhas={[]}
            total={quadro.empresa}
            testid="cxi-tabela-empresa"
          />
        </>
      ) : null}
      <p className="text-xs text-muted-foreground" data-testid="cxi-ajuda-ticket">
        Ticket médio do total = VGV total ÷ transações totais. Não é a média dos tickets.
      </p>
    </div>
  );
}

function Grupo({ g }: { g: GrupoQuadro }) {
  return (
    <section
      className="space-y-3"
      data-testid={`cxi-grupo-${g.id ?? "sem-equipe"}`}
      aria-label={g.nome}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{g.nome}</h3>
        <span className="text-xs text-muted-foreground">
          {g.liderNome ? `Líder: ${g.liderNome} · ` : ""}
          {g.preencheram} de {g.linhas.length} preencheram
        </span>
      </header>
      {g.linhas.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          Ninguém nesta equipe ainda.
        </p>
      ) : (
        // Celular (e tablet): um cartão por corretor. Computador: tabela por equipe (SPEC §4), logo abaixo.
        <div className="grid gap-3 md:grid-cols-2 lg:hidden" data-layout="cartoes">
          {g.linhas.map((l) => (
            <CartaoCorretor key={l.userId} l={l} />
          ))}
        </div>
      )}
      <div className={g.linhas.length ? "lg:hidden" : undefined}>
        <BlocoTotal
          titulo={`Total ${g.nome}`}
          t={g.total}
          testid={`cxi-total-${g.id ?? "sem-equipe"}`}
        />
      </div>
      {g.linhas.length ? (
        <TabelaGrupo
          titulo={g.nome}
          linhas={g.linhas}
          total={g.total}
          testid={`cxi-tabela-${g.id ?? "sem-equipe"}`}
        />
      ) : null}
    </section>
  );
}

function CartaoCorretor({ l }: { l: LinhaCorretor }) {
  const st = l.status === "preencheu" ? null : STATUS[l.status];
  return (
    <article
      className={`min-w-0 rounded-xl border bg-card p-3 ${st?.faixa ?? ""}`}
      data-testid={`cxi-corretor-${l.userId}`}
      data-status={l.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="min-w-0 break-words text-base font-semibold">{l.nome}</h4>
        {st ? (
          <Pill tom={st.tom}>
            <span data-testid="cxi-status">{st.texto}</span>
          </Pill>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-muted-foreground" data-testid="cxi-ultimo-ajuste">
          {textoUltimoAjuste(l.ultimoAjuste)}
        </p>
        <BotaoHistorico uid={l.userId} nome={l.nome} />
      </div>
      <dl className="mt-2 divide-y">
        {COLUNAS.map(({ k, rotulo }) => {
          const dif = diferenca(k, l.original[k], l.imobiliaria[k]);
          return (
            <div
              key={k}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 py-1.5"
              data-testid={`cxi-${k}`}
            >
              <dt className="text-sm text-muted-foreground">{rotulo}</dt>
              <dd className="text-right text-sm">
                <span className="text-muted-foreground" data-testid="orig">
                  orig. {formatar(k, l.original[k])}
                </span>
              </dd>
              <dd className="col-span-2 flex flex-wrap items-baseline justify-end gap-x-2 text-right">
                <CampoImob l={l} k={k} rotulo={rotulo}>
                  <span
                    data-testid="imob"
                    data-ajustado={l.ajustado[k] ? "sim" : "nao"}
                    className={
                      l.ajustado[k]
                        ? "text-base font-bold text-blue-700 dark:text-blue-300"
                        : "text-base text-muted-foreground"
                    }
                  >
                    {l.ajustado[k] ? "● " : ""}Imobiliária {formatar(k, l.imobiliaria[k])}
                  </span>
                </CampoImob>
                {l.ajustado[k] ? null : l.imobiliaria[k] != null ? (
                  <span className="text-xs text-muted-foreground" data-testid="sem-ajuste">
                    (sem ajuste)
                  </span>
                ) : null}
                {dif ? (
                  <span className="text-xs font-medium" data-testid="dif">
                    {dif}
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}

function BlocoTotal({ titulo, t, testid }: { titulo: string; t: Totais; testid: string }) {
  return (
    <div className="rounded-xl border bg-muted/40 p-3" data-testid={testid}>
      <h4 className="text-sm font-semibold">{titulo}</h4>
      <dl className="mt-1 divide-y">
        {COLUNAS.map(({ k, rotulo }) => (
          <div
            key={k}
            className="flex flex-wrap items-baseline justify-between gap-x-2 py-1.5"
            data-testid={`total-${k}`}
          >
            <dt className="text-sm text-muted-foreground">{rotulo}</dt>
            <dd className="text-right text-sm">
              <span className="text-muted-foreground" data-testid="orig">
                orig. {formatar(k, t.original[k])}
              </span>{" "}
              → <b data-testid="imob">{formatar(k, t.imobiliaria[k])}</b>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Uma célula "original → imobiliária" da tabela do computador (mesmos números e textos do cartão). */
function Celula({ l, k, rotulo }: { l: LinhaCorretor; k: Coluna; rotulo: string }) {
  const orig = l.original[k];
  const imob = l.imobiliaria[k];
  const ajustado = l.ajustado[k];
  const dif = diferenca(k, orig, imob);
  return (
    <td className="px-2 py-2 text-right align-top" data-testid={`t-${k}`}>
      <div className="text-xs text-muted-foreground" data-testid="t-orig">
        orig. {formatar(k, orig)}
      </div>
      <CampoImob l={l} k={k} rotulo={rotulo}>
        <span
          data-testid="t-imob"
          data-ajustado={ajustado ? "sim" : "nao"}
          className={
            ajustado ? "font-bold text-blue-700 dark:text-blue-300" : "text-muted-foreground"
          }
        >
          {ajustado ? "● " : ""}
          {formatar(k, imob)}
        </span>
      </CampoImob>
      {/* R4: célula que herda o original diz "sem ajuste" (igual ao cartão do celular). */}
      {ajustado ? null : imob != null ? (
        <div className="text-xs text-muted-foreground" data-testid="t-sem-ajuste">
          (sem ajuste)
        </div>
      ) : null}
      {dif ? (
        <div className="text-xs font-medium" data-testid="t-dif">
          {dif}
        </div>
      ) : null}
    </td>
  );
}

/** Computador (≥ 1024 px): tabela por equipe para comparar os corretores na reunião (SPEC §4 e maquete §1). */
function TabelaGrupo({
  titulo,
  linhas,
  total,
  testid,
}: {
  titulo: string;
  linhas: LinhaCorretor[];
  total: Totais;
  testid: string;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border lg:block" data-layout="tabela">
      <table className="w-full text-sm" data-testid={testid}>
        <caption className="sr-only">{titulo}</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th
              scope="col"
              className="px-2 py-2 text-left font-medium"
              data-rotulo={linhas.length ? "Corretor" : ""}
            >
              {linhas.length ? "Corretor" : ""}
            </th>
            {COLUNAS.map(({ k, rotulo }) => (
              <th
                key={k}
                scope="col"
                className="px-2 py-2 text-right font-medium"
                data-rotulo={rotulo}
              >
                {rotulo}
                <br />
                <span className="font-normal">orig. → imobiliária</span>
              </th>
            ))}
            {linhas.length ? (
              <th
                scope="col"
                className="px-2 py-2 text-left font-medium"
                data-rotulo="Último ajuste"
              >
                Último ajuste
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {linhas.map((l) => {
            const st = l.status === "preencheu" ? null : STATUS[l.status];
            return (
              <tr
                key={l.userId}
                data-testid={`cxi-tlinha-${l.userId}`}
                data-status={l.status}
                className={st ? st.linha : undefined}
              >
                <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
                  {l.nome}
                  {st ? (
                    <div className="mt-1">
                      <Pill tom={st.tom}>
                        <span data-testid="t-status">{st.texto}</span>
                      </Pill>
                    </div>
                  ) : null}
                </th>
                {COLUNAS.map(({ k, rotulo }) => (
                  <Celula key={k} l={l} k={k} rotulo={rotulo} />
                ))}
                <td className="px-2 py-2 align-top text-xs text-muted-foreground">
                  <div data-testid="t-ultimo-ajuste">{textoUltimoAjuste(l.ultimoAjuste)}</div>
                  <div className="mt-1">
                    <BotaoHistorico uid={l.userId} nome={l.nome} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 bg-muted/40 font-semibold">
          <tr data-testid="t-total">
            <th scope="row" className="px-2 py-2 text-left align-top">
              {linhas.length ? `Total ${titulo}` : titulo}
            </th>
            {COLUNAS.map(({ k }) => (
              <td key={k} className="px-2 py-2 text-right align-top" data-testid={`t-${k}`}>
                <div className="text-xs font-normal text-muted-foreground" data-testid="t-orig">
                  orig. {formatar(k, total.original[k])}
                </div>
                <div data-testid="t-imob">{formatar(k, total.imobiliaria[k])}</div>
              </td>
            ))}
            {linhas.length ? <td /> : null}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// --- F3: edição (cartão t_eb423a31) -----------------------------------------------------------------------------

/**
 * Valor da imobiliária tocável: tocar → digitar (teclado numérico) → OK. Vazio ou "Voltar ao original" = apagar o
 * ajuste (_valor null, R4). Erro ao salvar mantém o que foi digitado e avisa (R11). Fora do Provider = só leitura.
 */
function CampoImob({
  l,
  k,
  rotulo,
  children,
}: {
  l: LinhaCorretor;
  k: Coluna;
  rotulo: string;
  children: ReactNode;
}) {
  const edicao = useContext(EdicaoCtx);
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (aberto) campo.current?.focus();
  }, [aberto]);

  if (!edicao) return <>{children}</>;
  const atual = l.ajustado[k] ? l.imobiliaria[k] : null;

  const abrir = () => {
    setTexto(paraCampo(atual));
    setErro(null);
    setAberto(true);
  };
  const gravar = async (valor: number | null) => {
    if (valor === atual) {
      setAberto(false); // nada mudou: não chama o banco
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await edicao.salvar(l.userId, k, valor);
      setAberto(false);
    } catch (e) {
      setErro((e as Partial<ErroGravar>)?.texto ?? "Não consegui salvar agora.");
    } finally {
      setSalvando(false);
    }
  };
  const ok = (ev: FormEvent) => {
    ev.preventDefault();
    const r = lerNumeroBr(k, texto);
    if (!r.ok) {
      setErro(r.motivo);
      return;
    }
    void gravar(r.valor);
  };

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={abrir}
        data-testid={`editar-${k}`}
        aria-label={`Ajustar ${rotulo} de ${l.nome}`}
        className="inline-flex min-h-11 items-center justify-end gap-1.5 rounded-md px-1 text-right hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
        <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    );
  }
  const idCampo = `cxi-${l.userId}-${k}`;
  return (
    <form
      onSubmit={ok}
      className="w-full min-w-[11rem] space-y-2 text-left"
      data-testid={`form-${k}`}
      aria-busy={salvando ? "true" : undefined}
    >
      <label htmlFor={idCampo} className="block text-xs text-muted-foreground">
        {rotulo} · Imobiliária (vazio = original {formatar(k, l.original[k])})
      </label>
      <Input
        id={idCampo}
        ref={campo}
        data-testid={`campo-${k}`}
        inputMode={k === "captacoes" || k === "transacoes" ? "numeric" : "decimal"}
        autoComplete="off"
        enterKeyHint="done"
        value={texto}
        placeholder={paraCampo(l.original[k]) || "—"}
        onChange={(e) => {
          setTexto(e.target.value);
          setErro(null);
        }}
        disabled={salvando}
        className="h-11 text-base"
        aria-invalid={erro ? "true" : undefined}
        aria-describedby={erro ? `${idCampo}-erro` : undefined}
      />
      {erro ? (
        <p
          id={`${idCampo}-erro`}
          role="alert"
          className="text-xs text-destructive"
          data-testid={`erro-${k}`}
        >
          {erro}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 flex-1" disabled={salvando} data-testid="ok">
          {salvando ? "Salvando…" : "OK"}
        </Button>
        {atual != null ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={salvando}
            onClick={() => void gravar(null)}
            data-testid="voltar-original"
          >
            Voltar ao original
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          disabled={salvando}
          onClick={() => setAberto(false)}
          data-testid="cancelar"
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}

// --- F3: histórico (quem, quando, antes → depois) ---------------------------------------------------------------

type EstadoHist =
  { fase: "carregando" } | { fase: "erro"; texto: string } | { fase: "ok"; itens: ItemHistorico[] };

function BotaoHistorico({ uid, nome }: { uid: string; nome: string }) {
  const [aberto, setAberto] = useState(false);
  const [estado, setEstado] = useState<EstadoHist>({ fase: "carregando" });
  const seqH = useRef(0);
  const carregar = useCallback(async () => {
    const minha = ++seqH.current;
    setEstado({ fase: "carregando" });
    try {
      const itens = await lerHistorico(db, uid);
      if (minha === seqH.current) setEstado({ fase: "ok", itens });
    } catch (e) {
      if (minha !== seqH.current) return;
      const code = (e as { code?: string } | null)?.code;
      setEstado({
        fase: "erro",
        texto:
          code === "42501"
            ? "Você não pode ver o histórico deste corretor."
            : "Não consegui carregar o histórico agora.",
      });
    }
  }, [uid]);
  useEffect(() => {
    if (aberto) void carregar();
  }, [aberto, carregar]);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        onClick={() => setAberto(true)}
        data-testid="historico"
        aria-label={`Histórico de ${nome}`}
      >
        <History className="mr-1.5 h-4 w-4" aria-hidden /> Histórico
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent data-testid="cxi-historico" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Histórico · {nome}</DialogTitle>
            <DialogDescription>
              {NOME_ABA}: quem ajustou, quando e o valor antes → depois.
            </DialogDescription>
          </DialogHeader>
          {estado.fase === "carregando" ? (
            <ListSkeleton rows={3} label="Carregando histórico" />
          ) : estado.fase === "erro" ? (
            <div role="alert" data-testid="cxi-historico-erro" className="space-y-3 text-sm">
              <p className="text-destructive">{estado.texto}</p>
              <Button className="min-h-11" variant="outline" onClick={() => void carregar()}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Tentar de novo
              </Button>
            </div>
          ) : estado.itens.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="cxi-historico-vazio">
              Nenhum ajuste ainda. Vale o original do Meu Plano.
            </p>
          ) : (
            <ol className="divide-y text-sm" data-testid="cxi-historico-lista">
              {estado.itens.map((i, n) => {
                const t = textoItemHistorico(i);
                return (
                  <li key={n} className="py-2" data-testid="cxi-historico-item">
                    <div className="font-medium" data-testid="h-mudanca">
                      {t.mudanca}
                    </div>
                    <div className="text-xs text-muted-foreground" data-testid="h-quem">
                      {t.quem} · {t.quando}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
