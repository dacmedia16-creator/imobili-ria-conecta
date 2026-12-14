import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Flame } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { hojeSP } from "@/lib/crm";
import { dataUtcDeSaoPaulo } from "@/lib/dashboard-periodo";
import { podeVerPainelLeads } from "@/lib/leads";
import { ouvirTrocaEmOutraAba } from "@/lib/unidade-ativa";
import {
  acessoGestao,
  confirmarContexto,
  lerGestao,
  nomesGestao,
  type Grupo,
  type TransacaoGestao,
} from "@/lib/crm-venda-gestao-db";
import { Button } from "@/components/ui/button";

const titulo = "Quentes por corretor · Funil de Venda";
const colunas = ["Quentes", "Destes, atrasados", "Destes, sem próximo contato"];

export function QuentesPorCorretor({ transacao }: { transacao: TransacaoGestao }) {
  const { user, session, roles, loading, platformContext, platformReady, impersonation } =
    useAuth();
  const [versao, setVersao] = useState(0);
  const atualizar = () => setVersao((v) => v + 1);
  const expires = session?.expires_at;
  useEffect(() => {
    if (!expires || expires * 1000 <= Date.now()) return;
    const [ano, mes, dia] = hojeSP().split("-").map(Number);
    const virada = dataUtcDeSaoPaulo(ano, mes - 1, dia + 1).getTime();
    const timer = window.setTimeout(atualizar, Math.min(virada, expires * 1000) - Date.now());
    const desligar = ouvirTrocaEmOutraAba(atualizar);
    const voltar = () => {
      if (!document.hidden) atualizar();
    };
    window.addEventListener("focus", voltar);
    document.addEventListener("visibilitychange", voltar);
    return () => {
      desligar();
      window.clearTimeout(timer);
      window.removeEventListener("focus", voltar);
      document.removeEventListener("visibilitychange", voltar);
    };
  }, [versao, expires]);
  if (
    loading ||
    !platformReady ||
    platformContext ||
    !user ||
    !session ||
    session.user.id !== user.id ||
    !expires ||
    expires * 1000 <= Date.now() ||
    !podeVerPainelLeads(roles)
  )
    return null;
  // Desmonta a leitura anterior na própria troca, antes de aguardar qualquer resposta.
  const chave = JSON.stringify([
    versao,
    user.id,
    roles,
    user.app_metadata?.organization_id,
    !!impersonation,
    expires,
  ]);
  return <Resumo key={chave} sessao={session} transacao={transacao} repetir={atualizar} />;
}

type Resultado = "oculto" | "carregando" | "erro" | { grupos: Grupo[]; nomes: Map<string, string> };
function Resumo({
  sessao,
  transacao,
  repetir,
}: {
  sessao: Session;
  transacao: TransacaoGestao;
  repetir: () => void;
}) {
  const [leitura, setLeitura] = useState<{ sessao: Session; resultado: Resultado }>();
  useEffect(() => {
    const controle = new AbortController();
    const { signal } = controle;
    const publicar = (resultado: Resultado) => {
      if (!signal.aborted) setLeitura({ sessao, resultado });
    };
    let prazoNomes: number | undefined;
    const prazo = window.setTimeout(() => {
      publicar("erro");
      controle.abort();
    }, 20000);
    async function carregar() {
      const org = await acessoGestao(sessao, signal);
      if (!org || signal.aborted) {
        publicar("oculto");
        return;
      }
      publicar("carregando");
      // O nome é complemento: se a lista de opções atrasar, preservar todos os
      // grupos válidos com indicação explícita e uma nova tentativa.
      const semNomes = new Map<string, string>();
      const limiteNomes = new Promise<Map<string, string>>((resolve) => {
        prazoNomes = window.setTimeout(() => resolve(semNomes), 8000);
      });
      const dia = hojeSP();
      const [grupos, nomes] = await Promise.all([
        lerGestao(transacao, signal),
        Promise.race([nomesGestao().catch(() => semNomes), limiteNomes]),
      ]);
      if (signal.aborted) return;
      await confirmarContexto(sessao, org, signal);
      if (dia !== hojeSP()) {
        publicar("erro");
        return;
      }
      publicar({ grupos, nomes });
    }
    const limparPrazos = () => {
      window.clearTimeout(prazo);
      window.clearTimeout(prazoNomes);
    };
    void carregar()
      .catch(() => publicar("erro"))
      .finally(limparPrazos);
    return () => {
      controle.abort();
      limparPrazos();
    };
  }, [sessao, transacao]);
  const r = leitura?.sessao === sessao ? leitura.resultado : "oculto";
  if (r === "oculto") return null;
  const falhaNomes = typeof r === "object" && r.grupos.some((g) => !r.nomes.has(g.responsavel_id));
  return (
    <section
      aria-label={titulo}
      className="rounded-xl border bg-card text-card-foreground shadow-sm"
    >
      <div className="p-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Flame aria-hidden className="size-5 shrink-0 text-orange-600" />
          {titulo}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Todos os responsáveis visíveis · conforme a transação selecionada
        </p>
      </div>
      {r === "carregando" && (
        <p role="status" className="px-4 pb-4 text-sm">
          Carregando contagens…
        </p>
      )}
      {(r === "erro" || falhaNomes) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 px-4 pb-4 text-sm"
        >
          {falhaNomes
            ? "Alguns nomes estão indisponíveis."
            : "Não foi possível carregar as contagens."}
          <Button variant="outline" className="min-h-11" onClick={repetir}>
            Tentar de novo
          </Button>
        </div>
      )}
      {typeof r === "object" &&
        (r.grupos.length === 0 ? (
          <p className="px-4 pb-4 text-sm">Nenhum responsável com leads neste recorte.</p>
        ) : (
          <div
            className="max-h-96 overflow-y-auto rounded-b-xl border-t"
            tabIndex={0}
            role="group"
            aria-label="Contagens por corretor"
          >
            <table className="block w-full table-fixed text-sm md:table">
              <thead className="sticky top-0 hidden bg-muted md:table-header-group">
                <tr>
                  {["Corretor", ...colunas].map((c) => (
                    <th
                      key={c}
                      scope="col"
                      className="px-4 py-2 text-right font-medium first:text-left"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="block divide-y md:table-row-group">
                {r.grupos.map((g) => (
                  <tr
                    key={g.responsavel_id}
                    className="block space-y-1 px-4 py-3 md:table-row md:space-y-0"
                  >
                    <th
                      scope="row"
                      className="block text-left font-semibold [overflow-wrap:anywhere] md:table-cell md:px-4 md:py-3"
                    >
                      {r.nomes.get(g.responsavel_id) ?? "Nome indisponível"}
                    </th>
                    {[g.quentes, g.atrasados_quentes, g.sem_proximo_quentes].map((n, i) => (
                      <td
                        key={colunas[i]}
                        className="flex justify-between gap-2 text-right tabular-nums md:table-cell md:px-4 md:py-3"
                      >
                        <span className="text-left md:hidden">{colunas[i]}</span>
                        <strong className="[overflow-wrap:anywhere]">{n}</strong>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
