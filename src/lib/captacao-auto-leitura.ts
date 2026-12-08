/**
 * Leitura do contrato assinado do cadastro manual para a aprovação automática (t_5e4d5f24, F1 "medir").
 * Junta, NO SERVIDOR, o registro de assinaturas do PDF (mesmo critério da Clicksign) e a leitura da IA, aplica a regra
 * da data (ponto único: captacao-data-base.ts) e monta o JSON gravado por `exclusive_auto_gravar_leitura`
 * (service_role). O corretor não consegue forjar: nada disto vem do navegador.
 * Sem texto do contrato e sem nome: só datas, números, booleanos, CPFs (o banco guarda só o md5 dos dígitos) e o
 * endereço (o banco guarda só o md5 do endereço normalizado).
 */
import { escolherDataBase, REGRA_DATA_BASE, type RegraDataBase } from "./captacao-data-base";
import type { RegistroAssinaturas } from "./clicksign-data-assinatura";
import type { SignedContractValues } from "./exclusive-captures-ai";

export type LeituraAuto = {
  arquivo_sha256: string | null;
  data_corpo: string | null;
  data_registro: string | null;
  data_inicio: string | null;
  data_base: string | null;
  data_fonte: "registro" | "corpo" | null;
  registro_lido: boolean;
  rodadas: number | null;
  envelope_incompleto: boolean | null;
  data_manuscrita: boolean | null;
  eh_contrato: boolean | null;
  legivel: boolean | null;
  assinatura_proprietario: boolean | null;
  prazo_dias: number | null;
  comissao: string | null;
  cpfs: string[];
  endereco: string | null;
};

export function montarLeituraAuto(args: {
  sha256: string | null;
  /** null = o PDF não pôde ser lido no servidor (foto, ou o leitor falhou). */
  registro: RegistroAssinaturas | null;
  /** null = a IA não respondeu. */
  ia: SignedContractValues | null;
  regra?: RegraDataBase;
}): LeituraAuto {
  const { registro: r, ia } = args;
  const temRegistro = !!r?.temRegistro;
  const data_registro = temRegistro ? (r?.data ?? null) : null;
  const data_corpo = ia?.data_assinatura ?? null;
  const { data_base, data_fonte } = escolherDataBase(
    { data_registro, data_corpo },
    args.regra ?? REGRA_DATA_BASE,
  );
  const prazo = Number.parseInt(ia?.condicoes?.prazo_dias_numero ?? "", 10);
  const owners = ia
    ? [ia.proprietario_1, ia.proprietario_2, ...(ia.proprietarios_extras ?? [])].filter(Boolean)
    : [];
  return {
    arquivo_sha256: args.sha256 && /^[0-9a-f]{64}$/.test(args.sha256) ? args.sha256 : null,
    data_corpo,
    data_registro,
    data_inicio: ia?.sinais?.data_inicio ?? null,
    data_base,
    data_fonte,
    registro_lido: temRegistro,
    rodadas: temRegistro ? (r?.rodadas ?? null) : null,
    envelope_incompleto: temRegistro ? !!r?.dataLimite : null,
    data_manuscrita: ia?.sinais?.data_manuscrita ?? null,
    eh_contrato: ia?.sinais?.eh_contrato ?? null,
    legivel: ia?.sinais?.legivel ?? null,
    assinatura_proprietario: ia?.sinais?.assinatura_proprietario ?? null,
    prazo_dias: prazo > 0 && prazo <= 3650 ? prazo : null,
    comissao: ia?.condicoes?.comissao_percentual_numero ?? null,
    cpfs: owners.map((o) => o?.cpf ?? "").filter((c) => c.replace(/\D/g, "").length === 11),
    endereco: ia?.imovel?.endereco ?? null,
  };
}

/** SHA-256 (hex) dos bytes do arquivo, para achar o mesmo arquivo usado em outra captação (G5). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const dig = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
