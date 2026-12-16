// @vitest-environment jsdom
// t_fee4419c (F3b): jornadas do lote na tela, com RPCs simuladas e dados fictícios. As RPCs reais
// têm a suíte SQL do F3a/F3 (sem migration nova aqui).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  estado: null as unknown,
  previas: [] as Array<(ids: string[]) => Promise<unknown>>,
  iniciar: null as null | ((rev: string) => Promise<unknown>),
  estadoErro: null as null | { code?: string },
  chamadas: [] as unknown[][],
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/leads-reativo-db", async () => {
  const lote = await import("@/lib/leads-reativo-lote");
  return {
    previaLote: vi.fn(async (ids: string[]) => {
      st.chamadas.push(["previa", ids]);
      const f = st.previas.shift();
      if (!f) throw new lote.ErroLote("sem simulação");
      return lote.normalizarPrevia(await f(ids));
    }),
    iniciarLote: vi.fn(async (rev: string) => {
      st.chamadas.push(["iniciar", rev]);
      return lote.normalizarEstado(await st.iniciar!(rev));
    }),
    estadoLote: vi.fn(async () => {
      st.chamadas.push(["estado"]);
      if (st.estadoErro) throw new lote.ErroLote("x", st.estadoErro.code ?? "");
      return lote.normalizarEstado(st.estado);
    }),
  };
});

const { LoteAcoes, LoteAtual, LotePainel } = await import("@/components/leads/ReativacaoLote");

const { useReativacaoLote } = await import("@/components/leads/useReativacaoLote");

function Tela() {
  const c = useReativacaoLote();
  return (
    <div>
      <LoteAcoes c={c} />
      <LoteAtual c={c} />
      <LotePainel c={c} />
    </div>
  );
}

const SEM_LOTE = {
  lote: null,
  total: 0,
  restantes: 0,
  bloqueados: 0,
  aceitos: 0,
  falhas: 0,
  inconclusivos: 0,
  comprometidos: 0,
  chips: [],
  estado: "selecao",
  proxima: null,
  motivos: {},
};
const COM_LOTE = {
  ...SEM_LOTE,
  lote: "L1",
  total: 2,
  restantes: 1,
  aceitos: 1,
  comprometidos: 2,
  estado: "horario",
  proxima: "2027-05-10T12:00:00Z",
};
const OPCOES = [
  { id: "A", nome: "Cliente A", data_arquivo: "2027-05-07T12:00:00Z" },
  { id: "B", nome: "Cliente B", data_arquivo: "2027-05-06T12:00:00Z" },
  { id: "C", nome: "Cliente C", data_arquivo: "2027-02-01T12:00:00Z" },
];
const sel = (ids: string[], extra: object = {}) => ({
  opcoes: OPCOES,
  exclusoes: {},
  selecionados: ids.map((id) => ({
    id,
    nome: `Cliente ${id}`,
    primeira: `Olá, Cliente ${id}! Você ainda procura um imóvel?`,
    lembrete: "Ainda posso ajudar?",
  })),
  saldo: 50 - ids.length,
  impedimento: ids.length ? null : "vazio",
  revisao: ids.length ? `rev-${ids.join("")}` : null,
  ...extra,
});
const defer = <T,>() => {
  let ok!: (v: T) => void;
  const p = new Promise<T>((r) => (ok = r));
  return { p, ok };
};
const abrir = async () => {
  fireEvent.click(await screen.findByTestId("lote-selecionar"));
  await screen.findByTestId("lote-opcoes");
};
const btn = (id: string) => screen.getByTestId(id) as HTMLButtonElement;
const caixa = (nome: string) => screen.getByRole("checkbox", { name: `Selecionar ${nome}` });

beforeEach(() => {
  st.estado = SEM_LOTE;
  st.previas = [];
  st.iniciar = null;
  st.estadoErro = null;
  st.chamadas = [];
});
afterEach(cleanup);

describe("jornada 1: marcar, desmarcar, conferir e iniciar uma vez", () => {
  it("nada vem marcado; prévia por destinatário; confirma e inicia 1 vez", async () => {
    st.previas = [
      async () => sel([]),
      async () => sel(["A"]),
      async () => sel(["A", "B"]),
      async () => sel(["A"]),
    ];
    st.iniciar = async () => COM_LOTE;
    render(<Tela />);
    await abrir();
    expect(
      screen.getAllByRole("checkbox").every((x) => x.getAttribute("aria-checked") === "false"),
    ).toBe(true);
    expect(btn("lote-iniciar").disabled).toBe(true);
    fireEvent.click(caixa("Cliente A"));
    await screen.findByText(/1 cliente selecionado/);
    fireEvent.click(caixa("Cliente B"));
    await screen.findByText(/2 clientes selecionados/);
    fireEvent.click(caixa("Cliente B"));
    await screen.findByText(/1 cliente selecionado/);
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
    const d = screen.getAllByTestId("lote-destinatario");
    expect(d).toHaveLength(1);
    expect(within(d[0]).getByTestId("lote-texto-primeira").textContent).toContain("Cliente A");
    expect(screen.getByText(/Nada foi enviado/)).toBeTruthy();
    expect(screen.getByTestId("lote-saldo").textContent).toContain("1 de 50");
    fireEvent.click(screen.getByTestId("lote-iniciar"));
    expect(screen.getByTestId("lote-confirmar").textContent).toContain(
      "Iniciar envios para 1 cliente, aos poucos",
    );
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    await waitFor(() =>
      expect(screen.getByTestId("lote-situacao").textContent).toMatch(/Aguardando horário/),
    );
    expect(st.chamadas.filter((c) => c[0] === "iniciar")).toEqual([["iniciar", "rev-A"]]);
    expect(btn("lote-selecionar").disabled).toBe(true);
  });
});

describe("jornada 2: vazio, cancelar, erro de leitura", () => {
  it("lista vazia explica; fechar descarta; erro de leitura tem nova tentativa", async () => {
    st.previas = [async () => ({ ...sel([]), opcoes: [] })];
    render(<Tela />);
    fireEvent.click(await screen.findByTestId("lote-selecionar"));
    await screen.findByTestId("lote-sem-opcoes");
    fireEvent.click(screen.getByTestId("lote-fechar"));
    await waitFor(() => expect(screen.queryByTestId("lote-painel")).toBeNull());
    st.previas = [
      async () => {
        throw new Error("rede");
      },
      async () => sel([]),
    ];
    fireEvent.click(screen.getByTestId("lote-selecionar"));
    await screen.findByText(/Não foi possível conferir os arquivados/);
    fireEvent.click(screen.getByText("Tentar de novo"));
    await screen.findByTestId("lote-opcoes");
    // reabrir não traz marcação anterior
    fireEvent.click(caixa("Cliente A"));
  });
  it("erro ao ler o estado não vira zero e permite tentar de novo", async () => {
    st.estadoErro = {};
    render(<Tela />);
    await screen.findByTestId("lote-atual");
    expect(screen.queryByTestId("lote-contagens")).toBeNull();
    st.estadoErro = null;
    st.estado = COM_LOTE;
    fireEvent.click(screen.getByText("Tentar de novo"));
    await screen.findByTestId("lote-contagens");
  });
});

describe("jornada 3: prévia antiga por último e troca de titular", () => {
  it("resposta antiga não sobrepõe a atual", async () => {
    const lenta = defer<unknown>();
    st.previas = [async () => sel([]), () => lenta.p, async () => sel(["A", "B"])];
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A")); // fica pendente
    fireEvent.click(caixa("Cliente B")); // resposta nova
    await screen.findByText(/2 clientes selecionados/);
    lenta.ok(sel(["A"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("lote-previa-titulo").textContent).toMatch(/2 clientes/);
  });
  it("42501 (outro titular) fecha o painel e esconde as ações", async () => {
    st.previas = [
      async () => sel([]),
      async () => {
        const { ErroLote } = await import("@/lib/leads-reativo-lote");
        throw new ErroLote("x", "42501");
      },
    ];
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await waitFor(() => expect(screen.queryByTestId("lote-painel")).toBeNull());
    expect(screen.queryByTestId("lote-selecionar")).toBeNull();
    expect(screen.getByTestId("lote-sem-acesso")).toBeTruthy();
  });
});

describe("jornada 4: toque duplo, resposta perdida e recarga", () => {
  it("resposta perdida: lê o servidor, não reenvia, mostra o mesmo lote", async () => {
    st.previas = [async () => sel([]), async () => sel(["A"])];
    st.iniciar = async () => {
      st.estado = COM_LOTE; // o servidor iniciou, mas a resposta se perdeu
      throw new Error("timeout");
    };
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
    fireEvent.click(screen.getByTestId("lote-iniciar"));
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    await screen.findByTestId("lote-contagens");
    expect(st.chamadas.filter((c) => c[0] === "iniciar")).toHaveLength(1);
  });
  it("recarga com lote iniciado mostra o servidor e não oferece novo início", async () => {
    st.estado = COM_LOTE;
    render(<Tela />);
    await screen.findByTestId("lote-contagens");
    expect(btn("lote-selecionar").disabled).toBe(true);
    expect(btn("lote-iniciar-header").disabled).toBe(true);
    expect(st.chamadas.some((c) => c[0] === "iniciar")).toBe(false);
  });
  it("resposta perdida sem lote: nada enviado, pede conferir", async () => {
    st.previas = [async () => sel([]), async () => sel(["A"])];
    st.iniciar = async () => {
      throw new Error("timeout");
    };
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
    fireEvent.click(screen.getByTestId("lote-iniciar"));
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    await screen.findByTestId("lote-erro-inicio");
  });
});

describe("jornada 5: espera × falha × encerrado e impedimentos", () => {
  it.each([
    ["horario", "Aguardando horário · segunda às 9h"],
    ["intervalo", "Aguardando intervalo"],
    ["cota", "Cota de hoje atingida"],
    ["pausa", "Chip pausado"],
    ["andamento", "Em andamento"],
    ["encerrado", "Encerrado"],
  ])("estado %s", async (estado, texto) => {
    st.estado = {
      ...COM_LOTE,
      estado,
      falhas: 1,
      inconclusivos: 1,
      bloqueados: 1,
      proxima: "2027-05-10T12:00:00Z",
    };
    render(<Tela />);
    await screen.findByTestId("lote-contagens");
    expect(screen.getByTestId("lote-situacao").textContent).toBe(texto);
    expect(screen.getByTestId("lote-contagens").textContent).toContain("Comprometidos2/50");
    expect(screen.getByTestId("lote-contagens").textContent).toContain("Falhas1");
  });
  it("chave desligada: motivo e nenhum botão ativo", async () => {
    st.estado = { impedimento: "desligado" };
    render(<Tela />);
    await screen.findByTestId("lote-impedimento");
    expect(btn("lote-selecionar").disabled).toBe(true);
    expect(btn("lote-iniciar-header").disabled).toBe(true);
  });
  it.each(["titular", "preparo", "fonte", "conciliacao", "limite", "lote_fechado", "revisao"])(
    "impedimento %s da prévia mostra motivo e saída e bloqueia o início",
    async (imp) => {
      st.previas = [async () => sel([]), async () => sel(["A"], { impedimento: imp })];
      render(<Tela />);
      await abrir();
      fireEvent.click(caixa("Cliente A"));
      await screen.findByTestId("lote-impedimento");
      expect(btn("lote-iniciar").disabled).toBe(true);
      expect(
        screen.getAllByText(/Conferir novamente|Desmarque|Ver o lote|Tirar/).length,
      ).toBeGreaterThan(0);
    },
  );
  it("recusa do iniciar (revisão antiga) não mostra lote e libera conferir de novo", async () => {
    st.previas = [async () => sel([]), async () => sel(["A"]), async () => sel(["A"])];
    st.iniciar = async () => ({ impedimento: "revisao" });
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
    fireEvent.click(screen.getByTestId("lote-iniciar"));
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    await screen.findByTestId("lote-impedimento");
    expect(btn("lote-iniciar").disabled).toBe(true);
    fireEvent.click(screen.getAllByText("Conferir novamente")[0]);
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
  });
});

describe("correções da 1ª devolução (F3b)", () => {
  it("exclusão após marcar A e B: Iniciar desabilitado, nome explicado, toque deixa só A e habilita", async () => {
    const chamadasAntes = () => st.chamadas.filter((c) => c[0] === "previa").length;
    st.previas = [
      async () => sel([]),
      async () => sel(["A"]),
      async () => ({
        ...sel(["A", "B"]),
        opcoes: OPCOES.filter((o) => o.id !== "B"),
        selecionados: sel(["A"]).selecionados,
        impedimento: "exclusao",
        revisao: null,
      }),
      async (ids) => sel(ids),
    ];
    st.iniciar = async () => COM_LOTE;
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await screen.findByText(/1 cliente selecionado/);
    fireEvent.click(caixa("Cliente B"));
    const saiu = await screen.findByTestId("lote-saiu");
    expect(saiu.textContent).toContain("Cliente B");
    expect(saiu.textContent).not.toContain("Cliente A");
    expect(btn("lote-iniciar").disabled).toBe(true);
    expect(chamadasAntes()).toBe(3);
    fireEvent.click(screen.getByTestId("lote-saida"));
    await waitFor(() => expect(btn("lote-iniciar").disabled).toBe(false));
    const ultima = st.chamadas.filter((c) => c[0] === "previa").at(-1)!;
    expect(ultima[1]).toEqual(["A"]);
    expect(screen.queryByTestId("lote-saiu")).toBeNull();
    expect(screen.getAllByTestId("lote-destinatario")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("lote-iniciar"));
    fireEvent.click(screen.getByTestId("lote-confirmar-ok"));
    await screen.findByTestId("lote-contagens");
    expect(st.chamadas.filter((c) => c[0] === "iniciar")).toHaveLength(1);
  });

  it("51 opções: a 51ª não é marcada, nenhuma chamada passa de 50 ids e o painel continua", async () => {
    const muitas = Array.from({ length: 51 }, (_, i) => ({
      id: `L${i + 1}`,
      nome: `Cliente L${i + 1}`,
      data_arquivo: "2027-05-07T12:00:00Z",
    }));
    const prev = (ids: string[]) => ({
      opcoes: muitas,
      exclusoes: {},
      selecionados: ids.map((id) => ({
        id,
        nome: `Cliente ${id}`,
        primeira: "Olá",
        lembrete: "Oi",
      })),
      saldo: 50,
      impedimento: ids.length ? null : "vazio",
      revisao: ids.length ? `rev-${ids.length}` : null,
    });
    st.previas = Array.from({ length: 60 }, () => async (ids: string[]) => prev(ids));
    render(<Tela />);
    await abrir();
    for (let i = 1; i <= 50; i++) {
      fireEvent.click(caixa(`Cliente L${i}`));
      await waitFor(() =>
        expect(st.chamadas.filter((c) => c[0] === "previa").at(-1)![1]).toHaveLength(i),
      );
    }
    await screen.findByTestId("lote-limite");
    expect(screen.getByTestId("lote-limite").textContent).toContain("Cabem só 50");
    const c51 = caixa("Cliente L51") as HTMLButtonElement;
    expect(c51.disabled || c51.getAttribute("data-disabled") !== null).toBe(true);
    fireEvent.click(c51);
    await new Promise((r) => setTimeout(r, 30));
    const tamanhos = st.chamadas
      .filter((c) => c[0] === "previa")
      .map((c) => (c[1] as string[]).length);
    expect(Math.max(...tamanhos)).toBe(50);
    expect(screen.getByTestId("lote-painel")).toBeTruthy();
    expect(screen.queryByTestId("lote-sem-acesso")).toBeNull();
  });

  it("saldo menor que 50 limita a marcação ao saldo e mostra o motivo", async () => {
    st.previas = [
      async () => ({ ...sel([]), saldo: 1 }),
      async (ids) => ({ ...sel(ids), saldo: 1 }),
      async (ids) => ({ ...sel(ids), saldo: 1 }),
    ];
    render(<Tela />);
    await abrir();
    fireEvent.click(caixa("Cliente A"));
    await screen.findByText(/1 cliente selecionado/);
    expect(screen.getByTestId("lote-limite").textContent).toContain("Cabem só 1 cliente");
    fireEvent.click(caixa("Cliente B"));
    await new Promise((r) => setTimeout(r, 30));
    expect(st.chamadas.filter((c) => c[0] === "previa")).toHaveLength(2);
  });

  it("chave desligada no formato real do banco (estado completo, lote nulo): motivo e botões bloqueados", async () => {
    st.estado = { ...SEM_LOTE, estado: "desligado" };
    render(<Tela />);
    await screen.findByTestId("lote-atual");
    expect(btn("lote-selecionar").disabled).toBe(true);
    expect(btn("lote-iniciar-header").disabled).toBe(true);
    expect(screen.getByTestId("lote-motivo-header").textContent).toContain("desligados");
    expect(screen.getByTestId("lote-impedimento").textContent).toContain("desligados");
    expect(screen.queryByTestId("lote-contagens")).toBeNull();
  });
});
