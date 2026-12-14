import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "@/routes/_authenticated/exclusividades.$id";
import { CAP, type fixture } from "./anuncio-rede";
export function montar(st: ReturnType<typeof fixture>["st"]) {
  const root = createRootRoute();
  const detail = (Route as unknown as { update: (o: object) => never }).update({
    path: "/exclusividades/$id",
    getParentRoute: () => root,
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/dashboard",
    component: () => <p>Acesso negado</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, detail]),
    history: createMemoryHistory({ initialEntries: ["/exclusividades/" + CAP] }),
  });
  function Tela() {
    return (
      <AuthContextParaTeste.Provider value={{ ...st.auth } as never}>
        <RouterProvider router={router as never} />
      </AuthContextParaTeste.Provider>
    );
  }
  return { router, Tela };
}
