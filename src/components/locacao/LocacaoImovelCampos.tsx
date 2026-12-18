// Locação — "Imóvel locado" (t_c88381bb): detalhe da vaga (botões) e "Anexar foto da conta" (câmera/galeria no celular).
// Componente separado para manter LocacaoDocumentacao.tsx mínimo.
import { Camera } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VAGA_COBERTURA, VAGA_USO, faltasVaga } from "@/lib/locacao-vagas";

const BTN = "min-h-11 min-w-11 rounded-md border px-4 text-sm";

function Opcoes<T extends string>({
  rotulo,
  opcoes,
  valor,
  editavel,
  testid,
  onChange,
}: {
  rotulo: string;
  opcoes: Record<T, string>;
  valor: string;
  editavel: boolean;
  testid: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1" data-testid={testid}>
      <Label className="text-xs">{rotulo}</Label>
      <div className="flex flex-wrap gap-2" role="group" aria-label={rotulo}>
        {(Object.keys(opcoes) as T[]).map((k) => (
          <button
            key={k}
            type="button"
            disabled={!editavel}
            aria-pressed={valor === k}
            data-testid={`${testid}-${k}`}
            className={`${BTN} ${valor === k ? "border-primary bg-primary text-primary-foreground" : "bg-background"}`}
            onClick={() => onChange(k)}
          >
            {opcoes[k]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Aparece quando há vaga (campo de vagas preenchido e sem "não possui"). Rotativa não exige número. */
export function VagaDetalhe({
  valores,
  editavel,
  onChange,
}: {
  valores: Record<string, string>;
  editavel: boolean;
  onChange?: (k: string, v: string) => void;
}) {
  const faltas = faltasVaga(valores);
  return (
    <div className="space-y-3 sm:col-span-2" data-testid="vaga-detalhe">
      <Opcoes
        rotulo="A vaga é coberta ou descoberta?"
        opcoes={VAGA_COBERTURA}
        valor={valores.imv_vaga_cobertura ?? ""}
        editavel={editavel}
        testid="vaga-cobertura"
        onChange={(v) => onChange?.("imv_vaga_cobertura", v)}
      />
      <Opcoes
        rotulo="A vaga é fixa ou rotativa?"
        opcoes={VAGA_USO}
        valor={valores.imv_vaga_uso ?? ""}
        editavel={editavel}
        testid="vaga-uso"
        onChange={(v) => onChange?.("imv_vaga_uso", v)}
      />
      <div className="space-y-1">
        <Label htmlFor="ct-imv_vaga_numero" className="text-xs">
          Número da vaga{valores.imv_vaga_uso === "rotativa" ? " (opcional)" : ""}
        </Label>
        <Input
          id="ct-imv_vaga_numero"
          disabled={!editavel}
          maxLength={20}
          value={valores.imv_vaga_numero ?? ""}
          onChange={(e) => onChange?.("imv_vaga_numero", e.target.value)}
        />
      </div>
      {faltas.length > 0 && (
        <p className="text-xs text-amber-700" data-testid="vaga-faltas">
          Falta: {faltas.join("; ")}.
        </p>
      )}
    </div>
  );
}

/** Botão "Anexar foto da conta" (celular: câmera ou galeria). Mostra ✓ quando já há foto. */
export function FotoContaBotao({
  item,
  anexada,
  editavel,
  ocupado,
  onAnexar,
}: {
  item: string;
  anexada: boolean;
  editavel: boolean;
  ocupado?: boolean;
  onAnexar?: (item: string, arquivo: File | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-xs" data-testid={`foto-conta-${item}`}>
      {anexada ? (
        <span className="text-emerald-700">✓ foto anexada</span>
      ) : (
        <span className="text-amber-700">falta {item.toLowerCase().replace("foto", "foto")}</span>
      )}
      {editavel && (
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 font-semibold text-primary">
          <Camera className="h-4 w-4" /> {anexada ? "Anexar outra" : "Anexar foto da conta"}
          <input
            type="file"
            className="sr-only"
            accept="image/*,.pdf"
            disabled={ocupado}
            onChange={(e) => {
              onAnexar?.(item, e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
    </div>
  );
}
