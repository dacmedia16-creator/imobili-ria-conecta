// @vitest-environment jsdom
// Kit modelo-rota-real: sessão fictícia, guarda, TanStack e cliente do app reais, só fetch local.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fixture,
  CAP,
  code,
  B,
  roles,
  item,
  seen,
  link,
  outro,
  livre,
  prefix,
  url,
  json,
  date,
} from "./testes/anuncio-rede";
vi.stubEnv("VITE_SUPABASE_URL", "https://anuncio.invalid");
vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "ficticia");
const { montar } = await import("./testes/anuncio-rota");
let f = fixture(),
  st = f.st,
  executed = 0;
const rpc = (path: string) =>
  st.calls.filter((x) => x.path === `exclusive_listing_${path}`).map((x) => x.body);
const writes = () =>
  st.calls.filter((x) =>
    /exclusive_listing_(link|decide|unlink|auto_desfazer)|exclusive_save/.test(x.path),
  );
const card = () => screen.getByTestId("anuncio-portais");
const btn = (name: string) => within(card()).getAllByRole("button", { name })[0];
const click = (name: string) => fireEvent.click(btn(name));
const settle = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
};
async function mount() {
  cleanup();
  localStorage.clear();
  if (st.auth.session)
    localStorage.setItem("sb-anuncio-auth-token", JSON.stringify(st.auth.session));
  vi.stubGlobal("fetch", f.transport);
  vi.stubGlobal("scrollTo", () => undefined);
  const { router, Tela } = montar(st);
  const view = render(<Tela />);
  await settle();
  return { ...view, router, Tela };
}
beforeEach(() => {
  executed++;
  f = fixture();
  st = f.st;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});
afterAll(() => {
  vi.unstubAllEnvs();
});
it("T06 escolher sugestão não grava, comparar, cancelar e só então confirmar", async () => {
  await mount();
  const site = await screen.findByTestId("sugestoes-site");
  fireEvent.click(within(site).getByRole("button", { name: /É este|Conferir este anúncio/ }));
  await settle();
  expect(writes().length).toBe(0);
  expect(card().textContent?.match(/Rua das Nuvens, 42A/g)).toHaveLength(2);
  click("Cancelar");
  expect(writes()).toHaveLength(0);
  click("Conferir este anúncio");
  await settle();
  click("Confirmar e ligar");
  await waitFor(() => expect(card().textContent).toContain("Abrir Feedback ao proprietário"));
  expect(rpc("link")).toEqual([{ _capture: CAP, _code: code }]);
  expect(writes()).toHaveLength(1);
});
const conferir = "Conferir este anúncio",
  confirmar = "Confirmar e ligar",
  enviar = "Enviar para o gestor confirmar",
  aprovar = "Confirmar anúncio",
  desligar = "Desligar / trocar";
const cab = () => screen.getByTestId("resumo-imovel");
const texto = () => card().textContent ?? "";
const caixa = () =>
  within(card()).getByRole("checkbox", { name: /Conferi o imóvel/ }) as HTMLInputElement;
const atestar = () => fireEvent.click(caixa());
const manual = () => within(card()).getByRole("textbox") as HTMLInputElement;
const preencher = (v: string) => fireEvent.change(manual(), { target: { value: v } });
const escolherManual = () =>
  fireEvent.click(card().querySelectorAll("button")[card().querySelectorAll("button").length - 1]);
const tem = (v: string) => expect(texto()).toContain(v);
const falta = (v: string) => expect(texto()).not.toContain(v);
function nova(col = "C", role = roles[col]) {
  f = fixture(col, role);
  st = f.st;
}
async function abrir() {
  const view = await mount();
  await screen.findByTestId("anuncio-portais");
  await settle();
  return view;
}
async function previa() {
  click(conferir);
  await settle();
  tem("É o mesmo imóvel?");
  expect(writes()).toHaveLength(0);
}
async function digitar(c: string) {
  if (st.prefix) fireEvent.click(within(card()).getByRole("checkbox", { name: /outro corretor/ }));
  preencher(c);
  escolherManual();
  await settle();
  tem("É o mesmo imóvel?");
  expect(writes()).toHaveLength(0);
}
async function gravar(botao: string, op: string, body: object) {
  click(botao);
  await settle();
  expect(writes()).toHaveLength(1);
  expect(rpc(op)).toEqual([body]);
  expect(rpc("context").length).toBeGreaterThanOrEqual(3);
  expect(texto()).not.toMatch(/Conferindo|Verificando/);
}
function privado() {
  expect(card().outerHTML).not.toMatch(/Privado|Pessoa Fictícia/);
  expect(cab().outerHTML).not.toContain("Privado");
}
function topo() {
  expect(cab().textContent).toContain("Casa · Rua das Nuvens, 42A");
  expect(cab().textContent).toContain("Central · Cidade Azul");
  expect(cab().textContent).toContain("Primeiro proprietário: Pessoa Fictícia");
  expect(screen.getByRole("heading", { name: /Captação exclusiva · Unidade Azul/ })).toBeTruthy();
  expect(cab().parentElement?.textContent).toContain("01/03/2026");
  expect(cab().querySelector("input,button,a")).toBeNull();
}
async function negado() {
  await mount();
  await waitFor(() =>
    expect(document.body.textContent).toMatch(/Acesso negado|Voltar para exclusividades/),
  );
  expect(screen.queryByTestId("resumo-imovel")).toBeNull();
  expect(screen.queryByTestId("anuncio-portais")).toBeNull();
  expect(document.body.textContent).not.toMatch(/Privado|Unidade Azul|Rua das Nuvens|Fictícia/);
  expect(
    st.calls.some((x) =>
      /exclusive_listing|site_suggestions|exclusive_documents|exclusive_history/.test(x.path),
    ),
  ).toBe(false);
  expect(writes()).toHaveLength(0);
}
function consultaArquivada() {
  expect(document.body.textContent).toContain("Arquivada");
  expect(document.body.textContent).not.toContain("Corrigir dados");
  fireEvent.click(screen.getByText("Ver dados do imóvel e proprietários"));
  const dados = screen.getByTestId("consulta-dados");
  expect(dados.querySelectorAll("input:enabled")).toHaveLength(0);
  expect((within(dados).getByLabelText("Endereço do imóvel") as HTMLInputElement).value).toBe(
    st.imovel.endereco,
  );
  expect(within(dados).getAllByDisplayValue(st.owner).length).toBeGreaterThan(0);
  expect(document.body.textContent).toMatch(/Contrato e documentos/);
  fireEvent.click(screen.getByRole("button", { name: /Histórico auditado/ }));
  expect(st.calls.some((x) => x.path === "exclusive_history_view")).toBe(true);
  expect(st.calls.some((x) => x.path === "exclusive_documents")).toBe(true);
  falta(conferir);
  expect(writes()).toHaveLength(0);
}
function pedido() {
  st.link = link("aguardando_gestor", outro);
  st.seen = seen(outro);
}
function preparar(n: number) {
  if ([2, 12].includes(n)) st.archived = true;
  if ([7, 8].includes(n)) pedido();
  if ([4, 9, 10, 11].includes(n))
    st.link = link("ativo", n === 10 ? outro : code, n === 11 ? "automatica" : "manual");
  if (n === 6) st.seen = null;
}
async function celula(n: number, col: string, proprio = false) {
  preparar(n);
  if (!"ASCGT".includes(col)) {
    await negado();
    if (col === "X") expect(st.calls).toHaveLength(0);
    else
      expect(st.calls.some((x) => x.path === "exclusive_capture_enabled" && x.authorized)).toBe(
        true,
      );
    return;
  }
  if (proprio) st.captor = col;
  await abrir();
  privado();
  expect(st.calls.every((x) => x.authorized)).toBe(true);
  expect(rpc("context")).toEqual([{ _capture: CAP }]);
  switch (n) {
    case 1:
      topo();
      expect(cab().parentElement?.textContent).toMatch(/Aprovada|Ativa/);
      break;
    case 2:
      consultaArquivada();
      break;
    case 3:
      for (const v of [
        prefix,
        code,
        livre,
        "Muito provável",
        "mesma rua",
        "Rua das Nuvens",
        "Cidade Azul",
        "ZAP",
        "16 visualizações",
        "28/02/2026",
        "390.000",
      ])
        tem(v);
      expect(card().querySelector("a")?.getAttribute("href")).toBe(url);
      await previa();
      expect(within(card()).getByRole("table")).toBeTruthy();
      privado();
      click("Cancelar");
      st.conflict = true;
      await previa();
      tem("já está ligado");
      privado();
      break;
    case 4:
      tem(code);
      tem("Ativo");
      tem("Manual");
      tem("01/03/2026");
      tem("0 visualizações");
      expect(within(card()).getByRole("link").getAttribute("href")).toContain(code);
      nova(col);
      pedido();
      await abrir();
      tem(outro);
      tem("Aguardando");
      falta("Abrir Feedback");
      privado();
      break;
    case 5:
      await previa();
      click("Cancelar");
      await previa();
      await gravar(confirmar, "link", { _capture: CAP, _code: code });
      tem("Ativo");
      return;
    case 6:
      await digitar(outro);
      atestar();
      await gravar(col === "C" ? enviar : confirmar, "link", { _capture: CAP, _code: outro });
      tem(col === "C" ? "Aguardando" : "Ativo");
      return;
    case 7:
    case 8: {
      const linkId = st.link!.id;
      if (col === "C") {
        falta(conferir);
        falta(aprovar);
        falta("Recusar");
        break;
      }
      if (n === 7) {
        await previa();
        atestar();
      } else vi.stubGlobal("prompt", () => " teste ");
      await gravar(n === 7 ? aprovar : "Recusar", "decide", {
        _link: linkId,
        _approve: n === 7,
        _reason: n === 7 ? null : "teste",
      });
      tem(n === 7 ? "Ativo" : "Pedido recusado");
      return;
    }
    case 9:
    case 10:
      if (n === 10 && col === "C") {
        falta(desligar);
        break;
      }
      vi.stubGlobal("prompt", () => " teste ");
      await gravar(desligar, "unlink", { _capture: CAP, _reason: "teste" });
      tem(conferir);
      if (n === 9) {
        nova(col);
        pedido();
        await abrir();
        await gravar(desligar, "unlink", { _capture: CAP, _reason: "teste" });
        tem(conferir);
      }
      return;
    case 11:
      vi.stubGlobal("confirm", () => true);
      await gravar("Desfazer", "auto_desfazer", { _capture: CAP });
      tem(conferir);
      return;
    case 12:
      falta(conferir);
      expect(card().querySelector("input")).toBeNull();
      nova(col);
      st.status = "rascunho";
      await mount();
      await screen.findByTestId("resumo-imovel");
      expect(screen.queryByTestId("anuncio-portais")).toBeNull();
      nova(col);
      st.discarded = true;
      await negado();
      break;
  }
  expect(writes()).toHaveLength(0);
}
for (let n = 1; n <= 12; n++)
  for (const col of "ASCOGTFLBX")
    it(`M${String(n).padStart(2, "0")}-${col}`, async () => {
      nova(col);
      await celula(n, col);
      if ("GT".includes(col)) {
        nova(col);
        await celula(n, col, true);
      }
      if (col === "C") {
        nova(col);
        st.access = false;
        st.captor = "O";
        await negado();
      }
      const outros: Record<string, string[]> = {
        B: ["gestor"],
        F: ["team_leader"],
        L: ["juridico", "financeiro", "fotografo", "lancamento", "locacao"],
      };
      for (const papel of outros[col] ?? []) {
        nova(col, papel);
        await celula(n, col);
      }
      if (col === "A") {
        nova("A");
        st.enabled = false;
        await negado();
        nova("A");
        st.active = false;
        await negado();
      }
    }, 15000);
it("T01 cadastro, gestão, manual e assinada: topo salvo, sem autosave ao conferir", async () => {
  for (const modo of [true, false]) {
    nova();
    st.manual = modo;
    await abrir();
    topo();
    expect(screen.getByLabelText("Visão de gestão")).toBeTruthy();
    expect(document.body.textContent?.includes("Cadastro manual")).toBe(modo);
    expect(screen.getByText(/← Captações/).getAttribute("href")).toContain("/exclusividades");
    fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
    await settle();
    topo();
    fireEvent.change(screen.getByLabelText("Endereço do imóvel"), {
      target: { value: "Endereço não salvo" },
    });
    await previa();
    topo();
    falta("não salvo");
    click("Cancelar");
    expect(writes()).toHaveLength(0);
    nova();
    st.status = modo ? "enviada" : "rascunho";
    st.manual = modo;
    await mount();
    await screen.findByTestId("resumo-imovel");
    expect(cab().textContent).toContain(st.owner);
    expect(cab().parentElement?.textContent).toContain(
      modo ? "Aguardando aprovação do gestor" : "Rascunho",
    );
    expect(screen.queryByTestId("anuncio-portais")).toBeNull();
  }
});
it("T02 omite campos vazios, objetos e segundo proprietário; mantém texto longo e número", async () => {
  const longo = "Alameda " + "Nuvens".repeat(30) + ", 19B";
  st.imovel = { tipo_imovel: " ", endereco: "  " + longo + " ", bairro: " ", municipio: " Azúl " };
  st.owner = " ";
  await abrir();
  expect(cab().textContent).toBe(longo + "Azúl");
  for (const v of [null, {}, "N/A", "não informado"]) {
    nova();
    Object.assign(st, {
      owner: v,
      imovel: { tipo_imovel: v, endereco: v, municipio: "", bairro: "" },
    });
    await abrir();
    expect(cab().textContent).toBe("Imóvel ainda não informado");
  }
  nova();
  st.unit = "Unidade antiga";
  st.imovel = { tipo_imovel: "", endereco: "", bairro: "", municipio: "" };
  await abrir();
  expect(cab().textContent).toContain("Primeiro proprietário: Pessoa Fictícia");
  expect(cab().textContent).not.toContain("Cidade Verde");
  expect(screen.getByRole("heading", { name: /Unidade antiga/ })).toBeTruthy();
});
it("T03 só primeiro no resumo; não propaga em URLs, árvore acessível, motivos, logs ou storage", async () => {
  const logs = [
    vi.spyOn(console, "log"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "error"),
    vi.spyOn(console, "info"),
  ];
  try {
    st.imovel.bairro = "Central telefone 0000-0000";
    st.items[0].bairro = "Obs. Privado";
    st.free[0].portals.push("PrivadoPortal");
    await abrir();
    expect(cab().textContent).toContain(st.owner);
    expect(cab().textContent).not.toContain("telefone");
    privado();
    tem("30 m do endereço da captação");
    await previa();
    privado();
    await gravar(confirmar, "link", { _capture: CAP, _code: code });
    privado();
    expect(
      JSON.stringify([
        logs.map((l) => l.mock.calls),
        localStorage,
        sessionStorage,
        document.title,
        Array.from(document.links, (a) => a.href),
        st.calls,
      ]),
    ).not.toMatch(/Pessoa Fictícia|Privado/);
  } finally {
    logs.forEach((l) => l.mockRestore());
  }
  for (const owner of [
    "Fictício 000.000.000-00",
    "Nome contato",
    "nome@exemplo.invalid",
    "www.invalid.test",
    "<b>Nome</b>",
  ]) {
    nova();
    st.owner = owner;
    await abrir();
    expect(cab().textContent).not.toContain("proprietário");
  }
});
it("T04 consulta arquivada, rascunho e negativas de cada papel", async () => {
  for (const c of "ASCGT") {
    nova(c);
    await celula(12, c);
    nova(c);
    await celula(2, c);
  }
  for (const c of "OFLBX") {
    nova(c);
    await negado();
  }
}, 15000);
it("T05 ordem, quantidade, confiança, link seguro só quando recebido", async () => {
  for (const [i, ruim] of [
    "",
    url + "?cpf=1",
    "https://www.remax.com.br.invalid/pt-br/imoveis/casa",
    url + "#dados",
    url + "/../contato",
    "https://pessoa@www.remax.com.br/pt-br/imoveis/casa",
    url.replace("https", "http"),
  ].entries()) {
    nova();
    const n = (i % 3) + 1;
    st.items = Array.from({ length: n }, (_, j) => ({
      ...item,
      code: prefix + "-" + (9 - j),
      url: j === 0 ? ruim : url,
      confianca: j ? "media" : "alta",
    }));
    await abrir();
    const lista = card().querySelectorAll("article");
    expect(lista).toHaveLength(n);
    lista.forEach((a, j) => {
      expect(a.textContent).toContain(st.items[j].code);
      expect(a.textContent).toContain(j ? "Possível" : "Muito provável");
      expect(!!a.querySelector("a")).toBe(j !== 0);
    });
    if (n > 1) {
      const a = lista[1].querySelector("a")!;
      expect(a.rel).toBe("noopener noreferrer");
      expect(a.target).toBe("_blank");
      a.addEventListener("click", (e) => e.preventDefault());
      fireEvent.click(a);
    }
    expect(card().querySelector("details")?.open).toBe(false);
    expect(rpc("check")).toHaveLength(0);
    expect(writes()).toHaveLength(0);
  }
});
function livreAbrir() {
  const d = card().querySelector("details")!;
  fireEvent.click(d.querySelector("summary")!);
  fireEvent.click(d.querySelector("button")!);
}
it("T07 livre XX0019 não vira sufixo nem herda site pela chave", async () => {
  st.items[0].code = prefix + "-19";
  st.seen = seen(prefix + "-19");
  await abrir();
  livreAbrir();
  await settle();
  tem(livre);
  tem("Código na coleta:");
  tem("Não informado");
  falta("Ver no site");
  atestar();
  await gravar(confirmar, "link", { _capture: CAP, _code: livre });
  expect(rpc("check")).toEqual(Array(2).fill({ _capture: CAP, _code: livre }));
});
it("T08 final literal sem descartar caracteres nem submeter com Enter", async () => {
  st.seen = null;
  await abrir();
  for (const v of ["a123", "1234567", outro, prefix + "xx", "xx", "-03-"]) {
    preencher(v);
    fireEvent.keyDown(manual(), { key: "Enter" });
    escolherManual();
    expect(manual().value).toBe(v);
    if (v === outro) tem("opção de outro ID");
  }
  expect(rpc("check")).toHaveLength(0);
  for (const [v, c] of [
    ["1", prefix + "-1"],
    ["xx001234", prefix + "xx001234"],
    ["  " + code + "  ", code],
    ["x0", prefix + "x0"],
    ["XX01", prefix + "XX01"],
  ]) {
    preencher(v);
    fireEvent.keyDown(manual(), { key: "Enter" });
    escolherManual();
    await settle();
    tem(c);
    expect(rpc("check").at(-1)).toEqual({ _capture: CAP, _code: c });
    click("Cancelar");
    expect(manual().value).toBe(v);
  }
  expect(writes()).toHaveLength(0);
  escolherManual();
  await settle();
  atestar();
  await gravar(confirmar, "link", { _capture: CAP, _code: prefix + "XX01" });
});
const check = {
  valid: true,
  own_prefix: true,
  code: prefix + "-7",
  seen: null,
  conflict: null,
  next_monday: "2026-03-02",
};
it("T09 literal único obrigatório e check canônico consistente", async () => {
  for (const c of [outro, prefix + "-7", code]) {
    nova();
    st.seen = null;
    if (c === code) st.items.push({ ...item, rua: "Outra" });
    await abrir();
    await digitar(c);
    falta("Muito provável");
    falta("Ver no site");
    expect(caixa().checked).toBe(false);
  }
  for (const campo of [
    { seen: seen(outro) },
    { code },
    { own_prefix: false },
    { valid: false },
    { seen: undefined },
    { conflict: undefined },
    { seen: { listing_code: code } },
  ]) {
    nova();
    st.intercept = async (path) =>
      path === "exclusive_listing_check" ? json({ ...check, ...campo }) : undefined;
    await abrir();
    await previa();
    tem("Não foi possível");
    falta(confirmar);
  }
});
it("T10 alta não dispensa ateste se houver falta ou divergência; ateste não sobrevive", async () => {
  for (const dado of [
    { rua: "" },
    { numero: "" },
    { rua: "Rua 7", numero: "" },
    { numero: "s/n" },
    { bairro: "", cidade: "" },
    { numero: "43" },
    { tipo: "apartamento" },
    { bairro: "Sul" },
    { cidade: "Outra" },
  ]) {
    nova();
    Object.assign(st.items[0], dado);
    if (dado.rua === "Rua 7") st.imovel.endereco = "Rua 7";
    await abrir();
    await previa();
    tem("Atenção: dados insuficientes");
    if (dado.numero === "43") tem("diferente");
    expect(caixa().checked).toBe(false);
    for (const b of [true, false, true]) {
      expect(btn(confirmar).hasAttribute("disabled")).toBe(b);
      atestar();
    }
    click("Cancelar");
    await previa();
    expect(caixa().checked).toBe(false);
    expect(writes()).toHaveLength(0);
  }
});
it("T11 zero, nulo, sem coleta, sem prefixo e sem sugestão exata", async () => {
  nova();
  st.link = { ...link(), linked_at: "2026-03-01T01:00:00Z" };
  await abrir();
  tem("Manual em 28/02/2026");
  nova();
  st.items = [];
  await abrir();
  tem("Nenhuma sugestão");
  await digitar(code);
  tem("0 visualizações");
  falta("contatos");
  atestar();
  await gravar(confirmar, "link", { _capture: CAP, _code: code });
  nova();
  st.seen = null;
  st.free = [];
  st.latest = null;
  await abrir();
  tem("Ainda sem coleta");
  await previa();
  tem("02/03/2026");
  tem("Ver no site");
  expect(btn(confirmar).hasAttribute("disabled")).toBe(false);
  nova();
  st.prefix = null;
  st.seen = null;
  await abrir();
  tem("Meu perfil");
  await digitar(outro);
  tem("02/03/2026");
  falta("visualizações e");
  falta("Ver no site");
  expect(st.calls.some((c) => c.path === "exclusive_site_suggestions")).toBe(false);
  atestar();
  await gravar(enviar, "link", { _capture: CAP, _code: outro });
});
it("T12 decide pelo prefixo verificado, não pela caixa", async () => {
  for (const [col, c, acao] of [
    ["C", outro, enviar],
    ["G", outro, confirmar],
    ["C", code, confirmar],
  ]) {
    nova(col);
    st.seen = seen(c);
    await abrir();
    await digitar(c);
    if (c !== code) atestar();
    await gravar(acao, "link", { _capture: CAP, _code: c });
    if (acao === enviar) {
      tem("Aguardando");
      falta("Abrir Feedback");
    } else tem("Abrir Feedback");
  }
});
it("T13 gestor aprova com ateste; cancelar, vazio e recusar são independentes", async () => {
  nova("G");
  pedido();
  await abrir();
  await previa();
  expect(btn(aprovar).hasAttribute("disabled")).toBe(true);
  atestar();
  click("Cancelar");
  await previa();
  expect(caixa().checked).toBe(false);
  atestar();
  await gravar(aprovar, "decide", { _link: link().id, _approve: true, _reason: null });
  tem("Ativo");
  nova("G");
  pedido();
  await abrir();
  for (const v of [" ", null]) {
    vi.stubGlobal("prompt", () => v);
    click("Recusar");
    expect(writes()).toHaveLength(0);
  }
  vi.stubGlobal("prompt", () => " motivo ");
  await gravar("Recusar", "decide", { _link: link().id, _approve: false, _reason: "motivo" });
  expect(rpc("check")).toHaveLength(0);
});
it("T14 conflito vence coleta em todas as vias e na última leitura", async () => {
  for (const origem of ["site", "manual", "curto", "livre", "pedido", "final"])
    for (const coletado of [true, false]) {
      nova(origem === "pedido" ? "G" : "C");
      if (origem === "pedido") pedido();
      st.conflict = origem !== "final";
      st.seen = coletado
        ? seen(origem === "pedido" ? outro : origem === "livre" ? livre : code)
        : null;
      await abrir();
      if (origem === "manual") await digitar(code);
      else if (origem === "curto") {
        preencher("007");
        escolherManual();
      } else if (origem === "livre") livreAbrir();
      else await previa();
      await settle();
      if (origem === "final") {
        st.conflict = true;
        click(confirmar);
        await settle();
      }
      tem("já está ligado");
      privado();
      falta(confirmar);
      falta(aprovar);
      expect(writes()).toHaveLength(0);
    }
}, 15000);
it("T15 automática, desfazer, desligar com motivo, nova conferência", async () => {
  st.link = link("ativo", code, "automatica");
  await abrir();
  vi.stubGlobal("confirm", () => false);
  click("Desfazer");
  expect(writes()).toHaveLength(0);
  vi.stubGlobal("confirm", () => true);
  await gravar("Desfazer", "auto_desfazer", { _capture: CAP });
  falta("Desfazer");
  nova();
  st.link = link();
  await abrir();
  for (const v of [null, "  "]) {
    vi.stubGlobal("prompt", () => v);
    click(desligar);
    expect(writes()).toHaveLength(0);
  }
  vi.stubGlobal("prompt", () => " troca ");
  await gravar(desligar, "unlink", { _capture: CAP, _reason: "troca" });
  click(conferir);
  await settle();
  tem("É o mesmo imóvel?");
  expect(writes()).toHaveLength(1);
  nova();
  st.link = link("ativo", outro);
  await abrir();
  falta(desligar);
});
function segurar(path: string) {
  let liberar!: (v?: Response) => void;
  const prom = new Promise<Response | undefined>((r) => {
    liberar = r;
  });
  let chamado = false;
  st.intercept = async (p) => {
    if (!chamado && p === path) {
      chamado = true;
      return prom;
    }
  };
  return async (v?: Response) => {
    expect(chamado).toBe(true);
    liberar(v);
    await settle();
  };
}
async function ir(router: ReturnType<typeof montar>["router"], id: string) {
  await act(async () => {
    await router.navigate({ to: "/exclusividades/$id", params: { id } } as never);
  });
  await settle();
}
it("T16 A→B→A: ignora unidades, imóvel, contexto e site retidos, inclusive erro no mesmo ID", async () => {
  for (const path of [
    "exclusive_captures",
    "exclusive_units",
    "exclusive_listing_context",
    "exclusive_site_suggestions",
  ]) {
    nova();
    const fim = segurar(path);
    const { router } = await mount();
    st.unit = "Unidade B";
    st.owner = "Pessoa Beta";
    st.imovel.endereco = "Rua B, 8";
    st.items = [{ ...item, code: prefix + "-8" }];
    await ir(router, B);
    expect(cab().textContent).toContain("Pessoa Beta");
    expect(document.body.textContent).not.toMatch(/Unidade Azul|Pessoa Fictícia/);
    tem(prefix + "-8");
    const outroFim = segurar("exclusive_units");
    st.owner = "Pessoa Nova";
    st.unit = "Unidade Nova";
    st.imovel.endereco = "Rua Nova, 9";
    st.items = [{ ...item, code: prefix + "-9" }];
    await ir(router, CAP);
    expect(screen.queryByTestId("resumo-imovel")).toBeNull();
    expect(screen.queryByTestId("anuncio-portais")).toBeNull();
    await outroFim();
    expect(cab().textContent).toContain("Pessoa Nova");
    tem(prefix + "-9");
    await fim(
      path === "exclusive_units"
        ? json([{ id: "u", nome: "Unidade Azul" }])
        : path === "exclusive_site_suggestions"
          ? json({ prefix, coleta: date, items: [item] })
          : json({}, 400),
    );
    tem(prefix + "-9");
    falta("Não foi possível");
    expect(document.body.textContent).not.toMatch(/Pessoa Beta|Unidade Azul|Pessoa Fictícia/);
    expect(writes()).toHaveLength(0);
  }
});
it("T17 X→Y→X, cancelar na espera, erro e sucesso invertidos, desmontar", async () => {
  const { unmount } = await abrir();
  const x = segurar("exclusive_listing_check");
  click(conferir);
  await settle();
  tem("Conferindo");
  click("Cancelar");
  preencher("123");
  preencher("456");
  const y = segurar("exclusive_listing_check");
  escolherManual();
  await settle();
  click("Cancelar");
  expect(manual().value).toBe("456");
  preencher("007");
  await previa();
  await y(json({}, 400));
  await x(json({ ...check, conflict: { label: "Privado" } }));
  tem(confirmar);
  falta("já está ligado");
  expect(rpc("check").map((x) => x._code)).toEqual([code, prefix + "-456", code]);
  click("Cancelar");
  const fim = segurar("exclusive_listing_check");
  click(conferir);
  await settle();
  unmount();
  await fim(json(check));
  expect(document.body.textContent).toBe("");
  expect(writes()).toHaveLength(0);
});
it("T18 contexto e site vazios, indisponíveis e parciais, check com retry local", async () => {
  for (const path of [
    "exclusive_listing_context",
    "exclusive_site_suggestions",
    "exclusive_listing_check",
  ])
    for (const modo of ["erro", "parcial", "null", "excecao"]) {
      nova();
      st.intercept = async (p) => {
        if (p !== path) return;
        if (modo === "excecao") throw Error("Privado");
        return modo === "erro" ? json({}, 400) : json(modo === "parcial" ? { prefix } : null);
      };
      await abrir();
      if (path === "exclusive_listing_check") {
        preencher("007");
        escolherManual();
        await settle();
      }
      if (path === "exclusive_site_suggestions") {
        tem("indisponíveis");
        preencher("007");
      } else tem("Não foi possível");
      privado();
      falta(confirmar);
      st.intercept = async () => undefined;
      click("Tentar de novo");
      await settle();
      if (path === "exclusive_listing_check") {
        tem(confirmar);
        click("Cancelar");
      } else tem("Sugestões da RE/MAX");
      if (path !== "exclusive_listing_context") expect(manual().value).toBe("007");
      expect(writes()).toHaveLength(0);
    }
}, 15000);
it("T19 revogação, revisão, prefixo, organização, vínculo e duplo toque", async () => {
  nova();
  await abrir();
  await previa();
  st.items[0].numero = "43";
  click(confirmar);
  await settle();
  expect(writes()).toHaveLength(0);
  falta(confirmar);
  for (const alterar of [
    () => (st.manager = false),
    () => (st.org = "B"),
    () => (st.prefix = null),
    () => (st.link = link("ativo", code, "automatica")),
    () => (st.access = false),
    () =>
      (st.intercept = async (p) =>
        p === "exclusive_captures"
          ? json({ id: CAP, organization_id: "A", status: "aprovada", updated_at: "nova" })
          : undefined),
  ]) {
    nova("G");
    await abrir();
    await previa();
    alterar();
    click(confirmar);
    await settle();
    expect(writes()).toHaveLength(0);
    falta(confirmar);
  }
  nova("G");
  pedido();
  await abrir();
  await previa();
  atestar();
  st.link!.id = B;
  click(aprovar);
  await settle();
  expect(writes()).toHaveLength(0);
  falta(aprovar);
  nova();
  await abrir();
  await previa();
  const b = btn(confirmar);
  act(() => {
    b.click();
    b.click();
    fireEvent.keyDown(b, { key: "Enter" });
    b.click();
  });
  await settle();
  expect(writes()).toHaveLength(1);
  tem("Ativo");
}, 15000);
it("T20 pós-envio incerto, recarga sem reenvio, retorno tardio em outra rota", async () => {
  for (const modo of ["erro", "resposta", "perda", "recarga"]) {
    nova();
    await abrir();
    await previa();
    let enviado = false;
    st.intercept = async (p) => {
      if (p === "exclusive_listing_link") {
        enviado = true;
        if (modo === "erro") return json({ message: "Privado" }, 400);
        if (modo === "resposta") return json({});
        if (modo === "perda") {
          st.link = link();
          throw Error("Privado");
        }
      }
      if (enviado && modo === "recarga" && p === "exclusive_listing_context") return json({}, 400);
    };
    click(confirmar);
    await settle();
    tem(modo === "recarga" ? "Alteração registrada" : "Não foi possível confirmar o resultado");
    falta(confirmar);
    falta("Privado");
    const fim = segurar("exclusive_listing_context");
    click("Atualizar ligação");
    await settle();
    tem(modo === "recarga" ? "Alteração registrada" : "Não foi possível confirmar o resultado");
    await fim();
    tem(["perda", "recarga"].includes(modo) ? "Ativo" : conferir);
    expect(writes()).toHaveLength(1);
  }
  nova();
  const { router } = await abrir();
  await previa();
  const fim = segurar("exclusive_listing_link");
  click(confirmar);
  await settle();
  st.owner = "Pessoa Beta";
  await ir(router, B);
  await fim(json("ativo"));
  expect(cab().textContent).toContain("Pessoa Beta");
  falta("Ativo");
  tem(conferir);
  expect(writes()).toHaveLength(1);
  expect(st.calls.every((c) => c.authorized && !/storage|functions|notify|save/.test(c.path))).toBe(
    true,
  );
});
it("TOTAL: 120 células + 20 jornadas + esta conferência", () => expect(executed).toBe(141));
