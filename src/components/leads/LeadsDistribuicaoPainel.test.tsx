// @vitest-environment jsdom
// t_737ad55e (T15): painel "Distribuição" na tela. Banco simulado (as RPCs reais têm a suíte SQL
// supabase/tests/run-leads-distribuicao.sh). Cada botão visível tem de chamar a RPC de verdade.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  fila: null as unknown,
  falharLer: false,
  falharSalvar: false,
  chamadas: [] as unknown[][],
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/leads-distribuicao-db", async () => {
  const { normalizarFila } = await import("@/lib/leads-distribuicao");
  return {
    lerFila: vi.fn(async () => {
      st.chamadas.push(["ler"]);
      if (st.falharLer) throw new Error("Só o administrador altera esta configuração.");
      return normalizarFila(st.fila);
    }),
    salvarDistribuicao: vi.fn(async (modo: string, c: unknown) => {
      st.chamadas.push(["salvar", modo, c]);
      if (st.falharSalvar) throw new Error("Prazo de aceite entre 1 minuto e 24 horas.");
    }),
    ordenarFila: vi.fn(async (team: string | null, ids: string[]) => {
      st.chamadas.push(["ordenar", team, ids]);
    }),
    pausarCorretor: vi.fn(async (u: string, p: boolean) => {
      st.chamadas.push(["pausar", u, p]);
    }),
  };
});

const { LeadsDistribuicaoPainel } = await import("@/components/leads/LeadsDistribuicaoPainel");
const { payloadDistribuicao } = await import("@/lib/leads-distribuicao");

const membro = (id: string, nome: string, posicao: number, extra: object = {}) => ({
  user_id: id,
  nome,
  posicao,
  pausado: false,
  ...extra,
});
const filaBase = (distribuicao = "rodizio") => ({
  config: {
    distribuicao,
    prazo_aceite_min: 60,
    prazo_aceite_equipe_min: 30,
    dist_sem_imovel: "rodizio",
    dist_fim_equipe: "rodizio",
    dist_rodizio_sem_aceite: "proximo",
    dist_captador_sem_aceite: "gestor",
    dist_fora_horario: false,
  },
  geral: [
    membro("u1", "Ana Ficticia", 1, { proximo: true }),
    membro("u2", "Bruno Ficticio", 2),
    membro("u3", "Diego Ficticio", 3, { pausado: true }),
  ],
  equipes: [
    {
      team_id: "t1",
      nome: "Equipe Alfa",
      membros: [membro("u1", "Ana Ficticia", 1), membro("u2", "Bruno Ficticio", 2)],
    },
    { team_id: "t2", nome: "Equipe Vazia", membros: [membro("u9", "Gabi Ficticia", 1)] },
  ],
});

const abrir = async () => {
  render(React.createElement(LeadsDistribuicaoPainel, { open: true }));
  return screen.findByTestId("painel-distribuicao");
};
const ultima = (tipo: string) => [...st.chamadas].reverse().find((c) => c[0] === tipo);

beforeEach(() => {
  st.fila = filaBase();
  st.falharLer = false;
  st.falharSalvar = false;
  st.chamadas = [];
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(() => cleanup());

describe("LeadsDistribuicaoPainel (T15)", () => {
  it("mostra os 4 modos e só os campos do modo escolhido (igual à maquete)", async () => {
    await abrir();
    for (const m of ["captador", "captador_equipe", "rodizio", "manual"])
      expect(screen.getByTestId(`modo-${m}`)).toBeTruthy();
    expect(screen.getByTestId("modo-rodizio").getAttribute("aria-checked")).toBe("true");
    // Rodízio: prazo + "se não aceitar" + fora do horário + fila geral; sem prazo da equipe nem sem imóvel.
    expect(screen.getByLabelText("Prazo para aceitar")).toBeTruthy();
    expect(screen.getByLabelText("Se não aceitar")).toBeTruthy();
    expect(screen.queryByLabelText("Prazo para cada colega da equipe aceitar")).toBeNull();
    expect(screen.queryByLabelText("Lead sem imóvel identificado vai para")).toBeNull();
    expect(screen.getByTestId("fila-geral")).toBeTruthy();

    fireEvent.click(screen.getByTestId("modo-captador_equipe"));
    expect(screen.getByLabelText("Prazo para o captador aceitar")).toBeTruthy();
    expect(screen.getByLabelText("Prazo para cada colega da equipe aceitar")).toBeTruthy();
    expect(screen.getByLabelText("Se ninguém da equipe aceitar")).toBeTruthy();
    expect(screen.getByLabelText("Lead sem imóvel identificado vai para")).toBeTruthy();
    expect(screen.queryByLabelText("Se não aceitar")).toBeNull();
    expect(screen.getByTestId("fila-t1")).toBeTruthy();
    expect(screen.queryByTestId("fila-geral")).toBeNull();
    // Equipe só com 1 corretor: aviso "sem colegas".
    expect(screen.getByTestId("aviso-equipe").textContent).toMatch(/rodízio geral/);

    fireEvent.click(screen.getByTestId("modo-captador"));
    expect(screen.getByLabelText("Se o captador não aceitar")).toBeTruthy();
    expect(screen.queryByLabelText("Prazo para cada colega da equipe aceitar")).toBeNull();

    fireEvent.click(screen.getByTestId("modo-manual"));
    expect(screen.queryByLabelText("Prazo para aceitar")).toBeNull();
    expect(screen.queryByLabelText("Distribuir fora do horário (20h às 8h)")).toBeNull();
    expect(screen.queryByTestId("fila-geral")).toBeNull();
  });

  it("selos pausado/próximo/recebendo vêm do banco", async () => {
    await abrir();
    const itens = within(screen.getByTestId("fila-geral")).getAllByTestId("fila-membro");
    expect(itens.map((i) => i.textContent)).toEqual([
      expect.stringMatching(/Ana Ficticia.*próximo/),
      expect.stringMatching(/Bruno Ficticio.*recebendo/),
      expect.stringMatching(/Diego Ficticio.*pausado/),
    ]);
  });

  it("Salvar distribuição chama lead_distribuicao_salvar com o payload do modo e das regras", async () => {
    await abrir();
    fireEvent.click(screen.getByTestId("modo-captador_equipe"));
    fireEvent.change(screen.getByLabelText("Prazo para cada colega da equipe aceitar"), {
      target: { value: "15" },
    });
    fireEvent.change(screen.getByLabelText("Se ninguém da equipe aceitar"), {
      target: { value: "gestor" },
    });
    fireEvent.click(screen.getByRole("switch", { name: "Distribuir fora do horário (20h às 8h)" }));
    fireEvent.click(screen.getByTestId("salvar-distribuicao"));
    await waitFor(() => expect(ultima("salvar")).toBeTruthy());
    const [, modo, c] = ultima("salvar")!;
    expect(modo).toBe("captador_equipe");
    expect(payloadDistribuicao("captador_equipe", c as never)).toEqual({
      _modo: "captador_equipe",
      _prazo_captador_min: 60,
      _prazo_equipe_min: 15,
      _sem_imovel: "rodizio",
      _fim_equipe: "gestor",
      _rodizio_sem_aceite: "proximo",
      _captador_sem_aceite: "gestor",
      _fora_horario: true,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Distribuição salva."));
  });

  it("erro do banco ao salvar: toast de erro e o painel continua na tela", async () => {
    st.falharSalvar = true;
    await abrir();
    fireEvent.click(screen.getByTestId("salvar-distribuicao"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Prazo de aceite entre 1 minuto e 24 horas."),
    );
    expect(screen.getByTestId("painel-distribuicao")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("Pausar / Voltar chamam lead_fila_pausar com o corretor e o novo estado", async () => {
    await abrir();
    const itens = within(screen.getByTestId("fila-geral")).getAllByTestId("fila-membro");
    fireEvent.click(within(itens[1]).getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(ultima("pausar")).toEqual(["pausar", "u2", true]));
    fireEvent.click(within(itens[2]).getByRole("button", { name: "Voltar" }));
    await waitFor(() => expect(ultima("pausar")).toEqual(["pausar", "u3", false]));
  });

  it("↑/↓ (teclado) e arrastar chamam lead_fila_ordenar com a nova ordem completa", async () => {
    await abrir();
    fireEvent.click(screen.getByRole("button", { name: "Descer Ana Ficticia" }));
    await waitFor(() => expect(ultima("ordenar")).toEqual(["ordenar", null, ["u2", "u1", "u3"]]));
    const itens = within(screen.getByTestId("fila-geral")).getAllByTestId("fila-membro");
    fireEvent.dragStart(itens[2]);
    fireEvent.dragOver(itens[0]);
    fireEvent.drop(itens[0]);
    await waitFor(() => expect(ultima("ordenar")).toEqual(["ordenar", null, ["u3", "u1", "u2"]]));
    // Na equipe, a ordem vai com o id da equipe.
    fireEvent.click(screen.getByTestId("modo-captador_equipe"));
    fireEvent.click(
      within(screen.getByTestId("fila-t1")).getByRole("button", { name: "Subir Bruno Ficticio" }),
    );
    await waitFor(() => expect(ultima("ordenar")).toEqual(["ordenar", "t1", ["u2", "u1"]]));
    // O primeiro não sobe (botão desabilitado: nenhuma chamada a mais).
    expect(
      (screen.getAllByRole("button", { name: "Subir Ana Ficticia" })[0] as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("imobiliária no valor antigo: aviso e Salvar bloqueado até escolher um dos 4", async () => {
    st.fila = filaBase("captador_depois_rodizio");
    await abrir();
    expect(screen.getByTestId("aviso-modo-antigo").textContent).toMatch(/antigo/);
    expect((screen.getByTestId("salvar-distribuicao") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("modo-rodizio"));
    expect((screen.getByTestId("salvar-distribuicao") as HTMLButtonElement).disabled).toBe(false);
  });

  it("todos pausados: aviso de que o lead vai ao Banco", async () => {
    const f = filaBase();
    f.geral = f.geral.map((m) => ({ ...m, pausado: true, proximo: false }));
    st.fila = f;
    await abrir();
    expect(screen.getByTestId("aviso-fila").textContent).toMatch(/Banco/);
  });

  it("sem permissão (RPC 42501) ou banco sem a migration: a seção não aparece", async () => {
    st.falharLer = true;
    const disp = vi.fn();
    render(React.createElement(LeadsDistribuicaoPainel, { open: true, onDisponivel: disp }));
    await waitFor(() => expect(disp).toHaveBeenCalledWith(false));
    expect(screen.queryByTestId("painel-distribuicao")).toBeNull();
  });
});
