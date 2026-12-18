// @vitest-environment jsdom
// t_97233feb — link do cliente (rota real /locacao-pre/$token): trava visual do limite de 3 somando o que o corretor já
// anexou (ja_anexados) e aviso dos arquivos que não couberam (resposta do envio e ao reabrir o link enviado).
// Só as server functions e o Storage são simulados.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fn = vi.hoisted(() => ({
  ler: vi.fn(),
  preparar: vi.fn(),
  registrar: vi.fn(),
  descartar: vi.fn(),
  salvar: vi.fn(),
  enviar: vi.fn(),
  subir: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  token: "a".repeat(64),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (o: { component: unknown }) => ({
    ...o,
    useParams: () => ({ token: fn.token }),
  }),
}));
vi.mock("@/lib/locacao-pre-links.functions", () => ({
  lerLinkPreLocacao: fn.ler,
  prepararArquivoLinkPreLocacao: fn.preparar,
  registrarArquivoLinkPreLocacao: fn.registrar,
  descartarArquivoLinkPreLocacao: fn.descartar,
  salvarLinkPreLocacao: fn.salvar,
  enviarLinkPreLocacao: fn.enviar,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => ({ uploadToSignedUrl: fn.subir }) } },
}));
vi.mock("sonner", () => ({
  toast: { success: fn.success, error: fn.error, warning: fn.warning },
}));

import { Route } from "./locacao-pre.$token";

const Pagina = (Route as unknown as { component: () => JSX.Element }).component;
const nomes = (n: number) => Array.from({ length: n }, (_, i) => `arq-${i + 1}.pdf`);
const link = (
  parte: "locatario" | "fiador",
  arquivos: string[],
  extra: Record<string, unknown>,
) => ({
  ok: true,
  status: "em_preenchimento",
  expira_em: "2027-01-10T12:00:00Z",
  parte,
  dados: parte === "locatario" ? { renda_tipo: "holerites" } : {},
  garantia: parte === "locatario" ? "caucao" : "fiador",
  pede_renda: true,
  pede_comprovante_renda: parte === "locatario",
  anexo_matricula: parte === "fiador",
  arquivos,
  ...extra,
});
const CAMPOS = [
  { parte: "locatario" as const, testid: "link-renda" },
  { parte: "fiador" as const, testid: "link-matricula" },
];

beforeEach(() => {
  vi.clearAllMocks();
  fn.preparar.mockResolvedValue({ ok: true, path: "p/x.pdf", token: "t", selo: "s" });
  fn.subir.mockResolvedValue({ error: null });
  fn.registrar.mockResolvedValue({ ok: true });
  fn.salvar.mockResolvedValue({ ok: true });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(cleanup);

async function abrir(r: unknown) {
  fn.ler.mockResolvedValue(r);
  render(<Pagina />);
  await waitFor(() => expect(screen.queryByText("Carregando…")).toBeNull());
}

describe.each(CAMPOS)(
  "trava com o que o corretor já anexou — link do $parte",
  ({ parte, testid }) => {
    it("ja_anexados 0: sem texto do corretor, botão normal", async () => {
      await abrir(link(parte, [], { ja_anexados: 0 }));
      expect(screen.queryByTestId(`${testid}-ja-anexados`)).toBeNull();
      expect(screen.getByTestId(`${testid}-botao`).textContent).toBe("Anexar PDF ou imagem");
    });
    it("ja_anexados ausente (servidor antigo) se comporta como 0", async () => {
      await abrir(link(parte, [], {}));
      expect(screen.queryByTestId(`${testid}-ja-anexados`)).toBeNull();
      expect(screen.getByTestId(`${testid}-botao`)).toBeTruthy();
    });
    it("ja_anexados 1: 'O corretor já anexou 1 arquivo. Você ainda pode enviar 2.'", async () => {
      await abrir(link(parte, [], { ja_anexados: 1 }));
      expect(screen.getByTestId(`${testid}-ja-anexados`).textContent).toBe(
        "O corretor já anexou 1 arquivo. Você ainda pode enviar 2.",
      );
      expect(screen.getByTestId(`${testid}-botao`).className).toContain("h-11");
    });
    it("ja_anexados 2: 'O corretor já anexou 2 arquivos. Você ainda pode enviar 1.'", async () => {
      await abrir(link(parte, [], { ja_anexados: 2 }));
      expect(screen.getByTestId(`${testid}-ja-anexados`).textContent).toBe(
        "O corretor já anexou 2 arquivos. Você ainda pode enviar 1.",
      );
    });
    it("ja_anexados 2 + 1 arquivo do link: o botão some (nunca passa de 3)", async () => {
      await abrir(link(parte, nomes(1), { ja_anexados: 2 }));
      expect(screen.queryByTestId(`${testid}-botao`)).toBeNull();
      expect(screen.getByTestId(`${testid}-limite`).textContent).toBe(
        "Limite de 3 arquivos atingido.",
      );
    });
    it("ja_anexados 1 + 1 arquivo do link: ainda pode enviar 1", async () => {
      await abrir(link(parte, nomes(1), { ja_anexados: 1 }));
      expect(screen.getByTestId(`${testid}-ja-anexados`).textContent).toBe(
        "O corretor já anexou 1 arquivo. Você ainda pode enviar 1.",
      );
      expect(screen.getByTestId(`${testid}-botao`).textContent).toBe("+ Incluir outro arquivo");
    });
    it("ja_anexados 3: botão e entrada de arquivo somem e aparece o aviso", async () => {
      await abrir(link(parte, [], { ja_anexados: 3 }));
      expect(screen.queryByTestId(`${testid}-botao`)).toBeNull();
      expect(screen.queryByTestId(`${testid}-input`)).toBeNull();
      expect(screen.getByTestId(`${testid}-corretor-completo`).textContent).toBe(
        "O corretor já anexou os 3 arquivos permitidos. Não é preciso enviar mais.",
      );
    });
    it("o 3º upload do link (com ja_anexados 2) trava na hora", async () => {
      fn.ler.mockResolvedValueOnce(link(parte, [], { ja_anexados: 2 }));
      render(<Pagina />);
      await waitFor(() => expect(screen.getByTestId(`${testid}-botao`)).toBeTruthy());
      fn.ler.mockResolvedValue(link(parte, nomes(1), { ja_anexados: 2 }));
      const f = new File(["x"], "novo.pdf", { type: "application/pdf" });
      fireEvent.change(screen.getByTestId(`${testid}-input`), { target: { files: [f] } });
      await waitFor(() => expect(screen.getByTestId(`${testid}-limite`)).toBeTruthy());
      expect(screen.queryByTestId(`${testid}-botao`)).toBeNull();
    });
  },
);

describe("renda: com o corretor completo o cliente não fica bloqueado", () => {
  it("pede_comprovante_renda false (renda já completa na ficha): sem seção de anexo, envia sem arquivo", async () => {
    await abrir(link("locatario", [], { pede_comprovante_renda: false, ja_anexados: 3 }));
    expect(screen.queryByTestId("link-renda-botao")).toBeNull();
    expect(screen.queryByTestId("pre-link-faltas")?.textContent ?? "").not.toMatch(/comprovante/i);
  });
});

describe.each(CAMPOS)("aviso dos que não couberam — link do $parte", ({ parte }) => {
  const enviar = async (resp: Record<string, unknown>) => {
    await abrir(link(parte, nomes(3), { ja_anexados: 0 }));
    fn.enviar.mockResolvedValue({ ok: true, ...resp });
    fn.ler.mockResolvedValue(
      link(parte, nomes(3), { status: "enviado", ja_anexados: 3, nao_aceitos: resp.nao_aceitos }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao corretor" }));
    await waitFor(() => expect(fn.enviar).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText("Enviado ao corretor")).toBeTruthy());
  };
  const dadosOk = () => {
    // renda/matrícula e demais campos obrigatórios do formulário
    for (const [id, v] of Object.entries({
      cpf: "52998224725",
      nome: "Pessoa Ficticia",
      nascimento: "1991-05-20",
      telefone: "15988880000",
      email: "a@exemplo.invalid",
      renda: "6500,00",
      matricula: "12345",
    })) {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) fireEvent.change(el, { target: { value: v } });
    }
  };

  it("1 descartado: singular, role=alert, com o nome, e toast de aviso", async () => {
    await abrir(link(parte, nomes(3), { ja_anexados: 0 }));
    dadosOk();
    fn.enviar.mockResolvedValue({ ok: true, aceitos: 2, nao_aceitos: ["arq-3.pdf"] });
    fn.ler.mockResolvedValue(
      link(parte, nomes(3), { status: "enviado", nao_aceitos: ["arq-3.pdf"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao corretor" }));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(
      "Atenção: 1 arquivo não foi aceito porque o limite é de 3 arquivos: arq-3.pdf. O resto foi enviado. Fale com o corretor para ele incluir o que faltou.",
    );
    expect(alerta.className).toContain("bg-amber-50");
    expect(fn.warning).toHaveBeenCalledTimes(1);
    expect(fn.success).toHaveBeenCalledWith("Enviado ao corretor");
  });
  it("2 descartados: plural e nomes separados por vírgula", async () => {
    await abrir(link(parte, nomes(3), { ja_anexados: 0 }));
    dadosOk();
    fn.enviar.mockResolvedValue({ ok: true, aceitos: 1, nao_aceitos: ["a.pdf", "b.pdf"] });
    fn.ler.mockResolvedValue(
      link(parte, nomes(3), { status: "enviado", nao_aceitos: ["a.pdf", "b.pdf"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao corretor" }));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain(
      "Atenção: 2 arquivos não foram aceitos porque o limite é de 3 arquivos: a.pdf, b.pdf.",
    );
  });
  it("nada descartado: sem aviso e sem toast de aviso", async () => {
    await abrir(link(parte, nomes(2), { ja_anexados: 0 }));
    dadosOk();
    fn.enviar.mockResolvedValue({ ok: true, aceitos: 2, nao_aceitos: [] });
    fn.ler.mockResolvedValue(link(parte, nomes(2), { status: "enviado", nao_aceitos: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao corretor" }));
    await screen.findByText("Enviado ao corretor");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fn.warning).not.toHaveBeenCalled();
  });
  it("servidor sem os campos novos: sem aviso e sem erro", async () => {
    await abrir(link(parte, nomes(2), { ja_anexados: 0 }));
    dadosOk();
    fn.enviar.mockResolvedValue({ ok: true });
    fn.ler.mockResolvedValue(link(parte, nomes(2), { status: "enviado" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao corretor" }));
    await screen.findByText("Enviado ao corretor");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("reabrir o link já enviado: o aviso vem do ler (nao_aceitos)", async () => {
    await abrir(link(parte, nomes(3), { status: "enviado", nao_aceitos: ["sobrou.pdf"] }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Atenção: 1 arquivo não foi aceito porque o limite é de 3 arquivos: sobrou.pdf.",
    );
  });
  it("reabrir o link enviado sem descartados: sem aviso", async () => {
    await abrir(link(parte, nomes(2), { status: "enviado", nao_aceitos: [] }));
    expect(screen.getByText("Enviado ao corretor")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("nomes com HTML aparecem como texto (escapados), nunca como marcação", async () => {
    const ruim = '<img src=x onerror="alert(1)">.pdf';
    await abrir(link(parte, nomes(3), { status: "enviado", nao_aceitos: [ruim] }));
    const alerta = screen.getByRole("alert");
    expect(alerta.textContent).toContain(ruim);
    expect(alerta.querySelector("img")).toBeNull();
  });
});
