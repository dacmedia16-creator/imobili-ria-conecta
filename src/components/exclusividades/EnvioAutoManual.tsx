import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  BOTAO_CONFIRMA_SIM,
  BOTAO_CONFIRMA_VOLTAR,
  BOTAO_CONTINUAR,
  BOTAO_DATA_ERRADA,
  BOTAO_ENVIAR_GESTOR,
  CONFIRMA_DATA_ERRADA,
  PREVIA_GESTOR_AGUARDA,
  PREVIA_GESTOR_APROVA,
  TEXTO_CONTRATO_MUDOU,
  mensagensAuto,
  type TelaAuto,
} from "@/lib/captacao-auto-textos";
import type { LeituraMostrada } from "@/lib/captacao-auto-db";

/**
 * Envio do cadastro manual com a imobiliária no modo `valendo` (F2, cartão t_e37cca2b; SPEC t_29c5d321 §5).
 * "Hub pensado para o corretor": uma coluna, mensagem acima do botão, botões de 48px, e "Enviar para o gestor"
 * sempre visível. Só a–d desligam o Enviar (decisão B); avisos e motivos só informam.
 * A data lida não é editável aqui: só aparece um campo quando a leitura não tem data (caso a).
 * "A data está errada" fixa o contrato e a versão da leitura MOSTRADOS no primeiro toque; se a leitura mudar com a
 * confirmação aberta, a confirmação é cancelada (e o banco confere de novo os dois).
 * Fora de `valendo` não desenha nada (a tela continua a de hoje).
 * Fatia 2 da SPEC t_1877a57d (§4 item 2): frase fixa logo acima de "Enviar para o gestor" dizendo, ANTES do toque,
 * se a captação será aprovada com selo ou vai ficar aguardando o gestor (bloqueio a–d, sem leitura, data contestada).
 */
export function PreviaGestor({ aguarda }: { aguarda: boolean }) {
  return (
    <p data-testid="auto-previa-gestor" className="text-sm text-muted-foreground">
      {aguarda ? PREVIA_GESTOR_AGUARDA : PREVIA_GESTOR_APROVA}
    </p>
  );
}
export function EnvioAutoManual({
  tela,
  busy,
  rotuloEnviar,
  pendencias,
  faltamDocumentos = false,
  hoje,
  onEnviar,
  onInformarData,
  onEnviarGestor,
}: {
  tela: TelaAuto | null;
  busy: boolean;
  rotuloEnviar: string;
  /** Pendências do formulário (ex.: Plano de Marketing): também desligam o Enviar principal. */
  pendencias: number;
  /** Documentos também são necessários para encaminhar ao gestor. */
  faltamDocumentos?: boolean;
  hoje: string;
  onEnviar: () => void;
  onInformarData: (data: string) => void;
  /** null = "Enviar para o gestor"; leitura mostrada = "A data está errada" daquela leitura. */
  onEnviarGestor: (mostrada: LeituraMostrada | null) => void;
}) {
  const [data, setData] = useState("");
  const [confirmando, setConfirmando] = useState<LeituraMostrada | null>(null);
  const [mudou, setMudou] = useState(false);
  const docAtual = tela?.document_id ?? null;
  const leituraAtual = tela?.leitura_em ?? null;
  useEffect(() => {
    // Releitura/troca de arquivo com a confirmação aberta: cancela (nunca contesta o contrato novo).
    if (
      confirmando &&
      (confirmando.documentId !== docAtual || confirmando.leituraEm !== leituraAtual)
    ) {
      setConfirmando(null);
      setMudou(true);
    }
  }, [confirmando, docAtual, leituraAtual]);
  if (!tela || tela.modo !== "valendo" || !tela.manual) return null;
  const m = mensagensAuto(tela.avaliacao);
  const grande = "h-12 w-full text-base";
  return (
    <div className="space-y-3" data-testid="envio-auto">
      {m.bloqueios.map((b) => (
        <p
          key={b.codigo}
          role="alert"
          data-testid={`auto-bloqueio-${b.codigo}`}
          className="flex gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{b.texto}</span>
        </p>
      ))}
      {m.pedeData && (
        <div className="space-y-2" data-testid="auto-informar-data">
          <Label htmlFor="auto-data">Data de assinatura que aparece no contrato</Label>
          <Input
            id="auto-data"
            type="date"
            className="h-12 w-full text-base"
            min="2000-01-01"
            max={hoje}
            value={data}
            onChange={(e) => setData(e.target.value)}
          />
          <Button
            className={grande}
            variant="secondary"
            disabled={busy || !data}
            onClick={() => onInformarData(data)}
          >
            {BOTAO_CONTINUAR}
          </Button>
        </div>
      )}
      {m.avisos.map((a) => (
        <p
          key={a.codigo}
          data-testid={`auto-aviso-${a.codigo}`}
          className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{a.texto}</span>
        </p>
      ))}
      {m.tudoCerto && !faltamDocumentos && (
        <p
          data-testid="auto-tudo-certo"
          className="flex gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{m.tudoCerto}</span>
        </p>
      )}
      <Button
        className={grande}
        data-testid="auto-enviar"
        disabled={busy || !m.podeEnviar || pendencias > 0}
        onClick={onEnviar}
      >
        {rotuloEnviar}
      </Button>
      {mudou && !confirmando && (
        <p role="status" data-testid="auto-contrato-mudou" className="text-sm text-amber-900">
          {TEXTO_CONTRATO_MUDOU}
        </p>
      )}
      {confirmando ? (
        <div
          className="space-y-2 rounded-md border p-3 text-sm"
          role="group"
          data-testid="auto-confirma-data"
        >
          <p>{CONFIRMA_DATA_ERRADA}</p>
          <Button
            className={grande}
            disabled={busy || faltamDocumentos}
            onClick={() => {
              const fixada = confirmando;
              setConfirmando(null);
              onEnviarGestor(fixada);
            }}
          >
            {BOTAO_CONFIRMA_SIM}
          </Button>
          <Button className={grande} variant="outline" onClick={() => setConfirmando(null)}>
            {BOTAO_CONFIRMA_VOLTAR}
          </Button>
        </div>
      ) : (
        m.mostraDataErrada && (
          <Button
            className={grande}
            variant="ghost"
            disabled={busy}
            data-testid="auto-data-errada"
            onClick={() => {
              setMudou(false);
              setConfirmando({ documentId: docAtual, leituraEm: leituraAtual });
            }}
          >
            {BOTAO_DATA_ERRADA}
          </Button>
        )
      )}
      <PreviaGestor aguarda={m.bloqueios.length > 0} />
      <Button
        className={grande}
        variant="outline"
        disabled={busy || faltamDocumentos}
        data-testid="auto-enviar-gestor"
        onClick={() => onEnviarGestor(null)}
      >
        {BOTAO_ENVIAR_GESTOR}
      </Button>
    </div>
  );
}
