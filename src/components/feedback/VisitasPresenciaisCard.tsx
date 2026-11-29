import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtMedia, type VisitasResumo } from "@/lib/owner-feedback-visitas";
import { fmtDataBr, type ReportPeriod } from "@/lib/paid-traffic";

/**
 * Visitas presenciais do Visita MAX no período do relatório (t_d3ea95ad): quantas, média das notas e os
 * comentários já revisados pelo corretor no Visita. Não mostra quem visitou nem o corretor da visita.
 */
export function VisitasPresenciaisCard({
  resumo,
  periodo,
}: {
  resumo: VisitasResumo;
  periodo: ReportPeriod;
}) {
  const comNota = resumo.medias.filter((m) => m.media != null);
  return (
    <Card data-testid="feedback-visitas">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>Visitas presenciais (Visita MAX)</span>
          <span className="text-sm font-normal text-muted-foreground">
            {fmtDataBr(periodo.de)} a {fmtDataBr(periodo.ate)}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div>
          <span className="font-medium">{resumo.visitas}</span>{" "}
          {resumo.visitas === 1 ? "visita" : "visitas"} ·{" "}
          <span className="font-medium">{resumo.pesquisas}</span>{" "}
          {resumo.pesquisas === 1 ? "pesquisa respondida" : "pesquisas respondidas"}
          {resumo.media != null && (
            <>
              {" "}
              · nota média <span className="font-medium">{fmtMedia(resumo.media)}</span> de 5
            </>
          )}
        </div>
        {comNota.length > 0 && (
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4">
            {comNota.map((m) => (
              <div key={m.label} className="flex justify-between gap-2 rounded border px-2 py-1">
                <span className="text-muted-foreground">{m.label}</span>
                <span className="font-medium">{fmtMedia(m.media)}</span>
              </div>
            ))}
          </div>
        )}
        {resumo.comentarios.length > 0 && (
          <ul className="space-y-1">
            {resumo.comentarios.map((c, i) => (
              <li key={i} className="rounded-md bg-muted p-2 text-muted-foreground">
                “{c}”
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Vêm do Visita MAX: visitas do imóvel escolhido na lista ou com endereço igual a um único
          anúncio. Comentários só aparecem depois que o corretor revisa e libera no Visita. Quem
          visitou não é identificado.
        </p>
      </CardContent>
    </Card>
  );
}
