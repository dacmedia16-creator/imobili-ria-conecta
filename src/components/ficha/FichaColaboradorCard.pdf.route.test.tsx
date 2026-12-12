// @vitest-environment jsdom
/**
 * Ficha do colaborador — F4 "PDF desta ficha" com a ficha individual completa (cartão t_bcbbcad8; SPEC t_76608e99 §7 e
 * §14 F4). Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts) e da suíte F3
 * (FichaColaboradorCard.completo.route.test): a ROTA REAL /ficha-colaboradores (guarda `beforeLoad` e componente reais,
 * com a guarda REAL do layout `_authenticated` antes) e o supabase-js REAL; só o `fetch` é falso e registra cada
 * chamada com o token de quem age. O arquivo baixado é lido de volta com o pdfjs (texto, posição e links de cada
 * página): o teste confere o PDF de verdade, não a função que o monta. O download no celular roda no Google Chrome a
 * 390 px, na rota viva com o layout autenticado real (vite dev do repositório), tocando no botão.
 *
 * O banco falso reproduz o porteiro de hoje (ficha_pode_ver_colaboradores / ficha_colaboradores_listar /
 * ficha_colaboradores_registrar_exportacao: staff, admin e super_admin da organização da sessão; demais = false/42501).
 * A prova de que o banco REAL recorta por organização está na F1; a matriz "outra imobiliária" da F4 é coberta por ela
 * (o PDF só recebe a linha que a RPC devolveu).
 *
 * TOTAL = 20 = 13 (comportamento) + 3 (matriz +) + 4 (matriz −). Conferido no afterAll (it.skip, .only, filtro ou caso
 * a menos derrubam a suíte). Dados 100% fictícios; nenhum teste imprime nome, e-mail, telefone ou CPF.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { deflateSync } from "node:zlib";
import path from "node:path";
import {
  COLUNAS_EXPORT,
  linhaExport,
  secoesFicha,
  type Colaborador,
} from "@/lib/ficha-colaborador";
import { pdfSafe } from "@/lib/owner-feedback-pdf";

// ---------------------------------------------------------------- pessoas fictícias (matriz SPEC §8)
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[] };
const P = {
  staff: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["staff"] },
  admin: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["admin"] },
  superAdmin: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["super_admin"] },
  corretor: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["corretor"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000005", org: ORG_A, roles: ["gestor"] },
  teamLeader: { id: "a0000000-0000-4000-8000-000000000006", org: ORG_A, roles: ["team_leader"] },
  adminB: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- colaboradores fictícios
const URL_SB = "https://exemplo-teste.supabase.co";
const AGENCIA_A = "Imobiliária Fictícia Alfa";
// PNG 1×1 válido (logo e foto fictícios).
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const V = {
  telefone: "(15) 90000-0001",
  cpf: "000.000.001-91",
  creci: "000001-F",
  remax_id: "630000001",
  pagina: "https://exemplo.test/pessoa-cheia",
  instagram: "https://instagram.com/pessoa.ficticia",
};
const NOME_CHEIO = "Pessoa Cheia";
const NOME_VAZIO = "Pessoa Vazia";
const NOME_ACENTO = "Joaquim Conceição Ávila";
const NOME_LONGO =
  "Pessoa Com Nome Muito Comprido Para Testar Quebra De Linha No Papel Silva Souza Oliveira Pereira";
const NOME_EQUIPES = "Pessoa De Muitas Equipes";
const NOME_B = "Pessoa Somente B";
const EQUIPES = Array.from({ length: 45 }, (_, i) => `Equipe Ficticia Numero ${i + 1}`);

function cheia(id: string, nome: string): Record<string, unknown> {
  return {
    user_id: id,
    nome,
    email: `${id.slice(-4)}@example.test`,
    telefone: V.telefone,
    avatar_url: `${URL_SB}/storage/v1/object/public/avatars/${id.slice(-4)}.png`,
    papeis: ["corretor"],
    equipes: ["Equipe Ficticia"],
    data_nascimento: "1990-03-12",
    comemora_aniversario: true,
    completa: true,
    cadastro_pendente: [],
    qtd_filhos: 2,
    filhos_faixas: ["0-5", "6-10"],
    tem_plano_saude: true,
    plano_saude: "Plano Ficticio",
    emergencia_nome: "Contato Ficticio",
    emergencia_parentesco: "Mãe",
    emergencia_telefone: "(15) 90000-0009",
    hospital_preferencia: "Hospital Ficticio",
    religiao: "Outra",
    preenchida_em: "2026-12-01T12:00:00Z",
    updated_at: "2026-12-09T12:00:00Z",
    cpf: V.cpf,
    creci: V.creci,
    remax_id: V.remax_id,
    pagina_pessoal_url: V.pagina,
    instagram_url: V.instagram,
    posicionamento: [
      {
        nome: "Bairro Fictício",
        tipo: "bairro",
        cidade: "Cidade Fictícia",
        uf: "SP",
        zona: "Zona Sul",
      },
      {
        nome: "Condomínio Modelo",
        tipo: "condominio",
        cidade: "Cidade Fictícia",
        uf: "SP",
        zona: null,
      },
    ],
  };
}
function vazia(id: string, nome: string): Record<string, unknown> {
  return {
    ...cheia(id, nome),
    avatar_url: null,
    telefone: null,
    equipes: [],
    data_nascimento: null,
    comemora_aniversario: null,
    completa: false,
    cadastro_pendente: ["telefone", "cpf"],
    qtd_filhos: null,
    filhos_faixas: [],
    tem_plano_saude: null,
    plano_saude: null,
    emergencia_nome: null,
    emergencia_parentesco: null,
    emergencia_telefone: null,
    hospital_preferencia: null,
    religiao: null,
    preenchida_em: null,
    updated_at: null,
    cpf: null,
    creci: null,
    remax_id: null,
    pagina_pessoal_url: null,
    instagram_url: null,
    posicionamento: [],
  };
}
function colaboradoresDa(org: string): Record<string, unknown>[] {
  if (org === ORG_B)
    return [{ ...cheia("c0000000-0000-4000-8000-0000000000b1", NOME_B), cpf: "000.000.009-99" }];
  return [
    cheia("c0000000-0000-4000-8000-000000000001", NOME_CHEIO),
    vazia("c0000000-0000-4000-8000-000000000002", NOME_VAZIO),
    {
      ...cheia("c0000000-0000-4000-8000-000000000003", NOME_ACENTO),
      plano_saude: "Plano Saúde ✓ Ótimo",
      hospital_preferencia: "Hospital São José – Ala Íris",
      religiao: "Católica 🙏",
      emergencia_parentesco: "Irmã",
    },
    {
      ...cheia("c0000000-0000-4000-8000-000000000005", NOME_LONGO),
      email: `${"pessoa.com.email.bem.comprido".repeat(3)}@exemplo-de-dominio-longo.test`,
      cpf: "0000000000100000000001000000000010000000000",
      pagina_pessoal_url: `https://exemplo.test/${"caminho-sem-espaco-".repeat(8)}fim`,
      instagram_url: `https://instagram.com/${"perfil_sem_espaco_".repeat(5)}x`,
    },
    { ...cheia("c0000000-0000-4000-8000-000000000006", NOME_EQUIPES), equipes: EQUIPES },
  ];
}

// ---------------------------------------------------------------- banco falso (mesmo para jsdom e Chrome)
type Chamada = { url: string; metodo: string; uid: string | null; corpo: string | null };
const estado = {
  chamadas: [] as Chamada[],
  eventos: [] as string[],
  externas: 0,
  falharRegistro: false,
  /** Foto servida para /avatars/ (o C12 troca por retrato e paisagem). */
  foto: PNG as Buffer<ArrayBufferLike>,
};
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string, exp: number) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`;
function uidDoAuth(auth: string | null | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}
const GESTAO = ["staff", "admin", "super_admin"];
function banco(
  caminho: string,
  uid: string | null,
  objeto: boolean,
): { status: number; body: unknown } {
  const pessoa = uid ? porId.get(uid) : undefined;
  const erro = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, details: null, hint: null },
  });
  if (caminho.startsWith("/auth/v1/user")) {
    if (!pessoa) return { status: 401, body: { msg: "invalid jwt" } };
    return {
      status: 200,
      body: { id: pessoa.id, aud: "authenticated", role: "authenticated", email: "x@example.test" },
    };
  }
  if (caminho.startsWith("/auth/v1/")) return { status: 200, body: {} };
  if (caminho.startsWith("/rest/v1/user_roles"))
    return { status: 200, body: (pessoa?.roles ?? []).map((role) => ({ role })) };
  if (caminho.startsWith("/rest/v1/organizations")) {
    if (!pessoa) return { status: 200, body: [] };
    return {
      status: 200,
      body: [
        {
          nome: pessoa.org === ORG_A ? AGENCIA_A : "Imobiliária Fictícia Beta",
          logo_path: "logo.png",
        },
      ],
    };
  }
  if (caminho.startsWith("/rest/v1/profiles")) {
    const p = pessoa
      ? {
          id: pessoa.id,
          ativo: true,
          nome: "Quem Age",
          telefone: null,
          avatar_url: null,
          organization_id: pessoa.org,
        }
      : null;
    return objeto
      ? p
        ? { status: 200, body: p }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: p ? [p] : [] };
  }
  if (caminho.startsWith("/rest/v1/rpc/")) {
    const rpc = caminho.slice("/rest/v1/rpc/".length).split("?")[0];
    if (!pessoa) return erro(401, "42501", "permission denied");
    const gestao = pessoa.roles.some((r) => GESTAO.includes(r));
    if (rpc === "is_platform_super_admin") return { status: 200, body: false };
    if (rpc === "current_org_id") return { status: 200, body: pessoa.org };
    if (rpc === "ficha_minha_situacao") return { status: 200, body: { aplica: false } };
    if (rpc === "ficha_pode_ver_colaboradores") return { status: 200, body: gestao };
    if (rpc === "ficha_colaboradores_listar") {
      if (!gestao) return erro(403, "42501", "Sem permissao");
      return {
        status: 200,
        body: {
          obrigatoria_a_partir_de: "2026-12-31T03:00:00Z",
          colaboradores: colaboradoresDa(pessoa.org),
        },
      };
    }
    if (rpc === "ficha_colaboradores_registrar_exportacao") {
      if (!gestao) return erro(403, "42501", "Sem permissao");
      if (estado.falharRegistro) return erro(500, "XX000", "falha ficticia");
      return { status: 200, body: null };
    }
    return { status: 200, body: null };
  }
  return objeto ? erro(406, "PGRST116", "sem linha") : { status: 200, body: [] };
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return new Response("{}", { status: 404 });
  }
  const caminho = url.slice(URL_SB.length);
  // Logo da imobiliária e foto da pessoa (buckets públicos): PNG fictício.
  if (caminho.startsWith("/storage/v1/object/public/")) {
    const ehFoto = caminho.includes("/avatars/");
    estado.eventos.push(ehFoto ? "foto" : "logo");
    return new Response(new Uint8Array(ehFoto ? estado.foto : PNG), {
      status: 200,
      headers: { "content-type": "image/png" },
    });
  }
  const uid = uidDoAuth(new Headers(init?.headers).get("authorization"));
  estado.chamadas.push({
    url: caminho,
    metodo: init?.method ?? "GET",
    uid,
    corpo: typeof init?.body === "string" ? init.body : null,
  });
  if (caminho.startsWith("/rest/v1/rpc/"))
    estado.eventos.push(`rpc:${caminho.slice("/rest/v1/rpc/".length).split("?")[0]}`);
  if (caminho.startsWith("/rest/v1/organizations")) estado.eventos.push("marca");
  const r = banco(
    caminho,
    uid,
    (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object"),
  );
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Sessão do supabase-js (o papel do localStorage do navegador).
const CHAVE_SESSAO = "sb-teste-auth-token";
const guardado = new Map<string, string>();
const armazenamentoSessao = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
function sessaoDe(pessoa: Pessoa) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: tokenDe(pessoa.id, exp),
    refresh_token: `refresh-ficticio-${pessoa.id.slice(-2)}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: pessoa.id,
      aud: "authenticated",
      role: "authenticated",
      email: "x@example.test",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
  };
}
async function entrarComo(pessoa: Pessoa | null) {
  guardado.clear();
  const { clearRouteAccessCache } = await import("@/lib/route-access");
  const { clearPlatformStateCache } = await import("@/lib/platform-context");
  clearPlatformStateCache();
  clearRouteAccessCache();
  if (pessoa) guardado.set(CHAVE_SESSAO, JSON.stringify(sessaoDe(pessoa)));
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: {
        persistSession: true,
        storage: armazenamentoSessao,
        storageKey: CHAVE_SESSAO,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});
// Roteador: createFileRoute devolve as opções REAIS (beforeLoad, componente); redirect vira objeto lançado.
vi.mock("@tanstack/react-router", async () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Outlet: () => null,
  Link: ({ children }: { children?: ReactNode }) => children,
  useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
  useNavigate: () => vi.fn(),
  redirect: (destino: { to: string }) => ({ redirecionaPara: destino.to }),
}));
vi.mock("@/lib/user-impersonation.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-impersonation.functions")>()),
  restoreOperationalImpersonation: vi.fn(),
}));

// ---------------------------------------------------------------- download do navegador (jsdom)
type Baixado = { nome: string; tipo: string; bytes: Uint8Array };
const baixados: Baixado[] = [];
const blobs = new Map<string, Blob>();
let nBlob = 0;
Object.assign(URL, {
  createObjectURL: (b: Blob) => {
    const u = `blob:teste/${++nBlob}`;
    blobs.set(u, b);
    estado.eventos.push("download");
    return u;
  },
  revokeObjectURL: () => {},
});
const lerBlob = (b: Blob) =>
  new Promise<Uint8Array>((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => falha(r.error);
    r.readAsArrayBuffer(b);
  });
// A Blob do jsdom não tem arrayBuffer() (a do navegador tem; o caso C11 baixa no Chrome de verdade): completa aqui
// para o logoForPdf real conseguir ler o logo e a foto.
if (typeof Blob.prototype.arrayBuffer !== "function")
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return lerBlob(this).then((u) => u.buffer as ArrayBuffer);
  };
const clickOriginal = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
  const b = blobs.get(this.href);
  if (this.download && b) {
    void lerBlob(b).then((bytes) => baixados.push({ nome: this.download, tipo: b.type, bytes }));
    return;
  }
  clickOriginal.call(this);
};

// ---------------------------------------------------------------- ajudantes
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const chamadasDe = (rpc: string) =>
  estado.chamadas.filter((c) => c.url.startsWith(`/rest/v1/rpc/${rpc}`));
const registros = () => chamadasDe("ficha_colaboradores_registrar_exportacao");
let toastErro: ReturnType<typeof vi.fn>;
let toastOk: ReturnType<typeof vi.fn>;

/** Guarda REAL do layout _authenticated e depois a da rota. null = entra; senão, para onde manda. */
async function guarda(): Promise<string | null> {
  const [{ Route: Layout }, { Route: Rota }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/ficha-colaboradores"),
  ]);
  const bl = (r: unknown) =>
    (r as { options: { beforeLoad: (a: unknown) => Promise<unknown> } }).options.beforeLoad;
  try {
    await bl(Layout)({ location: { pathname: "/ficha-colaboradores" } });
    await bl(Rota)({ location: { pathname: "/ficha-colaboradores" } });
    return null;
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
}
async function abrir(pessoa: Pessoa | null): Promise<string | null> {
  await entrarComo(pessoa);
  const destino = await guarda();
  if (destino) return destino;
  const { Route } = await import("@/routes/_authenticated/ficha-colaboradores");
  render(
    createElement(
      (Route as unknown as { options: { component: ComponentType } }).options.component,
    ),
  );
  for (let i = 0; i < 80 && !document.querySelector('[data-testid="ficha-tabela"]'); i++)
    await esperar(25);
  await esperar(20);
  return null;
}
const cartaoAberto = () =>
  document.querySelector<HTMLElement>(
    '[role="dialog"][data-state="open"][data-testid="ficha-card"]',
  );
async function abrirCartaoDe(nome: string) {
  const b = screen.getAllByTestId("ficha-abrir-card").find((e) => e.textContent === nome);
  if (!b) throw new Error("pessoa não está na lista");
  fireEvent.click(b);
  await esperar(20);
  expect(cartaoAberto()).not.toBeNull();
  return cartaoAberto()!;
}
/** Toca em um botão de exportação e espera terminar (arquivo baixado ou aviso de erro). */
async function exportarPor(botao: HTMLElement): Promise<Baixado | null> {
  const antes = baixados.length;
  fireEvent.click(botao);
  for (let i = 0; i < 400; i++) {
    await esperar(25);
    if (baixados.length > antes) return baixados[baixados.length - 1];
    if (toastErro.mock.calls.length) return null;
  }
  throw new Error("a exportação não terminou");
}
async function pdfDoCartao(nome: string) {
  const cartao = await abrirCartaoDe(nome);
  const botao = cartao.querySelector<HTMLElement>('[data-testid="ficha-card-pdf"]');
  expect(botao?.textContent).toBe("PDF desta ficha");
  const arq = await exportarPor(botao!);
  return { cartao, arq };
}

type ItemPdf = { str: string; x: number; y: number; w: number };
type PaginaPdf = { itens: ItemPdf[]; links: number; largura: number; altura: number };
/** Lê o PDF baixado com o pdfjs: itens de texto (com posição), links e tamanho de cada página. */
async function lerPdf(bytes: Uint8Array): Promise<PaginaPdf[]> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as {
    getDocument: (o: unknown) => {
      promise: Promise<{
        numPages: number;
        getPage: (n: number) => Promise<{
          getTextContent: () => Promise<{
            items: { str?: string; transform: number[]; width: number }[];
          }>;
          getAnnotations: () => Promise<unknown[]>;
          getViewport: (o: { scale: number }) => { width: number; height: number };
        }>;
      }>;
      destroy: () => Promise<void>;
    };
  };
  const carga = pdfjs.getDocument({
    data: bytes.slice(),
    disableWorker: true,
    standardFontDataUrl: `${path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts")}/`,
  });
  const doc = await carga.promise;
  const paginas: PaginaPdf[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const t = await p.getTextContent();
    const vp = p.getViewport({ scale: 1 });
    paginas.push({
      itens: t.items
        .filter((i) => typeof i.str === "string" && i.str.trim())
        .map((i) => ({ str: i.str!, x: i.transform[4], y: i.transform[5], w: i.width })),
      links: (await p.getAnnotations()).length,
      largura: vp.width,
      altura: vp.height,
    });
  }
  await carga.destroy();
  return paginas;
}
const texto = (ps: PaginaPdf[]) =>
  ps
    .map((p) => p.itens.map((i) => i.str).join(" "))
    .join(" ")
    .replace(/\s+/g, " ");
const compacto = (t: string) => t.replace(/\s+/g, "");
const itensDe = (ps: PaginaPdf[]) => ps.flatMap((p) => p.itens.map((i) => i.str.trim()));
/** PNG sólido de w×h (sem dependência): foto fictícia em retrato ou paisagem para o C12. */
function pngSolido(w: number, h: number): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(dados.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const linha = Buffer.alloc(1 + w * 3, 0x80);
  linha[0] = 0;
  const cru = Buffer.concat(Array.from({ length: h }, () => linha));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco("IHDR", ihdr),
    bloco("IDAT", deflateSync(cru)),
    bloco("IEND", Buffer.alloc(0)),
  ]);
}
type Caixa = { x0: number; y0: number; x1: number; y1: number };
/**
 * Geometria real das imagens da 1ª página: interpreta os operadores do conteúdo (q/Q, cm, re, W n, Do)
 * e devolve, para cada imagem desenhada, o tamanho em pixels e a ÁREA VISÍVEL (desenho ∩ recorte ativo).
 */
async function imagensDesenhadas(bytes: Uint8Array) {
  const { PDFDocument, PDFDict, PDFName, PDFArray, PDFNumber, decodePDFRawStream } =
    await import("pdf-lib");
  type Raw = Parameters<typeof decodePDFRawStream>[0];
  const doc = await PDFDocument.load(bytes);
  const pg = doc.getPages()[0];
  const xo = pg.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
  const dims = new Map<string, [number, number]>();
  for (const [nome, ref] of xo.entries()) {
    const d = (doc.context.lookup(ref) as unknown as { dict: { lookup: typeof xo.lookup } }).dict;
    dims.set(nome.asString().replace(/^\//, ""), [
      d.lookup(PDFName.of("Width"), PDFNumber).asNumber(),
      d.lookup(PDFName.of("Height"), PDFNumber).asNumber(),
    ]);
  }
  const conteudo = pg.node.Contents()!;
  const streams =
    conteudo instanceof PDFArray
      ? conteudo.asArray().map((r) => doc.context.lookup(r) as unknown as Raw)
      : [conteudo as unknown as Raw];
  const src = streams
    .map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString("latin1"))
    .join("\n");
  const tokens = src.match(/\/[^\s/<>[\]()]+|\((?:\\.|[^\\)])*\)|<[^>]*>|[^\s/<>[\]()]+/g) ?? [];
  type M6 = number[];
  const mul = (a: M6, b: M6): M6 => [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
  const caixaDe = (m: M6, x: number, y: number, w: number, h: number): Caixa => {
    const pts = [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ].map(([px, py]) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };
  const inter = (a: Caixa, b: Caixa): Caixa => ({
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  });
  const { width: PWp, height: PHp } = pg.getSize();
  let est = { ctm: [1, 0, 0, 1, 0, 0] as M6, clip: { x0: 0, y0: 0, x1: PWp, y1: PHp } as Caixa };
  const pilha: (typeof est)[] = [];
  let pendente: Caixa | null = null;
  let recortar = false;
  let ops: number[] = [];
  let ultimoNome = "";
  const out: { px: [number, number]; visivel: Caixa }[] = [];
  for (const t of tokens) {
    const n = Number(t);
    if (!Number.isNaN(n)) {
      ops.push(n);
      continue;
    }
    if (t.startsWith("/")) {
      ultimoNome = t.slice(1);
      continue;
    }
    if (t === "q") pilha.push({ ctm: [...est.ctm], clip: { ...est.clip } });
    else if (t === "Q") est = pilha.pop()!;
    else if (t === "cm") est.ctm = mul(ops.slice(-6), est.ctm);
    else if (t === "re")
      pendente = caixaDe(est.ctm, ...(ops.slice(-4) as [number, number, number, number]));
    else if (t === "W" || t === "W*") recortar = true;
    else if (["n", "f", "F", "f*", "S", "s", "B", "B*", "b", "b*"].includes(t)) {
      if (recortar && pendente) est.clip = inter(est.clip, pendente);
      recortar = false;
      pendente = null;
    } else if (t === "Do" && dims.has(ultimoNome))
      out.push({
        px: dims.get(ultimoNome)!,
        visivel: inter(caixaDe(est.ctm, 0, 0, 1, 1), est.clip),
      });
    ops = [];
  }
  return out;
}
/** Quantas imagens diferentes as páginas desenham (XObjects /Image nos recursos das páginas; o PDF sai comprimido). */
async function imagensNoPdf(bytes: Uint8Array): Promise<number> {
  const { PDFDocument, PDFDict, PDFName } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  const refs = new Set<string>();
  for (const pg of doc.getPages()) {
    const xo = pg.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    for (const [, ref] of xo?.entries() ?? []) {
      const obj = doc.context.lookup(ref);
      const sub = (obj as { dict?: { get: (k: unknown) => unknown } }).dict?.get(
        PDFName.of("Subtype"),
      );
      if (sub === PDFName.of("Image")) refs.add(String(ref));
    }
  }
  return refs.size;
}
/** As seções e pares rótulo/valor que o CARTÃO aberto mostra, como texto (oráculo "mesmos dados do cartão"). */
function doCartao(cartao: HTMLElement) {
  const secoes = [...cartao.querySelectorAll('[data-testid="ficha-card-secao"]')].map((s) => ({
    titulo: s.getAttribute("aria-label") ?? "",
    pares: [...s.querySelectorAll("dt")].map((dt) => [
      dt.textContent ?? "",
      dt.nextElementSibling?.textContent ?? "",
    ]),
  }));
  const faltando = cartao.querySelector('[data-testid="ficha-card-faltando"]')?.textContent ?? null;
  return { secoes, faltando };
}
/** Cada pedaço aparece no texto do PDF, nesta ordem (espaços ignorados: o PDF quebra linha). */
function naOrdem(pdf: string, pedacos: string[]) {
  const t = compacto(pdf);
  let de = 0;
  for (const p of pedacos) {
    const k = t.indexOf(compacto(pdfSafe(p)), de);
    expect(k, "fora de ordem ou ausente no PDF").toBeGreaterThanOrEqual(0);
    de = k + compacto(pdfSafe(p)).length;
  }
}

// ---------------------------------------------------------------- Chrome 390 px (rota viva): tocar e baixar
type Baixou = {
  caminho: string;
  viewport: number[];
  paginaRolagemHorizontal: boolean;
  botaoAntes: {
    texto: string;
    desabilitado: boolean;
    altura: number;
    largura: number;
    esq: number;
    dir: number;
  };
  durante: { texto: string; desabilitado: boolean };
  depois: { texto: string; desabilitado: boolean };
  arquivo: string;
  downloads: number;
  errosPagina: string[];
};
async function baixarNoChrome390(
  pessoa: Pessoa,
  nome: string,
): Promise<{ r: Baixou; bytes: Uint8Array; registros: number }> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  let nRegistros = 0;
  const servidor = http.createServer(async (req, res) => {
    for await (const _ of req) void _;
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    if ((req.url ?? "").startsWith("/storage/v1/object/public/")) {
      res.writeHead(200, { "content-type": "image/png", ...cors });
      return res.end(PNG);
    }
    if ((req.url ?? "").includes("ficha_colaboradores_registrar_exportacao")) {
      nRegistros++;
      // Segura o registro: dá tempo de ver o botão "Gerando…" desabilitado no celular.
      await new Promise((r) => setTimeout(r, 1500));
    }
    const r = banco(
      req.url ?? "/",
      uidDoAuth(req.headers.authorization),
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
    );
    res.writeHead(r.status, { "content-type": "application/json", ...cors });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  const base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const app = `http://127.0.0.1:${livre}`;
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "ficha-pdf-baixado-"));
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: base,
    SUPABASE_URL: base,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    NODE_ENV: "development",
  };
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      // O `fetch` global está trocado pelo falso nesta suíte: a espera usa node:http direto.
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/ficha-colaboradores`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/ficha-pdf-390/baixar.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          SESSAO: JSON.stringify(sessaoDe(pessoa)),
          NOME: nome,
          PASTA: pasta,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("BAIXOU_FICHA ") ? ok(o) : falha(new Error(o + e))));
    });
    const r = JSON.parse(saida.slice(saida.indexOf("BAIXOU_FICHA ") + 13).split("\n")[0]);
    if (r.erro) throw new Error(`download no Chrome falhou: ${r.erro}`);
    const arquivos = readdirSync(pasta);
    expect(arquivos).toEqual([r.arquivo]);
    return {
      r,
      bytes: new Uint8Array(readFileSync(path.join(pasta, r.arquivo))),
      registros: nRegistros,
    };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
    rmSync(pasta, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- suíte
const TOTAL_ESPERADO = 20;
let executados = 0;
beforeEach(async () => {
  estado.chamadas = [];
  estado.eventos = [];
  estado.externas = 0;
  estado.falharRegistro = false;
  estado.foto = PNG;
  baixados.length = 0;
  const { toast } = await import("sonner");
  toastErro = vi.spyOn(toast, "error") as unknown as ReturnType<typeof vi.fn>;
  toastOk = vi.spyOn(toast, "success") as unknown as ReturnType<typeof vi.fn>;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(() => {
  expect(executados).toBe(TOTAL_ESPERADO);
});

const DIA_SP = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

describe(
  "Ficha do colaborador F4 — PDF desta ficha na rota real /ficha-colaboradores",
  { timeout: 240_000 },
  () => {
    // ---------------------------------------------------------------- comportamento (13)
    it("C1 o PDF traz as mesmas seções, rótulos e valores do cartão, na mesma ordem, só como texto", async () => {
      executados++;
      const { ROLE_LABEL } = await import("@/lib/auth");
      expect(await abrir(P.staff)).toBeNull();
      const { cartao, arq } = await pdfDoCartao(NOME_CHEIO);
      expect(arq?.tipo).toBe("application/pdf");
      const ps = await lerPdf(arq!.bytes);
      const t = texto(ps);
      // Oráculo 1: o que o cartão aberto mostra (DOM), item a item e na ordem.
      const c = doCartao(cartao);
      expect(c.secoes.map((s) => s.titulo)).toEqual([
        "Contato e cadastro",
        "Links públicos",
        "Meu posicionamento",
        "Dados gerais",
        "Família e saúde",
        "Contato de emergência",
        "Ficha",
      ]);
      naOrdem(t, [NOME_CHEIO, ...c.secoes.flatMap((s) => [s.titulo, ...s.pares.flat()])]);
      // Oráculo 2: a lista de secoesFicha (a mesma função do cartão) — nenhum item a mais ou a menos.
      const linha = colaboradoresDa(ORG_A)[0] as unknown as Colaborador;
      const { secoes } = secoesFicha(linha, ROLE_LABEL as Record<string, string>);
      expect(secoes.map((s) => [s.titulo, s.itens.map((i) => [i.rotulo, i.valor])])).toEqual(
        c.secoes.map((s) => [s.titulo, s.pares]),
      );
      // Oráculo 3: valores escritos à mão (CPF completo e CRECI para staff, decisão de Denis).
      for (const v of Object.values(V)) expect(compacto(t)).toContain(compacto(v));
      expect(t).toContain("Bairro Fictício - Bairro · Cidade Fictícia (Zona Sul)");
      // Tudo texto: a página pessoal não vira link no PDF; nada de banco/PIX/senha/notificações.
      expect(ps.every((p) => p.links === 0)).toBe(true);
      expect(t).not.toMatch(/\bPIX\b|Banco|Agência|Senha|Notifica/i);
      expect(c.faltando).toBeNull();
      expect(t).not.toContain("Ainda sem preencher");
      // A4 retrato, foto da pessoa + logo da imobiliária embutidos.
      expect([Math.round(ps[0].largura), Math.round(ps[0].altura)]).toEqual([595, 842]);
      expect(await imagensNoPdf(arq!.bytes)).toBe(2);
    });

    it("C2 campo vazio omitido: sem rótulo nem traço, e 'Ainda sem preencher' igual ao do cartão", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      const { cartao, arq } = await pdfDoCartao(NOME_VAZIO);
      const ps = await lerPdf(arq!.bytes);
      const itens = itensDe(ps);
      const c = doCartao(cartao);
      // Rótulos dos campos vazios não aparecem como item (só dentro da linha "Ainda sem preencher").
      for (const rot of [
        "Telefone / WhatsApp",
        "CPF",
        "CRECI",
        "ID RE/MAX",
        "Nascimento",
        "Religião",
        "Filhos",
        "Hospital de preferência",
        "Preenchida em",
      ])
        expect(itens).not.toContain(rot);
      expect(itens).not.toContain("—");
      expect(itens).not.toContain("-");
      expect(c.faltando).not.toBeNull();
      expect(compacto(texto(ps))).toContain(compacto(pdfSafe(c.faltando!)));
      expect(c.faltando).toBe(
        "Ainda sem preencher: Telefone / WhatsApp, CPF, CRECI, ID RE/MAX, Página pessoal, Instagram, Meu posicionamento, Nascimento, Religião, Filhos, Plano de saúde, Hospital de preferência, Contato de emergência",
      );
      // O que existe continua: pendências do cadastro com "Nenhuma"? Não: há pendência → texto da pendência.
      naOrdem(
        texto(ps),
        c.secoes.flatMap((s) => [s.titulo, ...s.pares.flat()]),
      );
    });

    it("C3 seção toda vazia some do PDF (como no cartão): sem Contato e cadastro, Links e Posicionamento", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      const { cartao, arq } = await pdfDoCartao(NOME_VAZIO);
      const itens = itensDe(await lerPdf(arq!.bytes));
      const titulosCartao = doCartao(cartao).secoes.map((s) => s.titulo);
      expect(titulosCartao).toEqual(["Dados gerais"]);
      for (const t of [
        "Contato e cadastro",
        "Links públicos",
        "Meu posicionamento",
        "Família e saúde",
        "Contato de emergência",
        "Ficha",
      ]) {
        expect(titulosCartao).not.toContain(t);
        expect(itens).not.toContain(t);
      }
      expect(itens).toContain("Dados gerais");
      // Sem foto: só o logo é imagem (a pessoa aparece com as iniciais).
      expect(await imagensNoPdf(arq!.bytes)).toBe(1);
      expect(itens).toContain("PV");
    });

    it("C4 acentos ficam e caractere fora do PDF (emoji, ✓) some sem quebrar a geração", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      const { arq } = await pdfDoCartao(NOME_ACENTO);
      expect(toastErro).not.toHaveBeenCalled();
      const t = texto(await lerPdf(arq!.bytes));
      expect(t).toContain(NOME_ACENTO);
      expect(t).toContain("Plano Saúde Ótimo");
      expect(t).toContain("Hospital São José - Ala Íris");
      expect(t).toContain("Católica");
      expect(t).toContain("Irmã");
      expect(t).toContain("Família e saúde");
      expect(t).toContain("Contato de emergência");
      expect(t).not.toMatch(/[✓🙏–]/u);
      expect(arq!.nome).toMatch(/^ficha-joaquim-conceicao-avila-\d{4}-\d{2}-\d{2}\.pdf$/);
    });

    it("C5 nome, e-mail, CPF e URL longos quebram linha dentro da folha e chegam inteiros", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      const { arq } = await pdfDoCartao(NOME_LONGO);
      const ps = await lerPdf(arq!.bytes);
      const linha = colaboradoresDa(ORG_A)[3];
      const t = compacto(texto(ps));
      for (const k of ["nome", "email", "cpf", "pagina_pessoal_url", "instagram_url"] as const)
        expect(t).toContain(compacto(String(linha[k])));
      for (const p of ps)
        for (const i of p.itens) {
          expect(i.x).toBeGreaterThanOrEqual(36 - 0.5);
          expect(i.x + i.w).toBeLessThanOrEqual(p.largura - 36 + 0.5);
          expect(i.str).not.toMatch(/\.\.\.$/); // nada cortado com reticências
        }
    });

    it("C6 o registro da exportação (pdf, total 1) acontece ANTES de gerar e baixar", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      estado.eventos = [];
      const { arq } = await pdfDoCartao(NOME_CHEIO);
      expect(arq).not.toBeNull();
      expect(registros()).toHaveLength(1);
      expect(JSON.parse(registros()[0].corpo ?? "null")).toEqual({ _formato: "pdf", _total: 1 });
      expect(registros()[0].uid).toBe(P.staff.id);
      const ev = estado.eventos;
      const reg = ev.indexOf("rpc:ficha_colaboradores_registrar_exportacao");
      expect(reg).toBeGreaterThanOrEqual(0);
      // Marca, logo e foto só são buscados depois do registro; o download vem por último.
      for (const depois of ["marca", "logo", "foto", "download"])
        expect(ev.indexOf(depois)).toBeGreaterThan(reg);
      expect(ev[ev.length - 1]).toBe("download");
      expect(ev.filter((e) => e === "download")).toHaveLength(1);
    });

    it("C7 falha no registro: não gera, não baixa e mostra erro com saída (botão volta a funcionar)", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      estado.falharRegistro = true;
      estado.eventos = [];
      const { cartao, arq } = await pdfDoCartao(NOME_CHEIO);
      expect(arq).toBeNull();
      expect(toastErro).toHaveBeenCalledTimes(1);
      expect(String(toastErro.mock.calls[0][0])).toBe("Não foi possível registrar a exportação.");
      expect(toastOk).not.toHaveBeenCalled();
      expect(
        estado.eventos.filter((e) => ["marca", "logo", "foto", "download"].includes(e)),
      ).toEqual([]);
      expect(baixados).toHaveLength(0);
      // Saída: o botão volta habilitado e, com o registro de volta, a nova tentativa baixa.
      const botao = cartao.querySelector<HTMLButtonElement>('[data-testid="ficha-card-pdf"]')!;
      for (let i = 0; i < 40 && botao.disabled; i++) await esperar(25);
      expect(botao.disabled).toBe(false);
      expect(botao.textContent).toBe("PDF desta ficha");
      estado.falharRegistro = false;
      toastErro.mockClear();
      const arq2 = await exportarPor(botao);
      expect(arq2?.tipo).toBe("application/pdf");
    });

    it("C8 PDF em lote e Excel não mudam (colunas, linha, tabela do relatório geral)", async () => {
      executados++;
      // Colunas e linha da exportação, escritas à mão (iguais à main antes da F4).
      expect([...COLUNAS_EXPORT]).toEqual([
        "Nome",
        "E-mail",
        "Papel",
        "Equipe",
        "Nascimento",
        "Ficha",
        "Filhos",
        "Tem plano",
        "Plano de saúde",
        "Hospital de preferência",
        "Contato de emergência",
        "Parentesco",
        "Telefone de emergência",
        "Religião",
        "Preenchida em",
        "Cadastro pendente",
        "Atualizada em",
      ]);
      const linha = colaboradoresDa(ORG_A)[0] as unknown as Colaborador;
      expect(linhaExport(linha, { corretor: "Corretor" })).toEqual([
        NOME_CHEIO,
        "0001@example.test",
        "Corretor",
        "Equipe Ficticia",
        "12/03/1990",
        "Completa",
        "2 (0 a 5 anos, 6 a 10 anos)",
        "Sim",
        "Plano Ficticio",
        "Hospital Ficticio",
        "Contato Ficticio",
        "Mãe",
        "(15) 90000-0009",
        "Outra",
        "01/12/2026, 09:00",
        "",
        "09/12/2026, 09:00",
      ]);
      expect(await abrir(P.staff)).toBeNull();
      const pdfLote = screen.getAllByRole("button").find((b) => b.textContent === "PDF")!;
      const lote = await exportarPor(pdfLote);
      expect(lote!.nome).toBe(`ficha-colaboradores-${DIA_SP()}.pdf`);
      const t = texto(await lerPdf(lote!.bytes));
      expect(t).toContain("Ficha dos colaboradores");
      expect(t).toContain("Colaboradores na lista");
      expect(t).not.toContain(V.cpf); // o lote não ganhou as colunas novas
      expect(t).not.toContain("Contato e cadastro");
      const excel = await exportarPor(
        screen.getAllByRole("button").find((b) => b.textContent === "Excel")!,
      );
      expect(excel!.nome).toMatch(/^ficha-colaboradores-\d{4}-\d{2}-\d{2}\.xlsx$/);
      expect(registros().map((r) => JSON.parse(r.corpo ?? "null"))).toEqual([
        { _formato: "pdf", _total: 5 },
        { _formato: "excel", _total: 5 },
      ]);
    });

    it("C9 nome do arquivo ficha-<nome-sem-acento>-AAAA-MM-DD.pdf com o dia de São Paulo (virada UTC)", async () => {
      executados++;
      // 01:30 UTC de 11/12 = 22:30 de 10/12 em São Paulo: o arquivo e a emissão usam o dia de SP.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-11T01:30:00Z"));
      expect(await abrir(P.staff)).toBeNull();
      const { arq } = await pdfDoCartao(NOME_CHEIO);
      expect(arq!.nome).toBe("ficha-pessoa-cheia-2026-12-10.pdf");
      expect(texto(await lerPdf(arq!.bytes))).toContain("Emitido em 10/12/2026, 22:30");
      const { fichaIndividualPdfFileName } = await import("@/lib/ficha-colaborador-pdf");
      // Controle: depois da meia-noite de SP, o dia vira.
      expect(fichaIndividualPdfFileName(NOME_ACENTO, new Date("2026-12-11T03:00:00Z"))).toBe(
        "ficha-joaquim-conceicao-avila-2026-12-11.pdf",
      );
      expect(fichaIndividualPdfFileName("  ", new Date("2026-12-11T03:00:00Z"))).toBe(
        "ficha-colaborador-2026-12-11.pdf",
      );
    });

    it("C13 PDF e Excel em lote usam o dia de São Paulo no nome (01:00Z ainda é o dia anterior; 15:00Z é o mesmo dia)", async () => {
      executados++;
      // t_e6dc096e: 01:00 UTC de 12/12 = 22:00 de 11/12 em SP. Com o relógio local (UTC no CI/servidor) o nome saía
      // 2026-12-12; a regra da casa é o dia de SP. O caso 15:00Z (12:00 em SP) é o controle do mesmo dia.
      vi.useFakeTimers({ toFake: ["Date"] });
      const casos: [string, string][] = [
        ["2026-12-12T01:00:00Z", "2026-12-11"],
        ["2026-12-12T15:00:00Z", "2026-12-12"],
      ];
      for (const [agora, dia] of casos) {
        vi.setSystemTime(new Date(agora));
        cleanup();
        baixados.length = 0;
        expect(await abrir(P.staff)).toBeNull();
        const botoes = () => screen.getAllByRole("button");
        const pdf = await exportarPor(botoes().find((b) => b.textContent === "PDF")!);
        expect(pdf!.nome).toBe(`ficha-colaboradores-${dia}.pdf`);
        const xlsx = await exportarPor(botoes().find((b) => b.textContent === "Excel")!);
        expect(xlsx!.nome).toBe(`ficha-colaboradores-${dia}.xlsx`);
      }
      const { fichasPdfFileName } = await import("@/lib/ficha-colaborador-pdf");
      const { fichasXlsxFileName } = await import("@/lib/ficha-colaborador");
      // Fronteira: 02:59:59Z ainda é 11/12 em SP; 03:00Z já é 12/12.
      expect(fichasPdfFileName(new Date("2026-12-12T02:59:59Z"))).toBe(
        "ficha-colaboradores-2026-12-11.pdf",
      );
      expect(fichasPdfFileName(new Date("2026-12-12T03:00:00Z"))).toBe(
        "ficha-colaboradores-2026-12-12.pdf",
      );
      expect(fichasXlsxFileName(new Date("2026-12-12T02:59:59Z"))).toBe(
        "ficha-colaboradores-2026-12-11.xlsx",
      );
      expect(fichasXlsxFileName(new Date("2026-12-12T03:00:00Z"))).toBe(
        "ficha-colaboradores-2026-12-12.xlsx",
      );
      // Virada de mês/ano: 01:00Z de 01/01 ainda é 31/12 em SP.
      expect(fichasPdfFileName(new Date("2027-01-01T01:00:00Z"))).toBe(
        "ficha-colaboradores-2026-12-31.pdf",
      );
      expect(fichasXlsxFileName(new Date("2027-01-01T01:00:00Z"))).toBe(
        "ficha-colaboradores-2026-12-31.xlsx",
      );
    });

    it("C10 aviso de dados pessoais no rodapé de cada página e na mensagem de sucesso", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      const { arq } = await pdfDoCartao(NOME_EQUIPES);
      const ps = await lerPdf(arq!.bytes);
      expect(ps.length).toBeGreaterThan(1);
      for (const p of ps)
        expect(p.itens.map((i) => i.str).join(" ")).toContain(
          "Dados pessoais: guarde e compartilhe com cuidado.",
        );
      expect(toastOk).toHaveBeenCalledWith(
        "Arquivo gerado. Dados pessoais: guarde e compartilhe com cuidado.",
      );
    });

    it("C11 Chrome 390 px (rota viva): toque em 'PDF desta ficha' fica 'Gerando…' desabilitado e baixa um PDF que abre", async () => {
      executados++;
      const { r, bytes, registros: n } = await baixarNoChrome390(P.staff, NOME_CHEIO);
      expect(r.errosPagina).toEqual([]);
      expect(r.caminho).toBe("/ficha-colaboradores");
      expect(r.viewport).toEqual([390, 844]);
      expect(r.paginaRolagemHorizontal).toBe(false);
      expect(r.botaoAntes.texto).toBe("PDF desta ficha");
      expect(r.botaoAntes.desabilitado).toBe(false);
      expect(r.botaoAntes.altura).toBeGreaterThanOrEqual(44);
      expect(r.botaoAntes.esq).toBeGreaterThanOrEqual(0);
      expect(r.botaoAntes.dir).toBeLessThanOrEqual(390);
      expect(r.durante).toEqual({ texto: "Gerando…", desabilitado: true });
      expect(r.depois).toEqual({ texto: "PDF desta ficha", desabilitado: false });
      expect(n).toBe(1);
      expect(r.downloads).toBe(1);
      expect(r.arquivo).toMatch(/^ficha-pessoa-cheia-\d{4}-\d{2}-\d{2}\.pdf$/);
      expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
      const t = texto(await lerPdf(bytes));
      expect(t).toContain(NOME_CHEIO);
      expect(t).toContain(V.cpf);
      expect(t).toContain("Contato e cadastro");
    });

    it("C12 ficha longa: 2 páginas, imobiliária e logo no topo, continuação e 'Página X de Y', nada sob o rodapé", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      // Foto em RETRATO (1:3) nesta exportação; PAISAGEM (3:1) na segunda, logo abaixo.
      estado.foto = pngSolido(60, 180);
      const { cartao, arq } = await pdfDoCartao(NOME_EQUIPES);
      estado.foto = pngSolido(180, 60);
      const arqPaisagem = await exportarPor(
        cartao.querySelector<HTMLElement>('[data-testid="ficha-card-pdf"]')!,
      );
      for (const [px, bytes] of [
        [[60, 180], arq!.bytes],
        [[180, 60], arqPaisagem!.bytes],
      ] as const) {
        const p1 = (await lerPdf(bytes))[0];
        const fotos = (await imagensDesenhadas(bytes)).filter(
          (d) => d.px[0] === px[0] && d.px[1] === px[1],
        );
        expect(fotos).toHaveLength(1);
        const v = fotos[0].visivel;
        // A parte visível da foto fica na caixa de 58 pt (x 36→94), abaixo da faixa azul (topo da página − 77).
        expect(v.x1 - v.x0).toBeLessThanOrEqual(58.01);
        expect(v.y1 - v.y0).toBeLessThanOrEqual(58.01);
        expect(v.x0).toBeGreaterThanOrEqual(35.99);
        expect(v.y1).toBeLessThanOrEqual(p1.altura - 77);
        // Nenhum texto da 1ª página fica sob a foto (imobiliária, emissão, nome, e-mail, selos...).
        for (const t of [AGENCIA_A, NOME_EQUIPES]) expect(p1.itens.map((i) => i.str)).toContain(t);
        expect(p1.itens.some((i) => i.str.startsWith("Emitido em "))).toBe(true);
        for (const i of p1.itens) {
          const dentro = i.x < v.x1 && i.x + i.w > v.x0 && i.y < v.y1 && i.y + 6 > v.y0;
          expect(dentro, `texto sob a foto: ${i.str}`).toBe(false);
        }
      }
      const ps = await lerPdf(arq!.bytes);
      expect(ps).toHaveLength(2);
      const p1 = ps[0].itens.map((i) => i.str);
      expect(p1).toContain("Ficha do colaborador");
      expect(p1).toContain(AGENCIA_A);
      expect(ps[1].itens.map((i) => i.str)).toContain("Ficha do colaborador (continuação)");
      expect(await imagensNoPdf(arq!.bytes)).toBe(2); // logo da imobiliária (reaproveitado nas páginas) + foto
      ps.forEach((p, k) => {
        expect(p.itens.map((i) => i.str)).toContain(`Página ${k + 1} de 2`);
        // Conteúdo nunca invade o rodapé (linha em y=34).
        for (const i of p.itens.filter((i) => !/^Página |^Emitido em .*cuidado\.$/.test(i.str)))
          expect(i.y).toBeGreaterThan(40);
      });
      // A lista longa de equipes chega inteira, mesmo atravessando a página.
      expect(compacto(texto(ps))).toContain(compacto(EQUIPES.join(", ")));
      // As seções depois das equipes seguem na ordem na página 2.
      naOrdem(texto(ps), [
        "Dados gerais",
        "Equipe",
        "Família e saúde",
        "Contato de emergência",
        "Ficha",
      ]);
    });

    // ---------------------------------------------------------------- matriz: positivos (3)
    for (const [rotulo, pessoa] of [
      ["M+ staff", P.staff],
      ["M+ admin", P.admin],
      ["M+ super_admin", P.superAdmin],
    ] as const) {
      it(`${rotulo}: entra pela guarda real, registra a exportação com o próprio login e baixa a ficha com CPF e CRECI`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBeNull();
        const { arq } = await pdfDoCartao(NOME_CHEIO);
        expect(registros()).toHaveLength(1);
        expect(registros()[0].uid).toBe(pessoa.id);
        expect(arq!.nome).toBe(`ficha-pessoa-cheia-${DIA_SP()}.pdf`);
        const t = texto(await lerPdf(arq!.bytes));
        expect(t).toContain(V.cpf);
        expect(t).toContain(V.creci);
        expect(t).toContain(AGENCIA_A);
        expect(t).not.toContain(NOME_B);
      });
    }

    // ---------------------------------------------------------------- matriz: negativos (4)
    for (const [rotulo, pessoa, destino] of [
      ["M- corretor", P.corretor, "/dashboard"],
      ["M- gestor", P.gestor, "/dashboard"],
      ["M- team_leader", P.teamLeader, "/dashboard"],
      ["M- sem login", null, "/auth"],
    ] as const) {
      it(`${rotulo}: sem acesso à tela, nenhum registro de exportação gravado e nada baixado`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBe(destino);
        expect(chamadasDe("ficha_colaboradores_listar")).toHaveLength(0);
        expect(registros()).toHaveLength(0);
        expect(document.querySelector('[data-testid="ficha-card-pdf"]')).toBeNull();
        expect(estado.eventos).not.toContain("download");
        expect(baixados).toHaveLength(0);
        expect(document.body.textContent).not.toContain(V.cpf);
      });
    }
  },
);
