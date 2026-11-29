import { describe, expect, it, vi } from "vitest";
import {
  checkOfficeOnSite,
  describeCheck,
  loadRemaxOffices,
  notFoundCodes,
  officeCodesError,
  parseOfficeCodes,
  saveRemaxOffices,
} from "./remax-offices";

const resp = (body: unknown, ok = true, status = 200) =>
  ({ ok, status, json: async () => body }) as Response;

describe("parseOfficeCodes / officeCodesError", () => {
  it("aceita vários códigos separados por vírgula, espaço ou ponto e vírgula, sem repetir", () => {
    expect(parseOfficeCodes("63183, 63059 63060;63059")).toEqual({
      codes: [63059, 63060, 63183],
      invalid: [],
    });
  });
  it("recusa letras, sinais e zero (só números)", () => {
    const p = parseOfficeCodes("63059, 63a60, -5, 0");
    expect(p.codes).toEqual([63059]);
    expect(p.invalid).toEqual(["63a60", "-5", "0"]);
    expect(officeCodesError(p)).toMatch(/só números.*63a60/);
  });
  it("lista vazia é válida e mais de 20 não", () => {
    expect(officeCodesError(parseOfficeCodes("  "))).toBeNull();
    const muitos = Array.from({ length: 21 }, (_, i) => 1000 + i).join(",");
    expect(officeCodesError(parseOfficeCodes(muitos))).toMatch(/máximo 20/);
  });
});

describe("checkOfficeOnSite", () => {
  it("escritório existente: nome e quantidade de anúncios ativos (2 consultas leves)", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        resp({
          "@odata.count": 1,
          value: [{ content: { OfficeName: "REMAX TESTE", Disabled: false } }],
        }),
      )
      .mockResolvedValueOnce(resp({ "@odata.count": 525, value: [] }));
    const c = await checkOfficeOnSite(fetchFn, 63059);
    expect(c).toEqual({ office: 63059, status: "ok", nome: "REMAX TESTE", anuncios: 525 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const [url1, init1] = fetchFn.mock.calls[0];
    expect(url1).toBe("https://www.remax.com.br/search/office-search/docs/search");
    expect(JSON.parse(init1.body).filter).toBe("content/OfficeId eq 63059");
    const body2 = JSON.parse(fetchFn.mock.calls[1][1].body);
    expect(body2.top).toBe(0);
    expect(body2.filter).toContain("content/OfficeId eq 63059");
    expect(describeCheck(c)).toBe("63059: REMAX TESTE · 525 anúncios no site");
  });
  it("código inexistente ou desativado: não encontrado, sem consultar anúncios", async () => {
    const fetchFn = vi.fn().mockResolvedValue(resp({ "@odata.count": 0, value: [] }));
    expect(await checkOfficeOnSite(fetchFn, 99999)).toEqual({
      office: 99999,
      status: "nao_encontrado",
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const off = vi
      .fn()
      .mockResolvedValue(resp({ "@odata.count": 1, value: [{ content: { Disabled: true } }] }));
    expect((await checkOfficeOnSite(off, 1)).status).toBe("nao_encontrado");
  });
  it("site fora do ar ou formato mudou: erro (não bloqueia salvar)", async () => {
    const down = vi.fn().mockResolvedValue(resp({}, false, 503));
    const c = await checkOfficeOnSite(down, 63059);
    expect(c).toMatchObject({ status: "erro", mensagem: expect.stringContaining("503") });
    const mudou = vi.fn().mockResolvedValue(resp({ foo: 1 }));
    expect((await checkOfficeOnSite(mudou, 63059)).status).toBe("erro");
    expect(notFoundCodes([c, { office: 2, status: "nao_encontrado" }])).toEqual([2]);
  });
});

describe("RPCs existentes", () => {
  it("carrega os códigos ativos de remax_site_offices_get", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { offices: [63183, 63059, 63060] }, error: null });
    expect(await loadRemaxOffices({ rpc })).toEqual([63059, 63060, 63183]);
    expect(rpc).toHaveBeenCalledWith("remax_site_offices_get");
  });
  it("salva pela remax_site_offices_set com a lista inteira", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    await saveRemaxOffices({ rpc }, [63059, 63060, 63183]);
    expect(rpc).toHaveBeenCalledWith("remax_site_offices_set", { _offices: [63059, 63060, 63183] });
  });
  it("traduz os erros da RPC (outra imobiliária, sem permissão)", async () => {
    const outra = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Escritório já configurado em outra imobiliária" },
    });
    await expect(saveRemaxOffices({ rpc: outra }, [63055])).rejects.toThrow(/outra imobiliária/);
    const semAdmin = vi.fn().mockResolvedValue({ data: null, error: { message: "Somente admin" } });
    await expect(saveRemaxOffices({ rpc: semAdmin }, [1])).rejects.toThrow(/administrador/);
  });
});
