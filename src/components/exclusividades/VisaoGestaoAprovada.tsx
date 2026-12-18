import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import {
  documentosObrigatoriosFaltantes,
  formatDateBR,
  VALIDITY_STYLE,
  validityElapsedPct,
  validityText,
  type Capture,
  type CaptureDocument,
  type Validity,
} from "@/lib/exclusive-captures";

export function VigenciaAprovada({
  validity,
  signedOn,
}: {
  validity: Validity | null;
  signedOn?: string | null;
}) {
  return (
    <section aria-label="Vigência" className="mt-3 space-y-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Vigência</h2>
        {validity && (
          <span
            className={`rounded-full px-2 py-1 text-xs font-medium ${VALIDITY_STYLE[validity.level]}`}
          >
            {validityText(validity)}
          </span>
        )}
      </div>
      {validity ? (
        <>
          <dl className="flex flex-wrap justify-between gap-2 tabular-nums">
            <div>
              <dt className="text-xs text-muted-foreground">Início</dt>
              <dd>{formatDateBR(validity.start)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Prazo</dt>
              <dd>{validity.days} dias</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Fim</dt>
              <dd>{formatDateBR(validity.end)}</dd>
            </div>
          </dl>
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${validityElapsedPct(validity)}%` }}
            />
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">
          {signedOn
            ? `Assinada em ${formatDateBR(signedOn)}. Prazo não registrado.`
            : "Data de assinatura não registrada."}
        </p>
      )}
    </section>
  );
}

type Props = {
  capture: Capture;
  docs: CaptureDocument[];
  documentos: ReactNode;
  /** Ficha, imóvel, proprietários e condições com campos travados (consulta, sem gravar). */
  dados: ReactNode;
  /** Anúncio nos portais: logo abaixo do contrato e documentos. */
  anuncio: ReactNode;
  desempenho: ReactNode;
  reuniao: ReactNode;
  checklist: ReactNode;
  historico: ReactNode;
  desfazer: ReactNode;
};

/** A rota mantém as guardas e os diálogos. Nesta visão, faltas documentais nunca travam ações. */
export function VisaoGestaoAprovada({
  capture,
  docs,
  documentos,
  dados,
  anuncio,
  desempenho,
  reuniao,
  checklist,
  historico,
  desfazer,
}: Props) {
  // Na aprovada, a mesma conferência do envio serve apenas para consulta.
  const { rotulos } = documentosObrigatoriosFaltantes(capture.form_data, docs);
  return (
    <section
      aria-label="Visão de gestão"
      className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]"
    >
      <Card aria-label="Contrato e documentos" className="min-w-0 space-y-3 p-4 sm:p-5">
        <h2 className="font-semibold">Contrato e documentos</h2>
        {!docs.length && <p className="text-sm text-muted-foreground">Nenhum documento anexado.</p>}
        {documentos}
        {!!rotulos.length && (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-medium">Documentos não anexados</p>
            <ul className="my-1 list-disc pl-5">
              {rotulos.map((label) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
            <p>É só um aviso. A captação continua aprovada.</p>
          </div>
        )}
      </Card>
      {anuncio && <div className="min-w-0 space-y-3 lg:col-start-1">{anuncio}</div>}
      <details
        aria-label="Dados do imóvel e proprietários"
        className="group min-w-0 rounded-xl border bg-card lg:col-start-1"
      >
        <summary className="flex min-h-11 cursor-pointer items-center px-4 font-semibold sm:px-5">
          Ver dados do imóvel e proprietários
        </summary>
        <div className="space-y-4 p-4 pt-0 sm:p-5 sm:pt-0" data-testid="consulta-dados">
          <p className="text-sm text-muted-foreground">Somente consulta. Nada é alterado aqui.</p>
          {dados}
        </div>
      </details>
      <div className="min-w-0 space-y-3 lg:col-start-1">
        <h2 className="font-semibold">Desempenho</h2>
        {desempenho}
      </div>
      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {reuniao}
        {checklist}
      </div>
      <div className="min-w-0 lg:col-span-2">{historico}</div>
      {desfazer && (
        <section aria-label="Outras ações" className="min-w-0 space-y-2 lg:col-span-2">
          <h2 className="font-semibold">Outras ações</h2>
          {desfazer}
        </section>
      )}
    </section>
  );
}
