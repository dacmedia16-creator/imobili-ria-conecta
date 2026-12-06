/**
 * PR3b (SPEC t_9394be96, item 3; cartão t_07a05e76): bloco do gestor na captação, extraído de exclusividades.$id.tsx.
 * Não existe mais botão de aprovação: assinou -> aprovada automaticamente (Clicksign, cadastro manual ou o assinado
 * anexado aqui pelo gestor com a data). Ficam:
 *  - CartaoConferenciaGestor: conferência ANTES da assinatura (pergunta 1): anexar o assinado de fora da Clicksign com
 *    a data (aprova na hora) e devolver ao corretor com motivo;
 *  - CartaoDesfazerAprovada: só o ADMIN desfaz uma aprovada (volta a "devolvida"), com motivo e sem venda ativa;
 *  - CartaoCorrigirDataAssinatura: dentro de "Corrigir dados", admin ou gestor/TL da equipe corrige a data, com motivo.
 * O banco decide tudo de novo (exclusive_transition, exclusive_anexar_assinado_externo,
 * exclusive_corrigir_data_assinatura); aqui só mostra o que a pessoa pode fazer.
 */
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { erroDataAssinatura, DATA_ASSINATURA_MINIMA } from "@/lib/captacao-sem-aprovacao";
import { AVISO_SEM_ASSINADO } from "@/lib/captacoes-painel";

export function CartaoConferenciaGestor({
  status,
  hoje,
  busy,
  temGerado,
  temAssinado,
  dossieMissing,
  instrucoes,
  avisoClicksign,
  registrarEnvioExterno,
  reason,
  onReason,
  onDevolver,
  onAnexarExterno,
  onVerPlano,
  dicaDataPdf,
}: {
  status: string;
  hoje: string;
  busy: boolean;
  temGerado: boolean;
  temAssinado: boolean;
  dossieMissing: boolean;
  instrucoes: ReactNode;
  avisoClicksign: string;
  /** Botão "Registrar envio para assinatura externa" (sem Clicksign). null = não mostra. */
  registrarEnvioExterno: ReactNode;
  reason: string;
  onReason: (v: string) => void;
  onDevolver: () => void;
  onAnexarExterno: (arquivo: File, data: string) => void;
  onVerPlano: () => void;
  dicaDataPdf?: ReactNode;
}) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [data, setData] = useState("");
  const erroData = erroDataAssinatura(data, hoje);
  return (
    <Card data-testid="cartao-gestor-conferencia">
      <CardHeader>
        <CardTitle>Conferência do gestor</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm">{instrucoes}</p>
        <p className="text-sm text-muted-foreground" data-testid="aprovacao-automatica-info">
          Quando todos assinarem na Clicksign, a captação é aprovada automaticamente. Se o contrato
          foi assinado fora da Clicksign, anexe o PDF assinado com a data de assinatura: a captação
          é aprovada na hora.
        </p>
        {dossieMissing && (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
            O Plano de Marketing é obrigatório e está sem ações marcadas. Devolva ao corretor para
            marcar.{" "}
            <button
              type="button"
              className="font-medium text-primary underline"
              onClick={onVerPlano}
            >
              Ver Plano de Marketing
            </button>
          </p>
        )}
        {registrarEnvioExterno}
        {!temAssinado && (
          <p
            role="status"
            data-testid="aviso-sem-assinado"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            {AVISO_SEM_ASSINADO}
          </p>
        )}
        {temGerado && !temAssinado && (
          <div className="space-y-2 rounded-md border p-3" data-testid="anexar-assinado-externo">
            <p className="text-sm font-medium">Assinado fora da Clicksign</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="assinado-externo">Contrato assinado (PDF)</Label>
                <Input
                  id="assinado-externo"
                  type="file"
                  accept="application/pdf"
                  className="w-64"
                  onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="assinado-externo-data">Data de assinatura</Label>
                <Input
                  id="assinado-externo-data"
                  type="date"
                  className="w-44"
                  min={DATA_ASSINATURA_MINIMA}
                  max={hoje}
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                />
              </div>
              <Button
                disabled={busy || !arquivo || !!erroData}
                title={erroData ?? undefined}
                onClick={() => onAnexarExterno(arquivo!, data)}
              >
                Anexar assinado
              </Button>
            </div>
            {dicaDataPdf}
            {data && erroData && <p className="text-xs text-destructive">{erroData}</p>}
          </div>
        )}
        {status === "em_assinatura" && (
          <p className="text-xs text-amber-800">Ao devolver: {avisoClicksign}</p>
        )}
        <div className="flex gap-2">
          <Input
            aria-label="Motivo da devolução"
            placeholder="Motivo da devolução (obrigatório)"
            maxLength={1000}
            value={reason}
            onChange={(e) => onReason(e.target.value)}
          />
          <Button variant="outline" disabled={busy || !reason.trim()} onClick={() => onDevolver()}>
            Devolver
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function CartaoDesfazerAprovada({
  busy,
  reason,
  onReason,
  onDesfazer,
}: {
  busy: boolean;
  reason: string;
  onReason: (v: string) => void;
  onDesfazer: () => void;
}) {
  return (
    <Card data-testid="cartao-desfazer-aprovada">
      <CardHeader>
        <CardTitle>Desfazer aprovação (administrador)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Use quando a captação não poderia ter sido aprovada (contrato errado, cadastro manual
          indevido). Ela volta ao corretor como devolvida, sai do mapa e do alerta de vencimento e
          deixa de contar; o contrato assinado fica no histórico. Não é possível com venda ativa
          ligada.
        </p>
        <div className="flex gap-2">
          <Input
            aria-label="Motivo para desfazer a aprovação"
            placeholder="Motivo (obrigatório)"
            maxLength={1000}
            value={reason}
            onChange={(e) => onReason(e.target.value)}
          />
          <Button variant="outline" disabled={busy || !reason.trim()} onClick={() => onDesfazer()}>
            Desfazer e devolver ao corretor
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function CartaoCorrigirDataAssinatura({
  atual,
  hoje,
  busy,
  onCorrigirData,
}: {
  atual: string | null;
  hoje: string;
  busy: boolean;
  onCorrigirData: (data: string, motivo: string) => void;
}) {
  const [novaData, setNovaData] = useState(atual ?? "");
  const [motivoData, setMotivoData] = useState("");
  const erro = erroDataAssinatura(novaData, hoje);
  const igual = !!atual && novaData === atual;
  return (
    <div
      className="space-y-2 rounded-md border border-amber-300 bg-white/70 p-3"
      data-testid="corrigir-data-assinatura"
    >
      <p className="font-medium">Data de assinatura</p>
      <p className="text-muted-foreground">
        A captação conta no mês da data de assinatura. Só o administrador ou o gestor da equipe
        corrige, com o motivo; a data anterior e a nova ficam no histórico.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Input
          type="date"
          aria-label="Nova data de assinatura"
          className="h-8 w-40"
          min={DATA_ASSINATURA_MINIMA}
          max={hoje}
          value={novaData}
          onChange={(e) => setNovaData(e.target.value)}
        />
        <Input
          aria-label="Motivo da correção da data"
          placeholder="Motivo (obrigatório)"
          className="h-8 min-w-48 flex-1"
          maxLength={500}
          value={motivoData}
          onChange={(e) => setMotivoData(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !!erro || igual || !motivoData.trim()}
          onClick={() => onCorrigirData(novaData, motivoData)}
        >
          Corrigir data
        </Button>
      </div>
      {novaData && erro && <p className="text-xs text-destructive">{erro}</p>}
    </div>
  );
}
