import { ErrorState } from "@/components/visual/base";
import { resumirAvisos, type AvisoPrazo } from "@/lib/contrato-aviso-prazo";
import type { AvisosPrazoContrato } from "@/components/contratos/useAvisosPrazoContrato";

/** Faixa e selo de vencimento do prazo final (F3 v2, t_64a1823a). Regra e leitura em
 * useAvisosPrazoContrato.ts; aqui só a apresentação. */
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

export function FaixaAvisosPrazoContrato({
  avisos,
  elegivel,
}: {
  avisos: AvisosPrazoContrato;
  elegivel: (userId: string) => boolean;
}) {
  if (!avisos.habilitado) return null;
  if (avisos.status === "erro" || avisos.status === "tentando") {
    // Durante "Tentar de novo" o aviso fica visível, com progresso e botão travado: um toque só,
    // sem leitura duplicada. Nova falha devolve o botão. A região viva (role="alert") é a mesma
    // já montada no erro e não fica sob nenhum aria-busy=true: com ele, o leitor de tela pode
    // adiar o anúncio de "Conferindo…" até o fim da consulta.
    const tentando = avisos.status === "tentando";
    return (
      <div data-testid="aviso-prazo-erro">
        <ErrorState
          retrying={tentando}
          onRetry={() => {
            if (!tentando) void avisos.recarregar();
          }}
        >
          {tentando
            ? "Conferindo os prazos de novo… A lista continua disponível."
            : "Não foi possível conferir os prazos dos contratos. A lista continua disponível."}
        </ErrorState>
      </div>
    );
  }
  if (avisos.status !== "ok") return null;
  const r = resumirAvisos(avisos.linhas, avisos.hoje, elegivel);
  if (r.total === 0) return null;
  return (
    <section
      aria-label="Prazos de contrato"
      data-testid="faixa-aviso-prazo"
      className={`space-y-2 rounded-xl border p-3 text-sm ${
        r.vencido > 0
          ? "border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100"
          : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
      }`}
    >
      <p className="font-medium">Contratos de 60% e 70% com prazo final perto do fim</p>
      <ul className="space-y-1">
        {r.vencido > 0 && (
          <li
            data-testid="faixa-aviso-vencido"
            className="font-semibold text-red-700 dark:text-red-300"
          >
            ● {r.vencido} {plural(r.vencido, "contrato vencido", "contratos vencidos")}
          </li>
        )}
        {r.aviso_30 > 0 && (
          <li data-testid="faixa-aviso-30">
            ● {r.aviso_30} {plural(r.aviso_30, "contrato vence", "contratos vencem")} em até 30 dias
          </li>
        )}
        {r.aviso_60 > 0 && (
          <li data-testid="faixa-aviso-60">
            ● {r.aviso_60} {plural(r.aviso_60, "contrato vence", "contratos vencem")} em 31 a 60
            dias
          </li>
        )}
      </ul>
      <p className="text-xs opacity-80">Os nomes estão marcados na lista abaixo.</p>
    </section>
  );
}

const COR_SELO: Record<AvisoPrazo, string> = {
  vencido: "bg-red-600 text-white dark:bg-red-700",
  aviso_30: "bg-amber-200 text-amber-950 dark:bg-amber-900 dark:text-amber-100",
  aviso_60: "bg-yellow-100 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-200",
};

export function SeloAvisoPrazoContrato({
  avisos,
  userId,
  elegivel,
}: {
  avisos: AvisosPrazoContrato;
  userId: string;
  elegivel: boolean;
}) {
  if (!elegivel) return null;
  const a = avisos.avisoDe(userId);
  if (!a) return null;
  return (
    <span
      data-testid="selo-aviso-prazo"
      data-aviso={a.aviso}
      className={`ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${COR_SELO[a.aviso]}`}
    >
      {a.texto}
    </span>
  );
}
