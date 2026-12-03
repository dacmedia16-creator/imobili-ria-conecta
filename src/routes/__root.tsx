import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { Toaster } from "@/components/ui/sonner";
import type { RouterAuth } from "@/lib/route-access";
import { APP_ORIGIN } from "@/lib/dominios";
import { TEXTO_ERRO_PAGINA, TEXTO_PAGINA_NAO_ENCONTRADA } from "@/lib/error-page";
import { instalarCapturaErrosFront, registrarErroFront } from "@/lib/erros-front";

const IS_HOMOLOG = import.meta.env.VITE_HOMOLOG_ONLY === "true";
const HOMOLOG_URL = "https://adm-max-homolog.dacmedia16.workers.dev";
// Marca neutra (t_475d2778): antes do login a imobiliária ainda não é conhecida, e o mesmo
// portal atende várias imobiliárias. A og-image antiga dizia "Sistema exclusivo RE/MAX Única
// Escolha", por isso saiu do cartão de compartilhamento.
const SITE_TITLE = IS_HOMOLOG ? "ADM MAX — Homologação" : "ADM MAX — Portal da imobiliária";
const SITE_DESCRIPTION = IS_HOMOLOG
  ? "Ambiente interno de demonstração do ADM MAX, com dados fictícios."
  : "ADM MAX: gestão de vendas, contratos e comissões para imobiliárias, do cadastro ao pós-venda.";
const SHARE_DESCRIPTION = IS_HOMOLOG
  ? "Ambiente interno de demonstração do ADM MAX."
  : SITE_DESCRIPTION;
const OG_IMAGE_URL = `${APP_ORIGIN}/unihub-previa-link-1200x630.png`;

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          {TEXTO_PAGINA_NAO_ENCONTRADA.titulo}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {TEXTO_PAGINA_NAO_ENCONTRADA.explicacao}
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {TEXTO_PAGINA_NAO_ENCONTRADA.inicio}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  useEffect(() => {
    registrarErroFront("tela", error);
  }, [error]);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {TEXTO_ERRO_PAGINA.titulo}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{TEXTO_ERRO_PAGINA.explicacao}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {TEXTO_ERRO_PAGINA.tentarDeNovo}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {TEXTO_ERRO_PAGINA.inicio}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient; auth: RouterAuth }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: SITE_TITLE },
      { name: "description", content: SITE_DESCRIPTION },
      { property: "og:title", content: SITE_TITLE },
      { property: "og:description", content: SHARE_DESCRIPTION },
      { property: "og:type", content: "website" },
      // Domínio principal vem de dominios.ts (t_a69e9d11); os antigos redirecionam para ele.
      { property: "og:url", content: IS_HOMOLOG ? HOMOLOG_URL : APP_ORIGIN },
      { property: "og:locale", content: "pt_BR" },
      // Logo novo do UniHub (t_692b3d97, aprovado por Denis em 03/12/2026). URL absoluta: WhatsApp,
      // Facebook e X não aceitam caminho relativo. Nome de arquivo novo = cache-busting.
      ...(!IS_HOMOLOG
        ? [
            { property: "og:image", content: OG_IMAGE_URL },
            { property: "og:image:type", content: "image/png" },
            { property: "og:image:width", content: "1200" },
            { property: "og:image:height", content: "630" },
            { property: "og:image:alt", content: "UniHub — Plataforma Integrada" },
          ]
        : []),
      { name: "twitter:card", content: IS_HOMOLOG ? "summary" : "summary_large_image" },
      { name: "twitter:title", content: SITE_TITLE },
      { name: "twitter:description", content: SHARE_DESCRIPTION },
      ...(!IS_HOMOLOG ? [{ name: "twitter:image", content: OG_IMAGE_URL }] : []),
      ...(IS_HOMOLOG ? [{ name: "robots", content: "noindex, nofollow, noarchive" }] : []),
      { name: "theme-color", content: "#0b1330" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      // "default" = barra de status clara com relógio escuro, e a página começa abaixo dela
      // (t_1ebe1a47). Com "black-translucent" o relógio branco ficava por cima do cabeçalho branco.
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "ADM MAX" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      ...(!IS_HOMOLOG
        ? [
            { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
            { rel: "icon", type: "image/svg+xml", href: "/unihub-favicon.svg" },
            { rel: "icon", type: "image/png", sizes: "32x32", href: "/unihub-favicon-32.png" },
            { rel: "apple-touch-icon", sizes: "180x180", href: "/unihub-apple-touch-icon-180.png" },
            { rel: "manifest", href: "/manifest.webmanifest" },
          ]
        : []),
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    // Erros não tratados do navegador -> /api/erros-front (resumo mascarado, t_59e94d27).
    instalarCapturaErrosFront();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster
        richColors
        position="top-right"
        // Avisos abaixo do relógio/bateria no app da tela inicial (t_1ebe1a47); 0 no navegador.
        mobileOffset={{ top: "calc(16px + env(safe-area-inset-top))" }}
      />
    </QueryClientProvider>
  );
}
