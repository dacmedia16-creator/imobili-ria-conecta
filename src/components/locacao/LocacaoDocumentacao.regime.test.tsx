// @vitest-environment jsdom
// t_288ec972 — "Regime de bens (se casado)" saiu da Documentação e dos links; dado antigo continua guardado.
// Dados 100% fictícios. TOTAL = 8 (conferido no afterAll).
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/locacao-db", () => ({}));
vi.mock("./LocacaoLinks", () => ({ LocacaoLinks: () => null }));
vi.mock("./LocacaoMoradores", () => ({ LocacaoMoradores: () => null }));
vi.mock("./LocacaoArquivoAcoes", () => ({ LocacaoArquivoAcoes: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { DadosContrato } from "./LocacaoDocumentacao";
import { lerDetalhe } from "@/lib/locacao";
import {
  alteracoes,
  faltasContrato,
  lerContrato,
  valorOk,
  CAMPOS_CONTRATO,
} from "@/lib/locacao-contrato";
import { camposDaParte } from "@/lib/locacao-links";
import { sugestoesDoDocumento } from "@/lib/locacao-ia";

const d = lerDetalhe({
  id: "loc-1",
  garantia: "fiador",
  etapa: "documentacao",
  ficha: { cep: "18035-120", locatario_pessoa: "pf", fiador_pessoa: "pf" },
  candidato: {},
  checklist: [],
  faltando: [],
  partes: [],
  documentos: [],
});
const CASADOS = {
  loc_estado_civil: "casado(a)",
  prop_estado_civil: "casado(a)",
  fia_estado_civil: "casado(a)",
};
const RAW_CERTIDAO = {
  tipo_certidao: "casamento",
  regime_casamento: "Comunhão parcial de bens",
  pessoas_certidao: [],
};

let feitos = 0;
beforeEach(() => {
  feitos += 1;
});
afterEach(cleanup);
afterAll(() => expect(feitos).toBe(8));

describe("Regime de bens fora da Documentação (t_288ec972)", () => {
  it("(a) casado(a) — locatário, proprietário e fiador — não mostra o campo nem o 'falta'", () => {
    render(
      <DadosContrato
        d={d}
        editavel
        valores={{ ...CASADOS, loc_regime: "" }}
        origem={{}}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByText(/Regime de bens/i)).toBeNull();
    expect(document.getElementById("ct-loc_regime")).toBeNull();
    expect(document.getElementById("ct-prop_regime")).toBeNull();
    expect(document.getElementById("ct-fia_regime")).toBeNull();
  });

  it("(a) estado civil e cônjuge continuam na tela (inalterados)", () => {
    render(<DadosContrato d={d} editavel valores={CASADOS} origem={{}} onChange={() => {}} />);
    expect(document.getElementById("ct-loc_estado_civil")).toBeTruthy();
    expect(document.getElementById("ct-prop_estado_civil")).toBeTruthy();
    expect(document.getElementById("ct-fia_estado_civil")).toBeTruthy();
    expect(document.getElementById("ct-prop_conj_nome")).toBeTruthy();
    expect(document.getElementById("ct-fia_conj_nome")).toBeTruthy();
  });

  it("(a) sem regime preenchido não trava nem conta falta; nenhum campo visível termina em _regime", () => {
    const v = { ...CASADOS };
    expect(faltasContrato("residencial", "fiador", v).join("|")).not.toMatch(/regime/i);
    expect(CAMPOS_CONTRATO.filter((c) => !c.oculto).some((c) => c.k.endsWith("_regime"))).toBe(
      false,
    );
  });

  it("(b) link do cliente (proprietário, locatário, fiador) não traz o regime, mas traz estado civil e cônjuge", () => {
    for (const parte of ["proprietario", "locatario", "fiador"] as const) {
      const ks = camposDaParte(parte, CASADOS).map((c) => c.k);
      expect(ks.some((k) => k.endsWith("_regime"))).toBe(false);
      expect(ks.some((k) => k.endsWith("_estado_civil"))).toBe(true);
    }
    expect(camposDaParte("proprietario", CASADOS).some((c) => c.k === "prop_conj_nome")).toBe(true);
    expect(camposDaParte("fiador", CASADOS).some((c) => c.k === "fia_conj_nome")).toBe(true);
  });

  it("(c) a IA lendo certidão de casamento não grava *_regime, mas segue gravando estado civil", () => {
    for (const grupo of ["locatario", "proprietario", "fiador"] as const) {
      const s = sugestoesDoDocumento("certidao", grupo, RAW_CERTIDAO);
      expect(Object.keys(s).some((k) => k.endsWith("_regime"))).toBe(false);
      expect(Object.values(s)).toContain("casado(a)");
    }
  });

  it("(d) dado antigo *_regime já salvo é lido sem erro e preservado", () => {
    const { valores } = lerContrato(
      { prop_regime: "Comunhão universal de bens", prop_estado_civil: "casado(a)" },
      {},
    );
    expect(valores.prop_regime).toBe("Comunhão universal de bens");
    render(<DadosContrato d={d} editavel={false} valores={valores} origem={{}} />);
    expect(screen.queryByText(/Comunhão universal/)).toBeNull();
  });

  it("(d) salvar a tela sem tocar no regime não apaga o valor antigo (nada vira null)", () => {
    const atuais = { prop_regime: "Separação total de bens", prop_estado_civil: "casado(a)" };
    // o formulário só tem campos visíveis: o regime nem entra no 'editados'
    const editados = { prop_estado_civil: "casado(a)", prop_nome: "Pessoa Fictícia" };
    const mudou = alteracoes(atuais, editados);
    expect(Object.keys(mudou)).toEqual(["prop_nome"]);
    expect("prop_regime" in mudou).toBe(false);
    expect(valorOk("prop_regime", "Separação total de bens")).toBe(true);
  });

  it("(e) estado civil e cônjuge: faltas continuam exigidas para casado(a)", () => {
    const f = faltasContrato("residencial", "fiador", { prop_estado_civil: "casado(a)" });
    expect(f).toContain("nome do cônjuge do proprietário");
    expect(f).toContain("CPF do cônjuge do proprietário");
  });
});
