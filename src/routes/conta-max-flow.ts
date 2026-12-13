import { contaMaxLoginUrl, contaMaxLogoutUrl } from "@/lib/dominios";
export type ContaMaxErrorCode =
  | "SEM_TICKET"
  | "TIMEOUT_PONTE"
  | "TIMEOUT_SESSAO"
  | "PONTE_401"
  | "PONTE_ERRO"
  | "SEM_TOKEN"
  | "SESSAO_ERRO"
  | "CONTA_NAO_CADASTRADA"
  | "ACESSO_INATIVO"
  | "PASSE_USADO";

export type ContaMaxFailure = {
  code: ContaMaxErrorCode;
  message: string;
  at: Date;
  /** Motivo técnico da ponte (só códigos fixos da lista abaixo, nunca e-mail), para o suporte. */
  motivo?: string;
  /** Mostra "Sair e trocar de conta" (entrou com um Google que não está no ADM MAX). */
  trocarConta?: boolean;
};

const messages: Record<ContaMaxErrorCode, string> = {
  SEM_TICKET: "O passe de acesso não foi encontrado.",
  TIMEOUT_PONTE: "A validação do acesso demorou demais. Tente de novo.",
  TIMEOUT_SESSAO: "A criação da sessão demorou demais. Tente de novo.",
  PONTE_401: "O passe de acesso não foi aceito. Tente entrar novamente.",
  PONTE_ERRO:
    "Não foi possível concluir o acesso. Se você não tem conta ativa no ADM MAX, fale com o gestor da sua imobiliária. Nenhum pedido foi enviado.",
  SEM_TOKEN: "Não foi possível concluir o acesso pela Conta MAX.",
  SESSAO_ERRO: "Não foi possível concluir a sessão pela Conta MAX.",
  CONTA_NAO_CADASTRADA:
    "Esse Google não está cadastrado no ADM MAX. Clique em Sair e entre com o e-mail da sua imobiliária.",
  ACESSO_INATIVO: "Seu acesso ao ADM MAX não está ativo. Fale com o gestor da sua imobiliária.",
  PASSE_USADO: "Esse acesso já foi usado. Volte ao UniHub e clique em ADM MAX de novo.",
};

/** Motivos devolvidos pela Edge Function conta-max-bridge que têm mensagem própria (t_5190dccc). */
const motivos: Record<string, ContaMaxErrorCode> = {
  account_email_not_found: "CONTA_NAO_CADASTRADA",
  organization_inactive: "ACESSO_INATIVO",
  organization_mismatch: "ACESSO_INATIVO",
  identity_revoked: "ACESSO_INATIVO",
  linked_user_unavailable: "ACESSO_INATIVO",
  ticket_reused: "PASSE_USADO",
};

type BridgeError = { context?: { status?: number; json?: () => Promise<unknown> } };

/** Lê o campo `error` do corpo da resposta; qualquer falha de leitura vira "sem motivo". */
async function lerMotivo(error: BridgeError): Promise<string | undefined> {
  try {
    const body = (await error.context?.json?.()) as { error?: unknown } | undefined;
    return typeof body?.error === "string" && body.error in motivos ? body.error : undefined;
  } catch {
    return undefined;
  }
}

export function startContaMaxBridge(options: {
  ticket: string | null;
  returnTo: string | null;
  invoke: (ticket: string) => Promise<{
    data: { access_token?: string; refresh_token?: string } | null;
    error: BridgeError | null;
  }>;
  setSession: (tokens: {
    access_token: string;
    refresh_token: string;
  }) => Promise<{ error: unknown }>;
  navigate: (
    to:
      | "/reservas-salas"
      | "/dashboard"
      | "/meus-sistemas"
      | "/meus-sistemas?destino=estudo"
      | "/meus-sistemas?destino=visita"
      | "/meus-sistemas?destino=salas",
  ) => Promise<unknown>;
  onError: (failure: ContaMaxFailure) => void;
  timeoutMs?: number;
}): () => void {
  let active = true;
  let phase: "ponte" | "sessao" = "ponte";
  const timer = options.ticket
    ? setTimeout(
        () => fail(phase === "ponte" ? "TIMEOUT_PONTE" : "TIMEOUT_SESSAO"),
        options.timeoutMs ?? 15_000,
      )
    : undefined;
  const fail = (code: ContaMaxErrorCode, motivo?: string) => {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    options.onError({
      code,
      message: messages[code],
      at: new Date(),
      ...(motivo ? { motivo } : {}),
      ...(code === "CONTA_NAO_CADASTRADA" ? { trocarConta: true } : {}),
    });
  };

  if (!options.ticket) {
    fail("SEM_TICKET");
    return () => {
      active = false;
    };
  }

  const ticket = options.ticket;
  void (async () => {
    try {
      const { data, error } = await options.invoke(ticket);
      if (!active) return;
      if (error) {
        const motivo = error.context?.json ? await lerMotivo(error) : undefined;
        if (!active) return;
        if (motivo) fail(motivos[motivo], motivo);
        else fail(error.context?.status === 401 ? "PONTE_401" : "PONTE_ERRO");
        return;
      }
      if (!data?.access_token || !data?.refresh_token) {
        fail("SEM_TOKEN");
        return;
      }
      phase = "sessao";
      const { error: sessionError } = await options.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
      });
      if (!active) return;
      if (sessionError) {
        fail("SESSAO_ERRO");
        return;
      }
      active = false;
      clearTimeout(timer);
      const destino = options.returnTo;
      await options.navigate(
        destino === "/reservas-salas" ||
          destino === "/meus-sistemas" ||
          destino === "/meus-sistemas?destino=estudo" ||
          destino === "/meus-sistemas?destino=visita" ||
          destino === "/meus-sistemas?destino=salas"
          ? destino
          : "/dashboard",
      );
    } catch {
      fail(phase === "ponte" ? "PONTE_ERRO" : "SESSAO_ERRO");
    }
  })();

  return () => {
    active = false;
    clearTimeout(timer);
  };
}

/**
 * Volta da Conta MAX quando o login começou por um convite (t_6e4dab96). A ponte só devolve uma
 * reserva de cadastro se o e-mail Google for exatamente o convidado; nenhuma sessão é aberta aqui.
 */
export async function runContaMaxInvite(options: {
  ticket: string | null;
  inviteToken: string;
  invoke: (body: { ticket: string; invite_token: string }) => Promise<{
    data: { invite_claim?: string } | null;
    error: { context?: { status?: number; json?: () => Promise<unknown> } } | null;
  }>;
}): Promise<{ ok: true; claim: string } | { ok: false; code: string }> {
  if (!options.ticket) return { ok: false, code: "invalid_ticket" };
  try {
    const { data, error } = await options.invoke({
      ticket: options.ticket,
      invite_token: options.inviteToken,
    });
    if (error) {
      let code = "convite_falhou";
      try {
        const body = (await error.context?.json?.()) as { error?: unknown } | undefined;
        if (typeof body?.error === "string") code = body.error;
      } catch {
        /* corpo ilegível: mensagem genérica */
      }
      return { ok: false, code };
    }
    if (!data?.invite_claim) return { ok: false, code: "convite_falhou" };
    return { ok: true, claim: data.invite_claim };
  } catch {
    return { ok: false, code: "convite_falhou" };
  }
}

function limparSessaoLocal(options: {
  supabaseUrl: string | undefined;
  storage: Pick<Storage, "removeItem">;
  signOut: () => Promise<unknown>;
}) {
  // A renovação presa pode manter o lock do SDK: não espere signOut para sair da página.
  try {
    void options.signOut().catch(() => {});
  } catch {
    /* seguir para o login */
  }
  try {
    if (options.supabaseUrl) {
      const ref = new URL(options.supabaseUrl).hostname.split(".")[0];
      options.storage.removeItem(`sb-${ref}-auth-token`);
    }
  } catch {
    /* armazenamento indisponível: o redirecionamento continua */
  }
}

/**
 * "Sair e trocar de conta" (t_5190dccc): mesmo caminho do "Sair da Conta MAX" do menu — limpa a
 * sessão local e manda ao /logout da Conta MAX (homologação volta ao /auth).
 */
export function sairTrocarContaMax(options: {
  supabaseUrl: string | undefined;
  homolog: boolean;
  storage: Pick<Storage, "removeItem">;
  signOut: () => Promise<unknown>;
  replace: (url: string) => void;
}) {
  limparSessaoLocal(options);
  options.replace(options.homolog ? "/auth" : contaMaxLogoutUrl());
}

export function retryContaMaxLogin(options: {
  supabaseUrl: string | undefined;
  homolog: boolean;
  returnTo: string | null;
  storage: Pick<Storage, "removeItem">;
  signOut: () => Promise<unknown>;
  replace: (url: string) => void;
}) {
  limparSessaoLocal(options);
  const retorno = options.returnTo;
  const permitido =
    retorno === "/reservas-salas" ||
    retorno === "/meus-sistemas" ||
    retorno === "/meus-sistemas?destino=estudo" ||
    retorno === "/meus-sistemas?destino=visita" ||
    retorno === "/meus-sistemas?destino=salas";
  options.replace(
    contaMaxLoginUrl(
      options.homolog ? "adm-max-homolog" : "adm-max",
      permitido ? retorno : undefined,
    ),
  );
}
