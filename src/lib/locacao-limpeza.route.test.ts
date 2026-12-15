// Kit modelo-rota-real (F2 · limpeza privada). Consumidor real (locacao-limpeza.server.ts), cliente
// service_role real (client.server.ts) e supabase-js real dos usuários. Só a REDE é fictícia: um "banco"
// com o contrato F1 de locacao_ciclo_servico e um bucket descartável em memória. Nenhuma rede externa.
// O oráculo de autorização do serviço é a suíte SQL F1 (ACL só service_role); aqui provamos o consumidor.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://limpeza.invalid";
const SERVICO = "sb_secret_ficticia";
const PUB = "sb_publishable_ficticia";
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICO);

const ORG = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const LOC = "10000000-0000-4000-8000-000000000001";
const VIZ = "10000000-0000-4000-8000-000000000002";
const PASTA = `${ORG}/${LOC}`;
const HORA = 60 * 60 * 1000;

const matriz = [
  "Administrador",
  "Administrador principal",
  "Corretor responsável",
  "Outro corretor",
  "Gestora",
  "Contratos",
  "Vistoria",
  "Quem pediu",
  "Staff",
  "Financeiro global",
  "Financeiro só Locação",
  "Gestor líder",
  "Team Leader líder",
  "Gestor não líder",
  "TL não líder",
  "Jurídico",
  "Administrador de B",
  "Sem login",
  "Inativo",
  "Módulo desligado",
] as const;

// ------------------------------------------------------------------ estado fictício
let relogio = 0;
let bucket = new Map<string, { id: string; created_at: string }>();
let tarefa: { estado: string; reserva: string | null; prefixo: string } | null = null;
let rpcs: { modo: unknown; chave: unknown; servico: boolean }[] = [];
let storage: { metodo: string; rota: string; corpo: unknown }[] = [];
let externas = 0;
let falharRemocaoNoLote = 0; // 0 = não falha; n = falha na n-ésima chamada de remove
let remocoes = 0;
let duplicarPagina = false;
let falharConcluida = false;
let injetarAposMarcador: string | null = null;

function jwt(n: number) {
  const sub = `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return [btoa('{"alg":"HS256"}'), btoa(JSON.stringify({ sub, exp: 4102444800 })), btoa("t")]
    .map((x) => x.replaceAll("=", ""))
    .join(".");
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
const negar = () => json({ code: "42501", message: "permission denied" }, 403);

function listar(prefixo: string, limit: number, offset: number) {
  const filhos = new Map<string, { name: string; id: string | null; created_at?: string }>();
  for (const [k, v] of bucket) {
    if (!k.startsWith(prefixo + "/")) continue;
    const resto = k.slice(prefixo.length + 1);
    const [nome] = resto.split("/");
    if (resto.includes("/")) filhos.set(nome, { name: nome, id: null });
    else filhos.set(nome, { name: nome, id: v.id, created_at: v.created_at });
  }
  const tudo = [...filhos.values()].sort((a, b) => a.name.localeCompare(b.name));
  const pagina = tudo.slice(offset, offset + limit);
  // Listagem instável: a 2ª página repete o último item da 1ª.
  if (duplicarPagina && offset > 0 && pagina.length) pagina.unshift(tudo[offset - 1]);
  return pagina.slice(0, limit);
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    externas++;
    return json({}, 599);
  }
  const h = new Headers(init?.headers);
  const servico = h.get("apikey") === SERVICO && !h.get("authorization");
  const rota = url.slice(URL_SB.length);
  const metodo = init?.method ?? "GET";
  if (rota === "/rest/v1/rpc/locacao_recibo") {
    const corpo = JSON.parse(String(init?.body));
    rpcs.push({ modo: "recibo", chave: corpo.recibo, servico });
    // Recibo: só o solicitante (ator 3) e só o estado.
    if (h.get("authorization") !== `Bearer ${jwt(3)}` || !tarefa) return negar();
    return json({ estado: tarefa.estado });
  }
  if (rota === "/rest/v1/rpc/locacao_ciclo_servico" && metodo === "POST") {
    const { id, modo, chave } = JSON.parse(String(init?.body));
    rpcs.push({ modo, chave, servico });
    if (!servico || id !== null) return negar();
    if (modo === "limpar") {
      if (!tarefa || !["pendente", "falhou", "em_curso"].includes(tarefa.estado)) return json(null);
      tarefa.reserva = crypto.randomUUID();
      tarefa.estado = "em_curso";
      return json({ reserva: tarefa.reserva, prefixo: tarefa.prefixo });
    }
    if (modo === "concluida" || modo === "falhou") {
      if (modo === "concluida" && falharConcluida) return json({ message: "rede" }, 503);
      if (!tarefa || tarefa.estado !== "em_curso" || tarefa.reserva !== chave) return negar();
      tarefa.estado = modo;
      tarefa.reserva = null;
      return json({ ok: true });
    }
    return negar();
  }
  if (!rota.startsWith("/storage/v1/")) {
    externas++;
    return json({}, 404);
  }
  if (!servico) return json({ statusCode: "403", error: "Unauthorized" }, 403);
  const corpo =
    typeof init?.body === "string" ? JSON.parse(init.body) : init?.body ? "binario" : null;
  storage.push({ metodo, rota, corpo });
  if (rota === "/storage/v1/object/list/locacao-documentos" && metodo === "POST") {
    const { prefix, limit, offset } = corpo as { prefix: string; limit: number; offset: number };
    return json(listar(prefix, limit, offset));
  }
  if (rota === "/storage/v1/object/locacao-documentos" && metodo === "DELETE") {
    remocoes++;
    if (falharRemocaoNoLote && remocoes === falharRemocaoNoLote)
      return json({ statusCode: "500", error: "falha" }, 500);
    const caminhos = (corpo as { prefixes: string[] }).prefixes;
    const removidos = caminhos.filter((c) => bucket.delete(c)).map((c) => ({ name: c }));
    // Envio que termina no instante entre remover o marcador e a listagem final.
    if (injetarAposMarcador && caminhos.some((c) => c.endsWith("/.limpeza-f2"))) {
      semear([injetarAposMarcador]);
      injetarAposMarcador = null;
    }
    return json(removidos);
  }
  const UP = "/storage/v1/object/locacao-documentos/";
  if (rota.startsWith(UP) && metodo === "POST") {
    const caminho = decodeURIComponent(rota.slice(UP.length));
    if (bucket.has(caminho)) return json({ statusCode: "409", error: "Duplicate" }, 409);
    bucket.set(caminho, { id: crypto.randomUUID(), created_at: new Date(relogio).toISOString() });
    return json({ Key: `locacao-documentos/${caminho}`, Id: "x" });
  }
  return json({ statusCode: "404" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);

const { executarLimpezaLocacao, MARCADOR, VALIDADE_UPLOAD_MS, MARGEM_TRANSFERENCIA_MS } =
  await import("@/lib/locacao-limpeza.server");
const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
const admin = supabaseAdmin as unknown as SupabaseClient;
const agora = () => relogio;
const JANELA = VALIDADE_UPLOAD_MS + MARGEM_TRANSFERENCIA_MS;
let logs: string[] = [];
let executados = 0;

function usuario(n: number): SupabaseClient {
  const headers: Record<string, string> = n === 18 ? {} : { Authorization: `Bearer ${jwt(n)}` };
  return createClient(URL_SB, PUB, {
    global: { headers },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
function semear(caminhos: string[]) {
  for (const c of caminhos)
    bucket.set(c, { id: crypto.randomUUID(), created_at: new Date(relogio).toISOString() });
}
const noAlvo = () => [...bucket.keys()].filter((k) => k.startsWith(PASTA + "/"));
const VIZINHOS = [
  `${ORG}/${VIZ}/a.pdf`,
  `${ORG}/${VIZ}/pre-${LOC}/b.pdf`,
  `${ORG_B}/${LOC}/c.pdf`,
  `${ORG}/compartilhado.pdf`,
  `${ORG}/${LOC}-x/d.pdf`,
];
async function passada() {
  return executarLimpezaLocacao(admin, {
    agora,
    correlacao: "c0000000-0000-4000-8000-000000000001",
  });
}
/** Ciclo completo: 1ª passada (marca), passa a janela, 2ª passada (conclui). */
async function limparAteConcluir() {
  const r1 = await passada();
  expect(r1.resultado).toBe("aguardando");
  relogio += JANELA;
  return passada();
}

beforeEach(() => {
  relogio = Date.parse("2027-05-01T12:00:00Z");
  bucket = new Map();
  tarefa = { estado: "pendente", reserva: null, prefixo: `locacao-documentos/${PASTA}/` };
  rpcs = [];
  storage = [];
  externas = 0;
  falharRemocaoNoLote = 0;
  remocoes = 0;
  duplicarPagina = false;
  falharConcluida = false;
  injetarAposMarcador = null;
  logs = [];
  vi.spyOn(console, "info").mockImplementation((s: string) => void logs.push(s));
  vi.spyOn(console, "error").mockImplementation((s: string) => void logs.push(s));
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(executados).toBe(26);
});

describe("Locação F2 · limpeza privada: consumidor interno real, só rede fictícia", () => {
  // 20 × 1: nenhum ator humano (nem sem login) aciona o consumidor nem o Storage.
  matriz.forEach((papel, i) => {
    const n = i + 1;
    it(`não aciona: ${papel}`, async () => {
      semear([`${PASTA}/doc.pdf`, ...VIZINHOS]);
      const antes = [...bucket.keys()].sort();
      const r = await executarLimpezaLocacao(usuario(n), { agora });
      expect(r).toEqual({ resultado: "negado" });
      expect(rpcs).toEqual([{ modo: "limpar", chave: null, servico: false }]);
      expect(storage).toEqual([]);
      expect([...bucket.keys()].sort()).toEqual(antes);
      expect(tarefa).toMatchObject({ estado: "pendente", reserva: null });
      expect(externas).toBe(0);
      executados++;
    });
  });

  it("execução interna autorizada: sem registro, pre-*, subpastas; conclui só após a validade", async () => {
    semear([
      `${PASTA}/doc.pdf`,
      `${PASTA}/sem-registro.jpg`,
      `${PASTA}/minutas/m1.docx`,
      `${PASTA}/finais/f1.pdf`,
      `${PASTA}/pre-${crypto.randomUUID()}/renda.pdf`,
      `${PASTA}/link-x/a/b/c.png`,
      ...VIZINHOS,
    ]);
    const r1 = await passada();
    expect(r1).toEqual({ resultado: "aguardando", removidos: 6 });
    expect(noAlvo()).toEqual([`${PASTA}/${MARCADOR}`]);
    expect(tarefa?.estado).toBe("em_curso");
    relogio += JANELA - 1; // ainda dentro da validade das URLs assinadas
    expect(await passada()).toEqual({ resultado: "aguardando", removidos: 0 });
    expect(noAlvo()).toEqual([`${PASTA}/${MARCADOR}`]);
    relogio += 1;
    expect(await passada()).toEqual({ resultado: "concluida", removidos: 1 });
    expect(noAlvo()).toEqual([]);
    expect(tarefa).toMatchObject({ estado: "concluida", reserva: null });
    expect([...bucket.keys()].sort()).toEqual([...VIZINHOS].sort());
    expect(rpcs.every((c) => c.servico)).toBe(true);
    expect(rpcs.filter((c) => c.modo === "concluida")).toHaveLength(1);
    // Tarefa concluída não é reservada de novo.
    expect(await passada()).toEqual({ resultado: "vazia" });
    expect(externas).toBe(0);
    executados++;
  });

  it("paginação total e duplicatas entre páginas", async () => {
    duplicarPagina = true;
    const muitos = Array.from(
      { length: 250 },
      (_, k) => `${PASTA}/p/${String(k).padStart(4, "0")}.pdf`,
    );
    semear([
      ...muitos,
      ...Array.from({ length: 120 }, (_, k) => `${PASTA}/r${k}.jpg`),
      ...VIZINHOS,
    ]);
    const r1 = await passada();
    expect(r1).toEqual({ resultado: "aguardando", removidos: 370 });
    const deletes = storage.filter((s) => s.metodo === "DELETE");
    const enviados = deletes.flatMap((d) => (d.corpo as { prefixes: string[] }).prefixes);
    expect(new Set(enviados).size).toBe(enviados.length); // nenhum caminho duas vezes
    expect(deletes.every((d) => (d.corpo as { prefixes: string[] }).prefixes.length <= 100)).toBe(
      true,
    );
    const listas = storage.filter((s) => s.rota.includes("/object/list/"));
    expect(listas.some((l) => (l.corpo as { offset: number }).offset >= 200)).toBe(true);
    relogio += JANELA;
    expect(await passada()).toEqual({ resultado: "concluida", removidos: 1 });
    expect(noAlvo()).toEqual([]);
    expect(bucket.size).toBe(VIZINHOS.length);
    executados++;
  });

  it("prefixo vizinho, outra imobiliária e prefixo ambíguo recusado", async () => {
    semear([`${PASTA}/doc.pdf`, ...VIZINHOS]);
    expect((await limparAteConcluir()).resultado).toBe("concluida");
    expect([...bucket.keys()].sort()).toEqual([...VIZINHOS].sort());
    for (const ruim of [
      `locacao-documentos/${ORG}/`,
      `locacao-documentos/${ORG}/${LOC}`,
      `outro-bucket/${ORG}/${LOC}/`,
      `locacao-documentos/${ORG}/${LOC}/../`,
      `locacao-documentos/${ORG}/${ORG}/`,
      `locacao-documentos//${LOC}/`,
      null,
    ]) {
      tarefa = { estado: "pendente", reserva: null, prefixo: ruim as string };
      storage = [];
      const antes = [...bucket.keys()].sort();
      const r = await passada();
      expect(r).toEqual({ resultado: "falhou", codigo: "prefixo_recusado", removidos: 0 });
      expect(storage).toEqual([]);
      expect([...bucket.keys()].sort()).toEqual(antes);
      expect(tarefa).toMatchObject({ estado: "falhou", reserva: null });
    }
    expect(externas).toBe(0);
    executados++;
  });

  it("upload tardio depois do marcador reinicia a janela inteira", async () => {
    semear([`${PASTA}/doc.pdf`]);
    expect((await passada()).resultado).toBe("aguardando");
    relogio += HORA;
    semear([`${PASTA}/pre-tardio/renda.pdf`]); // URL assinada antes da exclusão, envio terminou agora
    relogio += JANELA; // a janela do 1º marcador já venceu, mas o envio tardio invalida a prova
    expect(await passada()).toEqual({ resultado: "aguardando", removidos: 2 });
    expect(noAlvo()).toEqual([]);
    expect(tarefa?.estado).toBe("em_curso");
    expect(rpcs.filter((c) => c.modo === "concluida")).toHaveLength(0);
    expect((await passada()).resultado).toBe("aguardando"); // novo marcador
    expect(noAlvo()).toEqual([`${PASTA}/${MARCADOR}`]);
    relogio += JANELA - 1;
    expect((await passada()).resultado).toBe("aguardando");
    relogio += 1;
    // Corrida: o envio termina entre a remoção do marcador e a conferência final → não conclui.
    injetarAposMarcador = `${PASTA}/finais/tardio.pdf`;
    expect(await passada()).toEqual({ resultado: "falhou", codigo: "residuo", removidos: 1 });
    expect(tarefa).toMatchObject({ estado: "falhou", reserva: null });
    expect(noAlvo()).toEqual([`${PASTA}/finais/tardio.pdf`]);
    expect(rpcs.filter((c) => c.modo === "concluida")).toHaveLength(0);
    expect(await limparAteConcluir()).toEqual({ resultado: "concluida", removidos: 1 });
    expect(noAlvo()).toEqual([]);
    executados++;
  });

  it("falha parcial marca falhou com alerta e a retomada termina sem reaproveitar a reserva", async () => {
    semear(Array.from({ length: 150 }, (_, k) => `${PASTA}/x${k}.pdf`));
    falharRemocaoNoLote = 2;
    const r1 = await passada();
    expect(r1).toEqual({ resultado: "falhou", codigo: "remover", removidos: 100 });
    expect(tarefa).toMatchObject({ estado: "falhou", reserva: null });
    expect(noAlvo()).toHaveLength(50);
    expect(logs.some((l) => JSON.parse(l).resultado === "alerta")).toBe(true);
    const velha = rpcs.find((c) => c.modo === "falhou")?.chave;
    // A reserva anterior não conclui.
    const { error } = await admin.rpc("locacao_ciclo_servico", {
      id: null,
      modo: "concluida",
      chave: velha,
    });
    expect(error?.code).toBe("42501");
    falharRemocaoNoLote = 0;
    expect(await limparAteConcluir()).toEqual({ resultado: "concluida", removidos: 1 });
    expect(noAlvo()).toEqual([]);
    // Falha ao listar também fica retomável e nada é declarado concluído.
    tarefa = { estado: "pendente", reserva: null, prefixo: `locacao-documentos/${ORG}/${VIZ}/` };
    const listaQuebrada = fetchFalso.getMockImplementation()!;
    fetchFalso.mockImplementationOnce(listaQuebrada); // limpar
    fetchFalso.mockImplementationOnce(async () => json({ statusCode: "500" }, 500)); // list
    expect(await passada()).toEqual({ resultado: "falhou", codigo: "listar", removidos: 0 });
    expect(tarefa?.estado).toBe("falhou");
    expect(storage.filter((s) => s.metodo === "DELETE")).toHaveLength(remocoes);
    executados++;
  });

  it("recibo mínimo ao solicitante e prova de zero resíduos, sem dado pessoal no log", async () => {
    const nomePessoal = `${PASTA}/RG Maria da Silva 123.456.789-00.pdf`;
    semear([nomePessoal, `${PASTA}/pre-1/telefone-15999999999.jpg`, ...VIZINHOS]);
    const r1 = await passada();
    expect(r1.resultado).toBe("aguardando");
    const recibo = "b0000000-0000-4000-8000-00000000000b";
    expect((await usuario(3).rpc("locacao_recibo", { recibo })).data).toEqual({
      estado: "em_curso",
    });
    relogio += JANELA;
    expect(await passada()).toEqual({ resultado: "concluida", removidos: 1 });
    expect((await usuario(3).rpc("locacao_recibo", { recibo })).data).toEqual({
      estado: "concluida",
    });
    expect((await usuario(4).rpc("locacao_recibo", { recibo })).error?.code).toBe("42501");
    expect((await usuario(18).rpc("locacao_recibo", { recibo })).error?.code).toBe("42501");
    // Zero resíduos por nova listagem recursiva independente.
    storage = [];
    const { data } = await admin.storage.from("locacao-documentos").list(PASTA, { limit: 100 });
    expect(data).toEqual([]);
    expect(noAlvo()).toEqual([]);
    // Log: só campos de diagnóstico.
    const permitidos = new Set([
      "operacao",
      "correlacao",
      "org",
      "resultado",
      "codigo",
      "ms",
      "removidos",
    ]);
    for (const l of logs) {
      expect(Object.keys(JSON.parse(l)).every((k) => permitidos.has(k))).toBe(true);
      expect(l).not.toMatch(/Maria|123\.456|15999|\.pdf|\.jpg|locacao-documentos|reserva/);
    }
    // Confirmação perdida: não declara concluída.
    tarefa = { estado: "pendente", reserva: null, prefixo: `locacao-documentos/${ORG}/${VIZ}/` };
    falharConcluida = true;
    const r = await limparAteConcluir();
    expect(r.resultado).toBe("perdida");
    expect(tarefa?.estado).toBe("em_curso");
    expect(externas).toBe(0);
    executados++;
  });
});
