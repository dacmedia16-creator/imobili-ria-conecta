import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { anyOf, requireRoles } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import {
  extrairCorretores,
  lerXlsx,
  PlanilhaInvalida,
  type LinhaPlanilha,
  MOTIVO_TEXTO,
  type Pasta,
  type Previa,
} from "@/lib/contrato-planilha";
import { previaPlanilhaContratos } from "@/lib/contrato-planilha.functions";

/**
 * Contrato do corretor v2 — F4: prévia da planilha de corretores (sem gravar nada).
 * Só o Administrador principal (super_admin). A planilha é lida aqui no aparelho; o servidor só cruza
 * com o cadastro e devolve contagens e números de linha. Nada é gravado: a gravação (F5) depende do
 * "sim" de Denis depois de ver esta prévia.
 */
const podeVer = anyOf("super_admin");

export const Route = createFileRoute("/_authenticated/contratos-corretores_/previa-planilha")({
  head: () => ({ meta: [{ title: "Prévia da planilha de contratos" }] }),
  beforeLoad: ({ context }) => requireRoles(context.auth, podeVer, { denyOnError: true }),
  component: PreviaPlanilha,
});

const ERRO_GERAL = "Não foi possível montar a prévia agora. Tente de novo.";

/** Bytes do arquivo escolhido; FileReader quando o navegador não tem Blob.arrayBuffer (aparelhos antigos). */
function bytesDoArquivo(arquivo: File): Promise<Uint8Array> {
  if (typeof arquivo.arrayBuffer === "function")
    return arquivo.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(new Uint8Array(leitor.result as ArrayBuffer));
    leitor.onerror = () => falha(new PlanilhaInvalida(ERRO_ARQUIVO_TELA));
    leitor.readAsArrayBuffer(arquivo);
  });
}
const ERRO_ARQUIVO_TELA = "Não consegui ler este arquivo. Escolha a planilha .xlsx original.";

function abaPadrao(p: Pasta): number {
  const i = p.abas.findIndex((a) => /^dezembro\s*26$/i.test(a.nome.trim()));
  return i >= 0 ? i : 0;
}

function PreviaPlanilha() {
  const { roles, session, loading } = useAuth();
  const chamar = useServerFn(previaPlanilhaContratos);
  const [pasta, setPasta] = useState<Pasta | null>(null);
  const [aba, setAba] = useState(0);
  const [linhas, setLinhas] = useState<LinhaPlanilha[] | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [erroServidor, setErroServidor] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const seq = useRef(0);
  const permitido = !!session && !loading && podeVer(roles);

  async function cruzar(ls: LinhaPlanilha[]) {
    const minha = ++seq.current;
    setOcupado(true);
    setErroServidor(false);
    setPrevia(null);
    try {
      const r = await chamar({
        data: { linhas: ls.map(({ linha, nome, creci, data }) => ({ linha, nome, creci, data })) },
      });
      if (minha === seq.current) setPrevia(r);
    } catch {
      if (minha === seq.current) setErroServidor(true);
    } finally {
      if (minha === seq.current) setOcupado(false);
    }
  }

  function usarAba(p: Pasta, i: number) {
    setAba(i);
    setPrevia(null);
    setErroServidor(false);
    try {
      const ls = extrairCorretores(p.abas[i], p.data1904);
      if (ls.length === 0) throw new PlanilhaInvalida("Esta aba não tem nenhum corretor com nome.");
      setErroArquivo(null);
      setLinhas(ls);
      void cruzar(ls);
    } catch (e) {
      seq.current++;
      setOcupado(false);
      setLinhas(null);
      setErroArquivo(e instanceof PlanilhaInvalida ? e.message : ERRO_GERAL);
    }
  }

  async function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    seq.current++;
    setPasta(null);
    setLinhas(null);
    setPrevia(null);
    setErroServidor(false);
    setErroArquivo(null);
    setOcupado(true);
    try {
      const p = await lerXlsx(await bytesDoArquivo(arquivo));
      setPasta(p);
      setOcupado(false);
      usarAba(p, abaPadrao(p));
    } catch (e) {
      setOcupado(false);
      setErroArquivo(e instanceof PlanilhaInvalida ? e.message : ERRO_GERAL);
    }
  }

  if (!permitido) return null;
  const nomeDaLinha = new Map((linhas ?? []).map((l) => [l.linha, l.nome]));

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 sm:p-6">
      <Link
        to="/contratos-corretores"
        className="inline-flex min-h-11 items-center text-sm text-blue-700 underline"
      >
        ← Contratos dos corretores
      </Link>
      <h1 className="text-xl font-semibold">Prévia da planilha</h1>
      <p role="note" className="rounded-xl border border-blue-300 bg-blue-50 p-3 text-sm">
        Esta tela só mostra o que a planilha traria. <strong>Nada é gravado.</strong> A gravação das
        datas só acontece depois da aprovação do Denis.
      </p>

      <label className="block rounded-xl border bg-white p-3 text-sm font-medium sm:p-5">
        Planilha de corretores (.xlsx)
        <input
          type="file"
          aria-label="Planilha de corretores (.xlsx)"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="mt-2 block min-h-12 w-full text-base"
          onChange={(e) => void escolher(e.target.files?.[0])}
        />
      </label>

      {pasta && pasta.abas.length > 1 && (
        <label className="block text-sm font-medium">
          Aba
          <select
            aria-label="Aba"
            className="mt-1 block min-h-12 w-full rounded-lg border bg-white px-3 text-base"
            value={aba}
            onChange={(e) => usarAba(pasta, Number(e.target.value))}
          >
            {pasta.abas.map((a, i) => (
              <option key={`${a.nome}-${i}`} value={i}>
                {a.nome}
              </option>
            ))}
          </select>
        </label>
      )}

      {erroArquivo && (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4">
          {erroArquivo}
        </p>
      )}
      {ocupado && (
        <p role="status" className="rounded-xl bg-slate-100 p-6">
          Montando a prévia…
        </p>
      )}
      {!ocupado && erroServidor && linhas && (
        <div role="alert" className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4">
          <p>{ERRO_GERAL}</p>
          <Button
            type="button"
            className="min-h-12 w-full sm:w-auto"
            onClick={() => void cruzar(linhas)}
          >
            Tentar de novo
          </Button>
        </div>
      )}

      {!ocupado && previa && (
        <>
          <section aria-label="Resumo" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Numero rotulo="Corretores na planilha" valor={previa.linhas_com_nome} />
            <Numero rotulo="Com data válida" valor={previa.com_data_valida} />
            <Numero rotulo="Sem data válida" valor={previa.sem_data_valida} destaque />
            <Numero rotulo="Achados pelo CRECI" valor={previa.casa_creci} />
            <Numero rotulo="Achados pelo nome" valor={previa.casa_nome} />
            <Numero rotulo="Não achados" valor={previa.sem_par} destaque />
            <Numero rotulo="Mais de uma pessoa possível" valor={previa.ambiguo} destaque />
            <Numero
              rotulo="CRECI repetido (linhas)"
              valor={previa.creci_repetido.linhas}
              destaque
            />
            <Numero rotulo="Nome repetido (linhas)" valor={previa.nome_repetido.linhas} destaque />
            <Numero rotulo="Já têm data no sistema" valor={previa.ja_tem_data} />
            <Numero rotulo="Prontos para gravar depois" valor={previa.prontas} />
            <Numero rotulo="No cadastro e fora da planilha" valor={previa.adm_sem_linha} />
          </section>
          <section aria-label="Pendências" className="space-y-2">
            <h2 className="text-lg font-semibold">Pendências ({previa.pendencias.length})</h2>
            {previa.pendencias.length === 0 ? (
              <p className="rounded-xl bg-slate-100 p-4">Nenhuma pendência.</p>
            ) : (
              <ul className="space-y-2">
                {previa.pendencias.map((p) => (
                  <li key={p.linha} className="rounded-xl border bg-white p-3">
                    <p className="font-medium break-words">
                      Linha {p.linha}: {nomeDaLinha.get(p.linha) ?? "—"}
                    </p>
                    <p className="text-sm text-slate-700">
                      {p.motivos.map((m) => MOTIVO_TEXTO[m]).join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Numero({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string;
  valor: number;
  destaque?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-3 ${destaque && valor > 0 ? "border-amber-300 bg-amber-50" : "bg-white"}`}
    >
      <p className="text-2xl font-semibold">{valor}</p>
      <p className="text-sm text-slate-700">{rotulo}</p>
    </div>
  );
}
