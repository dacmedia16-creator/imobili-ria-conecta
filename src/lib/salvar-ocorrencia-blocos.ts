// Salvamento da aba Ocorrência em blocos independentes (dados da Ocorrência, comissões, parcerias).
// Antes, o primeiro erro (ex.: previsão da parcela 1 incompleta) interrompia tudo e a remoção de
// uma linha de comissão nunca chegava ao banco — o × parecia "não funcionar" (t_99648bc1).
// Cada bloco tem sua própria validação no banco; um erro num bloco não deve bloquear os outros.

export type BlocoOcorrencia = "ocorrencia" | "comissoes" | "parcerias";

export type PassoSalvar = {
  bloco: BlocoOcorrencia;
  /** Devolve null em caso de sucesso ou a mensagem de erro (já amigável). */
  executar: () => Promise<string | null>;
};

export type FalhaBloco = { bloco: BlocoOcorrencia; erro: string };

const ROTULO: Record<BlocoOcorrencia, string> = {
  ocorrencia: "Dados da Ocorrência",
  comissoes: "Comissões",
  parcerias: "Parcerias",
};

export async function salvarBlocosIndependentes(
  passos: PassoSalvar[],
): Promise<{ salvos: BlocoOcorrencia[]; falhas: FalhaBloco[] }> {
  const salvos: BlocoOcorrencia[] = [];
  const falhas: FalhaBloco[] = [];
  for (const p of passos) {
    let erro: string | null;
    try {
      erro = await p.executar();
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e);
    }
    if (erro) falhas.push({ bloco: p.bloco, erro });
    else salvos.push(p.bloco);
  }
  return { salvos, falhas };
}

export function mensagemFalhasSalvar(
  falhas: FalhaBloco[],
  salvos: BlocoOcorrencia[],
): string | null {
  if (!falhas.length) return null;
  const partes = falhas.map((f) => `${ROTULO[f.bloco]} não foram salvos: ${f.erro}`);
  if (salvos.length)
    partes.push(`${salvos.map((b) => ROTULO[b]).join(" e ")} foram salvas normalmente.`);
  return partes.join(" ");
}
