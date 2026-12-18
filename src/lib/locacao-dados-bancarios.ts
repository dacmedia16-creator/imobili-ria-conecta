// Locação: o item "Formulário do proprietário (dados bancários p/ repasse)" é preenchido na tela (t_d4dc2208).
// Mesma regra de src/lib/dados-pagamento.ts, mais CPF/CNPJ do titular OBRIGATÓRIO (só aqui; Vendas não muda).
import { validarDados, type DadosBancarios } from "@/lib/dados-pagamento";

/** Nome exato do item no checklist (igual ao banco: locacao_item_dados_bancarios()). */
export const ITEM_DADOS_BANCARIOS = "Formulário do proprietário (dados bancários p/ repasse)";

export function ehItemDadosBancarios(item: string): boolean {
  return item === ITEM_DADOS_BANCARIOS;
}

/** Mensagem em português (null = pode salvar). Mesma ordem de checagem do banco. */
export function validarDadosLocacao(d: DadosBancarios): string | null {
  if (!d.titular.trim()) return "Informe o nome do titular da conta.";
  const doc = d.documento.replace(/\D/g, "");
  if (!doc) return "Informe o CPF ou CNPJ do titular.";
  if (doc.length !== 11 && doc.length !== 14) return "CPF/CNPJ do titular inválido.";
  return validarDados(d);
}
