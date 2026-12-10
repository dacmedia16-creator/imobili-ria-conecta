import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { MaxHubAuthShell, maxHubPrimaryButton } from "@/components/MaxHubAuthShell";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { errorMessage } from "@/lib/errors";
import { LOGIN_SO_GOOGLE } from "@/lib/login-so-google";
import { entradaComoOutro } from "@/lib/bloqueio-como-outro";
import {
  BloqueioComoOutro,
  sessaoAtualComoOutro,
  useComoOutroForaDoShell,
} from "@/components/BloqueioComoOutro";

export const Route = createFileRoute("/trocar-senha")({
  ssr: false,
  head: () => ({ meta: [{ title: "Trocar senha — Portal Imobiliária" }] }),
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/auth" });
    // F6 (SPEC t_00bd5f3c §7): com sessão "como outro" a página abre SÓ para mostrar o aviso e a volta
    // (o formulário não aparece). Sem ela, os redirecionamentos de sempre.
    if (entradaComoOutro(data.session)) return;
    // Login só com Google (t_93e80346): troca obrigatória de senha desativada.
    if (LOGIN_SO_GOOGLE || !data.session.user.user_metadata?.must_change_password)
      throw redirect({ to: "/dashboard" });
  },
  component: TrocarSenhaPage,
});

function TrocarSenhaPage() {
  const router = useRouter();
  // F6 (SPEC t_00bd5f3c §7): com sessão "como outro" a senha só muda na própria conta. Só orienta: o banco
  // (F2) recusa o updateUser mesmo se alguém chamar a API direto.
  const comoOutro = useComoOutroForaDoShell();
  useEffect(() => {
    if (comoOutro === null && LOGIN_SO_GOOGLE)
      void router.navigate({ to: "/dashboard", replace: true });
  }, [comoOutro, router]);
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState<{
    field: "nova-senha" | "confirmar-senha";
    message: string;
  } | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (senha !== confirmacao) {
      e.currentTarget.querySelector<HTMLInputElement>("#confirmar-senha")?.focus();
      setFieldError({ field: "confirmar-senha", message: "As senhas não coincidem." });
      return;
    }
    setFieldError(null);
    setLoading(true);
    try {
      // Reconfere na hora de gravar (não confia no que a tela mostrou).
      if (await sessaoAtualComoOutro()) return;
      const { error } = await supabase.auth.updateUser({
        password: senha,
        data: { must_change_password: false },
      });
      if (error) throw error;
      toast.success("Senha atualizada!");
      router.navigate({ to: "/dashboard", replace: true });
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao trocar a senha"));
    } finally {
      setLoading(false);
    }
  };

  // Visual no estilo da página MAX HUB (t_610c48f7); marca neutra antes do login (t_475d2778).
  return (
    <MaxHubAuthShell footer={`© ${new Date().getFullYear()} ADM MAX`}>
      <Card className="mx-auto w-full max-w-md rounded-3xl font-maxhub">
        <CardHeader className="space-y-2 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-[#dc1c2e]" />
          <CardTitle className="font-maxhub-display">Troque sua senha</CardTitle>
          <CardDescription>
            Este é seu primeiro acesso — defina uma senha nova antes de continuar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {comoOutro === undefined || (!comoOutro && LOGIN_SO_GOOGLE) ? null : comoOutro ? (
            <BloqueioComoOutro entrada={comoOutro} />
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div>
                <Label htmlFor="nova-senha">Nova senha</Label>
                <Input
                  id="nova-senha"
                  aria-invalid={fieldError?.field === "nova-senha"}
                  aria-describedby={
                    fieldError?.field === "nova-senha" ? "nova-senha-erro" : undefined
                  }
                  autoComplete="new-password"
                  type="password"
                  value={senha}
                  onChange={(e) => {
                    setSenha(e.target.value);
                    setFieldError(null);
                  }}
                  required
                  minLength={8}
                />
                {fieldError?.field === "nova-senha" && (
                  <p id="nova-senha-erro" role="alert" className="mt-1 text-sm text-destructive">
                    {fieldError.message}
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="confirmar-senha">Confirmar nova senha</Label>
                <Input
                  id="confirmar-senha"
                  aria-invalid={fieldError?.field === "confirmar-senha"}
                  aria-describedby={
                    fieldError?.field === "confirmar-senha" ? "confirmar-senha-erro" : undefined
                  }
                  autoComplete="new-password"
                  type="password"
                  value={confirmacao}
                  onChange={(e) => {
                    setConfirmacao(e.target.value);
                    setFieldError(null);
                  }}
                  required
                  minLength={8}
                />
                {fieldError?.field === "confirmar-senha" && (
                  <p
                    id="confirmar-senha-erro"
                    role="alert"
                    className="mt-1 text-sm text-destructive"
                  >
                    {fieldError.message}
                  </p>
                )}
              </div>
              <Button
                type="submit"
                className={`${maxHubPrimaryButton} h-auto w-full`}
                disabled={loading}
              >
                {loading ? "Salvando…" : "Salvar e continuar"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </MaxHubAuthShell>
  );
}
