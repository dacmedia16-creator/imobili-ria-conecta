import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dataLocal } from "./conferencia-anuncio";
import { resumoSugestao, type SiteSuggestion } from "@/lib/remax-site";

export function DadosSite({
  item: s,
  coleta,
  resumo = false,
}: {
  item: SiteSuggestion;
  coleta: string | null;
  resumo?: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {!resumo && <strong className="font-mono">{s.code}</strong>}
        <span
          className={`rounded px-2 py-1 text-sm font-semibold ${s.confianca === "alta" ? "bg-emerald-100 text-emerald-950" : "bg-amber-100 text-amber-950"}`}
        >
          {s.confianca === "alta" ? "Muito provável" : "Possível"}
        </span>
      </div>
      {!resumo && (
        <p>
          <strong>
            {[s.rua, s.numero].filter(Boolean).join(", ") || "Endereço não informado no site"}
          </strong>
          <br />
          {[s.bairro, s.cidade].filter(Boolean).join(" · ")}
        </p>
      )}
      <p>{resumoSugestao(s)}</p>
      {s.motivos.length > 0 && <p>Por quê: {s.motivos.join(", ")}.</p>}
      {coleta && <p>Site lido em {dataLocal(coleta)}</p>}
      {s.url ? (
        <a
          className="inline-flex min-h-11 items-center gap-2 text-primary underline"
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Ver no site <ExternalLink size={16} />
        </a>
      ) : (
        <p>Procure no portal pelo código.</p>
      )}
    </div>
  );
}
export function SugestoesSite({
  items,
  coleta,
  onEscolher,
}: {
  items: SiteSuggestion[];
  coleta: string | null;
  onEscolher: (c: string, el: HTMLButtonElement) => void;
}) {
  return (
    <section data-testid="sugestoes-site" className="space-y-3">
      <h3 className="font-semibold">Sugestões da RE/MAX</h3>
      {!items.length && (
        <p>Nenhuma sugestão do site. Confira outros anúncios ou digite o código.</p>
      )}
      {items.map((s, i) => (
        <article key={i} className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <DadosSite item={s} coleta={coleta} />
          <Button type="button" onClick={(e) => onEscolher(s.code, e.currentTarget)}>
            Conferir este anúncio
          </Button>
        </article>
      ))}
    </section>
  );
}
