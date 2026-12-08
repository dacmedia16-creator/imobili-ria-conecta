import { describe, expect, it, vi } from "vitest";
import { escolherDataBase, REGRA_DATA_BASE } from "./captacao-data-base";
import { montarLeituraAuto, sha256Hex } from "./captacao-auto-leitura";
import { gravarLeituraAuto, lerRegistroNoServidor } from "./captacao-auto-leitura.server";
import { dataAssinaturaClicksign, registroAssinaturas } from "./clicksign-data-assinatura";
import { buildSignedContractPrompt, sanitizeSignedContractAi } from "./exclusive-captures-ai";

// Aprovação automática da captação manual — F1 "medir" (SPEC t_29c5d321 T1–T3; cartão t_5e4d5f24).
// Trechos no formato real do log da Clicksign, com nomes fictícios.
const CAB =
  "Datas e horários em GMT -03:00 Brasilia Log gerado em 09 de outubro de 2026. Clicksign";
const FIM_OK =
  "09 out 2026, 12:07:00 Processo de assinatura finalizado automaticamente. Motivo: finalização automática após a última assinatura habilitada.";
const FIM_LIMITE =
  "20 set 2026, 00:00:00 Processo de assinatura finalizado automaticamente. Motivo: data limite para assinatura foi atingida.";
const ASS = (d: string) =>
  `${d}, 10:00:00 Fulana Ficticia assinou como contratante. Pontos de autenticação`;

describe("T1 leitor do registro de assinaturas (rodadas e data limite)", () => {
  it("1 rodada finalizada: rodadas=1, data = a mesma de dataAssinaturaClicksign", () => {
    const t = [CAB, ASS("08 out 2026"), ASS("09 out 2026"), FIM_OK].join("\n");
    const r = registroAssinaturas(t, "2026-10-29");
    expect(r).toEqual({
      temRegistro: true,
      data: "2026-10-09",
      rodadas: 1,
      dataLimite: false,
      assinaturas: 2,
    });
    const l = dataAssinaturaClicksign(t, "2026-10-29");
    expect(l.ok && l.data).toBe(r.data);
  });

  it("2 rodadas finalizadas: rodadas=2", () => {
    const t = [
      CAB,
      ASS("02 set 2026"),
      FIM_OK.replace("09 out", "03 set"),
      ASS("08 out 2026"),
      FIM_OK,
    ].join("\n");
    expect(registroAssinaturas(t, "2026-10-29")).toMatchObject({ rodadas: 2, dataLimite: false });
  });

  it("data limite atingida: dataLimite=true e data NÃO preenchida", () => {
    const t = [CAB, ASS("10 set 2026"), FIM_LIMITE].join("\n");
    expect(registroAssinaturas(t, "2026-10-29")).toEqual({
      temRegistro: true,
      data: null,
      rodadas: 1,
      dataLimite: true,
      assinaturas: 1,
    });
  });

  it("PDF sem registro (papel digitalizado): temRegistro=false", () => {
    const r = registroAssinaturas(
      "CONTRATO DE EXCLUSIVIDADE. Sorocaba, 03 de agosto de 2026. Assinaturas.",
      "2026-10-29",
    );
    expect(r).toMatchObject({ temRegistro: false, data: null, rodadas: 0 });
  });
});

describe("T2 IA do contrato assinado: data_inicio e sinais", () => {
  it("o prompt pede os 5 campos novos", () => {
    const p = buildSignedContractPrompt();
    for (const k of [
      "data_inicio",
      "data_manuscrita",
      "eh_contrato",
      "legivel",
      "assinatura_proprietario",
    ])
      expect(p).toContain(`"${k}"`);
  });

  it("data_inicio válida entra; inválida ou absurda é descartada; data_assinatura continua igual", () => {
    const ok = sanitizeSignedContractAi(
      {
        data_assinatura: "2026-06-02",
        data_inicio: "2026-06-10",
        data_manuscrita: true,
        legivel: true,
      },
      "2026-10-08",
    );
    expect(ok.data_assinatura).toBe("2026-06-02");
    expect(ok.sinais).toEqual({ data_inicio: "2026-06-10", data_manuscrita: true, legivel: true });
    expect(
      sanitizeSignedContractAi({ data_inicio: "2026-02-30" }, "2026-10-08").sinais,
    ).toBeUndefined();
    expect(
      sanitizeSignedContractAi({ data_inicio: "2030-01-01" }, "2026-10-08").sinais,
    ).toBeUndefined();
    // início pouco à frente (vigência ainda não começou) é aceito
    expect(sanitizeSignedContractAi({ data_inicio: "2026-11-01" }, "2026-10-08").sinais).toEqual({
      data_inicio: "2026-11-01",
    });
  });

  it("booleanos só quando a IA respondeu booleano (texto 'sim' não vale)", () => {
    const v = sanitizeSignedContractAi(
      { eh_contrato: "sim", assinatura_proprietario: false, legivel: null },
      "2026-10-08",
    );
    expect(v.sinais).toEqual({ assinatura_proprietario: false });
  });
});

describe("T3 regra da data base num ponto único", () => {
  it("vigente = última assinatura do registro (confirmada por Denis 08/12)", () => {
    expect(REGRA_DATA_BASE).toBe("ultima_assinatura_registro");
    expect(escolherDataBase({ data_registro: "2026-10-09", data_corpo: "2026-10-01" })).toEqual({
      data_base: "2026-10-09",
      data_fonte: "registro",
    });
  });
  it("sem registro (papel/foto) -> data do corpo", () => {
    expect(escolherDataBase({ data_registro: null, data_corpo: "2026-10-01" })).toEqual({
      data_base: "2026-10-01",
      data_fonte: "corpo",
    });
  });
  it("regra alternativa corpo_contrato inverte a prioridade", () => {
    expect(
      escolherDataBase({ data_registro: "2026-10-09", data_corpo: "2026-10-01" }, "corpo_contrato"),
    ).toEqual({ data_base: "2026-10-01", data_fonte: "corpo" });
  });
  it("nenhuma data -> null (vira trava a no banco)", () => {
    expect(escolherDataBase({})).toEqual({ data_base: null, data_fonte: null });
  });
});

describe("montarLeituraAuto: o que vai para o banco", () => {
  const ia = sanitizeSignedContractAi(
    {
      proprietario_1: { nome_completo: "Maria Ficticia", cpf: "111.444.777-35" },
      imovel: { endereco: "Rua Ficticia, 10" },
      prazo_dias: 180,
      comissao_percentual: "6",
      data_assinatura: "2026-10-01",
      data_manuscrita: true,
      eh_contrato: true,
    },
    "2026-10-29",
  );
  it("registro + IA: data do registro, flags do registro e sinais da IA; nenhum nome", () => {
    const l = montarLeituraAuto({
      sha256: "a".repeat(64),
      registro: {
        temRegistro: true,
        data: "2026-10-09",
        rodadas: 2,
        dataLimite: false,
        assinaturas: 3,
      },
      ia,
    });
    expect(l).toMatchObject({
      arquivo_sha256: "a".repeat(64),
      data_corpo: "2026-10-01",
      data_registro: "2026-10-09",
      data_base: "2026-10-09",
      data_fonte: "registro",
      registro_lido: true,
      rodadas: 2,
      envelope_incompleto: false,
      data_manuscrita: true,
      eh_contrato: true,
      prazo_dias: 180,
      comissao: "6",
      cpfs: ["111.444.777-35"],
    });
    expect(JSON.stringify(l)).not.toContain("Maria");
  });
  it("foto (sem registro): data do corpo, rodadas/envelope nulos", () => {
    const l = montarLeituraAuto({ sha256: "zz", registro: null, ia });
    expect(l).toMatchObject({
      arquivo_sha256: null,
      data_base: "2026-10-01",
      data_fonte: "corpo",
      registro_lido: false,
      rodadas: null,
      envelope_incompleto: null,
    });
  });
  it("IA falhou e PDF sem registro: tudo nulo (trava a/b no banco)", () => {
    const l = montarLeituraAuto({ sha256: null, registro: null, ia: null });
    expect(l).toMatchObject({ data_base: null, data_fonte: null, prazo_dias: null, cpfs: [] });
  });
  it("sha256Hex = SHA-256 conhecido", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("T1 no servidor: pdfjs lê um PDF de verdade sem Web Worker", () => {
  it("PDF com o log da Clicksign (gerado aqui, nomes fictícios) -> data da última assinatura", async () => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    const linhas = [
      "Datas e horarios em GMT -03:00 Brasilia. Clicksign",
      "08 out 2026, 10:00:00 Fulana Ficticia assinou como contratante. Pontos de autenticacao",
      "09 out 2026, 11:00:00 Ciclano Ficticio assinou como testemunha. Pontos de autenticacao",
      "09 out 2026, 12:07:00 Processo de assinatura finalizado automaticamente. Motivo: ok.",
    ];
    linhas.forEach((t, i) => page.drawText(t, { x: 20, y: 760 - i * 20, size: 9, font }));
    const bytes = new Uint8Array(await doc.save());
    expect(await lerRegistroNoServidor(bytes, "2026-10-29")).toMatchObject({
      temRegistro: true,
      data: "2026-10-09",
      rodadas: 1,
      dataLimite: false,
    });
  });
  it("arquivo que não é PDF -> null (sem lançar)", async () => {
    expect(await lerRegistroNoServidor(new Uint8Array([1, 2, 3]), "2026-10-29")).toBeNull();
  });
});

// Cliente supabase falso: só o necessário para o caminho do servidor.
function supabaseFalso(opts: { doc?: { id: string } | null; bytes?: Uint8Array | null }) {
  const eqs: Array<[string, unknown]> = [];
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => (eqs.push([k, v]), q),
    maybeSingle: async () => ({ data: opts.doc ?? null, error: null }),
  };
  return {
    eqs,
    client: {
      from: () => q,
      storage: {
        from: () => ({
          download: async () => ({
            data: opts.bytes ? new Blob([new Uint8Array(opts.bytes)]) : null,
            error: null,
          }),
        }),
      },
    } as never,
  };
}

describe("server: gravarLeituraAuto (leitura só pelo servidor, T10 lado TS)", () => {
  it("baixa pela RLS do usuário, lê o registro do PDF e grava com o JSON montado", async () => {
    const bytes = new TextEncoder().encode("pdf ficticio");
    const s = supabaseFalso({ doc: { id: "doc-1" }, bytes });
    const gravar = vi.fn().mockResolvedValue({ error: null });
    const lerRegistro = vi.fn().mockResolvedValue({
      temRegistro: true,
      data: "2026-10-09",
      rodadas: 1,
      dataLimite: false,
      assinaturas: 2,
    });
    const r = await gravarLeituraAuto(
      s.client,
      { captureId: "cap-1", storagePath: "org/cap/x.pdf", ia: null, hoje: "2026-10-29" },
      { gravar, lerRegistro },
    );
    expect(r).toEqual({ ok: true });
    expect(s.eqs).toEqual([
      ["capture_id", "cap-1"],
      ["storage_path", "org/cap/x.pdf"],
      ["kind", "assinado"],
    ]);
    expect(lerRegistro).toHaveBeenCalledOnce();
    const arg = gravar.mock.calls[0][0];
    expect(arg.captureId).toBe("cap-1");
    expect(arg.documentId).toBe("doc-1");
    expect(arg.json).toMatchObject({
      data_base: "2026-10-09",
      data_fonte: "registro",
      arquivo_sha256: await sha256Hex(bytes),
    });
  });
  it("foto não passa pelo leitor de PDF", async () => {
    const s = supabaseFalso({ doc: { id: "d" }, bytes: new Uint8Array([1, 2]) });
    const lerRegistro = vi.fn();
    const gravar = vi.fn().mockResolvedValue({ error: null });
    await gravarLeituraAuto(
      s.client,
      { captureId: "c", storagePath: "o/c/x.jpg", ia: null, hoje: "2026-10-29" },
      { gravar, lerRegistro },
    );
    expect(lerRegistro).not.toHaveBeenCalled();
    expect(gravar.mock.calls[0][0].json).toMatchObject({ registro_lido: false });
  });
  it("documento fora do alcance do usuário (RLS) -> não grava nada", async () => {
    const s = supabaseFalso({ doc: null });
    const gravar = vi.fn();
    expect(
      await gravarLeituraAuto(
        s.client,
        { captureId: "c", storagePath: "o/c/x.pdf", ia: null, hoje: "2026-10-29" },
        { gravar },
      ),
    ).toEqual({ ok: false });
    expect(gravar).not.toHaveBeenCalled();
  });
  it("erro do banco ao gravar -> ok:false sem lançar (a leitura da tela continua)", async () => {
    const s = supabaseFalso({ doc: { id: "d" }, bytes: new Uint8Array([1]) });
    const r = await gravarLeituraAuto(
      s.client,
      { captureId: "c", storagePath: "o/c/x.png", ia: null, hoje: "2026-10-29" },
      { gravar: vi.fn().mockResolvedValue({ error: { message: "x" } }) },
    );
    expect(r).toEqual({ ok: false });
  });
});
