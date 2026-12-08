// Captador COM CRECI assina como CORRETOR (t_9e449a79, Denis 02/12/2026): testemunha 1 = gestor da
// equipe (ou gestor/TL escolhido), testemunha 2 = usuário da imobiliária OU pessoa avulsa (nome, CPF,
// e-mail). Sem CRECI e captador proprietário: como antes. Só mock: sem rede, dados fictícios.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../../supabase/functions/_shared/clicksign.ts";
import {
  handleSend,
  type SendDeps,
  testemunhasDoBanco,
} from "../../supabase/functions/clicksign-send/core.ts";
import {
  AVISO_EMAIL_AVULSA,
  avisoSemGestor,
  blocoCorretorContrato,
  corretorContratoAssina,
  fixarTestemunhasPdf,
  parseTestemunhas,
  sendDialogErrors,
  testemunhaManualErros,
  testemunhasParaPdf,
  usarTestemunhasAuto,
} from "./exclusive-clicksign";
import {
  emptyForm,
  fillExclusiveTemplate,
  type Capture,
  type ExclusiveUnit,
} from "./exclusive-captures";

const CAP = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const IMOB = "33333333-3333-4333-8333-333333333333";
const CAPTOR = "44444444-4444-4444-8444-444444444444";
const GESTOR = "66666666-6666-4666-8666-666666666666";
const TL = "77777777-7777-4777-8777-777777777777";
const DOC = "55555555-5555-4555-8555-555555555555";
const form = { proprietario_1: { nome_completo: "Ana Teste Silva", email: "ana@example.com" } };

/** Resposta do resolvedor (service_role, com e-mail) no modo novo: captador assina como Corretor. */
const resolverCaptador = (over: Record<string, unknown> = {}) => ({
  modo: "captador_corretor",
  ok: true,
  captador_nome: "Caio Comcreci",
  contrato: {
    id: CAPTOR,
    nome: "Caio Comcreci",
    email: "caio@example.com",
    cpf: "98765432100",
    creci: "55555-F",
    ok: true,
    origem: "captador",
  },
  corretor: { id: GESTOR, nome: "Gina Gestora", email: "gina@example.com", origem: "equipe" },
  gestor: { id: TL, nome: "Tiago Lider", email: "tiago@example.com", origem: "escolhido" },
  problemas: [],
  pdf_ok: true,
  ...over,
});
const avulsa = {
  id: null,
  nome: "Paula Avulsa Exemplo",
  email: "paula@example.com",
  origem: "manual",
};

type ImobSigner = { id: string; nome: string; email: string };
const VERA: ImobSigner = { id: IMOB, nome: "Vera Imobiliária", email: "vera@example.com" };
const CAIO_IMOB: ImobSigner = { id: CAPTOR, nome: "Caio Comcreci", email: "caio@example.com" };

function deps(
  raw: unknown,
  opts: { imob?: ImobSigner[]; testMode?: boolean; allow?: string[] } = {},
) {
  const posted: Array<{ key: string; body: unknown }> = [];
  let n = 0;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^https:\/\/[^/]+\/api\/v3/, "").replace(/[0-9a-f-]{36}/g, ":id");
    const key = `${init.method ?? "GET"} ${path}`;
    if (init.body && typeof init.body === "string")
      posted.push({ key, body: JSON.parse(init.body) });
    n += 1;
    return Response.json(
      { data: { id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` } },
      { status: 201 },
    );
  });
  const d: SendDeps = {
    actorId: "actor",
    fetch,
    authorize: vi.fn(async () => ORG),
    loadContext: vi.fn(async () => ({
      organizationId: ORG,
      form: { ...form, imovel: { bairro: "Centro" } },
      testemunhas: testemunhasDoBanco(raw),
      imobiliaria: opts.imob ?? [VERA],
      testMode: opts.testMode ?? false,
      allowlistSha256: opts.allow ?? [],
      deadlineDays: 30,
      token: "tok-fake",
      gerado: { id: DOC, fileName: "c.pdf" },
    })),
    loadPdf: vi.fn(async () => new TextEncoder().encode("%PDF-1.4 TESTE")),
    insertEnvelope: vi.fn(async () => "row-1"),
    updateEnvelope: vi.fn(async () => undefined),
    markSent: vi.fn(async () => undefined),
  };
  return { d, fetch, posted };
}

/** O que foi postado na Clicksign: e-mails, qualificações e o nome do envelope. */
const enviados = (posted: Array<{ key: string; body: unknown }>) => ({
  emails: posted
    .filter((p) => p.key === "POST /envelopes/:id/signers")
    .map((p) => (p.body as { data: { attributes: { email: string } } }).data.attributes.email),
  roles: posted
    .filter((p) => p.key === "POST /envelopes/:id/requirements")
    .map((p) => (p.body as { data: { attributes: { role?: string } } }).data.attributes.role)
    .filter(Boolean),
  envelope: (
    posted.find((p) => p.key === "POST /envelopes")?.body as
      { data: { attributes: { name: string } } } | undefined
  )?.data.attributes.name,
});
const linha = (d: SendDeps) =>
  (d.insertEnvelope as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
    signers: Array<{ papel: string; nome: string; email_sha256: string; cadastro?: boolean }>;
  };
const body = { capture_id: CAP, imobiliaria_ids: [IMOB] };

describe("envio Clicksign: captador COM CRECI assina como Corretor (t_9e449a79)", () => {
  it("com CRECI: captador = Corretor (real_estate_broker); testemunha 1 = gestor; testemunha 2 = usuário escolhido", async () => {
    const { d, posted } = deps(resolverCaptador());
    const r = await handleSend(d, body);
    expect(r.status).toBe(200);
    expect(r.body.signers).toBe(5);
    expect(linha(d).signers.map((s) => [s.papel, s.nome])).toEqual([
      ["proprietario_1", "Ana Teste Silva"],
      ["corretor", "Caio Comcreci"],
      ["imobiliaria", "Vera Imobiliária"],
      ["testemunha", "Gina Gestora"],
      ["testemunha", "Tiago Lider"],
    ]);
    const { emails, roles } = enviados(posted);
    expect(emails).toEqual([
      "ana@example.com",
      "caio@example.com",
      "vera@example.com",
      "gina@example.com",
      "tiago@example.com",
    ]);
    // O captador entra UMA vez, como parte (Corretor), nunca como testemunha.
    expect(emails.filter((e) => e === "caio@example.com")).toHaveLength(1);
    expect(roles).toEqual(["contractor", "real_estate_broker", "contractee", "witness", "witness"]);
  });

  it("testemunha 2 avulsa (nome, CPF, e-mail digitados) vai como testemunha", async () => {
    const { d, posted } = deps(resolverCaptador({ gestor: avulsa }));
    const r = await handleSend(d, body);
    expect(r.status).toBe(200);
    expect(linha(d).signers[4]).toMatchObject({
      papel: "testemunha",
      nome: "Paula Avulsa Exemplo",
      email_sha256: await sha256Hex("paula@example.com"),
    });
    expect(enviados(posted).roles).toEqual([
      "contractor",
      "real_estate_broker",
      "contractee",
      "witness",
      "witness",
    ]);
  });

  it("nome do envelope usa o CAPTADOR (não a testemunha 1) e o modo teste mantém o prefixo e a allowlist", async () => {
    const emails = [
      "ana@example.com",
      "caio@example.com",
      "vera@example.com",
      "gina@example.com",
      "tiago@example.com",
    ];
    // Allowlist sem o captador: bloqueia (agora ele também recebe o link).
    const semCaio = await Promise.all(
      emails.filter((e) => e !== "caio@example.com").map(sha256Hex),
    );
    const b = deps(resolverCaptador(), { testMode: true, allow: semCaio });
    const r1 = await handleSend(b.d, body);
    expect(r1.status).toBe(422);
    expect(b.fetch).not.toHaveBeenCalled();
    const todos = await Promise.all(emails.map(sha256Hex));
    const a = deps(resolverCaptador(), { testMode: true, allow: todos });
    const r2 = await handleSend(a.d, body);
    expect(r2).toMatchObject({ status: 200, body: { is_test: true } });
    const nome = enviados(a.posted).envelope ?? "";
    expect(nome.startsWith("TESTE - ")).toBe(true);
    expect(nome).toContain("Caio Comcreci");
    expect(nome).not.toContain("Gina Gestora");
  });

  it("ausência de gestor (testemunha 1): 422 com o motivo do banco e nada vai à Clicksign", async () => {
    const problema =
      "Testemunha 1: o captador não está em nenhuma equipe com líder. Escolha um gestor ou team leader desta imobiliária";
    const { d, fetch } = deps(
      resolverCaptador({
        ok: false,
        corretor: { id: null, nome: "", email: "", ok: false },
        problemas: [problema],
      }),
    );
    const r = await handleSend(d, body);
    expect(r.status).toBe(422);
    expect(r.body.details).toEqual([problema]);
    expect(fetch).not.toHaveBeenCalled();
    expect(d.insertEnvelope).not.toHaveBeenCalled();
  });

  it("modo novo sem o captador (contrato) na resposta: fail-closed (422)", async () => {
    const { d, fetch } = deps(resolverCaptador({ contrato: null }));
    const r = await handleSend(d, body);
    expect(r.status).toBe(422);
    expect(r.body.details).toEqual(["Corretor do contrato: não definido"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("captador marcado também 'pela imobiliária' assina uma vez só; como ÚNICO 'pela imobiliária' trava", async () => {
    const a = deps(resolverCaptador(), { imob: [VERA, CAIO_IMOB] });
    const r = await handleSend(a.d, { capture_id: CAP, imobiliaria_ids: [IMOB, CAPTOR] });
    expect(r.status).toBe(200);
    expect(enviados(a.posted).emails.filter((e) => e === "caio@example.com")).toHaveLength(1);
    const b = deps(resolverCaptador(), { imob: [VERA, CAIO_IMOB] });
    const r2 = await handleSend(b.d, { capture_id: CAP, imobiliaria_ids: [CAPTOR] });
    expect(r2.status).toBe(422);
    const msg = String((r2.body.details as string[])[0]);
    expect(msg).toMatch(/Caio Comcreci já assina como Corretor/);
    expect(msg).not.toMatch(/não tem CRECI/);
    expect(b.fetch).not.toHaveBeenCalled();
  });

  it("avulsa com o e-mail do captador ou do proprietário: recusa (mesma pessoa duas vezes)", async () => {
    for (const email of ["caio@example.com", "ana@example.com"]) {
      const { d, fetch } = deps(resolverCaptador({ gestor: { ...avulsa, email } }));
      const r = await handleSend(d, body);
      expect(r.status).toBe(422);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("PDF gerado antes (com o captador como testemunha): 422 pedindo gerar de novo", async () => {
    const { d, fetch } = deps(resolverCaptador({ pdf_ok: false }));
    const r = await handleSend(d, body);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("testemunhas:pdf");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sem CRECI: como antes (gestor/TL = Corretor, captador = testemunha 1, testemunha 2 digitada)", async () => {
    const { d, posted } = deps({
      modo: "sem_creci",
      ok: true,
      captador_nome: "Carla Semcreci",
      corretor: { id: "c1", nome: "Carla Semcreci", email: "carla@example.com" },
      gestor: { id: null, nome: "Paula Exemplo", email: "paula@example.com", origem: "manual" },
      contrato: { id: GESTOR, nome: "Gina Gestora", email: "gina@example.com", creci: "12345-F" },
      problemas: [],
      pdf_ok: true,
    });
    const r = await handleSend(d, body);
    expect(r.status).toBe(200);
    expect(linha(d).signers.map((s) => [s.papel, s.nome])).toEqual([
      ["proprietario_1", "Ana Teste Silva"],
      ["corretor", "Gina Gestora"],
      ["imobiliaria", "Vera Imobiliária"],
      ["testemunha", "Carla Semcreci"],
      ["testemunha", "Paula Exemplo"],
    ]);
    // Nome do documento: o captador (como antes), não o gestor do contrato.
    expect(enviados(posted).envelope).toContain("Carla Semcreci");
  });

  it("captador proprietário: como antes (assina como proprietário; 2 testemunhas digitadas; sem Corretor)", async () => {
    const { d, posted } = deps({
      modo: "padrao",
      ok: true,
      captador_proprietario: true,
      captador_nome: "Ana Teste Silva",
      corretor: { id: null, nome: "Tina Digitada", email: "tina@example.com", origem: "manual" },
      gestor: { id: null, nome: "Paula Exemplo", email: "paula@example.com", origem: "manual" },
      problemas: [],
      pdf_ok: true,
    });
    const r = await handleSend(d, body);
    expect(r.status).toBe(200);
    expect(linha(d).signers.map((s) => s.papel)).toEqual([
      "proprietario_1",
      "imobiliaria",
      "testemunha",
      "testemunha",
    ]);
    expect(enviados(posted).roles).not.toContain("real_estate_broker");
    // O nome do documento traz o captador, não a testemunha digitada.
    expect(enviados(posted).envelope).not.toContain("Tina Digitada");
  });
});

/** Resposta da tela (exclusive_testemunhas, sem e-mail) no modo novo. */
const tela = (over: Record<string, unknown> = {}) => ({
  modo: "captador_corretor",
  aplica: true,
  captador_nome: "Caio Comcreci",
  contrato: {
    id: CAPTOR,
    nome: "Caio Comcreci",
    cpf: "98765432100",
    creci: "55555-F",
    ok: true,
    falta: [],
    origem: "captador",
  },
  corretor: {
    id: GESTOR,
    nome: "Gina Gestora",
    cpf: "52998224725",
    ok: true,
    falta: [],
    origem: "equipe",
  },
  gestor: {
    id: null,
    nome: "Paula Avulsa Exemplo",
    cpf: "39053344705",
    ok: true,
    falta: [],
    origem: "manual",
  },
  manual: { nome: "Paula Avulsa Exemplo", cpf: "39053344705", email: "paula@example.com" },
  gestor_equipe: { id: GESTOR, nome: "Gina Gestora" },
  motivo: null,
  escolhido: false,
  problemas: [],
  ok: true,
  pdf_gerado: true,
  pdf_ok: true,
  pode_gerir: true,
  dados: "abc",
  ...over,
});

describe("tela: captador com CRECI como Corretor", () => {
  it("lê o modo novo; o captador assina como Corretor; bloco corretor do PDF = captador", () => {
    const t = parseTestemunhas(tela())!;
    expect(t.modo).toBe("captador_corretor");
    expect(t.contrato?.nome).toBe("Caio Comcreci");
    expect(t.captadorNome).toBe("Caio Comcreci");
    expect(corretorContratoAssina(t)).toBe(true);
    expect(
      blocoCorretorContrato(t, { nome: "Caio Comcreci", cpf: "98765432100", creci: "55555-F" }),
    ).toEqual({ broker_name: "Caio Comcreci", broker_cpf: "98765432100", broker_creci: "55555-F" });
  });

  it("PDF: testemunha 1 = gestor, testemunha 2 = avulsa (nome + CPF; RG em branco)", () => {
    const t = parseTestemunhas(tela())!;
    expect(usarTestemunhasAuto(t)).toBe(true);
    const pdf = testemunhasParaPdf(
      {
        testemunha_1: { nome: "x", rg: "1", cpf: "1" },
        testemunha_2: { nome: "y", rg: "", cpf: "" },
      },
      t,
    );
    expect(pdf.testemunha_1).toEqual({ nome: "Gina Gestora", rg: "", cpf: "52998224725" });
    expect(pdf.testemunha_2).toEqual({ nome: "Paula Avulsa Exemplo", rg: "", cpf: "39053344705" });
  });

  it("fixar o PDF: _corretor = testemunha 1 (gestor), _gestor = null quando a 2 é avulsa", async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({
      data: null,
      error: null,
    }));
    const db = { rpc } as unknown as Parameters<typeof fixarTestemunhasPdf>[0];
    await fixarTestemunhasPdf(db, CAP, parseTestemunhas(tela())!, "p.pdf");
    expect(rpc).toHaveBeenCalledWith("exclusive_testemunhas_fixar", {
      _id: CAP,
      _corretor: GESTOR,
      _gestor: null,
      _path: "p.pdf",
      _dados: "abc",
    });
  });

  it("avulsa: valida nome com sobrenome, CPF, e-mail; não pode ser o captador, proprietário nem a testemunha 1", () => {
    const t = parseTestemunhas(tela())!;
    const donos = ["11144477735"];
    expect(
      testemunhaManualErros({ nome: "Joao", cpf: "12345678900", email: "x" }, t, { donos }),
      // t_e0053841 (F4): a testemunha digitada não pede mais CPF (a Clicksign pede ao assinar).
    ).toEqual(["nome com sobrenome", "e-mail válido"]);
    expect(
      testemunhaManualErros({ nome: "Caio C", cpf: "987.654.321-00", email: "c@x.com" }, t, {
        donos,
      }),
    ).toContain("ser outra pessoa (não pode ser o captador, que assina como Corretor)");
    expect(
      testemunhaManualErros({ nome: "Gina G", cpf: "529.982.247-25", email: "g@x.com" }, t, {
        donos,
      }),
    ).toContain("ser outra pessoa (não pode ser a testemunha 1)");
    expect(
      testemunhaManualErros({ nome: "Ana T", cpf: "111.444.777-35", email: "a@x.com" }, t, {
        donos,
      }),
    ).toContain("ser outra pessoa (não pode ser proprietário do imóvel)");
    expect(
      testemunhaManualErros({ nome: "Paula Avulsa", cpf: "390.533.447-05", email: "p@x.com" }, t, {
        donos,
      }),
    ).toEqual([]);
    expect(AVISO_EMAIL_AVULSA).toMatch(/confira o e-mail/i);
  });

  it("sem gestor da equipe: aviso claro para escolher a testemunha 1", () => {
    const t = parseTestemunhas(
      tela({
        corretor: { id: "", nome: "", ok: false, falta: ["não definida"] },
        motivo: "corretor_e_lider",
        ok: false,
        problemas: ["Testemunha 1: o captador é o próprio líder da equipe."],
      }),
    )!;
    expect(avisoSemGestor(t)).toMatch(/testemunha 1/i);
    expect(usarTestemunhasAuto(t)).toBe(false);
  });

  it("botão de envio: captador como único 'pela imobiliária' trava; testemunha marcada pela imobiliária trava", () => {
    const t = parseTestemunhas(
      tela({ gestor: { id: TL, nome: "Tiago Lider", ok: true, falta: [], origem: "escolhido" } }),
    )!;
    expect(sendDialogErrors({ form, imobiliariaIds: [CAPTOR], testemunhas: t })).toEqual([
      "Caio Comcreci já assina como Corretor. Escolha outra pessoa para assinar pela imobiliária.",
    ]);
    expect(sendDialogErrors({ form, imobiliariaIds: [IMOB, CAPTOR], testemunhas: t })).toEqual([]);
    expect(
      sendDialogErrors({ form, imobiliariaIds: [IMOB, TL], testemunhas: t }).join(" "),
    ).toMatch(/já é testemunha/);
  });
});

// ---------- PDF real (modelo original, fora do git) + lista de signatários em modo teste ----------
const base = "assets/exclusividade/remax-padrao.pdf";
const unit: ExclusiveUnit = {
  id: "u1",
  nome: "Unidade Teste",
  creci: "99999-J",
  razao_social: "TESTE NEGÓCIOS IMOBILIÁRIOS LTDA",
  endereco: "Rua Exemplo, 100 - Centro",
  cidade: "Sorocaba",
  estado: "São Paulo",
  cnpj: "11.222.333/0001-81",
  nome_comercial: "RE/MAX TESTE",
  legacy_template: null,
  contrato_antigo: false,
  ativo: true,
};

describe("PDF do contrato com CRECI (modelo real)", () => {
  it.skipIf(!existsSync(base))(
    "bloco Corretor = captador (nome, CRECI, CPF); testemunhas = gestor e avulsa",
    async () => {
      const t = parseTestemunhas(tela())!;
      const captura = {
        id: "c1",
        template: "remax-padrao",
        unit_id: "u1",
        form_data: emptyForm(),
        broker_name: "Caio Comcreci",
        broker_cpf: "98765432100",
        broker_creci: "55555-F",
        created_on_sp: "2026-12-02",
      } as unknown as Capture;
      const bloco = blocoCorretorContrato(t, {
        nome: "Caio Comcreci",
        cpf: "98765432100",
        creci: "55555-F",
      });
      const montar = (flatten: boolean) =>
        fillExclusiveTemplate(
          new Uint8Array(readFileSync(base)),
          { ...captura, form_data: testemunhasParaPdf(captura.form_data, t), ...bloco },
          flatten,
          "2026-12-02",
          unit,
        );
      const { PDFDocument } = await import("pdf-lib");
      const f = (await PDFDocument.load(await montar(false))).getForm();
      expect(f.getTextField("NaGme").getText()).toBe("Caio Comcreci");
      expect(f.getTextField("kgmf").getText()).toBe("55555-F");
      expect(f.getTextField("NameGF").getText()).toBe("98765432100");
      expect(f.getTextField("NamGFe").getText()).toBe("Gina Gestora");
      expect(f.getTextField("Individual TaxpaGFByer Registry").getText()).toBe("52998224725");
      expect(f.getTextField("NamDe").getText()).toBe("Paula Avulsa Exemplo");
      expect(f.getTextField("Individual Taxpayer Registry").getText()).toBe("39053344705");
      const out = process.env.CAPTADOR_CORRETOR_OUT;
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, "contrato-com-creci-TESTE.pdf"), await montar(true));
        // Lista de signatários que iria para a Clicksign em modo teste (dados fictícios).
        const lista: unknown[] = [];
        for (const [cenario, raw] of [
          ["com_creci_testemunha2_avulsa", resolverCaptador({ gestor: avulsa })],
          ["com_creci_testemunha2_usuario", resolverCaptador()],
        ] as const) {
          const emails = [
            "ana@example.com",
            "caio@example.com",
            "vera@example.com",
            "gina@example.com",
            (raw.gestor as { email: string }).email,
          ];
          const a = deps(raw, { testMode: true, allow: await Promise.all(emails.map(sha256Hex)) });
          const r = await handleSend(a.d, body);
          const e = enviados(a.posted);
          lista.push({
            cenario,
            status: r.status,
            envelope: e.envelope,
            signatarios: linha(a.d).signers.map((s, i) => ({
              papel: s.papel,
              nome: s.nome,
              email: e.emails[i],
              qualificacao: e.roles[i],
            })),
          });
        }
        writeFileSync(join(out, "signatarios-modo-teste.json"), JSON.stringify(lista, null, 2));
      }
    },
  );
});
