// @vitest-environment jsdom
// B1 (cartão t_2f8dfddf): anexar o contrato assinado em PAPEL na captação normal. Dados fictícios.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn();
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a) }) },
  },
}));
vi.mock("./storage-org", () => ({
  storageOrganizationPath: async (rel: string) => `org-ficticia/${rel}`,
}));

import { ultimaDefinicao } from "./metas-2027/captacao-mes-migrations";
import { modoAssinaturaCaptacao, mostrarEscolhaCaptacao } from "./exclusive-clicksign";
import { EscolhaAssinaturaVenda } from "@/components/vendas/AssinaturaManualVenda";
import {
  runClicksignAvisos,
  textoWhatsClicksign,
  type PendenteWhats,
} from "./clicksign-avisos.server";
import {
  CAPTACAO_MUDOU_MSG,
  handleSend,
  type SendDeps,
} from "../../supabase/functions/clicksign-send/core";
import {
  bloqueioAnexoPapel,
  CAMINHO_ATE_APROVACAO,
  mensagemErroPapel,
  mostraCartaoPapel,
  OPCOES_ASSINATURA_CAPTACAO,
  type SituacaoPapel,
} from "./captacao-assinado-papel";
import { anexarAssinadoPapel } from "./exclusive-captures-db";

afterEach(cleanup);
const ler = (p: string) => {
  try {
    return readFileSync(resolve(__dirname, "../..", p), "utf8");
  } catch {
    return "";
  }
};
const semComentario = (s: string) => s.replace(/--[^\n]*/g, "");
const ROTA = ler("src/routes/_authenticated/exclusividades.$id.tsx");
const SUITE_SQL = ler("supabase/tests/captacao_assinado_papel.sql");
const CAP = "0a1b2c3d-0000-4000-8000-000000000001";
const ORG = "0a1b2c3d-0000-4000-8000-0000000000a0";
const HOJE = "2026-12-08";
const corpoDe = (nome: string) => {
  try {
    return semComentario(ultimaDefinicao(nome).corpo);
  } catch {
    return "";
  }
};

// Estado em que a captação fica depois de escolher "Manual – papel" (transition 'assinatura', sem envelope).
const papel = (o: Partial<SituacaoPapel> = {}): SituacaoPapel => ({
  manual: false,
  status: "em_assinatura",
  archived: false,
  envelopeAtivo: false,
  captador: true,
  gestor: false,
  temAssinado: false,
  ...o,
});

/** Envio Clicksign com provedor SIMULADO: nenhuma chamada sai da máquina. */
function envio(insertEnvelope: SendDeps["insertEnvelope"]) {
  const fetch = vi.fn(async (_u: string, init: RequestInit) =>
    init.method === "DELETE"
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify({ data: { id: crypto.randomUUID() } }), { status: 201 }),
  );
  const markSent = vi.fn(async () => undefined);
  const deps: SendDeps = {
    actorId: "gestor-ficticio",
    fetch,
    authorize: vi.fn(async () => ORG),
    loadContext: vi.fn(async () => ({
      organizationId: ORG,
      form: { proprietario_1: { nome_completo: "Ana Ficticia", email: "ana@example.com" } },
      testemunhas: {
        corretor: { nome: "Teo Testemunha", email: "teo@example.com" },
        gestor: { nome: "Gil Gestor", email: "gil@example.com" },
        contrato: { nome: "Cris Corretor", email: "cris@example.com", id: null },
        captadorNome: "Cris Corretor",
        problemas: [],
        pdfOk: true,
      },
      imobiliaria: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          nome: "Vera Imobiliária",
          email: "vera@example.com",
        },
      ],
      testMode: false,
      allowlistSha256: [],
      deadlineDays: 30,
      token: "tok-ficticio",
      gerado: { id: "22222222-2222-4222-8222-222222222222", fileName: "c.pdf" },
    })),
    loadPdf: vi.fn(async () => new TextEncoder().encode("%PDF-1.4 TESTE")),
    insertEnvelope,
    updateEnvelope: vi.fn(async () => undefined),
    markSent,
  };
  const body = { capture_id: CAP, imobiliaria_ids: ["11111111-1111-4111-8111-111111111111"] };
  return { deps, fetch, markSent, body };
}

describe("captacao-assinado-papel › item 5: toda opção REAL de 'Como vai ser assinado?' chega à aprovação", () => {
  // Opções lidas da TELA renderizada (EscolhaAssinaturaVenda, a mesma do ClicksignEnvio), não de listas estáticas.
  const opcoesDaTela = () => {
    render(
      createElement(EscolhaAssinaturaVenda, {
        bloqueado: false,
        alvo: "A captação",
        onClicksign: vi.fn(),
        onManual: vi.fn(),
      }),
    );
    return screen
      .getAllByRole("radio")
      .map((r) => r.getAttribute("data-testid")!.replace("escolha-", ""));
  };
  it("as opções que a tela oferece são exatamente as que têm caminho até a aprovação", () => {
    const oferecidas = opcoesDaTela().sort();
    expect(oferecidas).toEqual([...OPCOES_ASSINATURA_CAPTACAO].sort());
    expect(Object.keys(CAMINHO_ATE_APROVACAO).sort()).toEqual(oferecidas);
    expect(ler("src/components/exclusividades/ClicksignEnvio.tsx")).toContain(
      "<EscolhaAssinaturaVenda",
    );
  });
  it("cada opção da tela tem a jornada provada no banco até 'aprovada' (suíte SQL, provedor simulado)", () => {
    const provas: Record<string, string[]> = {
      clicksign: [
        "jornada CLICKSIGN 1/4: escolha Clicksign -> envio autorizado ao gestor",
        "jornada CLICKSIGN 2/4: reserva do envelope (sending) aceita com a captacao enviada",
        "jornada CLICKSIGN 3/4: provedor simulado ativou -> mark_sent -> em_assinatura",
        "jornada CLICKSIGN 4/4: todos assinam (webhook) -> aprovada",
      ],
      manual: ["jornada PAPEL: escolha papel -> anexar com data -> aprovada"],
    };
    for (const o of opcoesDaTela()) {
      expect(provas[o], `opção ${o} sem prova de aprovação`).toBeTruthy();
      for (const p of provas[o]) expect(SUITE_SQL).toContain(p);
    }
  });
  it("opção Clicksign: clicar leva ao envio; com provedor simulado, reserva e ativa (passa a em_assinatura)", async () => {
    const onClicksign = vi.fn();
    render(
      createElement(EscolhaAssinaturaVenda, { bloqueado: false, onClicksign, onManual: vi.fn() }),
    );
    fireEvent.click(screen.getByTestId("escolha-clicksign"));
    fireEvent.click(screen.getByText("Continuar com a Clicksign"));
    expect(onClicksign).toHaveBeenCalledTimes(1);
    const e = envio(vi.fn(async () => "row-1"));
    const r = await handleSend(e.deps, e.body);
    expect(r, JSON.stringify(r.body)).toMatchObject({ status: 200 });
    expect(e.markSent).toHaveBeenCalledWith("row-1");
    expect(e.fetch).toHaveBeenCalled();
  });
  it("opção papel: clicar e confirmar leva à assinatura manual; depois a tela mostra o cartão de anexar", async () => {
    const onManual = vi.fn(async () => undefined);
    render(
      createElement(EscolhaAssinaturaVenda, { bloqueado: false, onClicksign: vi.fn(), onManual }),
    );
    fireEvent.click(screen.getByTestId("escolha-manual"));
    fireEvent.click(screen.getByText("Continuar com assinatura manual"));
    fireEvent.click(await screen.findByText("Confirmar: assinatura manual"));
    await waitFor(() => expect(onManual).toHaveBeenCalledTimes(1));
    expect(mostrarEscolhaCaptacao("enviada", null, true)).toBe(true);
    expect(modoAssinaturaCaptacao("em_assinatura", null)).toBe("manual");
    expect(mostraCartaoPapel(papel())).toBe(true);
    expect(ROTA).toContain("<CartaoAnexarPapel");
    expect(ROTA).toContain("anexarAssinadoPapel(id, arquivo, data)");
  });
});

describe("captacao-assinado-papel › papel × Clicksign: a reserva recusada não chama o provedor", () => {
  it("papel aprovou antes: a reserva é recusada no banco (MXC01) -> 409 claro e ZERO chamadas ao provedor", async () => {
    const e = envio(vi.fn(async () => Promise.reject(new Error("captacao_mudou"))));
    const r = await handleSend(e.deps, e.body);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: CAPTACAO_MUDOU_MSG, code: "captacao_mudou" });
    expect(e.fetch).not.toHaveBeenCalled();
    expect(e.markSent).not.toHaveBeenCalled();
  });
  it("a edge converte o código MXC01 do banco em captacao_mudou", () => {
    expect(ler("supabase/functions/clicksign-send/index.ts")).toContain(
      'if (error?.code === "MXC01") throw new Error("captacao_mudou");',
    );
  });
});

describe("captacao-assinado-papel › quem vê o cartão (mesma regra do banco)", () => {
  it.each([
    ["captador", papel(), true],
    ["gestor/TL/ADM (o banco confere a equipe)", papel({ captador: false, gestor: true }), true],
    ["corretor que não é o captador", papel({ captador: false, gestor: false }), false],
    ["com envelope Clicksign ativo", papel({ envelopeAtivo: true }), false],
    ["captação ainda enviada", papel({ status: "enviada" }), false],
    ["aprovada", papel({ status: "aprovada" }), false],
    ["cadastro manual", papel({ manual: true }), false],
    ["arquivada", papel({ archived: true }), false],
    ["assinado já anexado", papel({ temAssinado: true }), false],
  ])("%s -> %s", (_n, s, esperado) => {
    expect(mostraCartaoPapel(s)).toBe(esperado);
  });
});

describe("captacao-assinado-papel › data e arquivo obrigatórios", () => {
  const pdf = { type: "application/pdf", size: 1000 };
  it("sem arquivo, não-PDF, vazio ou acima de 16 MB é recusado", () => {
    expect(bloqueioAnexoPapel({ arquivo: null, data: "2026-12-01", hoje: HOJE })).toMatch(/PDF/);
    expect(
      bloqueioAnexoPapel({
        arquivo: { type: "image/jpeg", size: 10 },
        data: "2026-12-01",
        hoje: HOJE,
      }),
    ).toMatch(/PDF/);
    expect(
      bloqueioAnexoPapel({ arquivo: { ...pdf, size: 0 }, data: "2026-12-01", hoje: HOJE }),
    ).toMatch(/16 MB/);
    expect(
      bloqueioAnexoPapel({
        arquivo: { ...pdf, size: 17 * 1024 * 1024 },
        data: "2026-12-01",
        hoje: HOJE,
      }),
    ).toMatch(/16 MB/);
  });
  it("sem data, data futura ou antes de 2000 é recusado; hoje e 2000-01-01 passam", () => {
    expect(bloqueioAnexoPapel({ arquivo: pdf, data: "", hoje: HOJE })).toMatch(/Informe/);
    expect(bloqueioAnexoPapel({ arquivo: pdf, data: "2026-12-09", hoje: HOJE })).toMatch(/futura/);
    expect(bloqueioAnexoPapel({ arquivo: pdf, data: "1999-12-31", hoje: HOJE })).toMatch(/2000/);
    expect(bloqueioAnexoPapel({ arquivo: pdf, data: HOJE, hoje: HOJE })).toBeNull();
    expect(bloqueioAnexoPapel({ arquivo: pdf, data: "2000-01-01", hoje: HOJE })).toBeNull();
  });
  it("banco: a porta recusa data futura, anterior a 2000 e nula", () => {
    expect(corpoDe("exclusive_anexar_assinado_papel")).toContain(
      "IF _signed_on IS NULL OR _signed_on > _hoje OR _signed_on < date '2000-01-01' THEN",
    );
  });
});

describe("captacao-assinado-papel › erro mostra uma saída que ESTA pessoa pode usar", () => {
  const CAPTADOR = { podeTrocarClicksign: false, gestor: false };
  const GESTOR_CS = { podeTrocarClicksign: true, gestor: true };
  const GERE = "Gere o PDF para assinatura antes de anexar o contrato assinado";
  it("(falhava antes) 'Gere o PDF…' não vira 'arquivo recusado': o captador é orientado a pedir ao gestor", () => {
    const m = mensagemErroPapel(GERE, CAPTADOR);
    expect(m.texto).toMatch(/ainda não tem o PDF para assinatura/);
    expect(m.texto).not.toMatch(/não foi aceito/);
    expect(m.saida).toMatch(/Peça ao gestor/);
    expect(m.saida).not.toMatch(/Clicksign/);
  });
  it("(rodada 3) 'Gere o PDF…' para o gestor aponta 'Devolver', que existe em em_assinatura — nunca o cartão de 'enviada'", () => {
    const m = mensagemErroPapel(GERE, { ...GESTOR_CS, podeDevolver: true });
    expect(m.saida).toMatch(/"Devolver"/);
    expect(m.saida).not.toMatch(/cartão "Gerar PDF para assinatura"/);
    // Gestor que NÃO vê o cartão com "Devolver" (ex.: captação própria) não recebe essa instrução.
    expect(mensagemErroPapel(GERE, { ...GESTOR_CS, podeDevolver: false }).saida).toMatch(
      /Peça ao gestor da equipe \(ou ao administrador\)/,
    );
  });
  it("(falhava antes) sem o botão 'Trocar para Clicksign', a saída nunca manda usar esse botão", () => {
    for (const e of [
      "Contrato assinado não pode ser anexado agora: sem Clicksign em andamento",
      'new row violates row-level security policy for table "objects"',
      "erro desconhecido qualquer",
    ]) {
      const m = mensagemErroPapel(e, CAPTADOR);
      expect(m.saida).not.toMatch(/Trocar para Clicksign/);
      expect(m.saida).toMatch(/gestor/);
    }
  });
  it("com o botão disponível, a saída é 'Trocar para Clicksign'", () => {
    expect(
      mensagemErroPapel("Contrato assinado não pode ser anexado agora", GESTOR_CS).saida,
    ).toMatch(/Trocar para Clicksign/);
  });
  it("data e arquivo: texto simples com o que fazer; mensagem do banco nunca vai crua para a tela", () => {
    const d = mensagemErroPapel(
      "Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)",
    );
    expect(d.texto).toMatch(/data/);
    expect(d.saida).toMatch(/Corrija a data/);
    const a = mensagemErroPapel("Arquivo ausente ou formato inválido");
    expect(a.texto).toMatch(/não foi aceito/);
    expect(a.saida).toMatch(/PDF/);
    expect(mensagemErroPapel("Captação não disponível").saida).toMatch(/gestor/);
    expect(mensagemErroPapel("xyz interno 42P01").texto).not.toContain("42P01");
  });
});

describe("captacao-assinado-papel › chamada real (payload)", () => {
  beforeEach(() => {
    upload.mockReset().mockResolvedValue({ error: null });
    rpc.mockReset().mockResolvedValue({ error: null });
  });
  it("sobe o PDF no caminho da captação e chama exclusive_anexar_assinado_papel com as 4 chaves", async () => {
    const f = new File(["%PDF-1.4"], "contrato.pdf", { type: "application/pdf" });
    const path = await anexarAssinadoPapel(CAP, f, "2026-12-05");
    expect(path).toMatch(new RegExp(`^org-ficticia/${CAP}/[0-9a-f-]{36}\\.pdf$`));
    expect(upload).toHaveBeenCalledWith(path, f, { upsert: false, contentType: "application/pdf" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("exclusive_anexar_assinado_papel");
    expect(rpc.mock.calls[0][1]).toEqual({
      _id: CAP,
      _path: path,
      _file_name: "contrato.pdf",
      _signed_on: "2026-12-05",
    });
  });
  it("foto/JPG é recusada antes de subir; erro do banco é repassado", async () => {
    const jpg = new File(["x"], "foto.jpg", { type: "image/jpeg" });
    await expect(anexarAssinadoPapel(CAP, jpg, "2026-12-05")).rejects.toThrow(/PDF/);
    expect(upload).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ error: { message: "Informe a data de assinatura do contrato" } });
    const f = new File(["%PDF"], "c.pdf", { type: "application/pdf" });
    await expect(anexarAssinadoPapel(CAP, f, "2027-01-01")).rejects.toThrow(/Informe a data/);
  });
});

describe("captacao-assinado-papel › aviso durável (fila existente, sem navegador)", () => {
  it("(falhava antes) a tela NÃO dispara aviso: ele nasce na porta, no banco", () => {
    expect(ROTA).not.toContain('evento: "aprovada_papel"');
    expect(corpoDe("exclusive_anexar_assinado_papel")).toContain(
      "PERFORM public.exclusive_aviso_aprovada_papel(_id, _uid);",
    );
  });
  it("falha ao enfileirar não é engolida: a transação inteira pode ser desfeita", () => {
    const porta = corpoDe("exclusive_anexar_assinado_papel");
    expect(porta).toContain("PERFORM public.exclusive_aviso_aprovada_papel(_id, _uid);");
    expect(porta).not.toContain("EXCEPTION WHEN others THEN");
  });
  const linha = (o: Partial<PendenteWhats> = {}): PendenteWhats => ({
    id: 1,
    evento: "aprovada_papel",
    origem: "captacao",
    ref_id: CAP,
    rotulo: "Captação #0A1B2C3D",
    prazo: null,
    env_status: "papel",
    telefone: "15999990000",
    ativo: true,
    quer_whatsapp: true,
    is_test: false,
    ...o,
  });
  it("texto do WhatsApp do papel: código e link, sem dados do proprietário", () => {
    const t = textoWhatsClicksign(linha(), "https://exemplo.test");
    expect(t).toContain("Captação aprovada: contrato em papel");
    expect(t).toContain("Captação #0A1B2C3D");
    expect(t).toContain(`https://exemplo.test/exclusividades/${CAP}`);
  });
  it("rotina de 5 min: envia a quem quer, pula quem desligou o WhatsApp e, no retry, entrega uma vez só", async () => {
    let fila = [
      linha({ id: 1, telefone: "15999990001" }),
      linha({ id: 2, telefone: "15999990002", quer_whatsapp: false }),
      linha({ id: 3, telefone: "15999990003" }),
    ];
    const marcados: Array<[number, string]> = [];
    const db = {
      lembretePrazo: async () => 0,
      pendentes: async () => fila,
      marcar: async (id: number, r: "ok" | "ignorado" | "erro") => {
        marcados.push([id, r]);
        if (r !== "erro") fila = fila.filter((p) => p.id !== id);
      },
    };
    let falhaUma = true;
    const send = vi.fn(async (phone: string) => {
      if (phone.endsWith("0003") && falhaUma) {
        falhaUma = false;
        return false;
      }
      return true;
    });
    const r1 = await runClicksignAvisos(db, send, "https://exemplo.test");
    expect(r1).toMatchObject({ enviados: 1, ignorados: 1, falhas: 1 });
    const r2 = await runClicksignAvisos(db, send, "https://exemplo.test");
    expect(r2).toMatchObject({ enviados: 1, ignorados: 0, falhas: 0 });
    expect(send.mock.calls.filter(([p]) => p.endsWith("0001"))).toHaveLength(1);
    expect(send.mock.calls.filter(([p]) => p.endsWith("0002"))).toHaveLength(0);
    expect(send.mock.calls.filter(([p]) => p.endsWith("0003"))).toHaveLength(2);
    expect(marcados).toEqual([
      [1, "ok"],
      [2, "ignorado"],
      [3, "erro"],
      [3, "ok"],
    ]);
  });
});

describe("captacao-assinado-papel › banco", () => {
  it("histórico 'aprovar' da origem papel tem o texto combinado", () => {
    expect(ultimaDefinicao("exclusive_aprovar_auto").corpo).toContain(
      "WHEN 'papel' THEN 'Aprovada automaticamente: contrato assinado em papel anexado'",
    );
  });
  it("register_document: assinado do fluxo normal só pela porta (pilha) e com a regra única", () => {
    const ramo =
      corpoDe("exclusive_register_document")
        .split("ELSIF _kind = 'assinado' THEN")[1]
        ?.split("ELSIF")[0] ?? "";
    expect(ramo).toContain("GET DIAGNOSTICS _ctx = PG_CONTEXT;");
    expect(ramo).toContain("function public.exclusive_anexar_assinado_papel(uuid,text,text,date)");
    expect(ramo).toContain("public.exclusive_pode_anexar_papel(_id, auth.uid())");
  });
  it("regra única: em_assinatura, sem envelope ativo, captador ou exclusive_is_manager", () => {
    const r = corpoDe("exclusive_pode_anexar_papel");
    expect(r).toContain("c.status = 'em_assinatura'");
    expect(r).toContain("e.status IN ('sending', 'running')");
    expect(r).toContain("public.exclusive_is_manager(c.id, _actor)");
    expect(r).toContain("c.captor_id = _actor AND public.exclusive_can_view(c.id, _actor)");
  });
  it("rollback volta os corpos de produção e remove o que é novo (gatilho, aviso, fila)", () => {
    const rb = ler("docs/sql/rollback/20270316120000_captacao_assinado_papel.rollback.sql");
    for (const s of [
      "md5 produção 2b142e479000c160739463ea18a05ef2",
      "md5 produção 50b7daac6679a136851101d599d5af43",
      "md5 produção efcb7030ba549020c5c1d78b2e57ffcf",
      "DROP FUNCTION IF EXISTS public.exclusive_anexar_assinado_papel(uuid, text, text, date);",
      "DROP FUNCTION IF EXISTS public.exclusive_pode_anexar_papel(uuid, uuid);",
      "DROP FUNCTION IF EXISTS public.exclusive_aviso_aprovada_papel(uuid, uuid);",
      "DROP TRIGGER IF EXISTS clicksign_envelope_captacao_reserva ON public.clicksign_envelopes;",
      "DELETE FROM public.clicksign_whatsapp_fila WHERE evento = 'aprovada_papel' AND envelope_id IS NULL;",
      "DROP POLICY IF EXISTS exclusive_storage_papel_insert ON storage.objects;",
    ])
      expect(rb).toContain(s);
  });
});
