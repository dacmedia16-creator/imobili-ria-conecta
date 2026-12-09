/**
 * F2 de Oportunidades (t_f58842a6, SPEC t_041fa6ab §3.6, §6, §7 e §16/D7, D8, D12): rota REAL
 * contatoDoEncaixe ("Falar com o corretor") + o pacote do mural sem telefone.
 * Feito a partir de fabrica/kit-testes/modelo-rota-real.test.ts (como a rota da F1):
 *   - as server functions são as dos arquivos reais, com a guarda requireSupabaseAuth REAL e o
 *     validador real (o createServerFn simulado executa, em ordem, o que a rota registrou);
 *   - o supabase-js é o de verdade para o cliente do usuário E para o service_role; só o `fetch`
 *     é falso e registra cada chamada;
 *   - o "banco" falso responde como o real: opportunity_viewer pelo JWT de quem chama, e as
 *     tabelas só devolvem linhas da organização pedida (e dos filtros `eq.` pedidos).
 * Total esperado: N = 20 = 4 positivos + 8 negativos + 3 dados + 1 pacote do mural + 4 mensagem,
 * conferido no afterAll. Dados 100% fictícios (nomes "Fictício", telefones 15 99999-00xx).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mensagemContato, paresDoViewer } from "@/lib/oportunidades-contato";
import { classifyPost } from "@/lib/oportunidades";
import { whatsappLink } from "@/lib/owner-feedback";

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
const CHAVE_SERVICO = "sb_secret_teste_ficticio";
type Chamada = { url: string; auth: string | null; apikey: string | null };
let chamadas: Chamada[] = [];

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  if (!url.startsWith(URL_SB)) throw new Error("rede externa não permitida no teste");
  const caminho = decodeURIComponent(url.slice(URL_SB.length));
  chamadas.push({
    url: caminho,
    auth: headers.get("authorization"),
    apikey: headers.get("apikey"),
  });
  const r = bancoFalso(caminho, headers.get("authorization"), headers.get("apikey"));
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- createServerFn: guarda + validador + handler reais
type Mw = {
  __server: (a: { next: (x?: { context?: unknown }) => unknown; context: unknown }) => unknown;
};
const registrados: unknown[] = [];
let pedidoAtual: Request | null = null;
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => pedidoAtual }));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: Mw["__server"]) => ({ __server: f }) }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    let mws: Mw[] = [];
    const b = {
      middleware: (lista: Mw[]) => ((mws = lista), registrados.push(...lista), b),
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const rodar = async (i: number, context: unknown): Promise<unknown> =>
            i === mws.length
              ? h({ data: validar(data), context })
              : mws[i].__server({
                  context,
                  next: (x) => rodar(i + 1, { ...(context as object), ...(x?.context as object) }),
                });
          return rodar(0, undefined);
        },
    };
    return b;
  },
}));
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_teste_ficticio");
afterAll(() => vi.unstubAllEnvs());
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient: cc } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: cc(URL_SB, CHAVE_SERVICO, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
function loginComo(userId: string | null) {
  const headers = new Headers();
  if (userId) {
    const payload = {
      sub: userId,
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    headers.set(
      "authorization",
      `Bearer ${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.assinatura`,
    );
  }
  pedidoAtual = new Request(`${URL_SB}/_serverFn/contato`, { method: "POST", headers });
}
const subDoJwt = (auth: string | null) => {
  const p = auth?.replace(/^Bearer\s+/i, "").split(".")[1];
  if (!p) return null;
  try {
    return (JSON.parse(Buffer.from(p, "base64url").toString()) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
};

const { contatoDoEncaixe } = await import("@/lib/oportunidades-contato.functions");
const { encaixesDoMural } = await import("@/lib/oportunidades-encaixes.functions");
type Resposta = { status: "ok"; url: string } | { status: "sem_telefone" };
const contato = (postId: string, targetId: string) =>
  (contatoDoEncaixe as unknown as (a: { data: unknown }) => Promise<Resposta>)({
    data: { postId, targetId },
  });
const mural = encaixesDoMural as unknown as () => Promise<Record<string, unknown>>;

// ---------------------------------------------------------------- dados fictícios
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  autorProcura: "a0000000-0000-4000-8000-000000000001",
  autorOferta: "a0000000-0000-4000-8000-000000000002",
  donoCaptacao: "a0000000-0000-4000-8000-000000000003",
  gestor: "a0000000-0000-4000-8000-000000000004",
  corretorFora: "a0000000-0000-4000-8000-000000000007",
  contratos: "a0000000-0000-4000-8000-000000000008",
  vistoria: "a0000000-0000-4000-8000-000000000009",
  autorSemTeto: "a0000000-0000-4000-8000-00000000000a",
  captorInativo: "a0000000-0000-4000-8000-00000000000b",
  foneInvalido: "a0000000-0000-4000-8000-00000000000c",
  autorSujo: "a0000000-0000-4000-8000-00000000000d",
  captorSujo: "a0000000-0000-4000-8000-00000000000e",
  outraImob: "b0000000-0000-4000-8000-000000000001",
  outraImobOferta: "b0000000-0000-4000-8000-000000000002",
};
const VIEWER: Record<string, { org_id: string; is_staff: boolean }> = {
  [U.autorProcura]: { org_id: ORG_A, is_staff: false },
  [U.autorOferta]: { org_id: ORG_A, is_staff: false },
  [U.donoCaptacao]: { org_id: ORG_A, is_staff: false },
  [U.gestor]: { org_id: ORG_A, is_staff: true },
  [U.corretorFora]: { org_id: ORG_A, is_staff: false },
  [U.contratos]: { org_id: ORG_A, is_staff: false },
  [U.vistoria]: { org_id: ORG_A, is_staff: false },
  [U.autorSemTeto]: { org_id: ORG_A, is_staff: false },
  [U.autorSujo]: { org_id: ORG_A, is_staff: false },
  [U.captorSujo]: { org_id: ORG_A, is_staff: false },
  [U.outraImob]: { org_id: ORG_B, is_staff: false },
};
const FONE = {
  autorProcura: "(15) 99999-0001",
  autorOferta: "(15) 99999-0002",
  donoCaptacao: "15 99999-0003",
  autorSemTeto: "+55 15 99999-0004",
};
const P = "c0000000-0000-4000-8000-000000000001"; // procura com teto (autorProcura)
const PS = "c0000000-0000-4000-8000-000000000002"; // procura SEM teto (autorSemTeto)
const O = "c0000000-0000-4000-8000-000000000010"; // oferta (autorOferta)
const O3 = "c0000000-0000-4000-8000-000000000013"; // oferta de autor SEM cadastro
const O4 = "c0000000-0000-4000-8000-000000000014"; // oferta de autor com telefone inválido
const OH = "c0000000-0000-4000-8000-000000000015"; // oferta marcada "não encaixa" com P
const OV = "c0000000-0000-4000-8000-000000000016"; // oferta vencida (8 dias)
const C = "d0000000-0000-4000-8000-000000000001"; // captação (donoCaptacao)
const C2 = "d0000000-0000-4000-8000-000000000002"; // captação de perfil inativo
// Par só de apartamento com localização SUJA nos dois lados (privacidade D8, campos derivados):
const PX = "c0000000-0000-4000-8000-000000000003"; // procura cujo bairro extraído traz cliente e telefone
const C3 = "d0000000-0000-4000-8000-000000000003"; // captação cujo bairro do formulário traz endereço
const BAIRRO_SUJO_PROCURA = "Mangal, cliente João Fictício (15) 98888-7777";
const BAIRRO_SUJO_CAPTACAO = "Mangal Rua das Flores 123 ap 45";
/** Telefone do perfil foneInvalido (o teste de dados troca para cada caso). */
let foneDoInvalido = "123";
const PB = "e0000000-0000-4000-8000-000000000001";
const OB = "e0000000-0000-4000-8000-000000000002";
const TEXTO_PROCURA =
  "Procuro casa 3 quartos no Mangal até 1 milhão para cliente João Fictício, Rua das Flores 123";
const horasAtras = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const casa = (o: Record<string, unknown>) => ({
  organization_id: ORG_A,
  kind: "oferta",
  tipo: "Casa",
  finalidade: "Venda",
  bairro: "Mangal",
  valor_min: null,
  valor_max: null,
  valor: null,
  texto: "Casa à venda no Mangal, 3 dorms",
  posted_at: horasAtras(2),
  ...o,
});
const linhas = (): Record<string, Record<string, unknown>[]> => ({
  opportunity_posts: [
    casa({
      id: P,
      kind: "procura",
      valor_max: "1000000",
      corretor: "Ana Fictícia",
      texto: TEXTO_PROCURA,
      posted_at: horasAtras(1),
      author_profile_id: U.autorProcura,
    }),
    casa({
      id: PS,
      kind: "procura",
      corretor: "Lia Fictícia",
      texto: "Casa 3 quartos no Mangal, cliente Pedro Fictício",
      author_profile_id: U.autorSemTeto,
    }),
    casa({ id: O, valor: "900000", corretor: "Bruno Fictício", author_profile_id: U.autorOferta }),
    casa({ id: O3, valor: "850000", corretor: "Davi Fictício", author_profile_id: null }),
    casa({ id: O4, valor: "880000", corretor: "Eva Fictícia", author_profile_id: U.foneInvalido }),
    casa({ id: OH, valor: "870000", corretor: "Bruno Fictício", author_profile_id: U.autorOferta }),
    casa({
      id: OV,
      valor: "890000",
      corretor: "Bruno Fictício",
      posted_at: horasAtras(8 * 24),
      author_profile_id: U.autorOferta,
    }),
    casa({
      id: PX,
      kind: "procura",
      tipo: "Apartamento",
      bairro: BAIRRO_SUJO_PROCURA,
      valor_max: "1000000",
      corretor: "Gui Fictício",
      texto:
        "Procuro apartamento no Mangal até 1 milhão para cliente João Fictício, Rua das Flores 123",
      author_profile_id: U.autorSujo,
    }),
    // Org B: par próprio (controle: o usuário de B só enxerga a B).
    casa({
      organization_id: ORG_B,
      id: PB,
      kind: "procura",
      valor_max: "1000000",
      corretor: "Gil Fictício",
      texto: "Casa 3 quartos no Mangal",
      author_profile_id: U.outraImob,
    }),
    casa({
      organization_id: ORG_B,
      id: OB,
      valor: "900000",
      corretor: "Hugo Fictício",
      author_profile_id: U.outraImobOferta,
    }),
  ],
  exclusive_captures: [
    {
      organization_id: ORG_A,
      id: C,
      captor_id: U.donoCaptacao,
      broker_name: "Caio Fictício",
      tipo_imovel: "Casa",
      bairro: "Mangal",
      municipio: "Sorocaba",
      valor_imovel: "950.000,00",
      quartos: "3",
    },
    {
      organization_id: ORG_A,
      id: C2,
      captor_id: U.captorInativo,
      broker_name: "Rui Fictício",
      tipo_imovel: "Casa",
      bairro: "Mangal",
      municipio: "Sorocaba",
      valor_imovel: "920.000,00",
      quartos: "3",
    },
    {
      organization_id: ORG_A,
      id: C3,
      captor_id: U.captorSujo,
      broker_name: "Xis Fictício",
      tipo_imovel: "Apartamento",
      bairro: BAIRRO_SUJO_CAPTACAO,
      municipio: "Sorocaba",
      valor_imovel: "900.000,00",
      quartos: "3",
    },
  ],
  opportunity_hidden_pairs: [{ organization_id: ORG_A, post_id: P, target_id: OH }],
  profiles: [
    { organization_id: ORG_A, id: U.autorProcura, telefone: FONE.autorProcura, ativo: true },
    { organization_id: ORG_A, id: U.autorOferta, telefone: FONE.autorOferta, ativo: true },
    { organization_id: ORG_A, id: U.donoCaptacao, telefone: FONE.donoCaptacao, ativo: true },
    { organization_id: ORG_A, id: U.autorSemTeto, telefone: FONE.autorSemTeto, ativo: true },
    { organization_id: ORG_A, id: U.captorInativo, telefone: "(15) 99999-0005", ativo: false },
    { organization_id: ORG_A, id: U.foneInvalido, telefone: foneDoInvalido, ativo: true },
    { organization_id: ORG_A, id: U.autorSujo, telefone: "(15) 99999-0010", ativo: true },
    { organization_id: ORG_A, id: U.captorSujo, telefone: "(15) 99999-0011", ativo: true },
    { organization_id: ORG_B, id: U.outraImobOferta, telefone: "(15) 99999-0009", ativo: true },
  ],
});

/** Banco falso: viewer pelo JWT; tabelas só com service_role, filtradas por organization_id e eq. */
function bancoFalso(caminho: string, auth: string | null, apikey: string | null) {
  if (caminho.startsWith("/auth/v1/user")) {
    const sub = subDoJwt(auth);
    return sub && VIEWER[sub]
      ? { status: 200, body: { id: sub, aud: "authenticated", role: "authenticated" } }
      : { status: 401, body: { code: 401, msg: "invalid JWT" } };
  }
  if (caminho.startsWith("/rest/v1/rpc/opportunity_viewer")) {
    const v = VIEWER[subDoJwt(auth) ?? ""];
    return { status: 200, body: v ? [v] : [] };
  }
  const m = caminho.match(/^\/rest\/v1\/(\w+)\?(.*)$/);
  if (m) {
    if (apikey !== CHAVE_SERVICO) return { status: 401, body: { code: "42501" } };
    const q = new URLSearchParams(m[2]);
    if (!q.get("organization_id")) return { status: 400, body: { message: "sem organização" } };
    const eqs = [...q.entries()].filter(([, v]) => v.startsWith("eq."));
    const corpo = (linhas()[m[1]] ?? [])
      .filter((l) => eqs.every(([k, v]) => !(k in l) || String(l[k]) === v.slice(3)))
      .map(({ organization_id: _o, ...resto }) => resto);
    return { status: 200, body: corpo };
  }
  return { status: 404, body: {} };
}

const leuTelefone = () =>
  chamadas.some((c) => c.url.startsWith("/rest/v1/profiles") && c.url.includes("telefone"));
const textoDaUrl = (url: string) => decodeURIComponent(new URL(url).searchParams.get("text")!);

const TOTAL_ESPERADO = 20;
let executados = 0;
afterAll(() => expect(executados).toBe(TOTAL_ESPERADO));
beforeEach(() => {
  chamadas = [];
  fetchFalso.mockClear();
});

// ---------------------------------------------------------------- positivos (4)
describe("contatoDoEncaixe — quem é PARTE do par recebe a URL do outro lado", () => {
  // Grupo: o mesmo par aparece nos DOIS cartões (aba Procurando: cartão P, linha O; aba
  // Oferecendo: cartão O, linha P). Cada ponta recebe o telefone do COLEGA nas duas projeções,
  // nunca o próprio. Captação: uma projeção só (cartão P, linha C).
  const POS: {
    papel: string;
    uid: string;
    projecoes: [string, string][];
    fone: string;
    proprio: string;
    outroId: string;
  }[] = [
    {
      papel: "autor da procura → autor da oferta (abas Procurando e Oferecendo)",
      uid: U.autorProcura,
      projecoes: [
        [P, O],
        [O, P],
      ],
      fone: "5515999990002",
      proprio: "15999990001",
      outroId: U.autorOferta,
    },
    {
      papel: "autor da oferta → autor da procura (abas Oferecendo e Procurando)",
      uid: U.autorOferta,
      projecoes: [
        [O, P],
        [P, O],
      ],
      fone: "5515999990001",
      proprio: "15999990002",
      outroId: U.autorProcura,
    },
    {
      papel: "dono da captação → autor da procura",
      uid: U.donoCaptacao,
      projecoes: [[P, C]],
      fone: "5515999990001",
      proprio: "15999990003",
      outroId: U.autorProcura,
    },
    {
      papel: "autor da procura → dono da captação",
      uid: U.autorProcura,
      projecoes: [[P, C]],
      fone: "5515999990003",
      proprio: "15999990001",
      outroId: U.donoCaptacao,
    },
  ];
  for (const t of POS)
    it(`VÊ: ${t.papel}`, async () => {
      executados++;
      loginComo(t.uid);
      for (const [post, alvo] of t.projecoes) {
        chamadas = [];
        const r = await contato(post, alvo);
        expect(r.status).toBe("ok");
        const url = (r as { url: string }).url;
        expect(url.startsWith(`https://wa.me/${t.fone}?text=`)).toBe(true);
        expect(url).not.toContain(t.proprio); // nunca o próprio telefone
        // O viewer foi decidido pelo JWT de QUEM CLICA; a busca do telefone foi do COLEGA, na
        // MESMA org, e uma vez só.
        const v = chamadas.find((c) => c.url.startsWith("/rest/v1/rpc/opportunity_viewer"));
        expect(subDoJwt(v?.auth ?? null)).toBe(t.uid);
        const perfis = chamadas.filter((c) => c.url.startsWith("/rest/v1/profiles"));
        expect(perfis).toHaveLength(1);
        expect(perfis[0].url).toContain(`organization_id=eq.${ORG_A}`);
        expect(perfis[0].url).toContain(`id=eq.${t.outroId}`);
      }
    });
});

// ---------------------------------------------------------------- negativos (8): erro + nada devolvido + telefone não lido
describe("contatoDoEncaixe — NÃO VÊ: erro e efeito ausente (telefone nem é lido)", () => {
  const NEG: { papel: string; uid: string | null; post: string; alvo: string; erro: RegExp }[] = [
    {
      papel: "gestor (staff) que não é parte — D7",
      uid: U.gestor,
      post: P,
      alvo: O,
      erro: /não faz parte/,
    },
    {
      papel: "corretor não envolvido",
      uid: U.corretorFora,
      post: P,
      alvo: O,
      erro: /não faz parte/,
    },
    { papel: "contratos", uid: U.contratos, post: P, alvo: C, erro: /não faz parte/ },
    { papel: "vistoria", uid: U.vistoria, post: O, alvo: P, erro: /não faz parte/ },
    {
      papel: "corretor de outra imobiliária (ids da org A)",
      uid: U.outraImob,
      post: P,
      alvo: O,
      erro: /não faz parte/,
    },
    {
      papel: "sem login",
      uid: null,
      post: P,
      alvo: O,
      erro: /Unauthorized: No authorization header/,
    },
    {
      papel: "par marcado 'não encaixa' (pelo próprio autor)",
      uid: U.autorProcura,
      post: P,
      alvo: OH,
      erro: /não faz parte/,
    },
    {
      papel: "post vencido (8 dias, pelo próprio autor)",
      uid: U.autorProcura,
      post: P,
      alvo: OV,
      erro: /não faz parte/,
    },
  ];
  for (const t of NEG)
    it(`NÃO VÊ: ${t.papel}`, async () => {
      executados++;
      loginComo(t.uid);
      // Terceiros são recusados nas DUAS projeções do par do grupo (cartão da procura e da oferta).
      const projecoes: [string, string][] =
        t.alvo === O && t.post === P
          ? [
              [P, O],
              [O, P],
            ]
          : [[t.post, t.alvo]];
      for (const [post, alvo] of projecoes) {
        let devolvido: unknown = "nada";
        await expect(
          contato(post, alvo).then((r) => {
            devolvido = r;
            return r;
          }),
        ).rejects.toThrow(t.erro);
        expect(devolvido).toBe("nada"); // nenhuma URL nem status devolvido
      }
      expect(leuTelefone()).toBe(false); // efeito ausente: profiles.telefone nem foi consultado
      if (t.uid === null) {
        const { requireSupabaseAuth } = await import("@/integrations/supabase/auth-middleware");
        expect(registrados).toContain(requireSupabaseAuth);
        expect(fetchFalso).not.toHaveBeenCalled(); // zero leituras
      }
      if (t.uid === U.outraImob) {
        const servico = chamadas.filter((c) => c.apikey === CHAVE_SERVICO);
        expect(servico.length).toBeGreaterThan(0);
        expect(servico.every((c) => c.url.includes(`organization_id=eq.${ORG_B}`))).toBe(true);
      }
    });
});

// ---------------------------------------------------------------- dados (3): sem_telefone, nada aberto
describe("contatoDoEncaixe — sem telefone utilizável → 'chame pelo grupo'", () => {
  it("autor do grupo sem cadastro ligado → sem_telefone, sem ler profiles", async () => {
    executados++;
    loginComo(U.autorProcura);
    expect(await contato(P, O3)).toEqual({ status: "sem_telefone" });
    expect(chamadas.some((c) => c.url.startsWith("/rest/v1/profiles"))).toBe(false);
  });
  it("perfil inativo (dono da captação) → sem_telefone", async () => {
    executados++;
    loginComo(U.autorProcura);
    expect(await contato(P, C2)).toEqual({ status: "sem_telefone" });
    expect(leuTelefone()).toBe(true); // leu e recusou por estar inativo
  });
  it("telefone de formato impossível (mesmo com comprimento certo) → sem_telefone; com e sem DDI → ok", async () => {
    executados++;
    loginComo(U.autorProcura);
    const impossiveis = [
      "123", // curto
      "(00) 99999-0001", // DDD 00 não existe — 11 dígitos
      "(20) 99999-0001", // DDD 20 não existe — 11 dígitos
      "(10) 3333-0001", // DDD 10 não existe — 10 dígitos
      "(15) 89999-0001", // celular de 9 dígitos que não começa com 9
      "(15) 1999-0001", // fixo começando com 1
      "+55 (20) 99999-0001", // com DDI, DDD impossível — 13 dígitos
      "+1 (415) 555-0100", // outro país — 11 dígitos
      "(15) 99999-9999", // repetido
    ];
    try {
      for (const f of impossiveis) {
        foneDoInvalido = f;
        expect(await contato(P, O4), f).toEqual({ status: "sem_telefone" });
      }
      // Controles positivos do mesmo perfil: sem DDI, com DDI, com 0 de longa distância e fixo.
      const validos: [string, string][] = [
        ["(15) 99999-0012", "5515999990012"],
        ["+55 15 99999-0012", "5515999990012"],
        ["015 99999-0012", "5515999990012"],
        ["(15) 3333-0012", "551533330012"],
      ];
      for (const [f, esperado] of validos) {
        foneDoInvalido = f;
        const r = await contato(P, O4);
        expect(r.status, f).toBe("ok");
        expect((r as { url: string }).url.startsWith(`https://wa.me/${esperado}?text=`)).toBe(true);
      }
    } finally {
      foneDoInvalido = "123";
    }
  });
});

// ---------------------------------------------------------------- pacote do mural (1)
describe("encaixesDoMural — telefone NUNCA vai no pacote do mural", () => {
  it("nenhuma chave de telefone nem dígitos de telefone; só o estado do botão de quem é parte", async () => {
    executados++;
    const digitos = [...Object.values(FONE), "(15) 99999-0005", "(15) 99999-0009"].map((f) =>
      f.replace(/\D/g, "").slice(-8),
    );
    for (const uid of [U.autorProcura, U.autorOferta, U.donoCaptacao, U.gestor]) {
      loginComo(uid);
      const r = await mural();
      const json = JSON.stringify(r);
      expect(json).not.toMatch(/telefone|phone|wa\.me/i);
      for (const d of digitos) expect(json).not.toContain(d);
      expect(leuTelefone()).toBe(false);
      chamadas = [];
      const contatos = r.contatos as Record<
        string,
        Record<string, { status: string; nome: string }>
      >;
      if (uid === U.autorProcura) {
        expect(contatos[P][O]).toEqual({ status: "falar", nome: "Bruno" });
        expect(contatos[P][O3]).toEqual({ status: "grupo", nome: "Davi" });
        expect(contatos[P][C]).toEqual({ status: "falar", nome: "Caio" });
        expect(contatos[P][OH]).toBeUndefined(); // par oculto
        expect(contatos[P][OV]).toBeUndefined(); // vencido
        // Aba Oferecendo: no cartão da oferta O, a linha P (a própria procura) fala com o COLEGA.
        expect(contatos[O]).toEqual({ [P]: { status: "falar", nome: "Bruno" } });
        // Cartão da oferta de autor sem cadastro: aviso "chame pelo grupo" também lá.
        expect(contatos[O3]).toEqual({ [P]: { status: "grupo", nome: "Davi" } });
      } else if (uid === U.autorOferta)
        // As duas pontas do par O×P e O×PS, nos dois cartões; nunca consigo mesmo (OH oculto só
        // com P; OV vencido).
        expect(contatos).toEqual({
          [P]: { [O]: { status: "falar", nome: "Ana" } },
          [O]: {
            [P]: { status: "falar", nome: "Ana" },
            [PS]: { status: "falar", nome: "Lia" },
          },
          [PS]: { [O]: { status: "falar", nome: "Lia" }, [OH]: { status: "falar", nome: "Lia" } },
          [OH]: { [PS]: { status: "falar", nome: "Lia" } },
        });
      else if (uid === U.donoCaptacao)
        // Só os pares DELE: a captação C com P (completo) e com PS (sem valor).
        expect(contatos).toEqual({
          [P]: { [C]: { status: "falar", nome: "Ana" } },
          [PS]: { [C]: { status: "falar", nome: "Lia" } },
        });
      // Gestor vê os selos de todos, mas não é parte de nenhum par → sem botão (D7).
      else {
        expect(Object.keys(r.grupo as object).length).toBeGreaterThan(0);
        expect(contatos).toBeUndefined();
      }
    }
  });
});

// ---------------------------------------------------------------- mensagem (4)
describe("mensagem pronta (D8)", () => {
  it("completo: texto aprovado, quem pediu → quem ofereceu", async () => {
    executados++;
    loginComo(U.autorProcura);
    const r = (await contato(P, O)) as { url: string };
    expect(textoDaUrl(r.url)).toBe(
      "Oi, Bruno! Vi seu casa em Mangal (R$ 900 mil) no mural de Oportunidades. Tenho um cliente " +
        "procurando casa para venda em Mangal até R$ 1 mi. Ainda está disponível? Posso te passar mais detalhes.",
    );
    loginComo(U.autorOferta);
    const r2 = (await contato(O, P)) as { url: string };
    expect(textoDaUrl(r2.url)).toBe(
      "Oi, Ana! Vi seu pedido de casa em Mangal até R$ 1 mi no mural de Oportunidades. Tenho um " +
        "casa em Mangal (R$ 900 mil) que pode servir. Quer que eu te passe os detalhes?",
    );
  });
  it("sem_valor: troca a faixa por '(sem faixa de valor)' e quem ofereceu pergunta a faixa", async () => {
    executados++;
    loginComo(U.autorSemTeto);
    const r = (await contato(PS, O)) as { url: string };
    expect(textoDaUrl(r.url)).toBe(
      "Oi, Bruno! Vi seu casa em Mangal (R$ 900 mil) no mural de Oportunidades. Tenho um cliente " +
        "procurando casa para venda em Mangal (sem faixa de valor). Ainda está disponível? Posso te passar mais detalhes.",
    );
    loginComo(U.autorOferta);
    const r2 = (await contato(O, PS)) as { url: string };
    expect(textoDaUrl(r2.url)).toContain("Vi seu pedido de casa em Mangal (sem faixa de valor)");
    expect(textoDaUrl(r2.url)).toContain("Qual a faixa do seu cliente?");
  });
  it("vizinho (guarda da F3b, pelo montador; apelido sai como rótulo canônico): acrescenta 'É no bairro vizinho, {bairro}.'; sem valor some '({valor})'", () => {
    executados++;
    const base = {
      nome: "Duda",
      procura: {
        tipo: "Casa",
        finalidade: "Venda",
        bairro: "Campolim",
        valor_min: null,
        valor_max: 900_000,
      },
      oferta: { tipo: "Casa", bairro: "Jardim Europa", valor: 870_000 },
    } as const;
    const t = mensagemContato({ ...base, euSou: "procura", nivel: "vizinho" });
    expect(t).toBe(
      "Oi, Duda! Vi seu casa em Jardim Europa (R$ 870 mil) no mural de Oportunidades. Tenho um " +
        "cliente procurando casa para venda em Parque Campolim até R$ 900 mil. É no bairro vizinho, " +
        "Jardim Europa. Ainda está disponível? Posso te passar mais detalhes.",
    );
    const semValor = mensagemContato({
      ...base,
      oferta: { ...base.oferta, valor: null },
      euSou: "oferta",
      nivel: "completo",
    });
    expect(semValor).toBe(
      "Oi, Duda! Vi seu pedido de casa em Parque Campolim até R$ 900 mil no mural de Oportunidades. " +
        "Tenho um casa em Jardim Europa que pode servir. Quer que eu te passe os detalhes?",
    );
  });
  it("não leva texto da procura, cliente, endereço nem telefone — nem pelos campos derivados (bairro); vai URL-encoded em wa.me/55…", async () => {
    executados++;
    const proibidos = [
      "João",
      "Joao",
      "Fictício (",
      "cliente João",
      "Rua",
      "Flores",
      "123",
      "ap 45",
      "98888",
      "7777",
      "Procuro",
    ];
    const conferir = (url: string, fone: string) => {
      expect(url).toMatch(/^https:\/\/wa\.me\/55\d{10,11}\?text=[^\s]+$/);
      const texto = textoDaUrl(url);
      expect(url).toBe(`https://wa.me/${fone}?text=${encodeURIComponent(texto)}`);
      expect(texto).not.toContain(TEXTO_PROCURA);
      for (const p of proibidos) {
        expect(texto).not.toContain(p);
        expect(url).not.toContain(encodeURIComponent(p));
      }
      return texto;
    };
    // Controle com dados válidos: o texto D8 continua com o bairro.
    loginComo(U.donoCaptacao);
    const ok = conferir(((await contato(P, C)) as { url: string }).url, "5515999990001");
    expect(ok.startsWith("Oi, Ana! Vi seu pedido de casa em Mangal até R$ 1 mi")).toBe(true);
    expect(ok).toContain("Tenho um casa em Mangal (R$ 950 mil) que pode servir.");
    // Bairro da procura extraído de texto livre com cliente e telefone; bairro da captação com
    // endereço. Os dois sentidos: o trecho "em {bairro}" some, o resto da mensagem D8 fica.
    loginComo(U.captorSujo);
    const t1 = conferir(((await contato(PX, C3)) as { url: string }).url, "5515999990010");
    expect(t1).toBe(
      "Oi, Gui! Vi seu pedido de apartamento até R$ 1 mi no mural de Oportunidades. Tenho um " +
        "apartamento (R$ 900 mil) que pode servir. Quer que eu te passe os detalhes?",
    );
    loginComo(U.autorSujo);
    const t2 = conferir(((await contato(PX, C3)) as { url: string }).url, "5515999990011");
    expect(t2).toBe(
      "Oi, Xis! Vi seu apartamento (R$ 900 mil) no mural de Oportunidades. Tenho um cliente " +
        "procurando apartamento para venda até R$ 1 mi. Ainda está disponível? Posso te passar mais detalhes.",
    );
    // Anúncio INTEIRO pelo classificador real (classifyPost → paresDoViewer → mensagem → wa.me):
    // nome alfabético fictício colado a um bairro válido, só na oferta e nos dois lados
    // (campos livres coincidentes). O par continua no mural; o nome nunca chega ao `text`.
    const NOME = "Pessoa Ficticia";
    const procuraTxt = "Procuro casa em Jardim Europa até R$ 1 milhão";
    const viaClassificador = (textoProcura: string, textoOferta: string) => {
      const agora = new Date();
      const posts = [textoProcura, textoOferta].map((texto, i) => ({
        ...classifyPost(texto),
        texto,
        id: `sint${i}`,
        corretor: i ? "Beto Teste" : "Ana Teste",
        author_profile_id: `corretor${i}`,
        posted_at: agora.toISOString(),
      }));
      const par = paresDoViewer(posts, [], new Set(), "corretor0", agora)[0];
      expect(par?.nivel).toBe("completo"); // a F2 não muda quais pares o mural forma
      const url = whatsappLink(mensagemContato({ ...par, nome: par.outroNome }), "15999990002");
      const text = new URL(url).searchParams.get("text")!;
      return { par, text };
    };
    const controle = viaClassificador(procuraTxt, "Casa à venda em Jardim Europa, R$ 900 mil");
    expect(controle.text).toBe(
      "Oi, Beto! Vi seu casa em Jardim Europa (R$ 900 mil) no mural de Oportunidades. Tenho um " +
        "cliente procurando casa para venda em Jardim Europa até R$ 1 mi. Ainda está disponível? " +
        "Posso te passar mais detalhes.",
    );
    const sujos = [
      viaClassificador(procuraTxt, `Casa à venda em Jardim Europa ${NOME}, R$ 900 mil`),
      viaClassificador(
        `Procuro casa em Jardim Europa ${NOME} até R$ 1 milhão`,
        `Casa à venda em Jardim Europa ${NOME}, R$ 900 mil`,
      ),
    ];
    // Prova de que o nome estava nos campos derivados (o teste exercita o caso real)...
    expect(sujos[0].par.oferta.bairro).toContain(NOME);
    expect(sujos[1].par.procura.bairro).toBe(sujos[1].par.oferta.bairro);
    for (const { text } of sujos) {
      // ...e de que não chega ao texto decodificado da URL final.
      for (const p of ["Pessoa", "Ficticia", NOME]) expect(text).not.toContain(p);
      expect(text).toContain("no mural de Oportunidades.");
    }
  });
});
