import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { roomReservationEnabled } from "@/lib/room-reservation-module";
import { sistemasLigados, type SistemaModulo } from "@/lib/hub-sistemas";
import { destinoSeguro, linkPasse, SISTEMAS_PORTA } from "@/lib/porta-sistemas";

export const Route = createFileRoute("/_authenticated/meus-sistemas")({
  ssr: false,
  head: () => ({ meta: [{ title: "Meus sistemas — ADM MAX" }] }),
  component: MeusSistemas,
});

function MeusSistemas() {
  const [ligados, setLigados] = useState<ReadonlySet<SistemaModulo> | null>(null);
  const [salas, setSalas] = useState(false);
  useEffect(() => {
    let vivo = true;
    void sistemasLigados().then((r) => {
      if (vivo) setLigados(r);
    });
    void roomReservationEnabled().then((r) => {
      if (vivo) setSalas(r);
    });
    return () => {
      vivo = false;
    };
  }, []);
  const destino =
    typeof window !== "undefined"
      ? destinoSeguro(new URLSearchParams(window.location.search).get("destino"))
      : null;
  const escolhido = SISTEMAS_PORTA.find((s) => s.id === destino);
  const disponivel = (s: (typeof SISTEMAS_PORTA)[number]) => {
    if (s.id === "salas") return salas;
    if ("modulo" in s) return ligados?.has(s.modulo as SistemaModulo) === true;
    return Boolean("path" in s && s.path);
  };
  useEffect(() => {
    if (!escolhido || !ligados || !disponivel(escolhido)) return;
    if ("app" in escolhido && escolhido.app) window.location.replace(linkPasse(escolhido.app));
    else if ("path" in escolhido && escolhido.path) window.location.replace(escolhido.path);
    // A verificação de módulos é reavaliada ao carregar; o destino é sempre uma constante local.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destino, ligados, salas]);

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-5 sm:p-8">
      <div>
        <h1 title="Meus sistemas" className="text-3xl font-bold">
          Meus sistemas
        </h1>
        <p className="mt-2 text-muted-foreground">
          Escolha onde deseja trabalhar. Seu login no ADM MAX já está confirmado.
        </p>
      </div>
      {destino && escolhido && ligados && !disponivel(escolhido) && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
        >
          Esse sistema não está disponível para sua imobiliária. Fale com o gestor se precisar de
          acesso.
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SISTEMAS_PORTA.map((s) => {
          const ativo = disponivel(s);
          const url =
            "app" in s && s.app ? linkPasse(s.app) : "path" in s && s.path ? s.path : undefined;
          const conteudo = (
            <>
              <img src={s.icon} alt="" className="h-12 w-12" />
              <h2 className="mt-3 text-lg font-semibold">{s.nome}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {ativo ? "Acessar →" : "Em breve"}
              </p>
            </>
          );
          return ativo && url ? (
            <a
              key={s.id}
              href={url}
              className="block rounded-2xl border bg-card p-5 shadow-sm transition hover:border-primary hover:shadow-md"
            >
              {conteudo}
            </a>
          ) : (
            <div key={s.id} className="rounded-2xl border bg-muted/30 p-5 opacity-75">
              {conteudo}
            </div>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        Não tem conta no ADM MAX? Fale com o gestor da sua imobiliária. Nenhum pedido é enviado
        automaticamente.
      </p>
      <Link to="/dashboard" className="text-sm text-primary underline">
        Voltar ao ADM MAX
      </Link>
    </main>
  );
}
