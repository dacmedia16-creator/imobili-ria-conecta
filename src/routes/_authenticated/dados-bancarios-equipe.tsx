import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CreditCard, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { anyOf, requireRoles } from "@/lib/route-access";
import { consultarTodasPorChave } from "@/lib/consulta-paginada";
import {
  PIX_TIPOS,
  TIPO_CONTA_LABEL,
  filtrarPorNome,
  montarListaBancaria,
  type PessoaBancaria,
} from "@/lib/dados-pagamento";

// "Dados bancários da equipe" (t_c5e5da08, F2 da spec t_e86e5e32; decisão de Denis 11/12/2026).
// Só consulta: lê corretor_dados_pagamento direto pela RLS (F1: admin, super_admin, financeiro e
// jurídico veem a imobiliária inteira) + nomes dos perfis ativos. Sem RPC, sem gravar, sem exportar.
// A guarda de rota e o menu só evitam tela vazia; a proteção real é o banco.
const podeVerDadosBancariosEquipe = anyOf("juridico", "admin", "super_admin", "financeiro");

const db = supabase as unknown as SupabaseClient;
// Mesmas colunas da tela de Meu perfil; o documento (CPF/CNPJ) não é lido nem exibido aqui (§13.4).
const COLUNAS =
  "user_id, recebe_pela_imobiliaria, titular, tipo_conta, banco, agencia, conta, pix_tipo, pix_chave";

const chaveDe = (campo: string) => (linha: unknown) =>
  linha && typeof linha === "object" ? (linha as Record<string, unknown>)[campo] : undefined;

/**
 * Lê TODAS as páginas (perfis ativos e cadastros) por chave — id/user_id crescentes, cada página depois
 * da última chave lida. Assim, alguém que apaga ou cria cadastro durante a leitura não faz outra pessoa
 * sumir (o offset deslocaria o corte). Qualquer página com falha = erro, sem lista parcial.
 * Obs.: uuid no Postgres ordena por bytes, que é a mesma ordem do texto hexadecimal minúsculo.
 */
async function carregarDadosBancariosEquipe(): Promise<PessoaBancaria[]> {
  const [perfis, cadastros] = await Promise.all([
    consultarTodasPorChave<unknown>("pessoas", chaveDe("id"), (depoisDe, n) => {
      let q = db.from("profiles").select("id, nome").eq("ativo", true);
      if (depoisDe) q = q.gt("id", depoisDe);
      return q.order("id").limit(n);
    }),
    consultarTodasPorChave<unknown>("dados bancários", chaveDe("user_id"), (depoisDe, n) => {
      let q = db.from("corretor_dados_pagamento").select(COLUNAS);
      if (depoisDe) q = q.gt("user_id", depoisDe);
      return q.order("user_id").limit(n);
    }),
  ]);
  return montarListaBancaria(perfis, cadastros);
}

export const Route = createFileRoute("/_authenticated/dados-bancarios-equipe")({
  head: () => ({ meta: [{ title: "Dados bancários da equipe" }] }),
  beforeLoad: ({ context }) =>
    requireRoles(context.auth, podeVerDadosBancariosEquipe, { denyOnError: true }),
  component: DadosBancariosEquipe,
});

type Estado =
  | { tipo: "carregando" }
  | { tipo: "erro"; tentando: boolean }
  | { tipo: "pronto"; lista: PessoaBancaria[] };

const pixTexto = (p: PessoaBancaria) => {
  if (!p.pix_chave) return "";
  const tipo = PIX_TIPOS.find((t) => t.value === p.pix_tipo)?.label.toLowerCase();
  return tipo ? `${tipo} · ${p.pix_chave}` : p.pix_chave;
};
const bancoTexto = (p: PessoaBancaria) =>
  [p.banco, p.tipo_conta ? TIPO_CONTA_LABEL[p.tipo_conta] : ""].filter(Boolean).join(" · ");

function Selo({ p }: { p: PessoaBancaria }) {
  if (p.situacao === "imobiliaria")
    return (
      <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
        Recebe pela imobiliária
      </span>
    );
  if (p.situacao === "sem_cadastro")
    return (
      <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
        Sem cadastro
      </span>
    );
  return null;
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-dashed border-slate-200 py-1.5 text-sm">
      <dt className="shrink-0 text-slate-500">{rotulo}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{valor || "—"}</dd>
    </div>
  );
}

function Cartao({ p }: { p: PessoaBancaria }) {
  const temBanco = !!(p.banco || p.agencia || p.conta);
  return (
    <article className="rounded-xl border bg-white p-3" data-pessoa={p.user_id}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 text-base [overflow-wrap:anywhere]">{p.nome}</strong>
        <Selo p={p} />
      </div>
      {p.situacao === "conta" && (
        <dl className="mt-2">
          {p.titular && <Linha rotulo="Titular" valor={p.titular} />}
          {temBanco ? (
            <>
              <Linha rotulo="Banco" valor={bancoTexto(p)} />
              <Linha rotulo="Agência" valor={p.agencia} />
              <Linha rotulo="Conta" valor={p.conta} />
            </>
          ) : (
            <Linha rotulo="Banco/Agência/Conta" valor="" />
          )}
          <Linha
            rotulo={
              p.pix_tipo
                ? `PIX (${PIX_TIPOS.find((t) => t.value === p.pix_tipo)?.label.toLowerCase()})`
                : "PIX"
            }
            valor={p.pix_chave}
          />
        </dl>
      )}
      {p.situacao === "imobiliaria" && (
        <dl className="mt-2">
          <Linha rotulo="Conta" valor="Paga pela imobiliária" />
        </dl>
      )}
    </article>
  );
}

function Tabela({ lista }: { lista: PessoaBancaria[] }) {
  return (
    <div className="max-h-[70vh] overflow-auto rounded-xl border bg-white">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2">Nome</th>
            <th className="px-3 py-2">Titular</th>
            <th className="px-3 py-2">Banco</th>
            <th className="px-3 py-2">Tipo</th>
            <th className="px-3 py-2">Agência</th>
            <th className="px-3 py-2">Conta</th>
            <th className="px-3 py-2">PIX</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((p) => (
            <tr key={p.user_id} className="border-t align-top" data-pessoa={p.user_id}>
              <td className="px-3 py-2 font-medium [overflow-wrap:anywhere]">{p.nome}</td>
              {p.situacao === "conta" ? (
                <>
                  <td className="px-3 py-2 [overflow-wrap:anywhere]">{p.titular || "—"}</td>
                  <td className="px-3 py-2 [overflow-wrap:anywhere]">{p.banco || "—"}</td>
                  <td className="px-3 py-2">
                    {p.tipo_conta ? TIPO_CONTA_LABEL[p.tipo_conta] : "—"}
                  </td>
                  <td className="px-3 py-2">{p.agencia || "—"}</td>
                  <td className="px-3 py-2">{p.conta || "—"}</td>
                  <td className="px-3 py-2 [overflow-wrap:anywhere]">{pixTexto(p) || "—"}</td>
                </>
              ) : (
                <td className="px-3 py-2" colSpan={6}>
                  <Selo p={p} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DadosBancariosEquipe() {
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });
  const [busca, setBusca] = useState("");
  // Só a leitura mais recente vale (um retry não é sobrescrito por resposta antiga).
  const seq = useRef(0);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    setEstado((e) =>
      e.tipo === "erro" ? { tipo: "erro", tentando: true } : { tipo: "carregando" },
    );
    try {
      const lista = await carregarDadosBancariosEquipe();
      if (minha === seq.current) setEstado({ tipo: "pronto", lista });
    } catch {
      if (minha === seq.current) setEstado({ tipo: "erro", tentando: false });
    }
  }, []);

  useEffect(() => {
    const contador = seq;
    void carregar();
    return () => {
      contador.current++;
    };
  }, [carregar]);

  const lista = useMemo(() => (estado.tipo === "pronto" ? estado.lista : []), [estado]);
  const filtrada = useMemo(() => filtrarPorNome(lista, busca), [lista, busca]);
  const semCadastros =
    estado.tipo === "pronto" && lista.every((p) => p.situacao === "sem_cadastro");
  const buscando = busca.trim() !== "";

  return (
    <div className="space-y-3" data-dados-bancarios-page>
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <CreditCard className="h-5 w-5 shrink-0" aria-hidden /> Dados bancários da equipe
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Só consulta. Cada pessoa altera os próprios dados em Meu perfil.
        </p>
      </div>

      <label className="relative block">
        <span className="sr-only">Buscar pessoa pelo nome</span>
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          aria-hidden
        />
        <input
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Buscar pessoa pelo nome"
          aria-label="Buscar pessoa pelo nome"
          data-testid="busca-nome"
          className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-base"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
      </label>

      {/* Anúncio da espera fora de qualquer região ocupada (lição t_64a1823a). */}
      <p role="status" aria-live="polite" className="text-sm text-slate-600" data-testid="status">
        {estado.tipo === "carregando" || (estado.tipo === "erro" && estado.tentando)
          ? "Carregando…"
          : estado.tipo === "pronto"
            ? buscando
              ? `${filtrada.length} de ${lista.length} ${lista.length === 1 ? "pessoa" : "pessoas"}`
              : `${lista.length} ${lista.length === 1 ? "pessoa" : "pessoas"}`
            : ""}
      </p>

      {estado.tipo === "erro" && (
        <div
          role="alert"
          data-testid="erro-leitura"
          className="rounded-xl border border-dashed border-slate-400 p-4 text-center text-slate-700"
        >
          <p>Não foi possível carregar os dados.</p>
          <button
            type="button"
            onClick={() => void carregar()}
            disabled={estado.tentando}
            className="mt-3 min-h-11 rounded-lg border border-slate-800 bg-white px-4 text-base font-medium disabled:opacity-60"
          >
            {estado.tentando ? "Tentando…" : "Tentar de novo"}
          </button>
        </div>
      )}

      {estado.tipo === "pronto" && (
        <>
          {semCadastros && !buscando && (
            <p
              data-testid="lista-vazia"
              className="rounded-xl border border-dashed p-4 text-center text-slate-600"
            >
              Ninguém cadastrou dados bancários ainda.
            </p>
          )}
          {buscando && filtrada.length === 0 ? (
            <p
              data-testid="busca-vazia"
              className="rounded-xl border border-dashed p-4 text-center text-slate-600"
            >
              Nenhuma pessoa com esse nome. Tente outro nome.
            </p>
          ) : (
            <>
              <div className="space-y-2 md:hidden" data-dbe-cartoes>
                {filtrada.map((p) => (
                  <Cartao key={p.user_id} p={p} />
                ))}
              </div>
              <div className="hidden md:block" data-dbe-tabela>
                <Tabela lista={filtrada} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
