// B1 (cartão t_2f8dfddf): anexar o contrato assinado em PAPEL na captação normal. Dados fictícios.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
import { textoAvisoCaptacao } from "./captacao-auditoria";
import {
  bloqueioAnexoPapel,
  CAMINHO_ATE_APROVACAO,
  mensagemErroPapel,
  mostraCartaoPapel,
  OPCOES_ASSINATURA_CAPTACAO,
  type SituacaoPapel,
} from "./captacao-assinado-papel";
import { anexarAssinadoPapel } from "./exclusive-captures-db";

const ler = (p: string) => {
  try {
    return readFileSync(resolve(__dirname, "../..", p), "utf8");
  } catch {
    return "";
  }
};
const semComentario = (s: string) => s.replace(/--[^\n]*/g, "");
const ROTA = ler("src/routes/_authenticated/exclusividades.$id.tsx");
const ESCOLHA = ler("src/components/vendas/AssinaturaManualVenda.tsx");
const ENVIO = ler("src/components/exclusividades/ClicksignEnvio.tsx");
const CAP = "0a1b2c3d-0000-4000-8000-000000000001";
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

describe("captacao-assinado-papel › item 5: toda opção de 'Como vai ser assinado?' chega à aprovação", () => {
  it("as opções oferecidas na captação são exatamente as que têm caminho (clicksign e manual/papel)", () => {
    // O cartão da captação usa EscolhaAssinaturaVenda: tipo Modo = as opções do rádio.
    const modos = /type Modo = ([^;]+);/.exec(ESCOLHA)?.[1] ?? "";
    const oferecidas = [...modos.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(oferecidas).toEqual([...OPCOES_ASSINATURA_CAPTACAO].sort());
    expect(ENVIO).toContain("<EscolhaAssinaturaVenda");
    for (const o of OPCOES_ASSINATURA_CAPTACAO)
      expect(CAMINHO_ATE_APROVACAO[o].length).toBeGreaterThan(0);
  });
  it("Clicksign: o webhook (clicksign_attach_signed) aprova com exclusive_aprovar_auto('clicksign')", () => {
    expect(corpoDe("clicksign_attach_signed")).toContain(
      "PERFORM public.exclusive_aprovar_auto(_c.id, 'clicksign')",
    );
    expect(corpoDe("exclusive_aprovar_auto")).toMatch(/_origem NOT IN \([^)]*'clicksign'/);
  });
  it("Papel (falhava antes): existe a porta que anexa e aprova com exclusive_aprovar_auto('papel')", () => {
    const porta = corpoDe("exclusive_anexar_assinado_papel");
    expect(porta).toContain(
      "PERFORM public.exclusive_register_document(_id, 'assinado', 0, _path, _file_name)",
    );
    expect(porta).toContain("PERFORM public.exclusive_aprovar_auto(_id, 'papel')");
    expect(corpoDe("exclusive_aprovar_auto")).toMatch(/_origem NOT IN \([^)]*'papel'/);
  });
  it("Papel: depois da escolha, a tela mostra o cartão 'Anexar contrato assinado' para quem pode", () => {
    // Escolha aparece na 'enviada'; a opção manual leva a em_assinatura sem envelope = modo manual.
    expect(mostrarEscolhaCaptacao("enviada", null, true)).toBe(true);
    expect(modoAssinaturaCaptacao("em_assinatura", null)).toBe("manual");
    expect(mostraCartaoPapel(papel())).toBe(true);
    expect(ROTA).toContain("<CartaoAnexarPapel");
    expect(ROTA).toContain("anexarAssinadoPapel(id, arquivo, data)");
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

describe("captacao-assinado-papel › erro mostra a saída", () => {
  it("Clicksign em andamento / sem permissão do Storage -> saída 'Trocar para Clicksign' ou gestor", () => {
    for (const e of [
      "Contrato assinado não pode ser anexado agora: só com a captação em assinatura manual (papel), sem Clicksign em andamento",
      'new row violates row-level security policy for table "objects"',
    ]) {
      const m = mensagemErroPapel(e);
      expect(m.saida).toMatch(/Trocar para Clicksign/);
      expect(m.saida).toMatch(/gestor/);
    }
  });
  it("data inválida e arquivo recusado têm texto simples", () => {
    expect(
      mensagemErroPapel(
        "Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)",
      ).texto,
    ).toMatch(/data/);
    expect(mensagemErroPapel("Arquivo ausente ou formato inválido").texto).toMatch(/PDF/);
    expect(mensagemErroPapel("Captação não disponível").saida).toMatch(/gestor/);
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

describe("captacao-assinado-papel › aviso e banco", () => {
  it("aviso aprovada_papel: texto próprio, sem dados do proprietário, vai para a gestão", () => {
    const t = textoAvisoCaptacao({
      evento: "aprovada_papel",
      captureId: CAP,
      corretor: "Corretor Exemplo",
      motivo: null,
      appUrl: "https://exemplo.test",
    });
    expect(t.titulo).toBe("Captação aprovada (contrato em papel): confira (#0A1B2C3D)");
    expect(t.whatsapp).toContain("Corretor Exemplo");
    const srv = ler("src/lib/captacao-notifications.functions.ts");
    expect(srv).toContain('aprovada_papel: "aprovar"');
    expect(srv).toMatch(
      /AVISA_GESTAO = \(e: EventoCaptacao\) => e === "aprovada_manual" \|\| e === "aprovada_papel"/,
    );
  });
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
  it("rollback volta os corpos de produção e remove o que é novo", () => {
    const rb = ler("docs/sql/rollback/20270312120000_captacao_assinado_papel.rollback.sql");
    expect(rb).toContain("md5 produção 2b142e479000c160739463ea18a05ef2");
    expect(rb).toContain("md5 produção 50b7daac6679a136851101d599d5af43");
    expect(rb).toContain(
      "DROP FUNCTION IF EXISTS public.exclusive_anexar_assinado_papel(uuid, text, text, date);",
    );
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.exclusive_pode_anexar_papel(uuid, uuid);");
    expect(rb).toContain(
      "DROP POLICY IF EXISTS exclusive_storage_papel_insert ON storage.objects;",
    );
  });
});
