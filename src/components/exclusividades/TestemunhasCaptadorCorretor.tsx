import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TestemunhaDigitadaForm } from "@/components/exclusividades/TestemunhaDigitadaForm";
import { errorMessage } from "@/lib/errors";
import {
  AVISO_EMAIL_AVULSA,
  avisoSemGestor,
  candidatosTestemunha,
  escolherTestemunha2Usuario,
  escolherTestemunhaGestor,
  rotuloTestemunha,
  type CandidatoTestemunha,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";

type Escolhendo = null | { qual: 1 | 2; lista: CandidatoTestemunha[] };

/**
 * Captador COM CRECI (t_9e449a79): ele assina como Corretor. Testemunha 1 = gestor da equipe (ou outro
 * gestor/TL escolhido); testemunha 2 = gestor/TL da imobiliária OU pessoa avulsa (nome, CPF, e-mail).
 * Sem e-mail nem CPF na tela, exceto o que quem gere digitou. O banco confere tudo de novo.
 */
export function TestemunhasCaptadorCorretor({
  db,
  captureId,
  testemunhas,
  donos,
  podeTrocar,
  onChange,
}: {
  db: SupabaseClient;
  captureId: string;
  testemunhas: TestemunhasCaptacao;
  /** CPFs dos proprietários (parte do contrato não é testemunha). */
  donos: string[];
  podeTrocar: boolean;
  onChange: (t: TestemunhasCaptacao | null) => void;
}) {
  const t = testemunhas;
  const [esc, setEsc] = useState<Escolhendo>(null);
  const [escolha, setEscolha] = useState("");
  const [avulsa, setAvulsa] = useState(t.gestor?.origem === "manual" || !!t.manual);
  const [busy, setBusy] = useState(false);
  const gerir = t.podeGerir && podeTrocar;

  useEffect(() => {
    setEsc(null);
    setEscolha("");
  }, [captureId, t.corretor.id, t.gestor?.id]);

  const abrir = async (qual: 1 | 2) => {
    try {
      const todos = await candidatosTestemunha(db, captureId);
      // A outra testemunha não aparece (o banco também recusa).
      const outra = qual === 1 ? t.gestor?.id : t.corretor.id;
      setEsc({ qual, lista: todos.filter((c) => !outra || c.id !== outra) });
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível listar os gestores"));
    }
  };
  const salvar = async (qual: 1 | 2, userId: string | null) => {
    setBusy(true);
    try {
      const r =
        qual === 1
          ? await escolherTestemunhaGestor(db, captureId, userId)
          : await escolherTestemunha2Usuario(db, captureId, userId);
      onChange(r);
      if (qual === 2 && userId) setAvulsa(false);
      toast.success(
        qual === 1 && !userId
          ? "Testemunha 1 voltou para o gestor da equipe."
          : `Testemunha ${qual} escolhida.`,
      );
      setEsc(null);
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível trocar a testemunha"));
    } finally {
      setBusy(false);
    }
  };

  // Contrato já em assinatura/aprovado com PDF da regra anterior (antes de t_9e449a79): nada muda nele;
  // não mostra pendências da regra nova, só avisa.
  if (!podeTrocar && t.pdfGerado && !t.pdfOk)
    return (
      <p className="text-sm text-muted-foreground" data-testid="testemunhas-regra-anterior">
        Este contrato já saiu para assinatura. Quem assina e as testemunhas são os impressos no PDF
        enviado; a regra nova (captador com CRECI assina como Corretor) vale só para PDFs gerados a
        partir de agora.
      </p>
    );
  const semGestor = avisoSemGestor(t);
  const t2Label =
    t.gestor?.origem === "manual"
      ? "Testemunha 2 (avulsa)"
      : "Testemunha 2 (gestor ou team leader da imobiliária)";
  return (
    <div className="space-y-3 text-sm" data-testid="testemunhas-captador-corretor">
      <ul className="space-y-1">
        <li data-testid="corretor-contrato">
          {rotuloTestemunha(t.contrato ?? null, "Corretor (assina como parte)")}
          {t.contrato?.creci ? ` · CRECI ${t.contrato.creci}` : ""}
        </li>
        <li data-testid="testemunha-1">
          {rotuloTestemunha(
            t.corretor.id ? t.corretor : null,
            t.corretor.origem === "escolhido"
              ? "Testemunha 1 (escolhida)"
              : "Testemunha 1 (gestor da equipe)",
          )}
        </li>
        <li data-testid="testemunha-2">
          {t.gestor ? rotuloTestemunha(t.gestor, t2Label) : "Testemunha 2: não definida"}
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">
        O captador tem CRECI e assina como Corretor. As testemunhas assinam pela Clicksign; o PDF
        sai com o nome e o CPF delas (o campo RG fica em branco).
      </p>
      {(semGestor || t.problemas.length > 0) && (
        <ul
          role="status"
          data-testid="testemunhas-aviso"
          className="list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-6 pr-3 text-amber-900"
        >
          {semGestor && !t.problemas.some((p) => p.startsWith("Testemunha 1:")) && (
            <li>{semGestor}</li>
          )}
          {t.problemas.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {gerir && (
        <div className="space-y-2">
          {esc === null ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void abrir(1)}>
                {t.corretor.id ? "Trocar testemunha 1" : "Escolher testemunha 1"}
              </Button>
              {t.escolhido && t.gestorEquipe && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void salvar(1, null)}
                >
                  Testemunha 1: voltar para o gestor da equipe ({t.gestorEquipe.nome})
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setAvulsa(false);
                  void abrir(2);
                }}
              >
                Testemunha 2: escolher da imobiliária
              </Button>
              <Button
                size="sm"
                variant={avulsa ? "secondary" : "outline"}
                disabled={busy}
                onClick={() => setAvulsa(true)}
                data-testid="botao-avulsa"
              >
                Testemunha 2: pessoa avulsa
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="testemunha-escolha">
                  Testemunha {esc.qual}: gestor ou team leader desta imobiliária
                </Label>
                <Select value={escolha} onValueChange={setEscolha}>
                  <SelectTrigger id="testemunha-escolha" className="w-72">
                    <SelectValue
                      placeholder={
                        esc.lista.length ? "Escolha" : "Ninguém disponível nesta imobiliária"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {esc.lista.map((c) => (
                      <SelectItem key={c.id} value={c.id} disabled={!c.ok}>
                        {c.nome}
                        {c.daEquipe ? " (líder da equipe)" : ""}
                        {c.ok ? "" : ` — falta ${c.falta ?? "cadastro"}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="sm"
                disabled={busy || !escolha}
                onClick={() => void salvar(esc.qual, escolha)}
              >
                Usar como testemunha {esc.qual}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEsc(null)}>
                Cancelar
              </Button>
            </div>
          )}
          {avulsa && esc === null && (
            <>
              <p
                role="note"
                data-testid="aviso-email-avulsa"
                className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900"
              >
                {AVISO_EMAIL_AVULSA}
              </p>
              <TestemunhaDigitadaForm
                db={db}
                captureId={captureId}
                qual={2}
                testemunhas={t}
                donos={donos}
                dica="Nome completo e e-mail (sem CPF: a Clicksign pede na hora de assinar). Não pode ser o captador, proprietário nem a testemunha 1. Salvar a avulsa substitui a testemunha 2 escolhida da lista."
                onChange={onChange}
              />
            </>
          )}
          {t.pdfGerado && (
            <p className="text-xs text-muted-foreground">
              Trocar uma testemunha exige gerar o PDF para assinatura de novo.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
