// @vitest-environment jsdom
// t_badc5082: painel "Origens dos leads" na tela. Banco simulado (as RPCs reais têm a suíte SQL própria).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  painel: null as unknown,
  prontidao: { aptos: 13, sem_celular: 0 } as unknown,
  falhar: false,
  c2sErro: null as string | null,
  chamadas: [] as string[],
  valoresEnviados: [] as string[],
  chaveErro: null as string | null,
  assinatura: { link: "", assinadas: [] as string[], faltaram: [] as string[] },
}));
const CHAVE_A = "CHAVE-SINTETICA-AAAA-1111";
const CHAVE_B = "CHAVE-SINTETICA-BBBB-2222";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/leads-origens-db", async () => {
  const { normalizarPainel } = await import("@/lib/leads-origens");
  return {
    lerPainelOrigens: vi.fn(async () => {
      st.chamadas.push("painel");
      if (st.falhar) throw new Error("Só o administrador pode fazer isso.");
      return normalizarPainel(st.painel);
    }),
    lerProntidao: vi.fn(async () => {
      if (st.falhar) throw new Error("x");
      return st.prontidao;
    }),
    tokenOrigem: vi.fn(async (o: string, a: string) => {
      st.chamadas.push(`token:${o}:${a}`);
      if (a === "gerar") {
        const p = st.painel as { origens: { origem: string; ligado: boolean }[] };
        p.origens = p.origens.map((x) => (x.origem === o ? { ...x, ligado: true } : x));
        return "T".repeat(43);
      }
      return null;
    }),
    configurarC2sAcompanhar: vi.fn(async (v: boolean) => {
      st.chamadas.push(`c2s:${v}`);
      if (st.c2sErro) throw new Error(st.c2sErro);
      const p = st.painel as Record<string, unknown>;
      p.c2s_acompanhar = v;
      p.c2s_acompanhar_por = "Ana Admin";
      p.c2s_acompanhar_em = "2026-12-16T15:30:00Z";
      return v;
    }),
    gravarChaveC2sApi: vi.fn(async (v: string) => {
      st.chamadas.push("chave:gravar");
      st.valoresEnviados.push(v);
      if (st.chaveErro) throw new Error(st.chaveErro);
      const p = st.painel as Record<string, unknown>;
      p.c2s_chave_configurada = true;
      p.c2s_chave_por = "Ana Admin";
      p.c2s_chave_em = "2026-12-16T16:00:00Z";
    }),
    removerChaveC2sApi: vi.fn(async () => {
      st.chamadas.push("chave:remover");
      const p = st.painel as Record<string, unknown>;
      p.c2s_chave_configurada = false;
      p.c2s_chave_em = null;
      p.c2s_chave_por = null;
      return true;
    }),
    gerarLinkEAssinarC2sApi: vi.fn(
      async (pedido: { acompanhar: boolean; confirmarRotacao: boolean }) => {
        st.chamadas.push(`assinar:${pedido.acompanhar}:${pedido.confirmarRotacao}`);
        return st.assinatura;
      },
    ),
    configurarAvisoPortal: vi.fn(async (v: boolean) => {
      st.chamadas.push(`aviso:${v}`);
      return v;
    }),
  };
});

const { LeadsOrigensPainel } = await import("@/components/leads/LeadsOrigensPainel");

const desligado = () => ({
  aviso_whats: false,
  juntar_horas: 24,
  origens: ["grupo_olx", "chavesnamao", "imovelweb", "cliqueimudei", "c2s"].map((origem) => ({
    origem,
    ligado: false,
    total: 0,
  })),
});

beforeEach(() => {
  st.painel = desligado();
  st.falhar = false;
  st.c2sErro = null;
  st.chamadas = [];
  st.valoresEnviados = [];
  st.chaveErro = null;
  st.assinatura = { link: "", assinadas: [], faltaram: [] };
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => cleanup());

describe("LeadsOrigensPainel", () => {
  it("estado inicial: tudo desligado, prontidão só com números, Imovelweb aguardando sem botão", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    await screen.findByTestId("origens-painel");
    expect(screen.getByTestId("origens-prontidao").textContent).toMatch(
      /corretores aptos 13 · sem celular cadastrado 0/,
    );
    expect(screen.getByTestId("origens-prontidao").textContent).toMatch(/Nenhum aviso sai/);
    // t_9da5244f: a Cliquei Mudei passou para a lista dos ativos.
    for (const o of ["imovelweb"]) {
      const c = screen.getByTestId(`origem-${o}`);
      expect(within(c).getByText("Aguardando o portal")).toBeTruthy();
      expect(within(c).queryByRole("button")).toBeNull();
    }
    for (const o of ["grupo_olx", "chavesnamao", "cliqueimudei", "c2s"]) {
      const c = screen.getByTestId(`origem-${o}`);
      expect(within(c).getByText("Desligado")).toBeTruthy();
      expect(within(c).getByRole("button", { name: "Gerar link" })).toBeTruthy();
    }
    expect(screen.queryByTestId("origens-alerta-duplicado")).toBeNull();
  });

  it("gerar mostra a URL completa uma vez; ao reabrir, a URL some (a leitura não traz token)", async () => {
    const { rerender } = render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    fireEvent.click(within(zap).getByRole("button", { name: "Gerar link" }));
    const campo = (await within(zap).findByLabelText(
      "Link para colar no portal",
    )) as HTMLInputElement;
    expect(campo.value).toMatch(new RegExp(`/api/leads/grupo-olx/${"T".repeat(43)}$`));
    fireEvent.click(within(zap).getByRole("button", { name: "Copiar" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(campo.value));
    expect(st.chamadas).toContain("token:grupo_olx:gerar");
    rerender(React.createElement(LeadsOrigensPainel, { open: false }));
    rerender(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() =>
      expect(within(screen.getByTestId("origem-grupo_olx")).getByText("Ligado")).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId("origem-grupo_olx")).queryByLabelText("Link para colar no portal"),
    ).toBeNull();
    expect(document.body.innerHTML).not.toContain("T".repeat(43));
  });

  it("Chaves na Mão (t_11a77c19): cartão ativo, passo a passo do e-mail e URL de leads só ao gerar", async () => {
    const { rerender } = render(React.createElement(LeadsOrigensPainel, { open: true }));
    const cnm = await screen.findByTestId("origem-chavesnamao");
    expect(within(cnm).getByText("Desligado")).toBeTruthy();
    expect(within(cnm).queryByText("Aguardando o portal")).toBeNull();
    expect(cnm.textContent).toMatch(/atendimento@chavesnamao\.com\.br/);
    expect(cnm.textContent).toMatch(/ativação do recebimento de leads no CRM/);
    expect(cnm.textContent).toMatch(/não é a URL do XML/);
    expect(within(cnm).queryByTestId("chavesnamao-email")).toBeNull();
    fireEvent.click(within(cnm).getByRole("button", { name: "Gerar link" }));
    const campo = (await within(cnm).findByLabelText(
      "Link para colar no portal",
    )) as HTMLInputElement;
    expect(campo.value).toMatch(new RegExp(`/api/leads/chavesnamao/${"T".repeat(43)}$`));
    expect(st.chamadas).toContain("token:chavesnamao:gerar");
    const mail = within(cnm).getByTestId("chavesnamao-email") as HTMLAnchorElement;
    expect(mail.getAttribute("href")).toMatch(/^mailto:atendimento@chavesnamao\.com\.br\?subject=/);
    expect(decodeURIComponent(mail.getAttribute("href")!)).toContain(campo.value);
    // Outros cartões não ganham o botão de e-mail.
    expect(screen.getAllByTestId("chavesnamao-email")).toHaveLength(1);
    rerender(React.createElement(LeadsOrigensPainel, { open: false }));
    rerender(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() =>
      expect(within(screen.getByTestId("origem-chavesnamao")).getByText("Ligado")).toBeTruthy(),
    );
    expect(document.body.innerHTML).not.toContain("T".repeat(43));
  });

  it("Cliquei Mudei (t_9da5244f, V10): cartão ativo, passo a passo, URL só ao gerar e botão Abrir e-mail", async () => {
    const { rerender } = render(React.createElement(LeadsOrigensPainel, { open: true }));
    const cm = await screen.findByTestId("origem-cliqueimudei");
    expect(within(cm).getByText("Desligado")).toBeTruthy();
    expect(within(cm).queryByText("Aguardando o portal")).toBeNull();
    expect(cm.textContent).toMatch(/contato@leads4sales\.com\.br/);
    expect(cm.textContent).toMatch(/lead de teste no nome da atendente/);
    expect(within(cm).queryByTestId("cliqueimudei-email")).toBeNull();
    fireEvent.click(within(cm).getByRole("button", { name: "Gerar link" }));
    const campo = (await within(cm).findByLabelText(
      "Link para colar no portal",
    )) as HTMLInputElement;
    expect(campo.value).toMatch(new RegExp(`/api/leads/cliqueimudei/${"T".repeat(43)}$`));
    expect(st.chamadas).toContain("token:cliqueimudei:gerar");
    fireEvent.click(within(cm).getByRole("button", { name: "Copiar" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(campo.value));
    const mail = within(cm).getByTestId("cliqueimudei-email") as HTMLAnchorElement;
    expect(mail.textContent).toMatch(/Abrir e-mail/);
    expect(mail.getAttribute("href")).toMatch(/^mailto:contato@leads4sales\.com\.br\?subject=/);
    expect(decodeURIComponent(mail.getAttribute("href")!)).toContain(campo.value);
    expect(screen.getAllByTestId("cliqueimudei-email")).toHaveLength(1);
    expect(screen.queryByTestId("chavesnamao-email")).toBeNull();
    rerender(React.createElement(LeadsOrigensPainel, { open: false }));
    rerender(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() =>
      expect(within(screen.getByTestId("origem-cliqueimudei")).getByText("Ligado")).toBeTruthy(),
    );
    expect(document.body.innerHTML).not.toContain("T".repeat(43));
    // Ligado: Desligar pede confirmação e chama o banco.
    const cm2 = screen.getByTestId("origem-cliqueimudei");
    fireEvent.click(within(cm2).getByRole("button", { name: "Desligar" }));
    expect(await screen.findByText("Desligar o recebimento?")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Desligar" }).at(-1)!);
    await waitFor(() => expect(st.chamadas).toContain("token:cliqueimudei:desligar"));
  });

  it("gerar link novo e desligar pedem confirmação", async () => {
    (st.painel as ReturnType<typeof desligado>).origens[0].ligado = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    fireEvent.click(within(zap).getByRole("button", { name: "Desligar" }));
    expect(await screen.findByText("Desligar o recebimento?")).toBeTruthy();
    expect(st.chamadas.some((c) => c.startsWith("token:"))).toBe(false);
    // O botão de confirmar do diálogo também se chama "Desligar": é o último da tela.
    fireEvent.click(screen.getAllByRole("button", { name: "Desligar" }).at(-1)!);
    await waitFor(() => expect(st.chamadas).toContain("token:grupo_olx:desligar"));
    fireEvent.click(within(zap).getByRole("button", { name: "Gerar link novo" }));
    expect(await screen.findByText("Gerar um link novo?")).toBeTruthy();
  });

  it("alerta de lead duplicado quando C2S e portal estão ligados", async () => {
    const p = st.painel as ReturnType<typeof desligado>;
    p.origens[0].ligado = true;
    p.origens[4].ligado = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    expect((await screen.findByTestId("origens-alerta-duplicado")).textContent).toMatch(
      /pode chegar lead duplicado/,
    );
  });

  it("contadores sem dado pessoal: total, último lead e último erro (código traduzido)", async () => {
    const p = st.painel as { origens: Record<string, unknown>[] };
    p.origens[0] = {
      origem: "grupo_olx",
      ligado: true,
      total: 7,
      ultimo_em: "2026-12-06T12:00:00Z",
      ultimo_erro: "sem_contato",
      ultimo_erro_em: "2026-12-06T11:00:00Z",
    };
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    expect(zap.textContent).toMatch(/7leads recebidos/);
    expect(zap.textContent).toMatch(/lead sem telefone nem e-mail/);
  });

  it("ligar o aviso no WhatsApp pede confirmação e chama o banco", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    fireEvent.click(await screen.findByRole("switch", { name: "Avisar o corretor no WhatsApp" }));
    expect(await screen.findByText("Ligar o aviso no WhatsApp?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(st.chamadas).toContain("aviso:true"));
  });

  const TITULO = "Acompanhar mudanças do C2S (troca de corretor, bolsão e arquivamento)";

  it("C2S acompanhar desligado: só o interruptor e a ajuda, sem instrução nem 'ligado por'", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const c2s = await screen.findByTestId("origem-c2s");
    const chave = within(c2s).getByRole("switch", { name: TITULO });
    expect(chave.getAttribute("aria-checked")).toBe("false");
    expect(within(c2s).queryByTestId("c2s-acompanhar-instrucao")).toBeNull();
    expect(within(c2s).queryByTestId("c2s-acompanhar-quem")).toBeNull();
    expect(c2s.textContent).not.toMatch(/on_update_lead/);
    // só a seção C2S tem a chave
    expect(screen.getAllByRole("switch", { name: TITULO })).toHaveLength(1);
  });

  it("C2S acompanhar: texto de ajuda traz o desligado, o bolsão e as duas atenções", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const ajuda = (await screen.findByTestId("c2s-acompanhar-ajuda")).textContent ?? "";
    expect(ajuda).toMatch(/só entra lead novo\. Desligar não apaga nada/);
    expect(ajuda).toMatch(
      /No bolsão \(C2S\) — sem corretor.*só para gestor e administrador, sem WhatsApp/,
    );
    expect(ajuda).toMatch(
      /Atenção 1:.*o Hub também arquiva.*lead arquivado vira da imobiliária.*Reativação \(Victoria\)/,
    );
    expect(ajuda).toMatch(
      /Atenção 2:.*sobrescrita pela próxima alteração que vier do C2S.*O C2S manda na distribuição/,
    );
  });

  it("admin liga: confirma, chama a RPC, mostra instrução (on_update_lead, on_close_lead) e 'Ligado por … em …'", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    fireEvent.click(await screen.findByRole("switch", { name: TITULO }));
    expect(await screen.findByText("Ligar o acompanhamento do C2S?")).toBeTruthy();
    expect(st.chamadas).not.toContain("c2s:true");
    fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(st.chamadas).toContain("c2s:true"));
    const instr = (await screen.findByTestId("c2s-acompanhar-instrucao")).textContent ?? "";
    expect(instr).toMatch(/on_update_lead/);
    expect(instr).toMatch(/on_close_lead/);
    expect(instr).toMatch(/MESMO link/);
    expect(instr).toMatch(/uma assinatura por ação.*mesmo hook_url/);
    expect(screen.getByTestId("c2s-acompanhar-quem").textContent).toMatch(
      /^Ligado por Ana Admin em /,
    );
    // nenhum campo de token foi inventado
    expect(screen.queryByLabelText(/token/i)).toBeNull();
  });

  it("admin desliga: chama a RPC, a instrução some e aparece 'Desligado por …'", async () => {
    st.painel = {
      ...(desligado() as object),
      c2s_acompanhar: true,
      c2s_acompanhar_por: "Ana Admin",
      c2s_acompanhar_em: "2026-12-15T12:00:00Z",
    };
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    expect((await screen.findByRole("switch", { name: TITULO })).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByTestId("c2s-acompanhar-instrucao")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: TITULO }));
    expect(await screen.findByText("Desligar o acompanhamento do C2S?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Desligar" }));
    await waitFor(() => expect(st.chamadas).toContain("c2s:false"));
    await waitFor(() => expect(screen.queryByTestId("c2s-acompanhar-instrucao")).toBeNull());
    expect(screen.getByTestId("c2s-acompanhar-quem").textContent).toMatch(
      /^Desligado por Ana Admin em /,
    );
  });

  it("cancelar a confirmação não chama a RPC", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    fireEvent.click(await screen.findByRole("switch", { name: TITULO }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(st.chamadas.filter((c) => c.startsWith("c2s:"))).toEqual([]);
  });

  it("banco recusa a gravação (42501): erro em português e a chave continua como estava", async () => {
    const { toast } = await import("sonner");
    st.c2sErro = "Só o administrador pode fazer isso.";
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    fireEvent.click(await screen.findByRole("switch", { name: TITULO }));
    fireEvent.click(await screen.findByRole("button", { name: "Ligar" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Só o administrador pode fazer isso."),
    );
    expect(screen.getByRole("switch", { name: TITULO }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByTestId("c2s-acompanhar-instrucao")).toBeNull();
  });

  it("gestor e corretor: o banco recusa a leitura do painel, então nem a chave aparece (nada para alterar)", async () => {
    st.falhar = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() => expect(st.chamadas).toContain("painel"));
    expect(screen.queryByRole("switch", { name: TITULO })).toBeNull();
    expect(screen.queryByTestId("c2s-acompanhar")).toBeNull();
    expect(st.chamadas.filter((c) => c.startsWith("c2s:"))).toEqual([]);
  });

  it("sem permissão (banco recusa): a seção não aparece", async () => {
    st.falhar = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() => expect(st.chamadas).toContain("painel"));
    expect(screen.queryByTestId("origens-painel")).toBeNull();
  });

  describe("chave de API do C2S (F4b)", () => {
    const campo = () =>
      screen.getByLabelText("Chave de API do C2S desta imobiliária") as HTMLInputElement;
    const comChave = (extra: Record<string, unknown> = {}) => {
      Object.assign(st.painel as object, {
        c2s_chave_configurada: true,
        c2s_chave_por: "Ana Admin",
        c2s_chave_em: "2026-12-16T16:00:00Z",
        ...extra,
      });
    };

    it("sem chave: campo de senha sem autopreenchimento, 'Não configurada', ajuda e sem botão de assinar", async () => {
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      expect(campo().type).toBe("password");
      expect(campo().getAttribute("autocomplete")).toBe("off");
      expect(campo().value).toBe("");
      expect(screen.getByTestId("c2s-chave-estado").textContent).toBe("Não configurada.");
      expect(screen.getByTestId("c2s-chave-ajuda").textContent).toMatch(
        /guardada criptografada; ninguém consegue ler depois, só trocar ou remover/,
      );
      expect(screen.getByRole("button", { name: "Salvar chave" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Remover chave" })).toBeNull();
      expect(screen.queryByTestId("c2s-assinar")).toBeNull();
    });

    it("admin salva: server function recebe o valor, o campo limpa e o valor não fica no DOM nem em storage", async () => {
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      expect(
        (screen.getByRole("button", { name: "Salvar chave" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      fireEvent.change(campo(), { target: { value: CHAVE_A } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar chave" }));
      await waitFor(() => expect(st.valoresEnviados).toEqual([CHAVE_A]));
      await waitFor(() =>
        expect(screen.getByTestId("c2s-chave-estado").textContent).toMatch(
          /Configurada em .* por Ana Admin\./,
        ),
      );
      expect(campo().value).toBe("");
      expect(document.body.innerHTML).not.toContain(CHAVE_A);
      expect(document.body.textContent).not.toContain(CHAVE_A);
      expect(JSON.stringify({ ...localStorage })).not.toContain(CHAVE_A);
      expect(JSON.stringify({ ...sessionStorage })).not.toContain(CHAVE_A);
      expect(window.location.href).not.toContain(CHAVE_A);
    });

    it("admin troca: botão vira 'Trocar chave' e o valor novo é enviado", async () => {
      comChave();
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      expect(campo().value).toBe("");
      fireEvent.change(campo(), { target: { value: CHAVE_B } });
      fireEvent.click(screen.getByRole("button", { name: "Trocar chave" }));
      await waitFor(() => expect(st.valoresEnviados).toEqual([CHAVE_B]));
      await waitFor(() => expect(campo().value).toBe(""));
      expect(document.body.innerHTML).not.toContain(CHAVE_B);
    });

    it("valor curto ou com espaço não chega ao servidor e o erro não ecoa o valor", async () => {
      const { toast } = await import("sonner");
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      fireEvent.change(campo(), { target: { value: "curta com espaco" } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar chave" }));
      expect(st.valoresEnviados).toEqual([]);
      const msg = String(vi.mocked(toast.error).mock.calls.at(-1)?.[0]);
      expect(msg).toMatch(/parece incompleta/);
      expect(msg).not.toContain("curta com espaco");
    });

    it("erro do servidor não ecoa o valor (mesmo que a mensagem o traga) e a chave não vira 'configurada'", async () => {
      const { toast } = await import("sonner");
      st.chaveErro = `Falhou com ${CHAVE_A}`;
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      fireEvent.change(campo(), { target: { value: CHAVE_A } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar chave" }));
      await waitFor(() => expect(st.valoresEnviados).toEqual([CHAVE_A]));
      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      const todas = JSON.stringify(vi.mocked(toast.error).mock.calls);
      expect(todas).not.toContain(CHAVE_A);
      expect(document.body.innerHTML).not.toContain(`Falhou com ${CHAVE_A}`);
      expect(screen.getByTestId("c2s-chave-estado").textContent).toBe("Não configurada.");
    });

    it("não grava nada em console", async () => {
      const espioes = (["log", "info", "warn", "error", "debug"] as const).map((n) =>
        vi.spyOn(console, n).mockImplementation(() => {}),
      );
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      fireEvent.change(campo(), { target: { value: CHAVE_A } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar chave" }));
      await waitFor(() => expect(st.valoresEnviados).toEqual([CHAVE_A]));
      for (const e of espioes) expect(JSON.stringify(e.mock.calls)).not.toContain(CHAVE_A);
      espioes.forEach((e) => e.mockRestore());
    });

    it("remover pede confirmação; cancelar não chama; confirmar remove e volta a 'Não configurada'", async () => {
      comChave();
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-chave");
      fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
      fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
      expect(st.chamadas).not.toContain("chave:remover");
      fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
      fireEvent.click(await screen.findByRole("button", { name: "Remover" }));
      await waitFor(() => expect(st.chamadas).toContain("chave:remover"));
      await waitFor(() =>
        expect(screen.getByTestId("c2s-chave-estado").textContent).toBe("Não configurada."),
      );
      expect(screen.queryByTestId("c2s-assinar")).toBeNull();
    });

    it("chave recusada pelo C2S: aviso para colar uma nova", async () => {
      comChave({ c2s_chave_invalida: true });
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      expect((await screen.findByTestId("c2s-chave-invalida")).textContent).toMatch(
        /recusou esta chave/,
      );
    });

    it("gestor/corretor: o banco recusa a leitura do painel, então o campo da chave nem existe", async () => {
      st.falhar = true;
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await waitFor(() => expect(st.chamadas).toContain("painel"));
      expect(screen.queryByTestId("c2s-chave")).toBeNull();
      expect(screen.queryByLabelText("Chave de API do C2S desta imobiliária")).toBeNull();
      expect(st.chamadas.filter((c) => c.startsWith("chave:") || c.startsWith("assinar:"))).toEqual(
        [],
      );
    });

    it("com chave: assinar só a criação quando o acompanhamento está desligado; mostra link e resultado por evento", async () => {
      comChave();
      st.assinatura = {
        link: "https://hub.exemplo/api/leads/c2s/LINK-SINTETICO",
        assinadas: ["on_create_lead"],
        faltaram: [],
      };
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-assinar");
      expect(screen.getByTestId("c2s-assinar").textContent).toMatch(
        /Lead novo \(criação\)\. Para assinar também/,
      );
      fireEvent.click(screen.getByRole("button", { name: "Gerar link e assinar eventos no C2S" }));
      await waitFor(() => expect(st.chamadas).toContain("assinar:false:false"));
      const res = await screen.findByTestId("c2s-assinatura-resultado");
      expect(
        (within(res).getByLabelText("Link novo (guarde agora)") as HTMLInputElement).value,
      ).toBe(st.assinatura.link);
      expect(res.textContent).toMatch(/o antigo para de valer/);
      expect(within(res).getByTestId("c2s-evento-ok-on_create_lead").textContent).toMatch(
        /Lead novo \(criação\): assinado/,
      );
      expect(within(res).queryByTestId("c2s-evento-ok-on_update_lead")).toBeNull();
    });

    it("com acompanhamento ligado e link já ativo: confirma a troca, assina os 3 e mostra o que faltou em português", async () => {
      comChave({ c2s_acompanhar: true });
      (st.painel as { origens: { origem: string; ligado: boolean }[] }).origens.forEach((o) => {
        if (o.origem === "c2s") o.ligado = true;
      });
      st.assinatura = {
        link: "https://hub.exemplo/api/leads/c2s/LINK-SINTETICO",
        assinadas: ["on_create_lead", "on_update_lead"],
        faltaram: ["on_close_lead"],
      };
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-assinar");
      fireEvent.click(screen.getByRole("button", { name: "Gerar link e assinar eventos no C2S" }));
      expect(st.chamadas.filter((c) => c.startsWith("assinar:"))).toEqual([]);
      fireEvent.click(await screen.findByRole("button", { name: "Gerar e assinar" }));
      await waitFor(() => expect(st.chamadas).toContain("assinar:true:true"));
      const res = await screen.findByTestId("c2s-assinatura-resultado");
      expect(within(res).getByTestId("c2s-evento-ok-on_update_lead").textContent).toMatch(
        /Alteração do lead: assinado/,
      );
      expect(within(res).getByTestId("c2s-evento-falta-on_close_lead").textContent).toMatch(
        /Encerramento do lead: não foi assinado/,
      );
    });

    it("o link novo some ao fechar o painel (aparece uma única vez)", async () => {
      comChave();
      st.assinatura = {
        link: "https://hub.exemplo/api/leads/c2s/LINK-SINTETICO",
        assinadas: ["on_create_lead"],
        faltaram: [],
      };
      const { rerender } = render(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-assinar");
      fireEvent.click(screen.getByRole("button", { name: "Gerar link e assinar eventos no C2S" }));
      await screen.findByTestId("c2s-assinatura-resultado");
      rerender(React.createElement(LeadsOrigensPainel, { open: false }));
      rerender(React.createElement(LeadsOrigensPainel, { open: true }));
      await screen.findByTestId("c2s-assinar");
      expect(screen.queryByTestId("c2s-assinatura-resultado")).toBeNull();
      expect(document.body.innerHTML).not.toContain("LINK-SINTETICO");
    });

    it("sem chave e com acompanhamento ligado: mantém a instrução manual da F2", async () => {
      Object.assign(st.painel as object, {
        c2s_acompanhar: true,
        c2s_acompanhar_em: "2026-12-15T12:00:00Z",
      });
      render(React.createElement(LeadsOrigensPainel, { open: true }));
      expect((await screen.findByTestId("c2s-acompanhar-instrucao")).textContent).toMatch(
        /on_update_lead/,
      );
      expect(screen.queryByTestId("c2s-assinar")).toBeNull();
    });
  });
});
