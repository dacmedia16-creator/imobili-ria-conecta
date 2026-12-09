// @vitest-environment jsdom
/**
 * F4 (t_c4f53925) — tela "Prévia da planilha": guarda da rota por papel, jornada (escolher arquivo → contagens e
 * pendências), erro com "Tentar de novo" e prova de que a tela só chama a prévia (nada de gravação).
 * A server function é simulada aqui (a rota real tem a própria suíte: contrato-planilha.route.test.ts).
 * TOTAL = 21 = 9 (guarda: super_admin vê; admin, staff, gestor, team_leader, corretor, coordenador, erro de
 *   papéis e sem login não) + 5 (jornada, troca de aba, erro + Tentar de novo, arquivo inválido, cabeçalho
 *   ausente) + 6 (corridas e limites: A atrasada em sucesso / em erro depois de B; resposta antiga do
 *   servidor depois da troca de aba; arquivo grande recusado antes de ler; ambiguidade por várias
 *   pessoas x por várias linhas na tela; cancelar a escolha limpa) + 1 (total).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { zipStore } from "@/lib/xlsx-simples";

const estado = vi.hoisted(() => ({
  roles: [] as string[],
  chamadas: [] as unknown[],
  falhas: 0,
  /** Quando preenchido, cada chamada espera a liberação manual (resposta atrasada). */
  segurar: false,
  pendentes: [] as (() => void)[],
  cadastro: [{ id: "x", nome: "Cadastro Ficticio", creci: "111111", data_contrato: null }] as {
    id: string;
    nome: string;
    creci: string | null;
    data_contrato: string | null;
  }[],
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ roles: estado.roles, session: { user: { id: "u" } }, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (f: unknown) => f }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (o: unknown) => o,
  Link: ({ to, children }: { to: string; children?: ReactNode }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/lib/contrato-planilha.functions", async () => {
  const { cruzarPlanilha } = await import("@/lib/contrato-planilha");
  return {
    previaPlanilhaContratos: async ({ data }: { data: { linhas: never[] } }) => {
      estado.chamadas.push(data);
      if (estado.segurar) await new Promise<void>((ok) => estado.pendentes.push(ok));
      if (estado.falhas > 0) {
        estado.falhas--;
        throw new Error("falha simulada");
      }
      // Cadastro fictício: só o CRECI 111111.
      return cruzarPlanilha(data.linhas, estado.cadastro);
    },
  };
});

const { Route } = await import("./contratos-corretores_.previa-planilha");
const { MOTIVO_TEXTO } = await import("@/lib/contrato-planilha");
const opts = (
  Route as unknown as {
    options: { beforeLoad: (a: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;

const enc = new TextEncoder();
function arquivo(
  abas: { nome: string; cab?: boolean; linhas: [string | number, string, string | number][] }[],
) {
  const ss: string[] = [];
  const s = (v: string) => (ss.includes(v) ? ss.indexOf(v) : ss.push(v) - 1);
  const cel = (ref: string, v: string | number) =>
    typeof v === "number"
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="s"><v>${s(v)}</v></c>`;
  const folhas = abas.map((a) => {
    const linhas = [
      a.cab === false
        ? ""
        : `<row r="12">${cel("A12", "DATA DE ENTRADA")}${cel("B12", "NOME")}${cel("C12", "CRECI")}</row>`,
      ...a.linhas.map(
        ([d, n, c], i) =>
          `<row r="${13 + i}">${cel(`A${13 + i}`, d)}${cel(`B${13 + i}`, n)}${cel(`C${13 + i}`, c)}</row>`,
      ),
    ].join("");
    return `<worksheet><sheetData>${linhas}</sheetData></worksheet>`;
  });
  const wb = `<workbook xmlns:r="r"><workbookPr/><sheets>${abas.map((a, i) => `<sheet name="${a.nome}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  const rels = `<Relationships>${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  const sst = `<sst>${ss.map((v) => `<si><t>${v}</t></si>`).join("")}</sst>`;
  const bytes = zipStore([
    { nome: "xl/workbook.xml", dados: enc.encode(wb) },
    { nome: "xl/_rels/workbook.xml.rels", dados: enc.encode(rels) },
    { nome: "xl/sharedStrings.xml", dados: enc.encode(sst) },
    ...folhas.map((f, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: enc.encode(f) })),
  ]);
  return new File([bytes as BlobPart], "planilha.xlsx");
}
const PADRAO = [
  { nome: "novembro26", linhas: [[45292, "Outra Aba", 222222]] as [number, string, number][] },
  {
    nome: "dezembro26",
    linhas: [
      [45292, "Pessoa Um", 111111],
      ["31/02/2024", "Pessoa Dois", "333333-F"],
      [45292, "Pessoa Tres", "333333"],
    ] as [string | number, string, string | number][],
  },
];
async function enviar(f: File) {
  const input = screen.getByLabelText("Planilha de corretores (.xlsx)") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [f] } });
}
const valor = (rotulo: string) => screen.getByText(rotulo).previousElementSibling?.textContent;

let executados = 0;
const TOTAL_ESPERADO = 21;
afterEach(() => {
  cleanup();
  estado.chamadas = [];
  estado.falhas = 0;
  estado.segurar = false;
  estado.pendentes = [];
  estado.cadastro = [{ id: "x", nome: "Cadastro Ficticio", creci: "111111", data_contrato: null }];
});

/** Arquivo cuja leitura só termina quando o teste mandar (sucesso ou erro). */
function arquivoAtrasado(base: File) {
  let soltar!: () => void;
  let falhar!: () => void;
  const f = new File([], "atrasado.xlsx");
  Object.defineProperty(f, "size", { value: base.size });
  Object.defineProperty(f, "arrayBuffer", {
    value: () =>
      new Promise<ArrayBuffer>((ok, erro) => {
        soltar = () => {
          const r = new FileReader();
          r.onload = () => ok(r.result as ArrayBuffer);
          r.readAsArrayBuffer(base);
        };
        falhar = () => erro(new Error("leitura falhou"));
      }),
  });
  return { f, soltar: () => soltar(), falhar: () => falhar() };
}
const UMA = (nome: string, creci: number, aba = "dezembro26") => [
  { nome: aba, linhas: [[45292, nome, creci]] as [number, string, number][] },
];

describe("rota /contratos-corretores/previa-planilha", () => {
  const ctx = (roles: string[] | null, erro = false) => ({
    context: {
      auth: { getAccess: async () => (roles ? { roles, userId: "u", error: erro } : null) },
    },
  });
  it("guarda: super_admin entra", async () => {
    executados++;
    await expect(opts.beforeLoad(ctx(["super_admin"]))).resolves.toBeTruthy();
  });
  for (const papel of ["admin", "staff", "gestor", "team_leader", "corretor", "coordenador"]) {
    it(`guarda: ${papel} não entra`, async () => {
      executados++;
      await expect(opts.beforeLoad(ctx([papel]))).rejects.toMatchObject({ to: "/dashboard" });
    });
  }
  it("guarda: erro ao ler os papéis não entra (nem super_admin)", async () => {
    executados++;
    await expect(opts.beforeLoad(ctx(["super_admin"], true))).rejects.toMatchObject({
      to: "/dashboard",
    });
  });
  it("guarda: sem login vai para o login", async () => {
    executados++;
    await expect(opts.beforeLoad(ctx(null))).rejects.toMatchObject({ to: "/auth" });
  });

  it("jornada: escolhe o arquivo, abre dezembro26, mostra contagens e pendências; só chama a prévia", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    expect(screen.getByText(/Nada é gravado/)).toBeTruthy();
    await enviar(arquivo(PADRAO));
    await screen.findByText("Corretores na planilha");
    expect((screen.getByLabelText("Aba") as HTMLSelectElement).value).toBe("1");
    expect(valor("Corretores na planilha")).toBe("3");
    expect(valor("Achados pelo CRECI")).toBe("1");
    expect(valor("Sem data válida")).toBe("1");
    expect(valor("CRECI repetido (linhas)")).toBe("2");
    expect(valor("Não achados no cadastro")).toBe("2");
    expect(valor("Prontos para gravar depois")).toBe("1");
    expect(screen.getByText(/Linha 14: Pessoa Dois/)).toBeTruthy();
    expect(
      screen.getByText(
        `${MOTIVO_TEXTO.sem_data_valida} · ${MOTIVO_TEXTO.creci_repetido} · ${MOTIVO_TEXTO.sem_par}`,
      ),
    ).toBeTruthy();
    expect(estado.chamadas).toHaveLength(1);
    expect(Object.keys((estado.chamadas[0] as { linhas: object[] }).linhas[0]).sort()).toEqual([
      "creci",
      "data",
      "linha",
      "nome",
    ]);
  });

  it("troca de aba refaz a prévia com as linhas daquela aba", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    await enviar(arquivo(PADRAO));
    await screen.findByText("Corretores na planilha");
    fireEvent.change(screen.getByLabelText("Aba"), { target: { value: "0" } });
    await waitFor(() => expect(estado.chamadas).toHaveLength(2));
    await waitFor(() => expect(valor("Corretores na planilha")).toBe("1"));
  });

  it("erro do servidor mostra 'Tentar de novo' (nunca contagem zero) e o botão refaz", async () => {
    executados++;
    estado.roles = ["super_admin"];
    estado.falhas = 1;
    render(createElement(opts.component));
    await enviar(arquivo(PADRAO));
    await screen.findByText("Tentar de novo");
    expect(screen.queryByText("Corretores na planilha")).toBeNull();
    fireEvent.click(screen.getByText("Tentar de novo"));
    await screen.findByText("Corretores na planilha");
    expect(estado.chamadas).toHaveLength(2);
  });

  it("arquivo que não é planilha: mensagem clara e nada enviado ao servidor", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    await enviar(
      new File([enc.encode("isto nao e um xlsx, so texto".repeat(3)) as BlobPart], "x.xlsx"),
    );
    await screen.findByText(/Não consegui ler este arquivo/);
    expect(estado.chamadas).toHaveLength(0);
  });

  it("aba sem o cabeçalho DATA DE ENTRADA/NOME/CRECI: avisa e não envia", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    await enviar(arquivo([{ nome: "dezembro26", cab: false, linhas: [[45292, "Pessoa", 1]] }]));
    await screen.findByText(/Não achei o cabeçalho/);
    expect(estado.chamadas).toHaveLength(0);
  });

  for (const fim of ["sucesso", "erro"] as const) {
    it(`corrida: A atrasada termina em ${fim} DEPOIS de B — tela fica com B e A não é enviada`, async () => {
      executados++;
      estado.roles = ["super_admin"];
      render(createElement(opts.component));
      const a = arquivoAtrasado(
        arquivo([...UMA("Pessoa A", 111111, "abaA"), ...UMA("Pessoa A2", 1, "abaA2")]),
      );
      await enviar(a.f);
      await enviar(arquivo(UMA("Pessoa B", 222222)));
      await screen.findByText("Corretores na planilha");
      await screen.findByText(/Linha 13: Pessoa B/);
      expect(estado.chamadas).toHaveLength(1);
      if (fim === "sucesso") a.soltar();
      else a.falhar();
      await new Promise((r) => setTimeout(r, 50));
      // Continua a prévia de B: mesma aba, mesmo resumo, sem aviso de erro, sem novo envio.
      expect(screen.getByText(/Linha 13: Pessoa B/)).toBeTruthy();
      expect(screen.queryByText(/Pessoa A/)).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText("abaA")).toBeNull();
      expect(valor("Não achados no cadastro")).toBe("1");
      expect(estado.chamadas).toHaveLength(1);
      expect((estado.chamadas[0] as { linhas: { nome: string }[] }).linhas[0].nome).toBe(
        "Pessoa B",
      );
    });
  }

  it("corrida no servidor: resposta antiga (aba anterior) chegando por último não substitui a nova", async () => {
    executados++;
    estado.roles = ["super_admin"];
    estado.segurar = true;
    render(createElement(opts.component));
    await enviar(arquivo(PADRAO));
    await waitFor(() => expect(estado.chamadas).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Aba"), { target: { value: "0" } });
    await waitFor(() => expect(estado.chamadas).toHaveLength(2));
    estado.pendentes[1](); // nova (novembro26, 1 linha) primeiro
    await waitFor(() => expect(valor("Corretores na planilha")).toBe("1"));
    estado.pendentes[0](); // antiga (dezembro26, 3 linhas) por último
    await new Promise((r) => setTimeout(r, 50));
    expect(valor("Corretores na planilha")).toBe("1");
    expect((screen.getByLabelText("Aba") as HTMLSelectElement).value).toBe("0");
  });

  it("arquivo acima do limite é recusado antes de ser lido (nada lido, nada enviado)", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    const f = new File([], "grande.xlsx");
    const ler = vi.fn(() => Promise.resolve(new ArrayBuffer(0)));
    Object.defineProperty(f, "size", { value: 10 * 1024 * 1024 + 1 });
    Object.defineProperty(f, "arrayBuffer", { value: ler });
    await enviar(f);
    await screen.findByText(/Não consegui ler este arquivo/);
    expect(ler).not.toHaveBeenCalled();
    expect(estado.chamadas).toHaveLength(0);
  });

  it("ambiguidade na tela: várias pessoas x várias linhas; quem foi apontado não aparece como fora da planilha", async () => {
    executados++;
    estado.roles = ["super_admin"];
    estado.cadastro = [
      { id: "p1", nome: "Cadastro Um", creci: "111111", data_contrato: null },
      { id: "h1", nome: "Homonimo", creci: null, data_contrato: null },
      { id: "h2", nome: "Homonimo", creci: null, data_contrato: null },
      { id: "z", nome: "Fora Mesmo", creci: "999999", data_contrato: null },
    ];
    render(createElement(opts.component));
    await enviar(
      arquivo([
        {
          nome: "dezembro26",
          linhas: [
            [45292, "Linha Um", 111111],
            [45292, "Linha Um Bis", 111111],
            [45292, "Homonimo", ""],
          ],
        },
      ]),
    );
    await screen.findByText("Corretores na planilha");
    expect(valor("Duas ou mais linhas para a mesma pessoa (conferir)")).toBe("2");
    expect(valor("Mais de uma pessoa do cadastro (conferir)")).toBe("1");
    expect(valor("Não achados no cadastro")).toBe("0");
    expect(valor("No cadastro e fora da planilha")).toBe("1");
    expect(valor("No cadastro, na planilha, sem linha única (conferir)")).toBe("3");
    expect(screen.getByText(/Linha 15: Homonimo/).nextElementSibling?.textContent).toBe(
      MOTIVO_TEXTO.varios_candidatos,
    );
    expect(screen.getByText(/Linha 13: Linha Um$/).nextElementSibling?.textContent).toContain(
      MOTIVO_TEXTO.mesma_pessoa,
    );
  });

  it("cancelar a escolha do arquivo limpa a prévia e invalida leitura em andamento", async () => {
    executados++;
    estado.roles = ["super_admin"];
    render(createElement(opts.component));
    await enviar(arquivo(PADRAO));
    await screen.findByText("Corretores na planilha");
    const a = arquivoAtrasado(arquivo(UMA("Pessoa A", 111111)));
    await enviar(a.f);
    const input = screen.getByLabelText("Planilha de corretores (.xlsx)") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [] } });
    a.soltar();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("Corretores na planilha")).toBeNull();
    expect(screen.queryByText("Montando a prévia…")).toBeNull();
    expect(estado.chamadas).toHaveLength(1);
  });

  it("rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
