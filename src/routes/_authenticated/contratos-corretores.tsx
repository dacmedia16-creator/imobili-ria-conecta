import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { anyOf, requireRoles } from "@/lib/route-access";
import { Button } from "@/components/ui/button";

const podeVer = anyOf("staff", "admin", "super_admin");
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
};
type Resposta = { hoje: string; corretores: Contrato[]; total_pendentes: number };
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

function ContratosCorretores() {
  const { roles, session, user, loading: authLoading } = useAuth();
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [equipe, setEquipe] = useState("");
  const [pendentes, setPendentes] = useState(false);
  const [renovacoes, setRenovacoes] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [resultado, setResultado] = useState<Resposta | null>(null);
  const [erro, setErro] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [avisoImpressao, setAvisoImpressao] = useState(false);
  const permitido = !!session && !authLoading && podeVer(roles);
  const deIso = isoDoCampo(de),
    ateIso = isoDoCampo(ate);
  const dataInvalida =
    (!!de && !deIso) || (!!ate && !ateIso) || (!!deIso && !!ateIso && deIso > ateIso);
  const identity = session?.user.id;
  const roleKey = [...roles].sort().join(",");
  useEffect(() => {
    let ativo = true;
    setResultado(null);
    setErro(false);
    setCarregando(true);
    if (!permitido || dataInvalida) {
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
          _equipe: null,
          _so_pendentes: pendentes,
        });
        if (!ativo) return;
        if (error || !data || !Array.isArray((data as Resposta).corretores)) {
          setErro(true);
          setResultado(null);
        } else setResultado(data as Resposta);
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
  }, [identity, roleKey, permitido, deIso, ateIso, pendentes, tentativa, dataInvalida]);
  const equipes = useMemo(
    () =>
      [...new Set(resultado?.corretores.flatMap((c) => c.equipes ?? []) ?? [])].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [resultado],
  );
  const hoje = hojeSp();
  const inicioRenovacoes = resultado?.hoje ?? hoje;
  const fimRenovacoes = maisTresMeses(inicioRenovacoes);
  const linhas = useMemo(
    () =>
      (resultado?.corretores ?? []).filter(
        (c) =>
          (!equipe || c.equipes.includes(equipe)) &&
          (!pendentes || c.pendente) &&
          (!renovacoes ||
            (!!c.proxima_renovacao &&
              c.proxima_renovacao >= inicioRenovacoes &&
              c.proxima_renovacao <= fimRenovacoes)),
      ),
    [resultado, equipe, pendentes, renovacoes, inicioRenovacoes, fimRenovacoes],
  );
  const pronto = permitido && !carregando && !erro && !dataInvalida && !!resultado;
  const emitir = () => {
    if (!pronto || !linhas.length) {
      setAvisoImpressao(true);
      return;
    }
    setAvisoImpressao(false);
    window.print();
  };
  const limpar = () => {
    setDe("");
    setAte("");
    setEquipe("");
    setPendentes(false);
    setRenovacoes(false);
    setAvisoImpressao(false);
  };
  const nomeEmissor = user?.user_metadata?.full_name || "Usuário da imobiliária";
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
            onClick={() => setRenovacoes((v) => !v)}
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
            Só pendentes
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
              {equipes.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            Entrada — de
            <input
              aria-label="Entrada — de"
              inputMode="numeric"
              placeholder="dd/mm/aaaa"
              className="mt-1 block min-h-12 w-full rounded-lg border px-3 text-base"
              value={de}
              onChange={(e) => setDe(e.target.value)}
            />
          </label>
          <label className="text-sm font-medium">
            Entrada — até
            <input
              aria-label="Entrada — até"
              inputMode="numeric"
              placeholder="dd/mm/aaaa"
              className="mt-1 block min-h-12 w-full rounded-lg border px-3 text-base"
              value={ate}
              onChange={(e) => setAte(e.target.value)}
            />
          </label>
        </div>
        {dataInvalida && (
          <p role="alert" className="text-red-700">
            Confira as datas: use dd/mm/aaaa e deixe “de” antes de “até”.
          </p>
        )}
        <Button
          type="button"
          className="min-h-12 w-full sm:w-auto"
          onClick={emitir}
          disabled={carregando || !permitido || erro || dataInvalida}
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
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block" data-contratos-table>
                <Tabela linhas={linhas} />
              </div>
            </>
          )}
        </>
      )}
      <div data-contratos-print-sheet data-testid="folha-impressao" aria-hidden="true">
        {pronto && linhas.length > 0 && (
          <>
            <h2 className="text-lg font-bold">
              Contratos dos corretores{renovacoes ? " — Renovações dos próximos 3 meses" : ""}
            </h2>
            <p className="mb-3 text-sm">
              {renovacoes ? `Renovações: ${pt(inicioRenovacoes)} a ${pt(fimRenovacoes)} · ` : ""}
              {deIso || ateIso
                ? `Entrada: ${deIso ? pt(deIso) : "início"} a ${ateIso ? pt(ateIso) : "hoje"} · `
                : ""}
              Equipe: {equipe || "todas"} · Emitido em {pt(hoje)} por {nomeEmissor}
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
function campos(c: Contrato): [string, string][] {
  return [
    ["Data do contrato", pt(c.data_contrato)],
    ["Prazo", c.prazo_meses ? `${c.prazo_meses} meses` : "—"],
    ["Tempo de casa", tempoDeCasa(c)],
    ["Próxima renovação", pt(c.proxima_renovacao)],
  ];
}
function Tabela({ linhas }: { linhas: Contrato[] }) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr>
          {[
            "Nome",
            "Equipe",
            "Data do contrato",
            "Prazo",
            "Tempo de casa",
            "Próxima renovação",
          ].map((t) => (
            <th key={t} scope="col" className="border bg-slate-100 p-2 text-left">
              {t}
            </th>
          ))}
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
          </tr>
        ))}
      </tbody>
    </table>
  );
}
