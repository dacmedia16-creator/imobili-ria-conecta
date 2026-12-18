// Locação — campos "Haverá isenção?" e "Dia de vencimento" (botões) da seção Prazo e vencimento (t_0ee44044).
// Componente separado para manter LocacaoDocumentacao.tsx mínimo. Celular primeiro: botões grandes, quebram linha.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  botaoVencimento,
  DIAS_VENCIMENTO,
  diaOutroOk,
  isencaoMesesOk,
  isencaoSalva,
  MSG_DIA_INVALIDO,
  MSG_ISENCAO_INVALIDA,
  valorAoEscolherIsencao,
} from "@/lib/locacao-prazo";

type Props = {
  valor: string;
  editavel: boolean;
  onChange?: (v: string) => void;
};

const BTN = "min-h-11 min-w-11 px-4";

export function IsencaoMultaCampo({ valor, editavel, onChange }: Props) {
  // "" = ainda sem resposta; "nao" só vale depois de clicar (vazio gravado = sem cláusula, igual a "não").
  const [escolha, setEscolha] = useState<"sim" | "nao" | "">(isencaoSalva(valor));
  const sim = escolha === "sim" || (escolha === "" && isencaoSalva(valor) === "sim");
  const invalido = sim && valor.trim() !== "" && !isencaoMesesOk(valor);
  const escolher = (s: boolean) => {
    setEscolha(s ? "sim" : "nao");
    onChange?.(valorAoEscolherIsencao(s, valor));
  };
  return (
    <div className="space-y-2 sm:col-span-2" data-testid="isencao-multa">
      <Label className="text-xs">Haverá isenção da multa rescisória?</Label>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Haverá isenção da multa rescisória?"
      >
        <Button
          type="button"
          className={BTN}
          variant={sim ? "default" : "outline"}
          aria-pressed={sim}
          disabled={!editavel}
          onClick={() => escolher(true)}
        >
          Sim
        </Button>
        <Button
          type="button"
          className={BTN}
          variant={escolha === "nao" ? "default" : "outline"}
          aria-pressed={escolha === "nao"}
          disabled={!editavel}
          onClick={() => escolher(false)}
        >
          Não
        </Button>
      </div>
      {sim && (
        <div className="space-y-1">
          <Label htmlFor="ct-isencao_multa_meses" className="text-xs">
            Isenção após quantos meses
          </Label>
          <Input
            id="ct-isencao_multa_meses"
            inputMode="numeric"
            className="w-28"
            disabled={!editavel}
            value={valor}
            aria-invalid={invalido || undefined}
            onChange={(e) => onChange?.(e.target.value.replace(/\D/g, "").slice(0, 3))}
          />
          {invalido && <p className="text-xs text-destructive">{MSG_ISENCAO_INVALIDA}</p>}
        </div>
      )}
    </div>
  );
}

export function DiaVencimentoCampo({ valor, editavel, onChange }: Props) {
  const marcado = botaoVencimento(valor);
  const [outro, setOutro] = useState(marcado === "outro");
  const modoOutro = outro || marcado === "outro";
  const invalido = modoOutro && valor.trim() !== "" && !diaOutroOk(valor);
  return (
    <div className="space-y-2 sm:col-span-2" data-testid="dia-vencimento">
      <Label className="text-xs">Dia de vencimento</Label>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Dia de vencimento">
        {DIAS_VENCIMENTO.map((dia) => (
          <Button
            key={dia}
            type="button"
            className={BTN}
            variant={!modoOutro && marcado === String(dia) ? "default" : "outline"}
            aria-pressed={!modoOutro && marcado === String(dia)}
            disabled={!editavel}
            onClick={() => {
              setOutro(false);
              onChange?.(String(dia));
            }}
          >
            {dia}
          </Button>
        ))}
        <Button
          type="button"
          className={BTN}
          variant={modoOutro ? "default" : "outline"}
          aria-pressed={modoOutro}
          disabled={!editavel}
          onClick={() => {
            setOutro(true);
            // Sai do botão marcado para digitar outro dia (valor inválido barra o envio até corrigir).
            if (marcado !== "outro") onChange?.("");
          }}
        >
          Outro
        </Button>
      </div>
      {modoOutro && (
        <div className="space-y-1">
          <Label htmlFor="ct-dia_vencimento" className="text-xs">
            Qual dia? (1 a 28)
          </Label>
          <Input
            id="ct-dia_vencimento"
            inputMode="numeric"
            className="w-28"
            disabled={!editavel}
            value={valor}
            aria-invalid={invalido || undefined}
            onChange={(e) => onChange?.(e.target.value.slice(0, 3))}
          />
          {invalido && <p className="text-xs text-destructive">{MSG_DIA_INVALIDO}</p>}
        </div>
      )}
    </div>
  );
}
