import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  IMPERSONATION_EVENT,
  impersonationMatchesSession,
  readOperationalImpersonation,
  writeOperationalImpersonation,
  type OperationalImpersonation,
} from "@/lib/user-impersonation";
import {
  MSG_LIDER,
  encerrarEntradasInterrompidas,
  restoreOperationalImpersonation,
  voltarDaEntradaLider,
} from "@/lib/user-impersonation.functions";
import {
  recuperarEntradaLiderInterrompida,
  voltarDaEntradaLiderNaTela,
  type Resultado,
} from "@/lib/entrar-como-tela";
import { entradaDaAba } from "@/lib/sessao-lider-memoria";
import { toast } from "sonner";
import { effectiveRoles, fetchPlatformState, type PlatformContext } from "@/lib/platform-context";
import { clearRouteAccessCache } from "@/lib/route-access";
import { limparAcessosDaSessao } from "@/lib/tour-primeiro-acesso";

function sessaoDaAba(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export type AppRole =
  | "corretor"
  | "gestor"
  | "team_leader"
  | "juridico"
  | "financeiro"
  | "admin"
  | "super_admin"
  | "lancamento"
  | "staff"
  | "fotografo"
  | "locacao";

type AuthCtx = {
  session: Session | null;
  user: User | null;
  roles: AppRole[];
  loading: boolean;
  hasRole: (r: AppRole) => boolean;
  hasAny: (r: AppRole[]) => boolean;
  signOut: () => Promise<void>;
  refreshRoles: () => Promise<void>;
  impersonation: OperationalImpersonation | null;
  restoreSuperAdmin: () => Promise<void>;
  /**
   * F5: volta do LÍDER (gestor/TL) para a própria conta, sem senha, pela credencial de retorno da entrada
   * (`voltarDaEntradaLider`, cookie HttpOnly). Nunca lança; chamadas simultâneas (botão + prazo) viram uma.
   * Só para entradas `modo: "lider"`; a plataforma segue em `restoreSuperAdmin`.
   */
  voltarDoLider: (entrada: OperationalImpersonation) => Promise<Resultado>;
  /** Super-admin da PLATAFORMA (platform_admins). Só controla a tela; o banco decide. */
  platformAdmin: boolean;
  /** Contexto ativo do super-admin da plataforma numa imobiliária (null = fora). */
  platformContext: PlatformContext | null;
  /** true depois que o estado da plataforma foi lido (evita piscar a faixa/redirecionar cedo). */
  platformReady: boolean;
  refreshPlatform: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | undefined>(undefined);
/** Só para testes montarem a tela com um login falso (nada muda no app). */
export const AuthContextParaTeste = Ctx;

/**
 * Entrada que esta aba está usando: a de líder vem SÓ da memória da aba (F5); metadados de líder no localStorage
 * sem a sessão em memória desta aba não contam (são de outra aba ou sobra). Plataforma: o slot de sempre.
 */
function lerEntradaAtual(): OperationalImpersonation | null {
  const daAba = entradaDaAba();
  if (daAba) return daAba;
  const m = readOperationalImpersonation();
  return m?.modo === "lider" ? null : m;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [impersonation, setImpersonation] = useState<OperationalImpersonation | null>(null);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [platformContext, setPlatformContext] = useState<PlatformContext | null>(null);
  const [platformReady, setPlatformReady] = useState(false);
  const restoreImpersonationFn = useServerFn(restoreOperationalImpersonation);
  const encerrarInterrompidasFn = useServerFn(encerrarEntradasInterrompidas);
  const voltarLiderFn = useServerFn(voltarDaEntradaLider);
  const voltandoLider = useRef<Promise<Resultado> | null>(null);

  // Papéis reais (user_roles) + estado da plataforma. No contexto de uma imobiliária, os papéis
  // são os VIRTUAIS de administrador que o banco concede ao ator (nada é gravado em user_roles).
  const loadRoles = async (uid: string | undefined, force = false) => {
    if (!uid) {
      setRoles([]);
      setPlatformAdmin(false);
      setPlatformContext(null);
      setPlatformReady(true);
      return;
    }
    const [{ data }, state] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", uid),
      fetchPlatformState(uid, { force }),
    ]);
    setPlatformAdmin(state.isPlatformAdmin);
    setPlatformContext(state.context);
    setRoles(
      effectiveRoles(
        (data ?? []).map((r) => r.role as AppRole),
        state.context,
      ),
    );
    setPlatformReady(true);
  };

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((evt, s) => {
      // Saiu da conta: a próxima entrada nesta aba conta como novo acesso para o tour (t_7444a154).
      if (evt === "SIGNED_OUT") limparAcessosDaSessao(sessaoDaAba());
      setSession(s);
      setTimeout(() => {
        loadRoles(s?.user.id);
      }, 0);
    });
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      loadRoles(data.session?.user.id).finally(() => setLoading(false));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // F3c: entrada de líder interrompida (recarga/aba fechada/falha no meio da troca). A sessão do corretor só
  // existia na memória da aba, então aqui o navegador já é o líder; o servidor fecha a entrada pela credencial
  // de retorno (cookie HttpOnly). Sem marca da aba nem metadados de líder, não faz nada (nenhuma rede).
  useEffect(() => {
    void recuperarEntradaLiderInterrompida({
      encerrar: encerrarInterrompidasFn,
      avisar: (m) => toast.error(m),
    });
    // Uma vez por carga de página (como o efeito de sessão acima).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const sync = () => setImpersonation(lerEntradaAtual());
    sync();
    window.addEventListener(IMPERSONATION_EVENT, sync);
    return () => window.removeEventListener(IMPERSONATION_EVENT, sync);
  }, []);

  const restoreSuperAdmin = async () => {
    const state = readOperationalImpersonation();
    if (!state) throw new Error("Não há sessão administrativa para restaurar.");
    const result = await restoreImpersonationFn({ data: { auditId: state.auditId } });
    const { error } = await supabase.auth.verifyOtp({
      token_hash: result.tokenHash,
      type: "magiclink",
    });
    if (error) throw error;
    writeOperationalImpersonation(null);
    setImpersonation(null);
  };

  const voltarDoLider = (entrada: OperationalImpersonation): Promise<Resultado> => {
    // Só a entrada VIVA desta aba (memória), e só se for a mesma que a faixa mostra. Nunca relê o slot
    // compartilhado do localStorage (outra aba pode ter aberto outra entrada).
    const viva = entradaDaAba();
    if (entrada.modo !== "lider" || !viva || viva.auditId !== entrada.auditId)
      return Promise.resolve({ ok: false, mensagem: MSG_LIDER.voltar });
    if (voltandoLider.current) return voltandoLider.current;
    const p = voltarDaEntradaLiderNaTela(
      { auditId: viva.auditId, actorUserId: viva.actorUserId },
      { supabase, voltar: voltarLiderFn },
    )
      .catch((): Resultado => ({ ok: false, mensagem: MSG_LIDER.voltar }))
      .then((r) => {
        if (r.ok) setImpersonation(lerEntradaAtual());
        return r;
      })
      .finally(() => {
        voltandoLider.current = null;
      });
    voltandoLider.current = p;
    return p;
  };

  const value: AuthCtx = {
    session,
    user: session?.user ?? null,
    roles,
    loading,
    hasRole: (r) => roles.includes(r),
    hasAny: (rs) => rs.some((r) => roles.includes(r)),
    signOut: async () => {
      await supabase.auth.signOut();
    },
    refreshRoles: async () => {
      clearRouteAccessCache(); // cargo mudou: a próxima guarda de rota relê do banco
      return loadRoles(session?.user.id);
    },
    impersonation: impersonationMatchesSession(impersonation, session) ? impersonation : null,
    restoreSuperAdmin,
    voltarDoLider,
    platformAdmin,
    platformContext,
    platformReady,
    refreshPlatform: async () => loadRoles(session?.user.id, true),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Repassa aos filhos o mesmo contexto de login, mas com OUTROS papéis (só restringe; nada é gravado).
 * Usado em /minha-carreira para que admin/super_admin não herdem ali a visão de equipe (t_3fb22707).
 */
export function PapeisRestritos({ roles, children }: { roles: AppRole[]; children: ReactNode }) {
  const c = useAuth();
  const value: AuthCtx = {
    ...c,
    roles,
    hasRole: (r) => roles.includes(r),
    hasAny: (rs) => rs.some((r) => roles.includes(r)),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth fora do AuthProvider");
  return c;
}

/** F6: o mesmo contexto, ou null fora do AuthProvider (páginas fora da área logada, ex.: /trocar-senha). */
export function useAuthOpcional(): AuthCtx | null {
  return useContext(Ctx) ?? null;
}

export const ROLE_LABEL: Record<AppRole, string> = {
  corretor: "Corretor",
  gestor: "Gestor",
  team_leader: "Team Leader",
  juridico: "Jurídico",
  financeiro: "Financeiro",
  admin: "Administrador",
  // Papel de agência. "Super Admin" é só o da plataforma (platform_admins) — t_44d957b1.
  super_admin: "Administrador principal",
  lancamento: "Lançamento",
  staff: "Staff",
  // Só a área de fotos (t_0666d3f0).
  fotografo: "Fotógrafo",
  // Só a área de locação (t_1fe07126). Diferente dos papéis internos da Locação (gestora etc.).
  locacao: "Locação",
};
