// @vitest-environment jsdom
/**
 * F3 da SPEC t_1931a294 (cartão t_d4831387): lista /locacoes com Ativas, Arquivadas e Encerradas.
 * Kit da fábrica (modelo-rota-real): ROTA REAL `locacoes.index.tsx` montada, guarda REAL `guardLocacaoRoute`,
 * chamadores REAIS de `locacao-db` e supabase-js REAL; só o `fetch` é falso (registra cada chamada com o token).
 * Total fixo 86 = 20 × 4 (L, acesso ao detalhe, escopo do histórico, C) + 6 (filtros/vazios, última própria,
 * fila certa/totais, comissão/consulta com dois processos, erro/resposta antiga/lote, 390/1280 px em Chrome).
 * O oráculo de autorização é a suíte SQL F1 (328): aqui a rede devolve o que o banco devolveria a cada papel e o
 * teste prova que a tela mostra só isso, nas listas certas, sem ampliar leitura nem habilitar ação nova.
 * Dados 100% fictícios.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const URL_SB = "https://locacao-f3.invalid";
const uid = (n: number) => `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// Matriz SPEC §74–95: [papel, L, D, H, C]. Índice + 1 = número do ator.
const MATRIZ = [
  ["Administrador", "V", "V", "V", "V"],
  ["Administrador principal", "V", "V", "V", "V"],
  ["Corretor responsável", "P", "P", "P", "V"],
  ["Outro corretor", "N", "N", "N", "V"],
  ["Gestora (só Locação)", "V", "V", "V", "V"],
  ["Contratos (só Locação)", "V", "V", "V", "V"],
  ["Vistoria (só Locação)", "V", "V", "V", "V"],
  ["Quem pediu (corretor da ficha)", "P", "P", "P", "V"],
  ["Staff", "V", "V", "V", "N"],
  ["Financeiro global", "V", "V", "V", "N"],
  ["Financeiro só Locação, não dono", "N", "N", "N", "V"],
  ["Gestor líder", "E", "E", "E", "V"],
  ["Team Leader líder", "E", "E", "E", "V"],
  ["Gestor não líder", "N", "N", "N", "V"],
  ["TL não líder", "N", "N", "N", "V"],
  ["Jurídico", "N", "N", "N", "N"],
  ["Administrador de B contra A", "N", "N", "N", "N"],
  ["Sem login (anon)", "N", "N", "N", "N"],
  ["Inativo", "N", "N", "N", "N"],
  ["Módulo desligado", "N", "N", "N", "N"],
] as const;
const SEM_GUARDA = new Set([18, 19, 20]); // anon, inativo e módulo desligado não passam da guarda real
const PAPEIS: Record<number, string[]> = {
  5: ["gestora"],
  6: ["contratos"],
  7: ["vistoria"],
  // Financeiro global é papel da organização (não papel da Locação): locacao_contexto não o lista.
  11: ["financeiro"],
  21: ["financeiro"],
  22: ["financeiro"],
};
const DONO = uid(3);
const LIDERADO = uid(8); // Quem pediu é liderado do Gestor/TL líder

type Ficha = Record<string, unknown> & { id: string; corretor_id: string };
const fid = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dia = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
function ficha(
  n: number,
  etapa: string,
  opts: {
    dono?: string;
    situacao?: "ativa" | "encerrada";
    arquivada?: string | null;
    devolvida?: boolean;
    chave?: string | null;
    equipe?: string;
    parado?: number;
    endereco?: string;
  } = {},
): Ficha {
  return {
    id: fid(n),
    numero: n,
    codigo: `LOC-${String(n).padStart(4, "0")}`,
    corretor_id: opts.dono ?? DONO,
    corretor_nome: opts.dono === LIDERADO ? "Corretora Fictícia B" : "Corretor Fictício A",
    etapa,
    situacao: opts.situacao ?? "ativa",
    devolvida: opts.devolvida ?? false,
    motivo_devolucao: null,
    etapa_desde: dia(opts.parado ?? 1),
    candidato: { nome: `Candidato Fictício ${n}` },
    endereco: opts.endereco ?? `Rua Fictícia ${n}, 10`,
    aluguel: 1000 + n,
    garantia: "fiador",
    taxa_adm: 10,
    equipe_nome: opts.equipe ?? "Equipe Norte",
    chave_em: opts.chave ?? null,
    ciclo: {
      arquivada: !!opts.arquivada,
      arquivada_em: opts.arquivada ?? null,
      envio: "enviada",
      primeiro_envio: null,
      revisao: null,
      excluir: false,
      arquivar: false,
      reabrir: false,
      reabrir_pre: false,
    },
  };
}
// Recorte fixo: 2 ativas (Pré e Aprovação), 1 arquivada de origem ativa, 1 encerrada, 1 arquivada encerrada,
// 1 comissão arquivada com chave e 1 ativa do liderado.
const BASE = () => [
  ficha(41, "pre_analise", { parado: 8 }),
  ficha(42, "aprovacao"),
  ficha(44, "aprovacao", { arquivada: dia(2), parado: 9 }),
  ficha(45, "aprovacao", { situacao: "encerrada", equipe: "Equipe Sul" }),
  ficha(46, "aprovacao", { situacao: "encerrada", arquivada: dia(3) }),
  ficha(47, "comissao", { arquivada: dia(1), chave: dia(4) }),
  ficha(48, "documentacao", { dono: LIDERADO }),
];
const estado = {
  chamadas: [] as { rpc: string; corpo: Record<string, unknown>; ator: number }[],
  externas: 0,
  lista: BASE() as Ficha[] | unknown,
  listaAtraso: [] as number[],
  consulta: [] as unknown[],
};

function visiveis(ator: number, l: Ficha[]): Ficha[] {
  const leitura = ator > 20 ? (ator === 21 ? "P" : "N") : MATRIZ[ator - 1][1];
  if (leitura === "V") return l;
  if (leitura === "P")
    return l.filter(
      (f) =>
        f.corretor_id === uid(ator === 21 ? 21 : ator) ||
        (ator === 8 && f.corretor_id === LIDERADO),
    );
  if (leitura === "E") return l.filter((f) => f.corretor_id === LIDERADO);
  return [];
}
const DETALHE_OK = (ator: number, id: string) => {
  const leitura = MATRIZ[ator - 1][2];
  if (leitura === "V") return true;
  if (leitura === "P") return id === (ator === 8 ? fid(48) : fid(41));
  if (leitura === "E") return id === fid(48);
  return false;
};

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const negar = () => json({ code: "42501", message: "Sem acesso." }, 403);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (n: number) =>
  `${b64({ alg: "HS256" })}.${b64({ sub: uid(n), exp: 4102444800, role: "authenticated" })}.x`;
function atorDe(h: HeadersInit | undefined): number {
  const a = new Headers(h).get("authorization") ?? "";
  for (let n = 1; n <= 22; n++) if (a === `Bearer ${token(n)}`) return n;
  return 0;
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return json({}, 404);
  }
  const ator = atorDe(init?.headers);
  if (url === `${URL_SB}/auth/v1/user`) return ator ? json({ id: uid(ator) }) : json({}, 401);
  if (!url.startsWith(`${URL_SB}/rest/v1/rpc/`)) return json([]);
  const rpc = url.split("/").pop()!.split("?")[0];
  const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  estado.chamadas.push({ rpc, corpo, ator });
  const ok = ator >= 1 && ator !== 19 && ator !== 20;
  if (rpc === "locacao_enabled") return json(ok);
  if (rpc === "ajuda_max_locacao_enabled") return json(false);
  if (!ok) return negar();
  if (rpc === "locacao_contexto")
    return json({
      usuario_id: uid(ator),
      papeis: PAPEIS[ator] ?? [],
      admin: ator === 1 || ator === 2,
      gerencia: ator === 1 || ator === 2 || ator === 9,
      ve_comissao: [1, 2, 3, 10].includes(ator),
      config: {},
      pessoas: {},
    });
  if (rpc === "locacao_lista") {
    const atraso = estado.listaAtraso.shift();
    if (atraso) await espera(atraso);
    const l = estado.lista;
    return json(Array.isArray(l) ? visiveis(ator, l as Ficha[]) : l);
  }
  if (rpc === "locacao_detalhe") {
    if (!DETALHE_OK(ator, String(corpo._id))) return negar();
    const f = (BASE() as Ficha[]).find((x) => x.id === corpo._id)!;
    return json({
      ...f,
      eventos: [
        { em: dia(3), descricao: "Pré-análise enviada à gestora", papel: "corretor" },
        { em: dia(2), descricao: "Ficha arquivada", papel: "gestora" },
      ],
    });
  }
  if (rpc === "locacao_criar")
    return MATRIZ[ator - 1]?.[4] === "V" ? json({ id: fid(99) }) : negar();
  if (rpc === "locacao_consultar_imovel") return json(estado.consulta);
  return json([]);
});
vi.stubGlobal("fetch", fetchFalso);

const guardado = new Map<string, string>();
const CHAVE = "sb-f3-auth";
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_ficticia", {
      auth: {
        persistSession: true,
        storage: {
          getItem: (k: string) => guardado.get(k) ?? null,
          setItem: (k: string, v: string) => void guardado.set(k, v),
          removeItem: (k: string) => void guardado.delete(k),
        },
        storageKey: CHAVE,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});
const busca = { aba: undefined as string | undefined };
const navegou: unknown[] = [];
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => ({ ...busca }),
    useParams: () => ({}),
  }),
  Link: ({ children, params, ...p }: { children?: ReactNode; params?: { id?: string } }) => {
    const props = { ...p } as Record<string, unknown>;
    delete props.to;
    return createElement("a", { ...props, href: `/locacoes/${params?.id ?? ""}` }, children);
  },
  useNavigate: () => (x: { search?: { aba?: string } }) => {
    navegou.push(x);
    busca.aba = x.search?.aba;
  },
  redirect: (d: { to: string }) => ({ redirecionaPara: d.to }),
}));

function entrar(n: number) {
  guardado.clear();
  if (n === 18) return;
  guardado.set(
    CHAVE,
    JSON.stringify({
      access_token: token(n),
      refresh_token: `r-${n}`,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: 4102444800,
      user: {
        id: uid(n),
        aud: "authenticated",
        role: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    }),
  );
}
const db = await import("@/lib/locacao-db");
async function guarda(): Promise<string | null> {
  try {
    await db.guardLocacaoRoute();
    return null;
  } catch (e) {
    const d = (e as { redirecionaPara?: string; options?: { to?: string } }).redirecionaPara;
    return d ?? (e as { options?: { to?: string } }).options?.to ?? "erro";
  }
}
const pausa = (ms: number) => act(() => espera(ms));
const listas = () => estado.chamadas.filter((c) => c.rpc === "locacao_lista");
async function abrir(n: number, aba?: string): Promise<string | null> {
  entrar(n);
  busca.aba = aba;
  const destino = await guarda();
  if (destino) return destino;
  const { Route } = await import("./locacoes.index");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  for (let i = 0; i < 60; i++) {
    await pausa(50);
    if (screen.queryAllByRole("tablist").length || screen.queryByText("Tentar de novo")) break;
  }
  return null;
}
async function rerenderAba(aba: string) {
  busca.aba = aba;
  const { Route } = await import("./locacoes.index");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  cleanup();
  render(createElement(Tela));
  for (let i = 0; i < 60; i++) {
    await pausa(50);
    if (screen.queryAllByRole("tablist").length) break;
  }
}
const abaTexto = (v: string) => screen.queryByTestId(`locacao-aba-${v}`)?.textContent ?? null;
const corpo = () => document.body.textContent ?? "";
async function focar() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await pausa(150);
}

let executados = 0;
const TOTAL = 86;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    lista: BASE(),
    listaAtraso: [],
    consulta: [],
  });
  navegou.length = 0;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => cleanup());
afterAll(() => {
  vi.unstubAllGlobals();
  expect(executados).toBe(TOTAL);
});

describe(
  "F3 /locacoes — rota, guarda e cliente reais; só a rede é falsa",
  { timeout: 240_000 },
  () => {
    for (const ordem of [18, ...MATRIZ.map((_, i) => i + 1).filter((i) => i !== 18)]) {
      const n = ordem;
      const [papel, L, D, H, C] = MATRIZ[n - 1];
      it(`L · ${papel} (${L})`, async () => {
        executados++;
        const destino = await abrir(n);
        if (SEM_GUARDA.has(n)) {
          expect(destino).toBe("/dashboard");
          expect(listas()).toHaveLength(0);
          expect(screen.queryAllByRole("tablist")).toHaveLength(0);
        } else {
          expect(destino).toBeNull();
          const vis = visiveis(n, BASE());
          expect(listas().every((c) => c.ator === n)).toBe(true);
          expect(listas().length).toBeGreaterThan(0);
          const g = (pred: (f: Ficha) => boolean) => vis.filter(pred).length;
          const arq = g((f) => (f.ciclo as { arquivada: boolean }).arquivada);
          const enc = g(
            (f) => f.situacao === "encerrada" && !(f.ciclo as { arquivada: boolean }).arquivada,
          );
          if (n === 11) {
            // Só Financeiro da Locação, sem ficha própria: continua só em Financeiro (sem lista nem consulta).
            expect(abaTexto("arquivadas")).toBeNull();
            expect(abaTexto("encerradas")).toBeNull();
            expect(screen.getAllByRole("tab", { selected: true })[0].textContent).toBe(
              "Financeiro",
            );
            expect(estado.externas).toBe(0);
            return;
          }
          expect(abaTexto("arquivadas")).toBe(`Arquivadas (${arq})`);
          expect(abaTexto("encerradas")).toBe(`Encerradas (${enc})`);
          // Nada fora do recorte do banco aparece na lista, em nenhuma aba de consulta.
          for (const aba of ["arquivadas", "encerradas", "esteira"]) {
            await rerenderAba(aba);
            for (const f of BASE())
              if (!vis.includes(f) && !vis.some((v) => v.id === f.id))
                expect(corpo()).not.toContain(`Candidato Fictício ${f.numero}`);
          }
          if (L === "N")
            expect(screen.getByTestId("locacao-aba-esteira").textContent).toContain("(0)");
        }
        expect(estado.externas).toBe(0);
      });
      it(`D · acesso ao detalhe · ${papel} (${D})`, async () => {
        executados++;
        entrar(n);
        const destino = await guarda();
        if (SEM_GUARDA.has(n)) {
          expect(destino).toBe("/dashboard");
          await expect(db.detalheLocacao(fid(44))).rejects.toThrow();
          return;
        }
        for (const id of [fid(41), fid(44), fid(48)]) {
          const p = db.detalheLocacao(id);
          if (DETALHE_OK(n, id)) expect((await p) as { id: string }).toMatchObject({ id });
          else await expect(p).rejects.toThrow("Sem acesso.");
          expect(estado.chamadas.at(-1)).toMatchObject({
            rpc: "locacao_detalhe",
            corpo: { _id: id },
            ator: n,
          });
        }
        expect(D === "N" ? [fid(41), fid(44), fid(48)].some((i) => DETALHE_OK(n, i)) : true).toBe(
          D !== "N",
        );
        expect(estado.externas).toBe(0);
      });
      it(`H · escopo do histórico · ${papel} (${H})`, async () => {
        executados++;
        const destino = await abrir(n, "arquivadas");
        // A lista nunca traz histórico nem detalhe: só abre a rota de detalhe (que o banco autoriza).
        expect(corpo()).not.toContain("Ficha arquivada");
        expect(corpo()).not.toContain("Pré-análise enviada à gestora");
        expect(estado.chamadas.some((c) => c.rpc === "locacao_detalhe")).toBe(false);
        if (destino) {
          expect(SEM_GUARDA.has(n)).toBe(true);
          return;
        }
        const abrirLinks = screen.queryAllByRole("link", { name: /^Abrir / });
        const vis = visiveis(n, BASE()).filter(
          (f) => (f.ciclo as { arquivada: boolean }).arquivada,
        );
        expect(abrirLinks.map((a) => a.getAttribute("href")).sort()).toEqual(
          vis.map((f) => `/locacoes/${f.id}`).sort(),
        );
        const id = vis[0]?.id ?? fid(44);
        const p = db.detalheLocacao(id);
        if (H !== "N" && DETALHE_OK(n, id))
          expect(((await p) as { eventos: unknown[] }).eventos).toHaveLength(2);
        else await expect(p).rejects.toThrow("Sem acesso.");
        // Nenhuma ação de ciclo (F4) aparece na consulta.
        expect(screen.queryByRole("button", { name: /Arquivar|Reabrir|Excluir/ })).toBeNull();
      });
      it(`C · criar conforme botão/guarda · ${papel} (${C})`, async () => {
        executados++;
        const destino = await abrir(n);
        if (destino) {
          expect(SEM_GUARDA.has(n)).toBe(true);
          expect(screen.queryByRole("button", { name: /Nova locação/ })).toBeNull();
        } else {
          // Botão segue a regra existente (escondido só para quem é só Financeiro).
          const soFin = n === 11;
          expect(!!screen.queryByRole("button", { name: /Nova locação/ })).toBe(!soFin);
        }
        const p = db.criarLocacao("casa");
        if (C === "V" && !SEM_GUARDA.has(n)) expect(await p).toEqual({ id: fid(99) });
        else await expect(p).rejects.toThrow();
        expect(estado.externas).toBe(0);
      });
    }

    it("X1 · aba inicial, filtros preservados e vazios com saída", async () => {
      executados++;
      await abrir(1);
      expect(screen.getAllByRole("tab", { selected: true })[0].textContent).toContain("Esteira");
      fireEvent.change(screen.getByTestId("locacao-filtro-equipe"), {
        target: { value: "Equipe Sul" },
      });
      await pausa(50);
      expect(abaTexto("encerradas")).toBe("Encerradas (1)");
      expect(abaTexto("arquivadas")).toBe("Arquivadas (0)");
      fireEvent.mouseDown(screen.getByTestId("locacao-aba-arquivadas"));
      fireEvent.click(screen.getByTestId("locacao-aba-arquivadas"));
      await pausa(50);
      expect(navegou.at(-1)).toMatchObject({ search: { aba: "arquivadas" } });
      const { Route } = await import("./locacoes.index");
      const Tela = (Route as unknown as { options: { component: ComponentType } }).options
        .component;
      cleanup();
      render(createElement(Tela));
      await pausa(300);
      fireEvent.change(screen.getByTestId("locacao-filtro-equipe"), {
        target: { value: "Equipe Sul" },
      });
      await pausa(50);
      const vazio = screen.getByTestId("locacao-vazio-arquivadas");
      expect(vazio.textContent).toContain("Nenhuma locação com esses filtros.");
      fireEvent.click(within(vazio).getByRole("button", { name: "Limpar filtros" }));
      await pausa(50);
      expect(abaTexto("arquivadas")).toBe("Arquivadas (3)");
      expect((screen.getByTestId("locacao-filtro-equipe") as HTMLSelectElement).value).toBe("");
      // Busca por LOC, candidato, imóvel e corretor.
      for (const [termo, achou] of [
        ["LOC-0046", 1],
        ["Candidato Fictício 44", 1],
        ["rua ficticia 47", 1],
        ["corretor ficticio", 3],
        ["zzz", 0],
      ] as const) {
        fireEvent.change(screen.getByTestId("locacao-busca-arquivadas"), {
          target: { value: termo },
        });
        await pausa(30);
        expect(screen.queryAllByRole("link", { name: /^Abrir / })).toHaveLength(achou);
      }
      const sai = within(screen.getByTestId("locacao-vazio-arquivadas")).getByRole("button", {
        name: "Voltar às ativas",
      });
      fireEvent.click(sai);
      expect(navegou.at(-1)).toMatchObject({ search: { aba: "esteira" } });
    });

    it("X2 · última própria: dono com papel financeiro reencontra a ficha arquivada (sem ampliar leitura)", async () => {
      executados++;
      // Ator 21: só papel financeiro, dono de UMA ficha, arquivada. Antes da F3 virava só-Financeiro.
      estado.lista = [ficha(50, "aprovacao", { dono: uid(21), arquivada: dia(1) }), ...BASE()];
      await abrir(21, "arquivadas");
      expect(abaTexto("arquivadas")).toBe("Arquivadas (1)");
      expect(
        screen.getAllByRole("link", { name: /^Abrir / }).map((a) => a.getAttribute("href")),
      ).toEqual([`/locacoes/${fid(50)}`]);
      expect(corpo()).not.toContain("Candidato Fictício 41");
      cleanup();
      // Controle: mesmo papel sem ficha própria continua só em Financeiro, sem Arquivadas.
      estado.lista = BASE();
      await abrir(22, "arquivadas");
      expect(screen.queryByTestId("locacao-aba-arquivadas")).toBeNull();
      expect(screen.getAllByRole("tab", { selected: true })[0].textContent).toContain("Financeiro");
    });

    it("X3 · Encerradas → Arquivadas → Ativas (P3) na fila certa, sem dupla contagem; totais e paradas", async () => {
      executados++;
      const etapa = (s: Partial<Parameters<typeof ficha>[2]>, e = "aprovacao") => [
        ficha(60, e, { ...s }),
        ficha(42, "aprovacao"),
      ];
      estado.lista = etapa({ situacao: "encerrada" });
      await abrir(3);
      const conta = () => ({
        esteira: screen.getByTestId("locacao-aba-esteira").textContent,
        minhas: screen.getByRole("tab", { name: /Minhas/ }).textContent,
        arq: abaTexto("arquivadas"),
        enc: abaTexto("encerradas"),
      });
      expect(conta()).toEqual({
        esteira: "Esteira (1)",
        minhas: "Minhas locações (1)",
        arq: "Arquivadas (0)",
        enc: "Encerradas (1)",
      });
      estado.lista = etapa({ situacao: "encerrada", arquivada: dia(0) });
      await focar();
      expect(conta()).toEqual({
        esteira: "Esteira (1)",
        minhas: "Minhas locações (1)",
        arq: "Arquivadas (1)",
        enc: "Encerradas (0)",
      });
      // P3: reaberta na Pré-análise, devolvida, uma vez só em Ativas/Minhas/Esteira, fora da fila da gestora.
      estado.lista = etapa({ devolvida: true }, "pre_analise");
      await focar();
      expect(conta()).toEqual({
        esteira: "Esteira (2)",
        minhas: "Minhas locações (2)",
        arq: "Arquivadas (0)",
        enc: "Encerradas (0)",
      });
      cleanup();
      estado.lista = etapa({ devolvida: true }, "pre_analise");
      await abrir(5, "gestora");
      expect(screen.getByRole("tab", { name: /Gestora/ }).textContent).toBe("Gestora (1)");
      expect(corpo()).not.toContain("Candidato Fictício 60");
      await rerenderAba("esteira");
      expect(
        screen.getByTestId("locacao-esteira-lista").textContent?.match(/Candidato Fictício 60/g),
      ).toHaveLength(1);
      expect(screen.getByTestId("locacao-esteira-lista").textContent).toContain("devolvida");
      // Totais/paradas/Visão geral sem arquivadas nem encerradas (BASE: 41 parada 8d, 44 arquivada parada 9d).
      cleanup();
      estado.lista = BASE();
      await abrir(1, "esteira");
      const resumo = screen.getByTestId("locacao-esteira").textContent ?? "";
      expect(resumo).toContain("3 locações na esteira");
      expect(resumo).toContain("1 parada há mais de 5 dias");
      await rerenderAba("visao");
      expect(corpo()).not.toContain("LOC-0044");
      expect(corpo()).not.toContain("LOC-0045");
    });

    it("X4 · comissão por chave com selo e consulta de imóvel com dois processos (ativo + arquivado)", async () => {
      executados++;
      await abrir(1, "comissao");
      const tab = screen.getByTestId("locacao-comissao");
      expect(tab.textContent).toContain("LOC-0047");
      expect(within(tab).getByTestId("comissao-selo-arquivada").textContent).toBe("Arquivada");
      await rerenderAba("esteira");
      expect(corpo()).not.toContain("LOC-0047"); // nem na esteira nem em Minhas
      estado.consulta = [
        {
          imovel_id: "AP-FICT-1",
          endereco: "Rua Fictícia 60, 10",
          status: "pre_analise",
          etapa: "aprovacao",
          corretor: "Corretor Fictício A",
          processos_ativos: 1,
          arquivadas: 1,
          codigos: ["LOC-0061"],
        },
      ];
      fireEvent.change(screen.getByLabelText("Código do imóvel ou endereço"), {
        target: { value: "AP-FICT" },
      });
      fireEvent.submit(screen.getByLabelText("Código do imóvel ou endereço").closest("form")!);
      await pausa(200);
      const r = screen.getByTestId("consulta-resultado").textContent ?? "";
      expect(r).toContain("Em pré-análise");
      expect(r).not.toContain("Livre");
      expect(screen.getByTestId("consulta-arquivadas").textContent).toBe(
        "1 processo arquivado (não conta como ativo)",
      );
      expect(r).not.toContain("processos ativos");
      // Só arquivado no imóvel: o banco mantém o critério de origem; a tela não inventa "Livre".
      estado.consulta = [
        {
          ...(estado.consulta[0] as object),
          status: "documentacao",
          processos_ativos: 0,
          arquivadas: 2,
          codigos: [],
        },
      ];
      await focar();
      expect(screen.getByTestId("consulta-arquivadas").textContent).toBe(
        "2 processos arquivados (não contam como ativos)",
      );
      expect(screen.getByTestId("consulta-resultado").textContent).not.toContain("Livre");
    });

    it("X5 · erro sem vazio falso, resposta antiga descartada e busca integral além do lote", async () => {
      executados++;
      // Lista sem `ciclo`: erro com Tentar de novo (nada de pôr arquivada nas ativas nem lista vazia).
      estado.lista = BASE().map(({ ciclo: _c, ...f }) => f);
      await abrir(1);
      expect(
        screen.getByText("Não foi possível confirmar a lista de locações. Tente de novo."),
      ).toBeTruthy();
      expect(screen.queryAllByRole("tablist")).toHaveLength(0);
      estado.lista = { erro: "não é lista" };
      fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
      await pausa(150);
      expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
      estado.lista = BASE();
      fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
      await pausa(200);
      expect(abaTexto("arquivadas")).toBe("Arquivadas (3)");
      // Resposta antiga: a 1ª leitura (lenta, ainda com a 44 arquivada) chega depois da 2ª (reaberta).
      estado.listaAtraso = [400, 0];
      const antiga = BASE();
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      estado.lista = antiga.map((f) =>
        f.id === fid(44)
          ? { ...f, ciclo: { ...(f.ciclo as object), arquivada: false, arquivada_em: null } }
          : f,
      );
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      await pausa(700);
      expect(abaTexto("arquivadas")).toBe("Arquivadas (2)");
      cleanup();
      // 120 arquivadas: o lote mostra 50, mas a busca acha a 117ª e "Mostrar mais" revela o resto.
      estado.lista = Array.from({ length: 120 }, (_, i) =>
        ficha(100 + i, "aprovacao", {
          arquivada: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        }),
      );
      await abrir(1, "arquivadas");
      expect(abaTexto("arquivadas")).toBe("Arquivadas (120)");
      expect(screen.getAllByRole("link", { name: /^Abrir / })).toHaveLength(50);
      expect(corpo()).not.toContain("Candidato Fictício 102");
      fireEvent.change(screen.getByTestId("locacao-busca-arquivadas"), {
        target: { value: "Candidato Fictício 102" },
      });
      await pausa(30);
      expect(screen.getAllByRole("link", { name: /^Abrir / })).toHaveLength(1);
      fireEvent.change(screen.getByTestId("locacao-busca-arquivadas"), { target: { value: "" } });
      await pausa(30);
      fireEvent.click(screen.getByTestId("locacao-mais-arquivadas"));
      fireEvent.click(screen.getByTestId("locacao-mais-arquivadas"));
      await pausa(30);
      expect(screen.getAllByRole("link", { name: /^Abrir / })).toHaveLength(120);
      expect(screen.queryByTestId("locacao-mais-arquivadas")).toBeNull();
    });

    it("X6 · Chrome real 390 e 1280 px com CSS do app: sem rolagem lateral, toques ≥44 px e texto ≥16 px", async () => {
      executados++;
      await abrir(1, "arquivadas");
      const html = document.body.innerHTML;
      const css = await cssReal(html);
      for (const largura of [390, 1280]) {
        const m = medir(html, css, largura);
        expect(m.viewport).toBe(largura);
        expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
        expect(m.botoes).toBeGreaterThan(0);
        expect(m.menorBotao).toBeGreaterThanOrEqual(44);
        expect(m.menorTexto).toBeGreaterThanOrEqual(16);
      }
      // Controle: uma linha forçada a 2000 px precisa acusar rolagem (a medida funciona).
      const ruim = html.replace(
        'data-testid="locacao-lista-arquivadas"',
        'data-testid="locacao-lista-arquivadas" style="width:2000px"',
      );
      expect(medir(ruim, css, 390).scrollWidth).toBeGreaterThan(390);
    });
  },
);

async function cssReal(html: string): Promise<string> {
  const { compile } = await import("@tailwindcss/node");
  const raiz = process.cwd();
  const c = await compile(readFileSync(path.join(raiz, "src/styles.css"), "utf8"), {
    base: path.join(raiz, "src"),
    onDependency: () => {},
  });
  const classes = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g))
    for (const x of m[1].split(/\s+/)) if (x) classes.add(x.replace(/&amp;/g, "&"));
  return c.build([...classes]);
}
const CHROME = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].find((c) => existsSync(c));
type Medida = {
  viewport: number;
  clientWidth: number;
  scrollWidth: number;
  botoes: number;
  menorBotao: number;
  menorTexto: number;
};
function medir(corpoHtml: string, css: string, largura: number): Medida {
  if (!CHROME) throw new Error("Chrome não encontrado: X6 precisa de navegador real (não pula).");
  const interno = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main><div class="mx-auto max-w-6xl p-4 md:p-8">${corpoHtml}</div></main></body></html>`;
  const js = `window.addEventListener('load',()=>{const f=document.querySelector('iframe'),d=f.contentDocument,w=f.contentWindow;
  const area=d.querySelector('[data-testid="locacao-consulta-arquivadas"]');const out=document.querySelector('output');
  if(!area){out.textContent=JSON.stringify({erro:'sem consulta'});return;}
  const alvos=[...area.querySelectorAll('a,button,input')].map(e=>e.getBoundingClientRect().height);
  const textos=[...area.querySelectorAll('li > div > b, li .text-base, p.text-base, input')].map(e=>parseFloat(w.getComputedStyle(e).fontSize));
  out.textContent=JSON.stringify({viewport:w.innerWidth,clientWidth:d.documentElement.clientWidth,scrollWidth:d.documentElement.scrollWidth,
  botoes:alvos.length,menorBotao:Math.min(...alvos),menorTexto:Math.min(...textos)});});`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "locacao-f3-"));
  try {
    const pagina = path.join(pasta, "m.html");
    writeFileSync(
      pagina,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><iframe width="${largura}" height="900" style="border:0;display:block" srcdoc="${esc(interno)}"></iframe><output></output><script>${js}</script>`,
    );
    const saida = execFileSync(
      CHROME,
      [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        `--user-data-dir=${path.join(pasta, "perfil")}`,
        `--window-size=${largura + 40},1000`,
        "--virtual-time-budget=5000",
        "--dump-dom",
        pathToFileURL(pagina).href,
      ],
      { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const bruto = /<output>([\s\S]*?)<\/output>/.exec(saida)?.[1];
    if (!bruto) throw new Error("Chrome não devolveu a medida");
    const m = JSON.parse(
      bruto
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    );
    if (m.erro) throw new Error(m.erro);
    return m as Medida;
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
