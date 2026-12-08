import type { SupabaseClient } from "@supabase/supabase-js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContratoSemCreci } from "./ContratoSemCreci";
import { TestemunhasAutomaticas } from "./TestemunhasAutomaticas";
import { podeTrocarTestemunhas, type TestemunhasCaptacao } from "@/lib/exclusive-clicksign";

/** O mesmo cartão montado pela rota de captação, com as duas fontes da trava de envio. */
export function TestemunhasDaCaptacao({
  db,
  captureId,
  testemunhas,
  donos,
  onChange,
  semCreci,
  archived,
  status,
  envelopeAtivo,
}: {
  db: SupabaseClient;
  captureId: string;
  testemunhas: TestemunhasCaptacao;
  donos: string[];
  onChange: (value: TestemunhasCaptacao | null) => void;
  semCreci: boolean;
  archived: boolean;
  status: string;
  envelopeAtivo: boolean;
}) {
  const props = {
    db,
    captureId,
    testemunhas,
    donos,
    onChange,
    podeTrocar: podeTrocarTestemunhas({ archived, status, testemunhas, envelopeAtivo }),
  };
  return (
    <Card data-testid={semCreci ? "card-contrato-sem-creci" : "card-testemunhas-auto"}>
      <CardHeader>
        <CardTitle>{semCreci ? "Corretor no contrato e testemunhas" : "Testemunhas"}</CardTitle>
      </CardHeader>
      <CardContent>
        {semCreci ? <ContratoSemCreci {...props} /> : <TestemunhasAutomaticas {...props} />}
      </CardContent>
    </Card>
  );
}
