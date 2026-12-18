// Link do cliente (t_2fd50925): renda (locatário) e matrícula (fiador) não se misturam; limite 3 por campo.
import { describe, expect, it } from "vitest";
import { MAX_ARQUIVOS_DOC, MAX_ARQUIVOS_RENDA, separarArquivosLink } from "./locacao";

describe("separarArquivosLink", () => {
  const lista = ["a.pdf", "b.pdf"];
  it("locatário com caução: os arquivos são só da renda; matrícula vazia", () => {
    const r = separarArquivosLink({
      parte: "locatario",
      pede_comprovante_renda: true,
      arquivos: lista,
    });
    expect(r.renda).toEqual(lista);
    expect(r.matricula).toEqual([]);
  });
  it("fiador com matrícula opcional: os arquivos são só da matrícula; renda vazia", () => {
    const r = separarArquivosLink({ parte: "fiador", anexo_matricula: true, arquivos: lista });
    expect(r.matricula).toEqual(lista);
    expect(r.renda).toEqual([]);
  });
  it("fiador nunca vê arquivo na seção de renda, mesmo se a flag de renda vier ligada", () => {
    const r = separarArquivosLink({
      parte: "fiador",
      pede_comprovante_renda: true,
      anexo_matricula: true,
      arquivos: lista,
    });
    expect(r.renda).toEqual([]);
    expect(r.matricula).toEqual(lista);
  });
  it("locatário nunca vê arquivo na seção de matrícula, mesmo se a flag vier ligada", () => {
    const r = separarArquivosLink({
      parte: "locatario",
      pede_comprovante_renda: true,
      anexo_matricula: true,
      arquivos: lista,
    });
    expect(r.matricula).toEqual([]);
    expect(r.renda).toEqual(lista);
  });
  it("sem a flag da seção, ela não mostra nada; sem dados, tudo vazio", () => {
    expect(separarArquivosLink({ parte: "locatario", arquivos: lista })).toEqual({
      renda: [],
      matricula: [],
    });
    expect(separarArquivosLink(null)).toEqual({ renda: [], matricula: [] });
    expect(separarArquivosLink({ parte: "fiador", anexo_matricula: true })).toEqual({
      renda: [],
      matricula: [],
    });
  });
  it("o limite por campo é 3 (renda e matrícula)", () => {
    expect(MAX_ARQUIVOS_DOC).toBe(3);
    expect(MAX_ARQUIVOS_RENDA).toBe(3);
  });
});
