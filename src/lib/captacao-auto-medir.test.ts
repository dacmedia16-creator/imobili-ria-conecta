import { describe, expect, it, vi } from "vitest";
import { escolherDataBase, REGRA_DATA_BASE } from "./captacao-data-base";
import { estadoRegistro, montarLeituraAuto, sha256Hex } from "./captacao-auto-leitura";
import { gravarLeituraAuto, lerRegistroNoServidor } from "./captacao-auto-leitura.server";
import { dataAssinaturaClicksign, registroAssinaturas } from "./clicksign-data-assinatura";
import { buildSignedContractPrompt, sanitizeSignedContractAi } from "./exclusive-captures-ai";
import { respostaContratoAssinado } from "./exclusive-captures-ai.functions";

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

  it("Clicksign expirado sem assinatura parseável e com data no corpo permanece incompleto (G2)", () => {
    const r = registroAssinaturas(
      [CAB, "Sorocaba, 01 de outubro de 2026", FIM_LIMITE].join("\n"),
      "2026-10-29",
    );
    expect(r).toMatchObject({
      temRegistro: true,
      data: null,
      rodadas: 1,
      dataLimite: true,
      assinaturas: 0,
    });
    const l = montarLeituraAuto({
      sha256: null,
      pdfLido: true,
      registro: r,
      ia: sanitizeSignedContractAi({ data_assinatura: "2026-10-01" }, "2026-10-29"),
    });
    expect(l).toMatchObject({
      data_base: null,
      data_fonte: null,
      registro_lido: true,
      envelope_incompleto: true,
    });
    const j = JSON.stringify(l);
    expect(j).toContain('"envelope_incompleto":true');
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
    expect(
      escolherDataBase({
        data_registro: "2026-10-09",
        data_corpo: "2026-10-01",
        estado_registro: "ausente",
      }),
    ).toEqual({
      data_base: "2026-10-09",
      data_fonte: "registro",
    });
  });
  it("ausência confirmada de registro (papel/foto) -> data do corpo", () => {
    expect(
      escolherDataBase({
        data_registro: null,
        data_corpo: "2026-10-01",
        estado_registro: "ausente",
      }),
    ).toEqual({
      data_base: "2026-10-01",
      data_fonte: "corpo",
    });
  });
  it("registro PRESENTE sem data confiável (incompleto) -> corpo NÃO vale (sem data base)", () => {
    expect(
      escolherDataBase({
        data_registro: null,
        data_corpo: "2026-10-01",
        estado_registro: "incompleto",
      }),
    ).toEqual({ data_base: null, data_fonte: null });
  });
  it("falha de leitura do PDF não é papel/foto -> corpo NÃO vale (sem data base)", () => {
    expect(
      escolherDataBase({
        data_registro: null,
        data_corpo: "2026-10-01",
        estado_registro: "falha_leitura",
      }),
    ).toEqual({ data_base: null, data_fonte: null });
  });
  it("regra alternativa corpo_contrato inverte a prioridade", () => {
    expect(
      escolherDataBase(
        { data_registro: "2026-10-09", data_corpo: "2026-10-01", estado_registro: "ausente" },
        "corpo_contrato",
      ),
    ).toEqual({ data_base: "2026-10-01", data_fonte: "corpo" });
  });
  it("nenhuma data -> null (vira trava a no banco)", () => {
    expect(escolherDataBase({})).toEqual({ data_base: null, data_fonte: null });
  });
});

describe("estadoRegistro: papel/foto vs registro incompleto vs falha de leitura", () => {
  const ok = {
    temRegistro: true,
    data: "2026-10-09",
    rodadas: 1,
    dataLimite: false,
    assinaturas: 2,
  };
  it("foto/papel (não é PDF) -> ausente", () => {
    expect(estadoRegistro(null, null)).toBe("ausente");
  });
  it("PDF lido sem registro (papel digitalizado) -> ausente (confirmado)", () => {
    expect(estadoRegistro(true, { ...ok, temRegistro: false, data: null, rodadas: 0 })).toBe(
      "ausente",
    );
  });
  it("PDF lido com registro mas sem data confiável -> incompleto", () => {
    expect(estadoRegistro(true, { ...ok, data: null, dataLimite: true })).toBe("incompleto");
  });
  it("PDF lido com registro e data -> não é incompleto (a data do registro manda)", () => {
    expect(estadoRegistro(true, ok)).toBe("ausente");
  });
  it("leitor de PDF falhou -> falha_leitura", () => {
    expect(estadoRegistro(false, null)).toBe("falha_leitura");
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
  it("PDF finalizado (registro + IA): data do registro, flags do registro e sinais da IA; nenhum nome", () => {
    const l = montarLeituraAuto({
      sha256: "a".repeat(64),
      pdfLido: true,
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
      pdf_lido: true,
      registro_lido: true,
      rodadas: 2,
      envelope_incompleto: false,
      data_manuscrita: true,
      eh_contrato: true,
      prazo_dias: 180,
      comissao: "6",
      proprietarios: [{ cpf: "111.444.777-35", nome: "Maria Ficticia" }],
    });
    // O JSON do serviço mantém o par de origem; o banco guarda somente hashes por par (suíte SQL).
    expect(l.proprietarios).toEqual([{ cpf: "111.444.777-35", nome: "Maria Ficticia" }]);
  });
  it("foto/papel (não é PDF): data do corpo vale; rodadas/envelope nulos", () => {
    const l = montarLeituraAuto({ sha256: "zz", pdfLido: null, registro: null, ia });
    expect(l).toMatchObject({
      arquivo_sha256: null,
      data_base: "2026-10-01",
      data_fonte: "corpo",
      pdf_lido: null,
      registro_lido: false,
      rodadas: null,
      envelope_incompleto: null,
    });
  });
  it("PDF sem marca de assinatura eletrônica (papel digitalizado): ausência confirmada -> corpo vale", () => {
    const l = montarLeituraAuto({
      sha256: null,
      pdfLido: true,
      registro: { temRegistro: false, data: null, rodadas: 0, dataLimite: false, assinaturas: 0 },
      ia,
    });
    expect(l).toMatchObject({
      data_base: "2026-10-01",
      data_fonte: "corpo",
      pdf_lido: true,
      registro_lido: false,
    });
  });
  it("envelope com data limite + data no corpo (G2 preservado): registro incompleto -> SEM data base", () => {
    const l = montarLeituraAuto({
      sha256: null,
      pdfLido: true,
      registro: { temRegistro: true, data: null, rodadas: 1, dataLimite: true, assinaturas: 1 },
      ia,
    });
    expect(l).toMatchObject({
      data_base: null,
      data_fonte: null,
      pdf_lido: true,
      registro_lido: true,
      envelope_incompleto: true,
    });
  });
  it("falha de extração do PDF (leitor falhou): SEM data base, mesmo com data no corpo", () => {
    const l = montarLeituraAuto({ sha256: "b".repeat(64), pdfLido: false, registro: null, ia });
    expect(l).toMatchObject({
      data_base: null,
      data_fonte: null,
      pdf_lido: false,
      registro_lido: false,
    });
  });
  it("IA falhou e PDF sem registro: tudo nulo (trava a/b no banco)", () => {
    const l = montarLeituraAuto({ sha256: null, pdfLido: null, registro: null, ia: null });
    expect(l).toMatchObject({
      data_base: null,
      data_fonte: null,
      prazo_dias: null,
      proprietarios: [],
    });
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

describe("extractSignedContract: identidade do documento e resposta legada", () => {
  const arquivo = {
    docId: "documento-original",
    storagePath: "org/cap/contrato.pdf",
    bytes: new TextEncoder().encode("PDF fictício"),
  };
  const args = { captureId: "captacao", hoje: "2026-10-29" };
  it("repassa ID, caminho e mesmos bytes para a medição sem mudar a resposta legada", async () => {
    const medir = vi.fn().mockResolvedValue({ ok: true });
    const raw = { data_assinatura: "2026-10-01", prazo_dias: 180 };
    const resposta = await respostaContratoAssinado({ ok: true, raw, arquivo }, args, { medir });
    expect(medir).toHaveBeenCalledWith(
      expect.objectContaining({
        captureId: "captacao",
        documentId: arquivo.docId,
        storagePath: arquivo.storagePath,
        bytes: arquivo.bytes,
      }),
    );
    expect(medir.mock.calls[0][0].bytes).toBe(arquivo.bytes);
    expect(resposta).toEqual({
      ok: true,
      values: (() => {
        const { sinais: _, ...v } = sanitizeSignedContractAi(raw, args.hoje);
        return v;
      })(),
    });
  });
  it("falha da medição não altera a resposta legada de sucesso nem de erro de IA", async () => {
    const medir = vi.fn().mockRejectedValue(new Error("falha sintética"));
    const raw = { data_assinatura: "2026-10-01" };
    const { sinais: _, ...valoresLegados } = sanitizeSignedContractAi(raw, args.hoje);
    expect(await respostaContratoAssinado({ ok: true, raw, arquivo }, args, { medir })).toEqual({
      ok: true,
      values: valoresLegados,
    });
    const erro = { ok: false as const, error: "Erro de leitura", timedOut: true, arquivo };
    expect(await respostaContratoAssinado(erro, args, { medir })).toEqual(
      await respostaContratoAssinado(
        { ok: false, error: "Erro de leitura", timedOut: true },
        args,
        { medir },
      ),
    );
  });
});

describe("server: gravarLeituraAuto (leitura só pelo servidor, T10 lado TS)", () => {
  const bytes = new TextEncoder().encode("pdf ficticio");
  const args = {
    captureId: "cap-1",
    documentId: "doc-original",
    storagePath: "org/cap/x.pdf",
    ia: null,
    hoje: "2026-10-29",
    bytes,
  };
  it("IA, hash, registro e gravação recebem os MESMOS bytes/ID/caminho originais; sem segundo download", async () => {
    const gravar = vi.fn().mockResolvedValue({ error: null });
    const lerRegistro = vi.fn().mockResolvedValue({
      temRegistro: true,
      data: "2026-10-09",
      rodadas: 1,
      dataLimite: false,
      assinaturas: 2,
    });
    expect(await gravarLeituraAuto(args, { gravar, lerRegistro })).toEqual({ ok: true });
    expect(lerRegistro).toHaveBeenCalledWith(bytes, "2026-10-29");
    expect(gravar).toHaveBeenCalledWith({
      captureId: "cap-1",
      documentId: "doc-original",
      storagePath: "org/cap/x.pdf",
      json: expect.objectContaining({
        data_base: "2026-10-09",
        data_fonte: "registro",
        pdf_lido: true,
        arquivo_sha256: await sha256Hex(bytes),
      }),
    });
  });
  it("sem identidade original ou sem bytes não grava nem baixa novamente", async () => {
    const gravar = vi.fn();
    expect(await gravarLeituraAuto({ ...args, documentId: "" }, { gravar })).toEqual({ ok: false });
    expect(await gravarLeituraAuto({ ...args, storagePath: "" }, { gravar })).toEqual({
      ok: false,
    });
    expect(await gravarLeituraAuto({ ...args, bytes: new Uint8Array() }, { gravar })).toEqual({
      ok: false,
    });
    expect(gravar).not.toHaveBeenCalled();
  });
  it("foto não passa pelo leitor de PDF e a data do corpo vale", async () => {
    const lerRegistro = vi.fn();
    const gravar = vi.fn().mockResolvedValue({ error: null });
    await gravarLeituraAuto(
      {
        ...args,
        storagePath: "org/cap/x.jpg",
        ia: sanitizeSignedContractAi({ data_assinatura: "2026-10-01" }, "2026-10-29"),
      },
      { gravar, lerRegistro },
    );
    expect(lerRegistro).not.toHaveBeenCalled();
    expect(gravar.mock.calls[0][0].json).toMatchObject({
      registro_lido: false,
      pdf_lido: null,
      data_base: "2026-10-01",
      data_fonte: "corpo",
    });
  });
  it("leitor de PDF falhou -> pdf_lido=false e sem data base (mesmo com data do corpo)", async () => {
    const gravar = vi.fn().mockResolvedValue({ error: null });
    await gravarLeituraAuto(
      { ...args, ia: sanitizeSignedContractAi({ data_assinatura: "2026-10-01" }, "2026-10-29") },
      { gravar, lerRegistro: vi.fn().mockResolvedValue(null) },
    );
    expect(gravar.mock.calls[0][0].json).toMatchObject({
      pdf_lido: false,
      data_base: null,
      data_fonte: null,
    });
  });
  it("erro do banco ao gravar -> ok:false sem lançar", async () => {
    expect(
      await gravarLeituraAuto(args, {
        gravar: vi.fn().mockResolvedValue({ error: { message: "x" } }),
        lerRegistro: vi.fn().mockResolvedValue(null),
      }),
    ).toEqual({ ok: false });
  });
  it("leitor que lança exceção -> grava pdf_lido=false, sem lançar", async () => {
    const gravar = vi.fn().mockResolvedValue({ error: null });
    expect(
      await gravarLeituraAuto(args, {
        gravar,
        lerRegistro: vi.fn().mockRejectedValue(new Error("pdfjs quebrou")),
      }),
    ).toEqual({ ok: true });
    expect(gravar.mock.calls[0][0].json).toMatchObject({
      pdf_lido: false,
      registro_lido: false,
      data_base: null,
      data_fonte: null,
    });
  });
});
