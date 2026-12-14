// @vitest-environment jsdom
// Kit v3: monta as páginas das rotas com Supabase real e rede sintética. A matriz de RLS roda no PostgreSQL.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hojeSP } from "@/lib/crm";
import { CrmPagina } from "./CrmPagina";
import { LeadsPagina } from "@/components/leads/LeadsPagina";
import { listarLeads } from "@/lib/leads-db";

const st = vi.hoisted(() => ({
  user: { id: "00000000-0000-4000-8000-000000000002" },
  roles: ["corretor"],
  sucesso: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ ...st, hasAny: (rs: string[]) => rs.some((r) => st.roles.includes(r)) }),
}));
vi.mock("sonner", () => ({ toast: { success: st.sucesso, error: vi.fn() } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://f2.invalid", "teste", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (...args) => fetch(...args) },
    }),
  };
});
const lead = {
  id: "00000000-0000-4000-8000-000000000001",
  nome: "Lead Fictício",
  funil: "venda",
  origem: "manual",
  etapa: "novo",
  responsavel_id: "00000000-0000-4000-8000-000000000002",
  created_at: "2026-12-01",
  updated_at: "2026-12-01",
  etapa_em: "2026-12-01",
  aceito_em: "2026-12-01",
};
const motivo = { id: "mot", nome: "Comprou outro imóvel", ativo: true, ordem: 1 };
const chamadas: string[] = [];
let gravacoes: unknown[] = [];
let arquivo: (typeof lead)[] = [];
let falha = false;
let indisponivel = false;
beforeEach(() => {
  st.roles = ["corretor"];
  st.sucesso.mockReset();
  chamadas.length = 0;
  gravacoes = [];
  arquivo = [];
  falha = false;
  indisponivel = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const nome = u.pathname.split("/").pop()!;
    chamadas.push(nome);
    if (nome === "lead_reativo_sou_dono") return Response.json(false);
    if (nome === "crm_venda_quadro") {
      const tempo = "2026-12-01T12:00:00Z";
      const item = {
        ...lead,
        id: "00000000-0000-4000-8000-000000000001",
        responsavel_id: "00000000-0000-4000-8000-000000000002",
        created_at: tempo,
        updated_at: tempo,
        etapa_em: tempo,
        aceito_em: tempo,
        mensagem: null,
        atribuido_em: null,
        capture_id: null,
        captador_id: null,
        motivo_perda_id: null,
        motivo_perda_obs: null,
        ultima_interacao_em: null,
        no_banco_desde: null,
        simulado: false,
        anuncio_codigo: null,
        anuncio_portal_id: null,
        portal_tipo: null,
        portal_temperatura: null,
        portal_transacao: null,
        proximo_contato_em: null,
        proximo_contato_motivo: null,
        sale_id: null,
        capture_convertida_id: null,
        convertido_em: null,
        arquivado_em: null,
        imovel_interesse: null,
        temperatura: null,
        revisao: 0,
        pode_classificar: true,
      };
      return Response.json({
        itens: arquivo.length ? [] : [item],
        total: arquivo.length ? 0 : 1,
        hoje_sp: hojeSP(),
      });
    }
    if (nome === "leads") {
      const de = Number(u.searchParams.get("offset"));
      const arq = u.searchParams.get("arquivado_em") === "not.is.null";
      return Response.json(arq ? arquivo.slice(de, de + 1000) : [lead]);
    }
    if (nome === "lead_motivos_perda") return Response.json([motivo]);
    if (nome === "lead_opcoes")
      return Response.json({
        responsaveis: [{ id: "00000000-0000-4000-8000-000000000002", nome: "Pessoa Exemplo" }],
      });
    if (nome === "lead_arquivar") {
      gravacoes.push(JSON.parse(String(init.body)));
      if (indisponivel)
        return Response.json({ code: "P0002", message: "Lead nao encontrado" }, { status: 404 });
      if (falha)
        return Response.json(
          { code: "22023", message: "Lead ganho nao pode ser arquivado" },
          { status: 400 },
        );
      arquivo = [lead];
      return Response.json("2026-12-02");
    }
    return Response.json([]);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function mover() {
  render(<CrmPagina />);
  const cartao = (await screen.findAllByTestId("crm-cartao"))[0];
  expect(screen.getByTestId("crm-coluna-perdido").textContent).toContain("Arquivado");
  expect(screen.getByTestId("crm-regua-perdido").textContent).toContain("Arquivado");
  fireEvent.click(cartao);
  fireEvent.change(await screen.findByLabelText("Mover para"), { target: { value: "perdido" } });
  const d = within(await screen.findByRole("dialog", { name: `Arquivar ${lead.nome}?` }));
  const botao = d.getByRole("button", { name: "Arquivar" }) as HTMLButtonElement;
  expect(botao.disabled).toBe(true);
  fireEvent.change(d.getByLabelText(/Motivo do arquivamento/), { target: { value: motivo.id } });
  expect(botao.disabled).toBe(false);
  expect(
    d.getByText(
      "Este lead vai sair da sua lista e ir para os arquivados da empresa. Você não consegue desfazer; só o gestor pode reabrir.",
    ),
  ).toBeTruthy();
  expect(d.getByText(motivo.nome, { selector: "strong" })).toBeTruthy();
  return { d, botao };
}
it("Voltar conserva a origem e não faz chamada", async () => {
  const { d } = await mover();
  const antes = [...chamadas];
  fireEvent.click(d.getByText("Voltar"));
  await waitFor(() => expect(screen.queryByText("Arquivar Lead Fictício?")).toBeNull());
  expect(within(screen.getByTestId("crm-coluna-novo")).getByText(lead.nome)).toBeTruthy();
  expect(chamadas).toEqual(antes);
  expect(gravacoes).toEqual([]);
});
it("confirma uma vez, sem obs vazia e sem envio", async () => {
  const { botao } = await mover();
  chamadas.length = 0;
  fireEvent.click(botao);
  fireEvent.click(botao);
  await waitFor(() => expect(screen.queryAllByTestId("crm-cartao")).toHaveLength(0));
  expect(gravacoes).toEqual([{ _lead: "00000000-0000-4000-8000-000000000001", _motivo_id: "mot" }]);
  expect(chamadas.filter((n) => n === "lead_arquivar")).toEqual(["lead_arquivar"]);
  expect(chamadas).toContain("crm_venda_quadro");
  expect(st.sucesso).toHaveBeenCalledWith("Lead arquivado. O gestor pode devolver.");
});
it("erro mantém motivo e cartão; nova tentativa explícita", async () => {
  const { d, botao } = await mover();
  falha = true;
  fireEvent.change(d.getByLabelText("Observação (opcional)"), { target: { value: "  teste  " } });
  fireEvent.click(botao);
  await d.findByText("Lead ganho não pode ser arquivado.");
  expect(screen.getAllByTestId("crm-cartao").length).toBeGreaterThan(0);
  falha = false;
  fireEvent.click(botao);
  await waitFor(() => expect(st.sucesso).toHaveBeenCalledTimes(1));
  expect(gravacoes).toEqual(
    Array(2).fill({
      _lead: "00000000-0000-4000-8000-000000000001",
      _motivo_id: "mot",
      _obs: "teste",
    }),
  );
});
const arq = {
  ...lead,
  id: "arq",
  nome: "Arquivo Exemplo",
  arquivado_em: "2026-12-03",
  arquivado_por: "00000000-0000-4000-8000-000000000002",
  arquivado_motivo_id: "mot",
};
it.each(["admin", "super_admin", "gestor", "team_leader"])(
  "%s vê motivo, autoria e Desarquivar no painel",
  async (papel) => {
    st.roles = [papel];
    arquivo = [arq];
    render(<LeadsPagina modo="painel" />);
    fireEvent.mouseDown(await screen.findByText("Arquivados da empresa (1)"), { button: 0 });
    const linha = await screen.findByTestId("arquivado-linha");
    expect(linha.textContent).toContain(motivo.nome);
    expect(linha.textContent).toContain("por Pessoa Exemplo");
    fireEvent.click(linha);
    expect(await screen.findByText("Desarquivar")).toBeTruthy();
  },
);
it("aba antiga não anuncia sucesso se o lead já está indisponível", async () => {
  const { d, botao } = await mover();
  indisponivel = true;
  fireEvent.click(botao);
  expect(await d.findByText(/já foi arquivado ou não está mais disponível/)).toBeTruthy();
  fireEvent.click(d.getByText("Voltar"));
  expect(st.sucesso).not.toHaveBeenCalled();
  expect(gravacoes).toHaveLength(1);
});
it("Arquivados da empresa atravessa o limite de 1000 do PostgREST", async () => {
  arquivo = Array.from({ length: 1001 }, (_, i) => ({ ...arq, id: `arq-${i}` }));
  const lista = await listarLeads({ arquivados: true });
  expect(lista).toHaveLength(1001);
  expect(lista.find((l) => l.id === "arq-1000")?.arquivado_motivo_id).toBe(motivo.id);
  expect(chamadas.filter((n) => n === "leads")).toHaveLength(2);
});
it("corretor preserva os arquivos dos outros funis, sem Venda", async () => {
  arquivo = [
    arq,
    { ...arq, id: "loc", funil: "locacao" },
    { ...arq, id: "cap", funil: "captacao" },
  ];
  render(<LeadsPagina modo="meus" />);
  fireEvent.mouseDown(await screen.findByText("Arquivados (2)"), { button: 0 });
  expect(await screen.findAllByTestId("arquivado-linha")).toHaveLength(2);
});
it("corretor não recebe aba de Venda nem atalho perdido no detalhe", async () => {
  arquivo = [arq];
  render(<LeadsPagina modo="meus" />);
  fireEvent.click(await screen.findByText(lead.nome));
  expect(screen.queryByTestId("aba-arquivados")).toBeNull();
  expect(within(screen.getByLabelText("Nova etapa")).queryByText("Perdido")).toBeNull();
  fireEvent.click(screen.getByText("Arquivar lead"));
  expect(await screen.findByText(`Arquivar ${lead.nome}?`)).toBeTruthy();
});
