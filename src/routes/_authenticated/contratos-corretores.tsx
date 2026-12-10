import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { editarData } from "@/lib/data-mascara";
import { anyOf, requireRoles } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import {
  EditarPercentual,
  type AlvoPercentual,
} from "@/components/contratos-corretores/EditarPercentual";
import { PERCENTUAIS, temPrazoFinal, type Percentual } from "@/lib/contrato-percentual";

const podeVer = anyOf("staff", "admin", "super_admin");
// Edita percentual/prazo final quem tem a permissão de criar usuário (decisão 3 de Denis; F1: admin/super_admin).
// Staff só lê. O banco confere de novo (contrato_corretor_percentual_salvar → 42501).
const podeEditar = anyOf("admin", "super_admin");
const db = supabase as unknown as SupabaseClient;
type Contrato = {
  user_id: string;
  nome: string;
  equipes: string[];
  data_contrato: string | null;
  prazo_meses: number | null;
  tempo_de_casa_meses: number | null;
  proxima_renovacao: string | null;
  pendente: boolean;
  percentual: Percentual | null;
  prazo_final: string | null;
  sem_percentual: boolean;
  sem_prazo_final: boolean;
};
type Pendencias = { sem_percentual: number; sem_prazo_final: number; sem_data_inicio: number };
type EquipeOpcao = { id: string; nome: string; lider_nome: string | null };
type Resposta = {
  hoje: string;
  imobiliaria: string;
  equipes_opcoes: EquipeOpcao[];
  corretores: Contrato[];
  total_pendentes: number;
  pendencias: Pendencias;
};
const dataOuNulo = (v: unknown) =>
  v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
const contagem = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
/** Cada campo do contrato v2 que a tela usa precisa vir no formato da F1; senão a leitura é erro. */
function linhaValida(c: Contrato): boolean {
  return (
    !!c &&
    typeof c.user_id === "string" &&
    typeof c.nome === "string" &&
    (c.percentual === null || (PERCENTUAIS as readonly number[]).includes(c.percentual)) &&
    dataOuNulo(c.prazo_final) &&
    (c.prazo_final === null || temPrazoFinal(c.percentual)) &&
    typeof c.sem_percentual === "boolean" &&
    typeof c.sem_prazo_final === "boolean" &&
    c.sem_percentual === (c.percentual === null) &&
    c.sem_prazo_final === (temPrazoFinal(c.percentual) && c.prazo_final === null)
  );
}
/** Resposta só vale com todos os campos que a tela e a folha usam; senão é erro (nunca lista vazia). */
function respostaValida(data: unknown): data is Resposta {
  const r = data as Resposta | null;
  return (
    !!r &&
    typeof r.hoje === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.hoje) &&
    typeof r.imobiliaria === "string" &&
    !!r.imobiliaria.trim() &&
    Array.isArray(r.corretores) &&
    r.corretores.every(linhaValida) &&
    !!r.pendencias &&
    contagem(r.pendencias.sem_percentual) &&
    contagem(r.pendencias.sem_prazo_final) &&
    contagem(r.pendencias.sem_data_inicio) &&
    Array.isArray(r.equipes_opcoes) &&
    r.equipes_opcoes.every((e) => !!e && typeof e.id === "string" && typeof e.nome === "string")
  );
}
/** Rótulo da equipe; homônimas ganham o líder (ou um número) para nunca ficarem iguais. */
function rotulosEquipes(opcoes: EquipeOpcao[]): Map<string, string> {
  const porNome = new Map<string, EquipeOpcao[]>();
  for (const e of opcoes) porNome.set(e.nome, [...(porNome.get(e.nome) ?? []), e]);
  const rotulos = new Map<string, string>();
  for (const [nome, lista] of porNome) {
    lista.forEach((e, i) => {
      if (lista.length === 1) rotulos.set(e.id, nome);
      else if (e.lider_nome && lista.filter((x) => x.lider_nome === e.lider_nome).length === 1)
        rotulos.set(e.id, `${nome} — líder ${e.lider_nome}`);
      else rotulos.set(e.id, `${nome} (${i + 1})`);
    });
  }
  return rotulos;
}
const PAPEL_EMISSOR: [string, string][] = [
  ["super_admin", ROLE_LABEL.super_admin],
  ["admin", ROLE_LABEL.admin],
  ["staff", ROLE_LABEL.staff],
];
const pt = (iso: string | null) =>
  iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
    : "—";
function isoDoCampo(value: string): string | null {
  if (!value.trim()) return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const data = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === iso ? iso : null;
}
function maisTresMeses(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const inicio = new Date(Date.UTC(y, m - 1 + 3, 1));
  const ultimo = new Date(
    Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + 1, 0),
  ).getUTCDate();
  inicio.setUTCDate(Math.min(d, ultimo));
  return inicio.toISOString().slice(0, 10);
}
function tempoDeCasa(c: Contrato): string {
  if (!c.data_contrato) return "—";
  if (c.tempo_de_casa_meses === null) return `Começa em ${pt(c.data_contrato).slice(0, 5)}`;
  const anos = Math.floor(c.tempo_de_casa_meses / 12);
  const meses = c.tempo_de_casa_meses % 12;
  return [
    anos ? `${anos} ${anos === 1 ? "ano" : "anos"}` : "",
    meses || !anos ? `${meses} ${meses === 1 ? "mês" : "meses"}` : "",
  ]
    .filter(Boolean)
    .join(" e ");
}
function hojeSp() {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const valor = (x: string) => p.find((v) => v.type === x)?.value ?? "";
  return `${valor("year")}-${valor("month")}-${valor("day")}`;
}

export const Route = createFileRoute("/_authenticated/contratos-corretores")({
  head: () => ({ meta: [{ title: "Contratos dos corretores" }] }),
  beforeLoad: ({ context }) => requireRoles(context.auth, podeVer, { denyOnError: true }),
  component: ContratosCorretores,
});

// Campo dd/mm/aaaa: só números, barras automáticas e cursor preservado ao apagar/editar perto das barras.
function CampoData({
  rotulo,
  valor,
  aoMudar,
}: {
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current !== null && ref.current && document.activeElement === ref.current) {
      ref.current.setSelectionRange(cursor.current, cursor.current);
    }
    cursor.current = null;
  });
  return (
    <label className="text-sm font-medium">
      {rotulo}
      <input
        ref={ref}
        aria-label={rotulo}
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder="dd/mm/aaaa"
        className="mt-1 block min-h-12 w-full rounded-lg border px-3 text-base"
        value={valor}
        onChange={(e) => {
          const r = editarData(valor, e.target.value, e.target.selectionStart);
          cursor.current = r.cursor;
          // Valor igual (só a barra foi apagada): o React não re-renderiza; restaura aqui mesmo.
          if (r.valor === valor) {
            e.target.value = valor;
            e.target.setSelectionRange(r.cursor, r.cursor);
          }
          aoMudar(r.valor);
        }}
      />
    </label>
  );
}

function ContratosCorretores() {
  const { roles, session, user, loading: authLoading } = useAuth();
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [equipe, setEquipe] = useState("");
  const [pendentes, setPendentes] = useState(false);
  // Listas para completar aos poucos (R8): filtram a lista já lida; as contagens vêm do banco (org inteira).
  const [semPercentual, setSemPercentual] = useState(false);
  const [semPrazo, setSemPrazo] = useState(false);
  const [editando, setEditando] = useState<AlvoPercentual | null>(null);
  const [salvoNome, setSalvoNome] = useState<string | null>(null);
  const [renovacoes, setRenovacoes] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [resultado, setResultado] = useState<Resposta | null>(null);
  const [erro, setErro] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [avisoImpressao, setAvisoImpressao] = useState(false);
  const [avisoNovoDia, setAvisoNovoDia] = useState(false);
  // Dia (São Paulo) que a leitura atual representa. Mudou o dia? Relê do banco: o recorte do atalho e
  // a próxima renovação calculada pela F1 passam a usar o mesmo dia novo, sem remontar a tela.
  const [dia, setDia] = useState(hojeSp);
  const [opcoes, setOpcoes] = useState<EquipeOpcao[]>([]);
  const [lidoPara, setLidoPara] = useState<string | null>(null);
  const permitido = !!session && !authLoading && podeVer(roles);
  const editor = permitido && podeEditar(roles);
  const deIso = isoDoCampo(de),
    ateIso = isoDoCampo(ate);
  const dataIncompleta = (!!de && de.length < 10) || (!!ate && ate.length < 10);
  const dataInvalida =
    (!!de && de.length === 10 && !deIso) ||
    (!!ate && ate.length === 10 && !ateIso) ||
    (!!deIso && !!ateIso && deIso > ateIso);
  const filtroDatasPronto = !dataIncompleta && !dataInvalida;
  const identity = session?.user.id;
  const roleKey = [...roles].sort().join(",");
  /** Confere o dia em SP agora; se virou, marca para reler e avisa. Devolve true se o dia mudou. */
  const conferirDia = () => {
    const agora = hojeSp();
    if (agora === dia) return false;
    setDia(agora);
    return true;
  };
  useEffect(() => {
    let ativo = true;
    setResultado(null);
    setErro(false);
    setCarregando(true);
    if (!permitido || !filtroDatasPronto) {
      setCarregando(false);
      return () => {
        ativo = false;
      };
    }
    void (async () => {
      try {
        const { data, error } = await db.rpc("contratos_corretores_listar", {
          _de: deIso,
          _ate: ateIso,
          _equipe: equipe || null,
          _so_pendentes: pendentes,
        });
        if (!ativo) return;
        if (error || !respostaValida(data)) {
          setErro(true);
          setResultado(null);
        } else {
          setResultado(data);
          setLidoPara(dia);
          setOpcoes(data.equipes_opcoes);
        }
        setCarregando(false);
      } catch {
        if (ativo) {
          setErro(true);
          setResultado(null);
          setCarregando(false);
        }
      }
    })();
    return () => {
      ativo = false;
    };
  }, [
    identity,
    roleKey,
    permitido,
    deIso,
    ateIso,
    equipe,
    pendentes,
    tentativa,
    filtroDatasPronto,
    dia,
  ]);
  // Aba aberta atravessando a meia-noite: confere o dia a cada minuto e ao voltar para a aba.
  useEffect(() => {
    const conferir = () => {
      if (conferirDia()) setAvisoNovoDia(true);
    };
    const timer = window.setInterval(conferir, 60_000);
    document.addEventListener("visibilitychange", conferir);
    window.addEventListener("focus", conferir);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", conferir);
      window.removeEventListener("focus", conferir);
    };
  });
  const rotulos = useMemo(() => rotulosEquipes(opcoes), [opcoes]);
  const opcoesOrdenadas = useMemo(
    () =>
      [...opcoes].sort((a, b) =>
        (rotulos.get(a.id) ?? "").localeCompare(rotulos.get(b.id) ?? "", "pt-BR"),
      ),
    [opcoes, rotulos],
  );
  // O recorte do atalho usa o MESMO dia que o banco usou para calcular a próxima renovação.
  const inicioRenovacoes = resultado?.hoje ?? dia;
  const fimRenovacoes = maisTresMeses(inicioRenovacoes);
  const linhas = useMemo(
    () =>
      (resultado?.corretores ?? []).filter(
        (c) =>
          (!pendentes || c.pendente) &&
          (!semPercentual || c.sem_percentual) &&
          (!semPrazo || c.sem_prazo_final) &&
          (!renovacoes ||
            (!!c.proxima_renovacao &&
              c.proxima_renovacao >= inicioRenovacoes &&
              c.proxima_renovacao <= fimRenovacoes)),
      ),
    [resultado, pendentes, semPercentual, semPrazo, renovacoes, inicioRenovacoes, fimRenovacoes],
  );
  const pronto =
    permitido && !carregando && !erro && filtroDatasPronto && !!resultado && lidoPara === dia;
  const alternarRenovacoes = () => {
    if (conferirDia()) setAvisoNovoDia(true);
    setRenovacoes((v) => !v);
  };
  const emitir = () => {
    // Virou o dia desde a leitura: relê antes de imprimir (a folha nunca sai com o dia anterior).
    if (conferirDia()) {
      setAvisoNovoDia(true);
      setAvisoImpressao(false);
      return;
    }
    if (!pronto || !linhas.length) {
      setAvisoImpressao(true);
      return;
    }
    setAvisoImpressao(false);
    setAvisoNovoDia(false);
    window.print();
  };
  const limpar = () => {
    setDe("");
    setAte("");
    setEquipe("");
    setPendentes(false);
    setSemPercentual(false);
    setSemPrazo(false);
    setRenovacoes(false);
    setAvisoImpressao(false);
  };
  const abrirEdicao = (c: Contrato) => {
    if (!editor) return;
    setSalvoNome(null);
    // Cópia fixada no toque: a lista pode ser relida enquanto o diálogo está aberto.
    setEditando({
      user_id: c.user_id,
      nome: c.nome,
      data_contrato: c.data_contrato,
      prazo_meses: c.prazo_meses,
      percentual: c.percentual,
      prazo_final: c.prazo_final,
    });
  };
  const nomeEmissor = user?.user_metadata?.full_name || "Usuário da imobiliária";
  const papelEmissor = PAPEL_EMISSOR.find(([r]) => roles.includes(r as never))?.[1] ?? "";
  const rotuloEquipe = equipe ? (rotulos.get(equipe) ?? "selecionada") : "todas";
  const entrada =
    deIso && ateIso
      ? `${pt(deIso)} a ${pt(ateIso)}`
      : deIso
        ? `a partir de ${pt(deIso)} (sem data final)`
        : ateIso
          ? `até ${pt(ateIso)} (sem data inicial)`
          : "";
  const filtrosFolha = [
    resultado?.imobiliaria ?? "",
    renovacoes ? `Renovações: ${pt(inicioRenovacoes)} a ${pt(fimRenovacoes)}` : "",
    entrada ? `Entrada: ${entrada}` : "",
    `Equipe: ${rotuloEquipe}`,
    pendentes ? "Sem data de início" : "",
    semPercentual ? "Sem percentual" : "",
    semPrazo ? "60/70 sem prazo final" : "",
    `Emitido em ${pt(resultado?.hoje ?? dia)} por ${nomeEmissor}${papelEmissor ? ` (${papelEmissor})` : ""}`,
  ].filter(Boolean);
  return (
    <section className="mx-auto max-w-6xl space-y-4 px-3 py-4 sm:px-6" data-contratos-page>
      <style data-contratos-print>{`
      @page { size: A4 portrait; margin: 12mm; }
      @media screen { [data-contratos-print-sheet] { display: none; } }
      @media print {
        body * { visibility: hidden !important; }
        [data-contratos-print-sheet], [data-contratos-print-sheet] * { visibility: visible !important; }
        [data-contratos-print-sheet] { display: block !important; position: absolute; left: 0; top: 0; width: 100%; color: #111; background: #fff; font: 10pt Arial, sans-serif; }
        [data-contratos-print-sheet] table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        [data-contratos-print-sheet] th, [data-contratos-print-sheet] td { border: 1px solid #bbb; padding: 5px; overflow-wrap: anywhere; text-align: left; }
        [data-contratos-print-sheet] thead { display: table-header-group; }
        [data-contratos-print-sheet] tr { break-inside: avoid; page-break-inside: avoid; }
        [data-contratos-page] > :not([data-contratos-print-sheet]):not(style) { display: none !important; }
      }
    `}</style>
      <h1 className="text-xl font-semibold">Contratos dos corretores</h1>
      <div className="space-y-3 rounded-xl border bg-white p-3 sm:p-5" data-contratos-controls>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={renovacoes}
            onClick={alternarRenovacoes}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium ${renovacoes ? "bg-blue-700 text-white" : "bg-white"}`}
          >
            Renovações dos próximos 3 meses
          </button>
          <button
            type="button"
            aria-pressed={pendentes}
            onClick={() => setPendentes((v) => !v)}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium ${pendentes ? "bg-blue-700 text-white" : "bg-white"}`}
          >
            Sem data de início{resultado ? ` (${resultado.pendencias.sem_data_inicio})` : ""}
          </button>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="filtros-completar">
          <button
            type="button"
            aria-pressed={semPercentual}
            onClick={() => setSemPercentual((v) => !v)}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium ${semPercentual ? "bg-blue-700 text-white" : "bg-white"}`}
          >
            Sem percentual{resultado ? ` (${resultado.pendencias.sem_percentual})` : ""}
          </button>
          <button
            type="button"
            aria-pressed={semPrazo}
            onClick={() => setSemPrazo((v) => !v)}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium ${semPrazo ? "bg-blue-700 text-white" : "bg-white"}`}
          >
            60/70 sem prazo{resultado ? ` (${resultado.pendencias.sem_prazo_final})` : ""}
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">
            Equipe
            <select
              aria-label="Equipe"
              className="mt-1 block min-h-12 w-full rounded-lg border bg-white px-3 text-base"
              value={equipe}
              onChange={(e) => setEquipe(e.target.value)}
            >
              <option value="">Todas as equipes</option>
              {opcoesOrdenadas.map((t) => (
                <option key={t.id} value={t.id}>
                  {rotulos.get(t.id)}
                </option>
              ))}
            </select>
          </label>
          <CampoData rotulo="Entrada — de" valor={de} aoMudar={setDe} />
          <CampoData rotulo="Entrada — até" valor={ate} aoMudar={setAte} />
        </div>
        <p className="text-xs text-slate-600">Digite só os números, ex.: 09122026.</p>
        {dataInvalida && (
          <p role="alert" className="text-red-700">
            Confira as datas: use dd/mm/aaaa e deixe “de” antes de “até”.
          </p>
        )}
        {salvoNome && (
          <p
            role="status"
            data-testid="salvo"
            className="rounded-lg border border-green-300 bg-green-50 p-3"
          >
            Contrato de {salvoNome} salvo.
          </p>
        )}
        {avisoNovoDia && (
          <p role="status" className="rounded-lg border border-blue-300 bg-blue-50 p-3">
            Virou o dia. A lista foi atualizada para {pt(dia)}.
          </p>
        )}
        <Button
          type="button"
          className="min-h-12 w-full sm:w-auto"
          onClick={emitir}
          disabled={carregando || !permitido || erro || !filtroDatasPronto}
        >
          <Printer className="mr-2 size-4" /> IMPRIMIR
        </Button>
        {avisoImpressao && (
          <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3">
            Não há nada para imprimir com este filtro.
          </p>
        )}
      </div>
      {carregando && (
        <p role="status" className="rounded-xl bg-slate-100 p-6">
          Carregando contratos…
        </p>
      )}
      {!carregando && erro && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4">
          <p>Não consegui carregar os contratos.</p>
          <Button
            type="button"
            variant="outline"
            className="mt-3 min-h-11"
            onClick={() => setTentativa((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      )}
      {pronto && (
        <>
          <p className="text-sm text-slate-600">
            {linhas.length} {linhas.length === 1 ? "pessoa" : "pessoas"}
            {renovacoes ? ` · renovações de ${pt(inicioRenovacoes)} a ${pt(fimRenovacoes)}` : ""}
          </p>
          {linhas.length === 0 ? (
            <div className="rounded-xl border p-6 text-center">
              <strong>Nenhum contrato neste período</strong>
              <p className="mt-1 text-sm text-slate-600">Mude as datas ou tire o filtro.</p>
              <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={limpar}>
                Limpar filtros
              </Button>
            </div>
          ) : (
            <>
              <div className="space-y-2 md:hidden" data-contratos-cards>
                {linhas.map((c) => (
                  <article key={c.user_id} className="rounded-xl border p-3">
                    <strong>{c.nome}</strong>{" "}
                    {c.pendente && (
                      <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900">
                        Contrato pendente
                      </span>
                    )}{" "}
                    {c.sem_percentual && (
                      <span className="rounded-full border border-red-300 bg-red-50 px-2 py-1 text-xs font-bold text-red-800">
                        Sem percentual
                      </span>
                    )}
                    <div className="text-sm text-slate-600">{c.equipes.join(", ") || "—"}</div>
                    <div className="mt-2 space-y-1">
                      {campos(c).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2 text-sm">
                          <span className="text-slate-600">{k}</span>
                          <span className="text-right font-medium">{v}</span>
                        </div>
                      ))}
                    </div>
                    {editor && (
                      <Button
                        type="button"
                        variant={falta(c) ? "default" : "outline"}
                        className="mt-3 min-h-12 w-full"
                        data-testid={`editar-${c.user_id}`}
                        onClick={() => abrirEdicao(c)}
                      >
                        {falta(c) ? "Completar" : "Editar contrato"}
                      </Button>
                    )}
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block" data-contratos-table>
                <Tabela linhas={linhas} aoEditar={editor ? abrirEdicao : undefined} />
              </div>
            </>
          )}
        </>
      )}
      {editando && (
        <EditarPercentual
          key={editando.user_id}
          alvo={editando}
          db={db}
          aoFechar={(gravou) => {
            setEditando(null);
            if (gravou) setTentativa((n) => n + 1); // parte gravada: relê lista e contagens
          }}
          aoSalvar={(nome) => {
            setEditando(null);
            setSalvoNome(nome);
            setTentativa((n) => n + 1); // relê lista e contagens do banco
          }}
        />
      )}
      <div data-contratos-print-sheet data-testid="folha-impressao" aria-hidden="true">
        {pronto && linhas.length > 0 && (
          <>
            <h2 className="text-lg font-bold">
              Contratos dos corretores{renovacoes ? " — Renovações dos próximos 3 meses" : ""}
            </h2>
            <p className="mb-3 text-sm" data-testid="folha-meta">
              {filtrosFolha.join(" · ")}
            </p>
            <Tabela linhas={linhas} />
            <p className="mt-3 border-t pt-2 text-xs">
              {linhas.filter((c) => !c.pendente).length}{" "}
              {linhas.filter((c) => !c.pendente).length === 1 ? "contrato" : "contratos"} ·{" "}
              {linhas.filter((c) => c.pendente).length}{" "}
              {linhas.filter((c) => c.pendente).length === 1
                ? "contrato pendente"
                : "contratos pendentes"}{" "}
              · Documento interno — não distribuir
            </p>
          </>
        )}
      </div>
    </section>
  );
}
/** Falta algum dado do contrato (R8): sem início, sem percentual ou 60/70 sem prazo final. */
const falta = (c: Contrato) => c.pendente || c.sem_percentual || c.sem_prazo_final;
function campos(c: Contrato): [string, string][] {
  return [
    ["Data do contrato", pt(c.data_contrato)],
    ["Percentual", c.percentual ? `${c.percentual}%` : "Sem percentual"],
    [
      "Prazo final",
      temPrazoFinal(c.percentual)
        ? c.prazo_final
          ? pt(c.prazo_final)
          : "Falta o prazo"
        : "Sem prazo",
    ],
    ["Prazo", c.prazo_meses ? `${c.prazo_meses} meses` : "—"],
    ["Tempo de casa", tempoDeCasa(c)],
    ["Próxima renovação", pt(c.proxima_renovacao)],
  ];
}
function Tabela({ linhas, aoEditar }: { linhas: Contrato[]; aoEditar?: (c: Contrato) => void }) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr>
          {[
            "Nome",
            "Equipe",
            "Data do contrato",
            "Percentual",
            "Prazo final",
            "Prazo",
            "Tempo de casa",
            "Próxima renovação",
          ].map((t) => (
            <th key={t} scope="col" className="border bg-slate-100 p-2 text-left">
              {t}
            </th>
          ))}
          {aoEditar && (
            <th scope="col" className="border bg-slate-100 p-2 text-left">
              <span className="sr-only">Ação</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {linhas.map((c) => (
          <tr key={c.user_id}>
            <td className="border p-2">
              {c.nome}
              {c.pendente && " — Contrato pendente"}
            </td>
            <td className="border p-2">{c.equipes.join(", ") || "—"}</td>
            {campos(c).map(([k, v]) => (
              <td key={k} className="border p-2">
                {v}
              </td>
            ))}
            {aoEditar && (
              <td className="border p-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => aoEditar(c)}
                >
                  {falta(c) ? "Completar" : "Editar"}
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
