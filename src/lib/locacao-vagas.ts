// "Imóvel locado" (t_c88381bb): vaga de garagem detalhada, foto das contas e matrícula/contrato. Regras puras, sem banco.
// O dado antigo (só texto livre em imv_vagas) continua valendo; os campos novos só somam detalhe.
export const VAGA_COBERTURA = { coberta: "Coberta", descoberta: "Descoberta" } as const;
export const VAGA_USO = { fixa: "Fixa", rotativa: "Rotativa" } as const;

const limpo = (v: string | undefined) => (v ?? "").trim();
const semVaga = (v: string | undefined) => limpo(v).toLowerCase() === "não possui";

/** Há vaga a detalhar: o campo de vagas tem texto e não está marcado "sem vaga". */
export const temVaga = (v: Record<string, string | undefined>) =>
  limpo(v.imv_vagas) !== "" && !semVaga(v.imv_vagas);

/** Texto das vagas no contrato: "uma (Coberta, Fixa, nº 12)". Rotativa sem número sai sem o número. */
export function textoVagas(v: Record<string, string | undefined>): string {
  const base = limpo(v.imv_vagas);
  if (!temVaga(v)) return base;
  const partes: string[] = [];
  const cob = limpo(v.imv_vaga_cobertura) as keyof typeof VAGA_COBERTURA;
  const uso = limpo(v.imv_vaga_uso) as keyof typeof VAGA_USO;
  const num = limpo(v.imv_vaga_numero);
  if (cob in VAGA_COBERTURA) partes.push(VAGA_COBERTURA[cob]);
  if (uso in VAGA_USO) partes.push(VAGA_USO[uso]);
  if (num) partes.push(`nº ${num}`);
  return partes.length ? `${base} (${partes.join(", ")})` : base;
}

/** Faltas da vaga em linguagem simples (mesma regra de public.locacao_imovel_faltando). Número: só se fixa. */
export function faltasVaga(v: Record<string, string | undefined>): string[] {
  if (!temVaga(v)) return [];
  const f: string[] = [];
  if (!(limpo(v.imv_vaga_cobertura) in VAGA_COBERTURA))
    f.push("informe se a vaga é coberta ou descoberta");
  const uso = limpo(v.imv_vaga_uso);
  if (!(uso in VAGA_USO)) f.push("informe se a vaga é fixa ou rotativa");
  else if (uso === "fixa" && !limpo(v.imv_vaga_numero)) f.push("informe o número da vaga");
  return f;
}

/** Item de anexo de cada conta (nome gravado em locacao_documentos.item; igual ao do banco). */
export const ITEM_FOTO_CONTA = {
  imv_energia: "Foto da conta de energia",
  imv_agua: "Foto da conta de água",
  imv_gas: "Foto da conta de gás",
} as const;
export const ITEM_BOLETO_CONDOMINIO = "Boleto do condomínio";
export const ITEM_MATRICULA_PADRAO = "Matrícula atualizada do imóvel";
export const ROTULO_MATRICULA = "Matrícula ou contrato de compra e venda do imóvel";

/** Rótulo mostrado na tela; o nome gravado do item não muda (anexos e listas por imobiliária ficam como estão). */
export const rotuloDoItem = (item: string) =>
  item === ITEM_MATRICULA_PADRAO ? ROTULO_MATRICULA : item;

/** A conta pede foto quando tem código: vazio, "não possui" e "incluída no condomínio" dispensam. */
export function contaPedeFoto(valor: string | undefined): boolean {
  const t = limpo(valor);
  return t !== "" && !/^(n[ãa]o|sem)(\s|$)/i.test(t) && !/condom[ií]nio/i.test(t);
}

/** Faltas das fotos das contas, dado o que já foi anexado (itens com arquivo ativo). */
export function faltasFotoConta(
  v: Record<string, string | undefined>,
  itensAnexados: Iterable<string>,
): string[] {
  const tem = new Set(itensAnexados);
  const nomes = { imv_energia: "energia", imv_agua: "água", imv_gas: "gás" } as const;
  return (Object.keys(ITEM_FOTO_CONTA) as (keyof typeof ITEM_FOTO_CONTA)[])
    .filter((k) => contaPedeFoto(v[k]) && !tem.has(ITEM_FOTO_CONTA[k]))
    .map((k) => `falta foto da conta de ${nomes[k]}`);
}

export const chaveDaFoto = (item: string) =>
  (Object.keys(ITEM_FOTO_CONTA) as (keyof typeof ITEM_FOTO_CONTA)[]).find(
    (k) => ITEM_FOTO_CONTA[k] === item,
  );
