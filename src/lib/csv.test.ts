import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportCsv } from "./csv";

let capturado = "";

beforeEach(() => {
  capturado = "";
  const BlobOriginal = globalThis.Blob;
  vi.stubGlobal(
    "Blob",
    class extends BlobOriginal {
      constructor(parts: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts);
        capturado = parts.join("");
      }
    },
  );
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:x";
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
  const a = { click: () => {}, href: "", download: "" };
  vi.stubGlobal("document", {
    createElement: () => a,
    body: { appendChild: () => {}, removeChild: () => {} },
  });
});
afterEach(() => vi.unstubAllGlobals());

function linhaDados(): string[] {
  return capturado.replace("\uFEFF", "").split("\r\n")[1].split(";");
}

describe("exportCsv: vírgula decimal (padrão BR)", () => {
  it("troca ponto por vírgula em number e em string decimal", () => {
    exportCsv("a.csv", [{ a: 1234.56, b: "1234.56", c: "-10.50", d: 0.5 }]);
    expect(linhaDados()).toEqual(["1234,56", "1234,56", "-10,50", "0,5"]);
  });

  it("mantém inteiros, datas, códigos, telefones e texto intactos", () => {
    exportCsv("a.csv", [
      {
        n: 7,
        data: "2026-12-01",
        ts: "2026-12-01T10:20:30.123Z",
        cod: "630591023-665",
        tel: "+5515999990000",
        v: "1.2.3",
        txt: "Casa 1.5 quartos",
      },
    ]);
    expect(linhaDados()).toEqual([
      "7",
      "2026-12-01",
      "2026-12-01T10:20:30.123Z",
      "630591023-665",
      "+5515999990000",
      "1.2.3",
      "Casa 1.5 quartos",
    ]);
  });

  it("continua com BOM, separador ; e aspas quando há ; no texto", () => {
    exportCsv("a.csv", [{ x: "a;b", y: 1.5 }]);
    expect(capturado.startsWith("\uFEFF")).toBe(true);
    expect(capturado).toContain('"a;b";1,5');
  });
});
