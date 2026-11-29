// Selo da esteira de venda no card do CRM (t_0a1a69a3).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mapaStatusVendas, seloVenda } from "@/lib/crm-venda-selo";
import { STATUS_LABEL, type SaleStatus } from "@/lib/status";

const TODOS = Object.keys(STATUS_LABEL) as SaleStatus[];
const mapa = (s: SaleStatus) => new Map<string, SaleStatus>([["v1", s]]);

describe("seloVenda — status → rótulo/cor", () => {
  it("sem venda vinculada não mostra selo", () => {
    expect(seloVenda(null, mapa("rascunho"))).toBeNull();
    expect(seloVenda(undefined, undefined)).toBeNull();
  });

  it("todo status tem rótulo igual ao da tela de vendas e cor definida", () => {
    for (const s of TODOS) {
      const selo = seloVenda("v1", mapa(s));
      expect(selo).toMatchObject({ tipo: "status", saleId: "v1", status: s });
      expect(selo?.texto).toBe(STATUS_LABEL[s]);
      expect(["red", "green", "blue", "slate"]).toContain(selo?.tom);
    }
  });

  it("devolvida e cancelada em alerta; assinada e concluída em verde", () => {
    for (const s of ["devolvida_ajuste", "ocorrencia_devolvida_gestor", "cancelada"] as const)
      expect(seloVenda("v1", mapa(s))?.tom).toBe("red");
    for (const s of ["contrato_assinado", "ocorrencia_concluida"] as const)
      expect(seloVenda("v1", mapa(s))?.tom).toBe("green");
    for (const s of ["rascunho", "arquivada"] as const)
      expect(seloVenda("v1", mapa(s))?.tom).toBe("slate");
    for (const s of ["enviada_revisao", "aprovada_gestor", "aguardando_assinatura"] as const)
      expect(seloVenda("v1", mapa(s))?.tom).toBe("blue");
  });

  it("venda que o usuário não vê (não voltou na consulta) = selo genérico, sem status nem link", () => {
    expect(seloVenda("v2", mapa("rascunho"))).toEqual({
      tipo: "generico",
      texto: "Venda vinculada",
      tom: "green",
    });
    expect(seloVenda("v2", undefined)?.tipo).toBe("generico");
  });
});

describe("mapaStatusVendas", () => {
  it("ignora status vazio ou desconhecido", () => {
    const m = mapaStatusVendas([
      { id: "a", status: "contrato_assinado" },
      { id: "b", status: null },
      { id: "c", status: "inventado" },
    ]);
    expect([...m.entries()]).toEqual([["a", "contrato_assinado"]]);
    expect(mapaStatusVendas(null).size).toBe(0);
  });
});

describe("tela — uma consulta só e clique que não abre o lead", () => {
  const db = readFileSync("src/lib/crm-db.ts", "utf8");
  const pagina = readFileSync("src/components/crm/CrmPagina.tsx", "utf8");
  const selo = readFileSync("src/components/crm/SeloVendaLead.tsx", "utf8");
  const quadro = readFileSync("src/components/crm/CrmQuadro.tsx", "utf8");

  it("busca os status de todas as vendas do quadro numa consulta .in()", () => {
    expect(db).toMatch(/from\("sales"\)\.select\("id,status"\)\.in\("id", ids\)/);
    expect(pagina).toContain('statusVendas(lista.map((l) => l.sale_id ?? ""))');
  });

  it("selo abre /vendas/$id e para a propagação do clique/arrasto", () => {
    expect(selo).toContain('to="/vendas/$id"');
    for (const ev of ["onClick", "onMouseDown", "onPointerDown", "onTouchStart", "onKeyDown"])
      expect(selo).toContain(`${ev}={parar}`);
  });

  it("captação vinculada continua igual e o texto fixo de venda saiu do card", () => {
    expect(quadro).toContain("Captação vinculada");
    expect(quadro).not.toContain('"Venda vinculada"');
  });
});
