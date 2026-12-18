import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CamposConta } from "@/components/vendas/DadosPagamento";
import {
  DADOS_VAZIOS,
  normalizarDados,
  payloadDados,
  resumoConta,
  type DadosBancarios,
} from "@/lib/dados-pagamento";
import { lerDadosBancarios, salvarDadosBancarios } from "@/lib/locacao-db";
import { validarDadosLocacao } from "@/lib/locacao-dados-bancarios";
import { errorMessage } from "@/lib/errors";

type Props = {
  locacaoId: string;
  editavel: boolean;
  /** Já existe arquivo antigo neste item (compatibilidade): o formulário só abre pelo botão. */
  temArquivo: boolean;
  ocupado: boolean;
  /** Recarrega a ficha depois de salvar (o checklist passa a contar o item como entregue). */
  recarregar: () => Promise<void>;
  /** Avisa a tela se há dados salvos (para o ícone do item). */
  onEstado?: (salvo: boolean) => void;
};

/**
 * Item "Formulário do proprietário (dados bancários p/ repasse)": campos de digitar em vez de anexo.
 * Salvo → resumo + "Editar". Quem não pode ver a ficha recebe erro do banco, nunca dados.
 */
export function LocacaoDadosBancarios({
  locacaoId,
  editavel,
  temArquivo,
  ocupado,
  recarregar,
  onEstado,
}: Props) {
  const [salvo, setSalvo] = useState<DadosBancarios | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [form, setForm] = useState<DadosBancarios>({ ...DADOS_VAZIOS });
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);

  useEffect(() => {
    let vivo = true;
    lerDadosBancarios(locacaoId)
      .then((r) => {
        if (!vivo) return;
        const d = r ? normalizarDados(r) : null;
        setSalvo(d);
        onEstado?.(!!d);
      })
      .catch(() => {
        // Sem acesso (ou falha de rede): não mostra dado nenhum; o resto da ficha segue.
        if (vivo) setSalvo(null);
      })
      .finally(() => {
        if (vivo) setCarregado(true);
      });
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locacaoId]);

  const abrir = () => {
    setForm(salvo ? { ...salvo } : { ...DADOS_VAZIOS });
    setErro(null);
    setAberto(true);
  };

  const gravar = async () => {
    const msg = validarDadosLocacao(form);
    if (msg) {
      setErro(msg);
      return;
    }
    setErro(null);
    setGravando(true);
    try {
      await salvarDadosBancarios(locacaoId, payloadDados(form));
      const d = normalizarDados(payloadDados(form));
      setSalvo(d);
      setAberto(false);
      onEstado?.(true);
      toast.success("Dados bancários salvos.");
      await recarregar();
    } catch (e) {
      setErro(errorMessage(e, "Não foi possível salvar os dados bancários."));
    } finally {
      setGravando(false);
    }
  };

  if (!carregado) return null;

  if (aberto || (!salvo && !temArquivo && editavel)) {
    return (
      <div className="ml-0 mt-2 space-y-3 sm:ml-6" data-testid="locacao-dados-bancarios-form">
        <CamposConta
          value={form}
          onChange={setForm}
          disabled={gravando || ocupado}
          idPrefix={`dbanc-${locacaoId}`}
        />
        {erro && (
          <p
            role="alert"
            className="text-sm text-destructive"
            data-testid="locacao-dados-bancarios-erro"
          >
            {erro}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="min-h-11 w-full sm:w-auto"
            disabled={gravando || ocupado}
            onClick={() => void gravar()}
          >
            Salvar dados bancários
          </Button>
          {aberto && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full sm:w-auto"
              disabled={gravando}
              onClick={() => setAberto(false)}
            >
              Cancelar
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (salvo) {
    return (
      <div
        className="ml-0 mt-2 flex flex-wrap items-center gap-2 text-xs sm:ml-6"
        data-testid="locacao-dados-bancarios-resumo"
      >
        <span className="break-words">
          <b>{salvo.titular}</b> · {resumoConta(salvo)}
        </span>
        {editavel && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={ocupado}
            onClick={abrir}
          >
            Editar
          </Button>
        )}
      </div>
    );
  }

  // Sem dados e com arquivo antigo: o arquivo continua valendo; o formulário é opcional.
  return editavel ? (
    <div className="ml-0 mt-2 sm:ml-6">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={ocupado}
        onClick={abrir}
      >
        Preencher os dados
      </Button>
    </div>
  ) : null;
}
