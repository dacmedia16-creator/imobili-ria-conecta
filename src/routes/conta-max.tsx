import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  retryContaMaxLogin,
  runContaMaxInvite,
  sairTrocarContaMax,
  startContaMaxBridge,
  type ContaMaxFailure,
} from "./conta-max-flow";
import { INVITE_CLAIM_STORAGE, pendingInviteStorage, takePendingInvite } from "@/lib/org-invites";

export const Route = createFileRoute("/conta-max")({
  ssr: false,
  component: ContaMaxBridge,
});

function ContaMaxBridge() {
  const router = useRouter();
  const [failure, setFailure] = useState<ContaMaxFailure | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Login iniciado por um convite (t_6e4dab96): a ponte só confere o e-mail e reserva o cadastro.
    const inviteToken = takePendingInvite(pendingInviteStorage(window));
    if (inviteToken) {
      let active = true;
      void runContaMaxInvite({
        ticket: params.get("ticket"),
        inviteToken,
        invoke: (body) => supabase.functions.invoke("conta-max-bridge", { body }),
      }).then((r) => {
        if (!active) return;
        if (r.ok) window.sessionStorage.setItem(INVITE_CLAIM_STORAGE, r.claim);
        else window.sessionStorage.removeItem(INVITE_CLAIM_STORAGE);
        void router.navigate({
          to: "/convite/cadastro",
          search: r.ok ? {} : { erro: r.code },
          replace: true,
        });
      });
      return () => {
        active = false;
      };
    }
    return startContaMaxBridge({
      ticket: params.get("ticket"),
      returnTo: params.get("return_to"),
      invoke: (ticket) => supabase.functions.invoke("conta-max-bridge", { body: { ticket } }),
      setSession: (tokens) => supabase.auth.setSession(tokens),
      navigate: (to) =>
        to.startsWith("/meus-sistemas")
          ? Promise.resolve(window.location.replace(to))
          : router.navigate({
              to: to === "/reservas-salas" ? "/reservas-salas" : "/dashboard",
              replace: true,
            }),
      onError: setFailure,
    });
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-6">
      <section className="w-full max-w-md rounded-xl border bg-background p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold">ADM MAX</h1>
        <div className="mt-4 flex flex-col items-center gap-3" role="status" aria-live="polite">
          {!failure ? (
            <span
              aria-label="Carregando"
              className="h-8 w-8 animate-spin motion-reduce:animate-none rounded-full border-4 border-muted border-t-primary"
            />
          ) : null}
          <p className={failure ? "text-base text-foreground" : "text-muted-foreground"}>
            {failure ? failure.message : "Validando seu acesso pela Conta MAX…"}
          </p>
          {failure ? (
            <>
              <p className="text-xs text-muted-foreground">
                Código: {failure.code}
                {failure.motivo ? ` (${failure.motivo})` : ""} · Horário:{" "}
                {failure.at.toLocaleTimeString("pt-BR")}
              </p>
              <div className="flex w-full flex-col gap-2">
                {failure.trocarConta ? (
                  <button
                    type="button"
                    className="min-h-11 w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                    onClick={() =>
                      sairTrocarContaMax({
                        supabaseUrl: import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
                        homolog: import.meta.env.VITE_HOMOLOG_ONLY === "true",
                        storage: window.localStorage,
                        signOut: () => supabase.auth.signOut({ scope: "local" }),
                        replace: (url) => window.location.replace(url),
                      })
                    }
                  >
                    Sair e trocar de conta
                  </button>
                ) : null}
                <button
                  type="button"
                  className={
                    failure.trocarConta
                      ? "min-h-11 w-full rounded-md border px-4 py-2 text-sm font-medium"
                      : "min-h-11 w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                  }
                  onClick={() =>
                    retryContaMaxLogin({
                      supabaseUrl: import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
                      homolog: import.meta.env.VITE_HOMOLOG_ONLY === "true",
                      returnTo: new URLSearchParams(window.location.search).get("return_to"),
                      storage: window.localStorage,
                      signOut: () => supabase.auth.signOut({ scope: "local" }),
                      replace: (url) => window.location.replace(url),
                    })
                  }
                >
                  Tentar de novo
                </button>
              </div>
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}
