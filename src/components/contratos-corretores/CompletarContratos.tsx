/**
 * Contrato do corretor v2 — F2 (t_070d6985; SPEC t_3fcef02a §5 item 1): "Completar contratos" dentro de Usuários.
 * Mesma leitura (`contratos_corretores_listar`) e mesmo diálogo (`EditarPercentual`) do relatório
 * /contratos-corretores; só quem tem a permissão de criar usuário (admin/super_admin) monta este bloco, e o banco
 * confere de novo. Começa fechado: nada é lido até tocar em "Completar contratos".
 * `versao`: a tela que hospeda soma 1 quando muda quem entra na lista (ativar/desativar, trocar papel). Com a lista
 * aberta, lista, filtro e contagens são relidos na hora; só a resposta da leitura MAIS RECENTE vale (uma resposta
 * antiga que chegue depois é descartada), para nunca oferecer Completar a quem saiu.
 */
import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { dataContratoPt } from "@/components/ContratoUsuarioCampos";
import { EditarPercentual, type AlvoPercentual } from "./EditarPercentual";
import { PERCENTUAIS, temPrazoFinal, type Percentual } from "@/lib/contrato-percentual";

type Linha = AlvoPercentual & {
  pendente: boolean;
  sem_percentual: boolean;
  sem_prazo_final: boolean;
};
type Pendencias = { sem_percentual: number; sem_prazo_final: number; sem_data_inicio: number };
type Filtro = "todas" | "sem_percentual" | "sem_prazo_final" | "sem_data_inicio";

const data = (v: unknown) => v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
const contagem = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
function lerResposta(r: unknown): { linhas: Linha[]; pendencias: Pendencias } | null {
  const x = r as { corretores?: unknown; pendencias?: Pendencias } | null;
  if (!x || !Array.isArray(x.corretores) || !x.pendencias) return null;
  const p = x.pendencias;
  if (!contagem(p.sem_percentual) || !contagem(p.sem_prazo_final) || !contagem(p.sem_data_inicio))
    return null;
  const linhas: Linha[] = [];
  for (const c of x.corretores as Record<string, unknown>[]) {
    const pct = c?.percentual as Percentual | null;
    if (
      !c ||
      typeof c.user_id !== "string" ||
      typeof c.nome !== "string" ||
      !data(c.data_contrato) ||
      !data(c.prazo_final) ||
      !(pct === null || (PERCENTUAIS as readonly number[]).includes(pct)) ||
      (c.prazo_final !== null && !temPrazoFinal(pct)) ||
      typeof c.pendente !== "boolean" ||
      typeof c.sem_percentual !== "boolean" ||
      typeof c.sem_prazo_final !== "boolean"
    )
      return null;
    linhas.push({
      user_id: c.user_id,
      nome: c.nome,
      data_contrato: c.data_contrato as string | null,
      prazo_meses: (c.prazo_meses as number | null) ?? null,
      percentual: pct,
      prazo_final: c.prazo_final as string | null,
      pendente: c.pendente,
      sem_percentual: c.sem_percentual,
      sem_prazo_final: c.sem_prazo_final,
    });
  }
  return { linhas, pendencias: p };
}
const falta = (c: Linha) => c.pendente || c.sem_percentual || c.sem_prazo_final;
const FILTROS: [Exclude<Filtro, "todas">, string, (c: Linha) => boolean][] = [
  ["sem_percentual", "Sem percentual", (c) => c.sem_percentual],
  ["sem_prazo_final", "60/70 sem prazo", (c) => c.sem_prazo_final],
  ["sem_data_inicio", "Sem data de início", (c) => c.pendente],
];

export function CompletarContratos({
  db,
  aoMudar,
  versao = 0,
}: {
  db: SupabaseClient;
  /** Muda quando a população da lista muda fora daqui (ex.: Usuários ativou/desativou/trocou papel). */
  versao?: number;
  /** Algo foi gravado: a tela que hospeda relê o que depende do contrato (ex.: faixa de pendentes). */
  aoMudar?: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [estado, setEstado] = useState<"carregando" | "ok" | "erro">("carregando");
  const [dados, setDados] = useState<{ linhas: Linha[]; pendencias: Pendencias } | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [tentativa, setTentativa] = useState(0);
  const [editando, setEditando] = useState<AlvoPercentual | null>(null);
  const [salvo, setSalvo] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    // Cada leitura tem o seu "ativo": quando outra começa (tentativa/versão nova), esta é descartada ao voltar.
    let ativo = true;
    setEstado("carregando");
    void (async () => {
      try {
        const { data: r, error } = await db.rpc("contratos_corretores_listar", {
          _de: null,
          _ate: null,
          _equipe: null,
          _so_pendentes: false,
        });
        if (!ativo) return;
        const lido = error ? null : lerResposta(r);
        setDados(lido);
        setEstado(lido ? "ok" : "erro");
      } catch {
        if (ativo) {
          setDados(null);
          setEstado("erro");
        }
      }
    })();
    return () => {
      ativo = false;
    };
  }, [aberto, tentativa, versao, db]);

  const regra = FILTROS.find(([k]) => k === filtro)?.[2];
  // "Todas" = quem ainda tem algo a completar; os filtros mostram cada pendência (contagem do banco).
  const linhas = (dados?.linhas ?? []).filter((c) => (regra ? regra(c) : falta(c)));

  return (
    <section
      aria-label="Completar contratos"
      data-testid="completar-contratos"
      className="space-y-3 rounded-xl border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Completar contratos</h2>
          <p className="text-sm text-muted-foreground">
            Início, percentual e prazo final dos corretores.
          </p>
        </div>
        <Button
          type="button"
          variant={aberto ? "outline" : "default"}
          className="min-h-12 w-full sm:w-auto"
          aria-expanded={aberto}
          data-testid="abrir-completar-contratos"
          onClick={() => {
            setAberto((v) => !v);
            setSalvo(null);
          }}
        >
          {aberto ? "Fechar lista" : "Ver lista"}
        </Button>
      </div>
      {aberto && estado === "carregando" && (
        <p className="text-sm text-muted-foreground">Carregando os contratos…</p>
      )}
      {aberto && estado === "erro" && (
        <div role="alert" className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3">
          <p className="text-sm">Não consegui carregar os contratos.</p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => setTentativa((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      )}
      {aberto && estado === "ok" && dados && (
        <>
          <div role="group" aria-label="Pendências do contrato" className="flex flex-wrap gap-2">
            {FILTROS.map(([k, rotulo]) => (
              <button
                key={k}
                type="button"
                aria-pressed={filtro === k}
                onClick={() => setFiltro((f) => (f === k ? "todas" : k))}
                className={`min-h-11 rounded-full border px-4 text-sm font-medium ${filtro === k ? "bg-blue-700 text-white" : "bg-white"}`}
              >
                {rotulo} ({dados.pendencias[k]})
              </button>
            ))}
          </div>
          {salvo && (
            <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm">
              Contrato de {salvo} salvo.
            </p>
          )}
          {linhas.length === 0 ? (
            <p className="rounded-lg border p-4 text-center text-sm" data-testid="ninguem-pendente">
              Ninguém pendente.
            </p>
          ) : (
            <ul className="space-y-2" data-testid="lista-completar">
              {linhas.map((c) => (
                <li key={c.user_id} className="rounded-lg border p-3">
                  <strong>{c.nome}</strong>
                  <div className="text-sm text-muted-foreground">
                    {c.data_contrato
                      ? `Início: ${dataContratoPt(c.data_contrato)}`
                      : "Sem data de início"}
                    {" · "}
                    {c.percentual ? `${c.percentual}%` : "Sem percentual"}
                    {temPrazoFinal(c.percentual)
                      ? ` · ${c.prazo_final ? `Prazo final ${dataContratoPt(c.prazo_final)}` : "Falta o prazo final"}`
                      : ""}
                  </div>
                  <Button
                    type="button"
                    className="mt-2 min-h-12 w-full"
                    aria-label={`Completar o contrato de ${c.nome}`}
                    onClick={() => {
                      setSalvo(null);
                      setEditando({
                        user_id: c.user_id,
                        nome: c.nome,
                        data_contrato: c.data_contrato,
                        prazo_meses: c.prazo_meses,
                        percentual: c.percentual,
                        prazo_final: c.prazo_final,
                      });
                    }}
                  >
                    Completar
                  </Button>
                </li>
              ))}
            </ul>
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
            if (gravou) {
              setTentativa((n) => n + 1);
              aoMudar?.();
            }
          }}
          aoSalvar={(nome) => {
            setEditando(null);
            setSalvo(nome);
            setTentativa((n) => n + 1);
            aoMudar?.();
          }}
        />
      )}
    </section>
  );
}
