import { useState } from "react";
import { Button } from "@/components/ui/button";
import { rotulos } from "@/lib/crm-venda";
import type { Venda, Temperatura } from "@/lib/crm-venda-db";
export function Classificacao({
  lead,
  pode,
  ocupado,
  onSalvar,
}: {
  lead: Venda;
  pode: boolean;
  ocupado: boolean;
  onSalvar: (l: Venda, t: Temperatura) => Promise<void>;
}) {
  const [valor, setValor] = useState(lead.temperatura);
  if (!pode)
    return <p>Temperatura: {lead.temperatura ? rotulos[lead.temperatura] : "Sem classificação"}</p>;
  return (
    <div className="space-y-2">
      <label className="block font-medium">
        Temperatura
        <select
          className="block h-11 w-full rounded-md border bg-background px-2 text-base"
          value={valor ?? ""}
          disabled={ocupado}
          onChange={(e) => setValor((e.target.value || null) as Temperatura)}
        >
          <option value="">Sem classificação</option>
          {Object.entries(rotulos).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {ocupado ? (
        <span role="status">Salvando…</span>
      ) : (
        valor !== lead.temperatura && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setValor(lead.temperatura)}>
              Cancelar
            </Button>
            <Button onClick={() => void onSalvar(lead, valor)}>Salvar temperatura</Button>
          </div>
        )
      )}
    </div>
  );
}
