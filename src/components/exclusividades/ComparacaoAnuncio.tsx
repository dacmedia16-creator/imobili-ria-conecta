import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDateBR } from "@/lib/exclusive-captures";
import { PORTAL_CURTO, portaisTexto, type ListingSeen } from "@/lib/feedback-captacao";
import { comparar, type Imovel, type conferir } from "./conferencia-anuncio";
import { DadosSite } from "./SugestoesSite";
import type { SiteSuggestion } from "@/lib/remax-site";

export function Metricas({
  dados,
}: {
  dados: Pick<ListingSeen, "portals" | "views"> & { contacts?: number | null };
}) {
  const portais = portaisTexto(dados.portals.filter((p) => Object.hasOwn(PORTAL_CURTO, p)));
  return (
    <p>
      {[
        portais,
        dados.views != null && `${dados.views.toLocaleString("pt-BR")} visualizações`,
        dados.contacts != null && `${dados.contacts.toLocaleString("pt-BR")} contatos`,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}
export function Coleta({
  seen,
  code,
  segunda,
}: {
  seen: ListingSeen | null;
  code: string;
  segunda: string;
}) {
  return seen ? (
    <div>
      {seen.listing_code !== code && (
        <p>
          Código na coleta: <span className="font-mono">{seen.listing_code}</span>
        </p>
      )}
      Coleta dos portais em {formatDateBR(seen.collected_on)}
      <Metricas dados={seen} />
    </div>
  ) : (
    <p>Sem coleta deste anúncio. Próxima segunda: {formatDateBR(segunda)}.</p>
  );
}
export type Consulta = Awaited<ReturnType<typeof conferir>>;
export type Escolha = {
  code: string;
  origem: "site" | "livre" | "manual" | "pedido";
  item?: SiteSuggestion;
  coleta: string | null;
};
export function ComparacaoAnuncio({
  escolha,
  imovel,
  consulta,
  erro,
  gestor,
  cancelar,
  repetir,
  confirmar,
}: {
  escolha: Escolha;
  imovel: Imovel;
  consulta?: Consulta;
  erro: string;
  gestor: boolean;
  cancelar: () => void;
  repetir: () => void;
  confirmar: () => void;
}) {
  const [ateste, setAteste] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    titulo.current?.focus();
  }, []);
  const { code, item, coleta, origem } = escolha;
  const { linhas, avisos } = comparar(imovel, item);
  const espera = consulta && !consulta.proprio && !gestor;
  const permitido = !avisos.length || ateste;
  return (
    <section className="space-y-3 @container">
      <h3
        className="scroll-mt-24 text-xl font-semibold focus:outline-2 focus:outline-primary"
        tabIndex={-1}
        ref={titulo}
      >
        É o mesmo imóvel?
      </h3>
      <p>
        Anúncio <strong className="font-mono">{code}</strong>
      </p>
      {erro ? (
        <>
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-950">
            {erro}
          </p>
          <Button type="button" onClick={repetir}>
            Tentar de novo
          </Button>
        </>
      ) : !consulta ? (
        <p role="status">Conferindo o anúncio…</p>
      ) : (
        <>
          <table
            className="block w-full rounded-xl border text-left @min-[17rem]:table @min-[17rem]:table-fixed"
            aria-label="Comparar imóveis"
          >
            <thead className="sr-only bg-muted @min-[17rem]:not-sr-only @min-[17rem]:table-header-group">
              <tr>
                {["Captação", "Anúncio"].map((t) => (
                  <th className="p-2" scope="col" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="block @min-[17rem]:table-row-group">
              {linhas.map((l) => (
                <tr
                  key={l.campo}
                  className={
                    l.difere
                      ? "block border-t bg-amber-50 text-amber-950 @min-[17rem]:table-row"
                      : "block border-t @min-[17rem]:table-row"
                  }
                >
                  {[l.a, l.b].map((v, i) => (
                    <td key={i} className="block p-2 align-top @min-[17rem]:table-cell">
                      <span className="block text-sm font-semibold">
                        <span className="@min-[17rem]:hidden">{i ? "Anúncio" : "Captação"} · </span>
                        {l.campo}
                      </span>
                      {v || "Não informado"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {item ? (
            <DadosSite item={item} coleta={coleta} resumo />
          ) : (
            <p>Procure no portal pelo código.</p>
          )}
          <Coleta seen={consulta.seen} code={code} segunda={consulta.segunda} />
          <p>Código e visualizações não comprovam que é o mesmo imóvel.</p>
          {avisos.length > 0 && (
            <div className="space-y-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-amber-950">
              <strong>Atenção: dados insuficientes. Confira no portal. Na dúvida, cancele.</strong>
              <p>{avisos.join(" ")}</p>
              <p>Se não puder conferir, cancele e volte depois.</p>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-primary"
                  checked={ateste}
                  onChange={(e) => setAteste(e.target.checked)}
                />
                Conferi o imóvel e o número do anúncio no portal.
              </label>
            </div>
          )}
          {espera && <p>O Feedback fica aguardando a confirmação do gestor.</p>}
          <Button
            type="button"
            disabled={!permitido}
            onClick={() => {
              if (permitido) confirmar();
            }}
          >
            {origem === "pedido"
              ? "Confirmar anúncio"
              : espera
                ? "Enviar para o gestor confirmar"
                : "Confirmar e ligar"}
          </Button>
        </>
      )}
      <div>
        <Button type="button" variant="outline" onClick={cancelar}>
          Cancelar
        </Button>
      </div>
    </section>
  );
}
