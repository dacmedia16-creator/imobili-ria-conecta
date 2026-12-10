/**
 * Sessão da entrada de LÍDER só em MEMÓRIA da aba (F3c, devolução 1 do t_c7b8861b).
 *
 * O cliente do app (`integrations/supabase/client.ts`, gerado) guarda a sessão no `localStorage`. Durante a
 * entrada de líder, o armazenamento DESSE cliente é trocado por um mapa em memória e o canal entre abas
 * (BroadcastChannel do SDK) fica mudo nos dois sentidos:
 *  - os tokens do corretor nunca tocam o `localStorage` nem chegam a outras abas;
 *  - a sessão do PRÓPRIO líder fica intacta no `localStorage`;
 *  - recarregar/fechar a aba perde a memória: o navegador volta a ser o líder (sem senha) e a entrada aberta é
 *    encerrada pela credencial de retorno (cookie HttpOnly) na inicialização, ou vence no banco.
 * Durante a troca, os avisos do SDK ao app (SIGNED_IN do alvo) ficam SEGURADOS e só saem depois do sucesso
 * completo; numa falha são descartados, e o app nunca chega a ver a identidade do alvo.
 * Fora dessa janela nada muda: login normal e "entrar como" da plataforma usam o armazenamento de sempre.
 *
 * Usa campos internos do GoTrueClient (`storage`, `storageKey`, `broadcastChannel`, `_notifyAllSubscribers`);
 * o SDK relê `storage` a cada chamada. A suíte da rota confere isso com o SDK real a cada execução.
 */
type Armazenamento = {
  getItem: (k: string) => string | null | Promise<string | null>;
  setItem: (k: string, v: string) => void | Promise<void>;
  removeItem: (k: string) => void | Promise<void>;
};
type Aviso = (evento: string, sessao: unknown, broadcast?: boolean) => Promise<void>;
type AuthInterno = {
  storage: Armazenamento;
  storageKey: string;
  broadcastChannel: unknown;
  _notifyAllSubscribers: Aviso;
};

import type { OperationalImpersonation } from "@/lib/user-impersonation";

let ativo: {
  /** F5: a entrada VIVA desta aba (só depois do sucesso). Some junto com a memória (recarga, volta, falha). */
  entrada?: OperationalImpersonation;
  auth: AuthInterno;
  storage: Armazenamento;
  canal: unknown;
  avisar: Aviso;
  segurados: [string, unknown][] | null;
} | null = null;

/**
 * Passa a guardar a sessão deste cliente só em memória (começa com a sessão atual) e segura os avisos.
 * Lança se o cliente não tiver o formato esperado: a entrada então não acontece (nenhum token no navegador).
 */
export async function ligarSessaoEmMemoria(auth: object): Promise<void> {
  const a = auth as AuthInterno;
  if (ativo) throw new Error("entrada já em curso nesta aba");
  if (
    !a.storage ||
    typeof a.storage.getItem !== "function" ||
    typeof a.storageKey !== "string" ||
    typeof a._notifyAllSubscribers !== "function"
  )
    throw new Error("armazenamento indisponível");
  const m = new Map<string, string>();
  const atual = await a.storage.getItem(a.storageKey);
  if (typeof atual === "string") m.set(a.storageKey, atual);
  const st = {
    auth: a,
    storage: a.storage,
    canal: a.broadcastChannel,
    avisar: a._notifyAllSubscribers,
  };
  ativo = { ...st, segurados: [] };
  a.storage = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
  a.broadcastChannel = null; // não avisa outras abas
  a._notifyAllSubscribers = async (evento, sessao, broadcast = true) => {
    if (!broadcast) return; // aviso vindo de outra aba (sessão do líder): ignorado nesta aba
    if (ativo?.segurados) ativo.segurados.push([evento, sessao]);
    else await st.avisar.call(a, evento, sessao, false);
  };
}

/** Sucesso completo: entrega ao app os avisos segurados e passa a avisar normalmente (só esta aba). */
export async function liberarAvisos(): Promise<void> {
  if (!ativo?.segurados) return;
  const fila = ativo.segurados;
  ativo.segurados = null;
  for (const [e, s] of fila)
    // Erro de um assinante do app não desfaz a entrada já concluída (o SDK já registra no console).
    await ativo.avisar.call(ativo.auth, e, s, false).catch(() => undefined);
}

/** Volta ao armazenamento de sempre (onde a sessão do líder ficou intacta) e descarta memória e avisos. */
export function desligarSessaoEmMemoria(): void {
  if (!ativo) return;
  const a = ativo.auth;
  a.storage = ativo.storage;
  a.broadcastChannel = ativo.canal;
  a._notifyAllSubscribers = ativo.avisar;
  // Remove a sombra da instância quando o original é o do protótipo (estado idêntico ao de antes).
  const proto = Object.getPrototypeOf(a) as AuthInterno | null;
  if (proto && proto._notifyAllSubscribers === ativo.avisar)
    delete (a as Partial<AuthInterno>)._notifyAllSubscribers;
  ativo = null;
}

export const sessaoEmMemoriaLigada = () => ativo !== null;

/**
 * F5: entrada de líder VIVA nesta aba. Os metadados do localStorage são compartilhados entre abas (outra aba
 * pode ter aberto outra entrada depois); a faixa e a volta desta aba usam só esta entrada, que existe apenas
 * enquanto a sessão do corretor estiver na memória DESTA aba.
 */
export function definirEntradaDaAba(entrada: OperationalImpersonation): void {
  if (!ativo) throw new Error("sem sessão em memória nesta aba");
  ativo.entrada = entrada;
}
export const entradaDaAba = (): OperationalImpersonation | null => ativo?.entrada ?? null;

/** Depois de voltar ao líder: avisa o app (só esta aba) da sessão que está valendo agora. */
export async function avisarSessaoAtual(auth: object): Promise<void> {
  const a = auth as AuthInterno & {
    getSession: () => Promise<{ data: { session: unknown } }>;
  };
  const { data } = await a.getSession();
  await a._notifyAllSubscribers("SIGNED_IN", data.session, false).catch(() => undefined);
}

// ── Web Locks: a entrada viva (ou a troca em curso) segura uma trava que some sozinha quando a aba
//    recarrega ou fecha. A recuperação de outra aba nunca encerra uma entrada que ainda está viva. ──
export const TRAVA_ENTRADA = "adm-max:entrar-como-viva:";
const soltar = new Map<string, () => void>();
type Locks = {
  request: (n: string, cb: () => Promise<void>) => Promise<unknown>;
  query?: () => Promise<{ held?: { name?: string }[]; pending?: { name?: string }[] }>;
};
const locks = (): Locks | null =>
  (typeof navigator !== "undefined" && (navigator as unknown as { locks?: Locks }).locks) || null;

export function marcarEntradaViva(auditId: string): void {
  const l = locks();
  const nome = TRAVA_ENTRADA + auditId;
  if (!l || soltar.has(nome)) return;
  const p = new Promise<void>((r) => soltar.set(nome, r));
  l.request(nome, () => p).catch(() => undefined);
}
export function soltarEntradaViva(auditId: string): void {
  const nome = TRAVA_ENTRADA + auditId;
  soltar.get(nome)?.();
  soltar.delete(nome);
}

/**
 * auditIds com entrada viva em alguma aba deste navegador. `null` = não dá para saber (sem Web Locks ou
 * erro): quem chama não encerra nada (o banco vence a entrada).
 */
export async function entradasVivas(): Promise<string[] | null> {
  const l = locks();
  if (!l?.query) return null;
  try {
    const s = await l.query();
    return [...(s.held ?? []), ...(s.pending ?? [])]
      .map((h) => h.name ?? "")
      .filter((n) => n.startsWith(TRAVA_ENTRADA))
      .map((n) => n.slice(TRAVA_ENTRADA.length));
  } catch {
    return null;
  }
}
