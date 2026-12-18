// @vitest-environment jsdom
// t_2fd50925 — página REAL da rota /locacao-pre/$token (link do locatário e do fiador): 1, 2 e 3 arquivos, limite,
// cada seção só com os seus arquivos e o upload real chamado. Só as server functions e o Storage são simulados.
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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { Route } from "./locacao-pre.$token";

const Pagina = (Route as unknown as { component: () => JSX.Element }).component;
const base = { ok: true, status: "em_preenchimento", expira_em: "2027-01-10T12:00:00Z", dados: {} };
const link = (parte: "locatario" | "fiador", arquivos: string[]) =>
  parte === "locatario"
    ? {
        ...base,
        parte,
        garantia: "caucao",
        pede_renda: true,
        pede_comprovante_renda: true,
        anexo_matricula: false,
        arquivos,
      }
    : {
        ...base,
        parte,
        garantia: "fiador",
        pede_renda: true,
        pede_comprovante_renda: false,
        anexo_matricula: true,
        arquivos,
      };
const nomes = (n: number) => Array.from({ length: n }, (_, i) => `arq-${i + 1}.pdf`);
const CAMPOS = [
  { parte: "locatario" as const, testid: "link-renda", outro: "link-matricula" },
  { parte: "fiador" as const, testid: "link-matricula", outro: "link-renda" },
];

beforeEach(() => {
  vi.clearAllMocks();
  fn.preparar.mockResolvedValue({ ok: true, path: "p/x.pdf", token: "t", selo: "s" });
  fn.subir.mockResolvedValue({ error: null });
  fn.registrar.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

async function abrir(parte: "locatario" | "fiador", n: number) {
  fn.ler.mockResolvedValue(link(parte, nomes(n)));
  render(<Pagina />);
  await waitFor(() => expect(screen.queryByText("Carregando…")).toBeNull());
}

describe.each(CAMPOS)("rota locacao-pre real — link do $parte", ({ parte, testid, outro }) => {
  it("0 arquivos: botão grande; a outra seção não existe neste link", async () => {
    await abrir(parte, 0);
    const b = screen.getByTestId(`${testid}-botao`);
    expect(b.textContent).toBe("Anexar PDF ou imagem");
    expect(b.className).toContain("h-11");
    expect(b.className).toContain("w-full");
    expect(screen.queryByTestId(`${outro}-botao`)).toBeNull();
    expect(screen.queryByTestId(`${outro}-limite`)).toBeNull();
  });
  it.each([1, 2])("%i arquivo(s): lista deles + '+ Incluir outro arquivo'", async (n) => {
    await abrir(parte, n);
    for (const nome of nomes(n)) expect(screen.getByText(`✓ ${nome}`)).toBeTruthy();
    expect(screen.getByTestId(`${testid}-botao`).textContent).toBe("+ Incluir outro arquivo");
    expect(screen.queryByTestId(`${testid}-limite`)).toBeNull();
  });
  it("3 arquivos: botão some e aparece 'Limite de 3 arquivos atingido.'", async () => {
    await abrir(parte, 3);
    expect(screen.queryByTestId(`${testid}-botao`)).toBeNull();
    expect(screen.getByTestId(`${testid}-limite`).textContent).toBe(
      "Limite de 3 arquivos atingido.",
    );
    expect(screen.getAllByText(/^✓ arq-/)).toHaveLength(3);
  });
  it("upload real: preparar → subir → registrar → relê a lista (e o 3º trava o botão)", async () => {
    fn.ler.mockResolvedValueOnce(link(parte, nomes(2)));
    render(<Pagina />);
    await waitFor(() => expect(screen.getByTestId(`${testid}-botao`)).toBeTruthy());
    fn.ler.mockResolvedValue(link(parte, nomes(3)));
    const f = new File(["x"], "novo.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId(`${testid}-input`), { target: { files: [f] } });
    await waitFor(() => expect(fn.registrar).toHaveBeenCalledTimes(1));
    expect(fn.preparar).toHaveBeenCalledWith({ data: { token: fn.token, ext: "pdf" } });
    expect(fn.subir).toHaveBeenCalledWith("p/x.pdf", "t", f, expect.anything());
    expect(fn.registrar).toHaveBeenCalledWith({
      data: { token: fn.token, path: "p/x.pdf", nome: "novo.pdf", selo: "s" },
    });
    await waitFor(() => expect(screen.getByTestId(`${testid}-limite`)).toBeTruthy());
    expect(screen.queryByTestId(`${testid}-botao`)).toBeNull();
  });
});
