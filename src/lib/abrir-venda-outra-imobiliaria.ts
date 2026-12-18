/**
 * Lista multiunidade, E3 (tópico 6238; SPEC t_84eebb81 D3/§8): abrir venda de OUTRA imobiliária da pessoa.
 *
 * Usa a troca que já existe (`trocarUnidade` → RPC `trocar_unidade`, auditada) e depois abre a venda: a sessão passa
 * a ser a da imobiliária dona da venda (botões, Clicksign, documentos, CNPJ/CRECI e o papel da pessoa nela).
 * Falha fechada: só troca com vínculo ativo confirmado (`minhas_unidades`) e imobiliária atual conhecida.
 * Fora de escopo (decisão pendente do MAX Principal): voltar sozinho à imobiliária de origem (D3.a–c).
 * Texto para a pessoa: sempre "imobiliária", nunca "unidade/tenant/contexto".
 */
import { irParaUrl } from "@/lib/ir-para-url";
import {
  avisarOutrasAbas,
  pendenciaAntesDeTrocar,
  trocarUnidade,
  type TrocaDeps,
  type Unidade,
} from "@/lib/unidade-ativa";

/** Aviso guardado na aba (sessionStorage) para aparecer depois da recarga já na imobiliária nova. */
export const AVISO_APOS_TROCA_KEY = "adm-max:venda-troca-aviso:v1";
/** Venda + imobiliária já tentadas nesta aba: impede loop de recarga (trocar uma vez só). */
export const TENTATIVA_TROCA_KEY = "adm-max:venda-troca-tentativa:v1";

export const textoVocePassouPara = (nome: string) => `Você está na ${nome}`;
export const textoFalhaAbrir = (nome: string) =>
  `Não foi possível abrir a venda da ${nome}. Tente de novo.`;
export const textoPendenciaAbrir = (nome: string) =>
  `Há alterações do Meu Plano ainda não salvas. Aguarde salvar antes de abrir a venda da ${nome}.`;

export type MotivoSemTroca = "sem_vinculo" | "pendencia" | "falhou";
export type ResultadoTroca = { ok: true } | { ok: false; motivo: MotivoSemTroca; mensagem: string };

/**
 * A pessoa tem vínculo ativo com a imobiliária da venda e a imobiliária atual está confirmada?
 * (`minhas_unidades` só lista vínculos ativos com imobiliária e perfil ativos.)
 */
export function podeTrocarParaVenda(
  unidades: Unidade[],
  orgDaVenda: string | null | undefined,
): boolean {
  if (!orgDaVenda) return false;
  const atual = unidades.find((u) => u.atual);
  if (!atual || atual.id === orgDaVenda) return false;
  return unidades.some((u) => u.id === orgDaVenda);
}

function guardarSessao(sessao: Storage | null, k: string, v: string) {
  try {
    sessao?.setItem(k, v);
  } catch {
    /* sem armazenamento: perde só o aviso/trava de loop */
  }
}

export function lerEApagarAviso(sessao: Storage | null): string | null {
  try {
    const v = sessao?.getItem(AVISO_APOS_TROCA_KEY) ?? null;
    if (v) sessao?.removeItem(AVISO_APOS_TROCA_KEY);
    return v;
  } catch {
    return null;
  }
}

export const jaTentou = (sessao: Storage | null, vendaId: string, org: string) => {
  try {
    return sessao?.getItem(TENTATIVA_TROCA_KEY) === `${vendaId}:${org}`;
  } catch {
    return false;
  }
};
export function limparTentativa(sessao: Storage | null) {
  try {
    sessao?.removeItem(TENTATIVA_TROCA_KEY);
  } catch {
    /* nada a limpar */
  }
}

function sessaoPadrao(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
function localPadrao(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export type AbrirVendaArgs = {
  uid: string;
  vendaId: string;
  orgDestino: string;
  nomeDestino: string;
  unidades: Unidade[];
  deps?: TrocaDeps & { aoRegistrar?: (e: Record<string, unknown>) => void };
};

/**
 * Troca para a imobiliária da venda e recarrega em /vendas/<id>. Nunca lança: devolve o motivo e a mensagem.
 * Em sucesso o navegador recarrega (a Promise resolve depois de pedir a recarga).
 */
export async function abrirVendaDeOutraImobiliaria(a: AbrirVendaArgs): Promise<ResultadoTroca> {
  const sessao = a.deps?.sessao !== undefined ? a.deps.sessao : sessaoPadrao();
  const local = a.deps?.local !== undefined ? a.deps.local : localPadrao();
  if (!podeTrocarParaVenda(a.unidades, a.orgDestino)) {
    return { ok: false, motivo: "sem_vinculo", mensagem: textoFalhaAbrir(a.nomeDestino) };
  }
  if (pendenciaAntesDeTrocar(local, a.uid)) {
    return { ok: false, motivo: "pendencia", mensagem: textoPendenciaAbrir(a.nomeDestino) };
  }
  guardarSessao(sessao, TENTATIVA_TROCA_KEY, `${a.vendaId}:${a.orgDestino}`);
  try {
    await trocarUnidade(a.uid, a.orgDestino, {
      ...a.deps,
      sessao,
      local,
      recarregar: (_dashboard: string) => {
        guardarSessao(sessao, AVISO_APOS_TROCA_KEY, textoVocePassouPara(a.nomeDestino));
        const ir = a.deps?.recarregar ?? irParaUrl;
        ir(`/vendas/${a.vendaId}`);
      },
    });
    return { ok: true };
  } catch (e) {
    // Sem repassar a mensagem do banco (texto livre, fala em "unidade"): só log de diagnóstico sem dado pessoal.
    console.error("abrir_venda_outra_imobiliaria: troca falhou", {
      codigo: (e as { code?: string } | null)?.code ?? null,
    });
    limparTentativa(sessao);
    return { ok: false, motivo: "falhou", mensagem: textoFalhaAbrir(a.nomeDestino) };
  }
}

// avisarOutrasAbas já é chamado dentro de trocarUnidade; reexportado para os testes conferirem o contrato.
export { avisarOutrasAbas };
