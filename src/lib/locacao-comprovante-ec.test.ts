// t_23222cf1 — Comprovante de estado civil: regras puras (lista por parte PF/PJ, nome antigo equivalente, troca de garantia,
// IA sem gravar regime) e a migration/rollback como texto. A suíte SQL real é supabase/tests/locacao-comprovante-estado-civil/.
// Dados 100% fictícios. TOTAL = 14 (conferido no afterAll).
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  AJUDA_COMPROVANTE_EC,
  CERTIDAO_FIADOR_ANTIGA,
  COMPROVANTE_EC,
  ehComprovanteEC,
  itensEquivalentes,
  listaComComprovante,
  temAnexoEquivalente,
} from "./locacao-comprovante-ec";
import { itensDoLink } from "./locacao-links";
import { checklistDaGarantia, impactoDaTroca } from "./locacao-troca";
import { sugestoesDoDocumento, tipoDoItem } from "./locacao-ia";

const MIG = readFileSync(
  "supabase/migrations/20270530120000_locacao_comprovante_estado_civil.sql",
  "utf8",
);
const RB = readFileSync(
  "supabase/rollback/20270530120000_locacao_comprovante_estado_civil.rollback.sql",
  "utf8",
);

let feitos = 0;
beforeEach(() => {
  feitos += 1;
});
afterAll(() => expect(feitos).toBe(14));

const DOCS = {
  locatario: ["RG/CNH do locatário", COMPROVANTE_EC.locatario],
  fiador: ["RG/CNH do fiador", COMPROVANTE_EC.fiador],
  proprietario: ["RG/CNH do proprietário", COMPROVANTE_EC.proprietario],
};

describe("item aparece para PF nas 3 partes e não para PJ", () => {
  it("PF: locatário, proprietário e fiador recebem o próprio comprovante (mesmo se a lista salva não tiver)", () => {
    for (const g of ["locatario", "proprietario", "fiador"] as const)
      expect(listaComComprovante(g, ["RG"])).toEqual(["RG", COMPROVANTE_EC[g]]);
  });
  it("PJ: o comprovante não existe em nenhuma das 3 partes", () => {
    for (const g of ["locatario_pj", "proprietario_pj", "fiador_pj"])
      expect(listaComComprovante(g, ["Contrato social", ...Object.values(COMPROVANTE_EC)])).toEqual(
        ["Contrato social"],
      );
  });
  it("sem duplicar quando a lista salva já tem o item; o nome antigo sai", () => {
    expect(listaComComprovante("fiador", ["RG", COMPROVANTE_EC.fiador])).toEqual([
      "RG",
      COMPROVANTE_EC.fiador,
    ]);
    expect(listaComComprovante("fiador", ["RG", CERTIDAO_FIADOR_ANTIGA, "Renda"])).toEqual([
      "RG",
      "Renda",
      COMPROVANTE_EC.fiador,
    ]);
  });
  it("checklist da garantia (troca): fiador PF tem o item, fiador PJ não, proprietário PJ não", () => {
    const pf = checklistDaGarantia(DOCS, "fiador", { fiador: "pf" });
    expect(pf).toEqual(expect.arrayContaining(Object.values(COMPROVANTE_EC)));
    const pj = checklistDaGarantia(DOCS, "fiador", {
      locatario: "pj",
      fiador: "pj",
      proprietario: "pj",
    });
    expect(pj.some(ehComprovanteEC)).toBe(false);
  });
  it("é obrigatório em todo estado civil (sem '(opcional)' nem '(se casado)')", () => {
    expect(Object.values(COMPROVANTE_EC).every((i) => !/opcional|se casad/i.test(i))).toBe(true);
    const i = impactoDaTroca({
      de: {
        garantia: "caucao",
        tipo: "residencial",
        semAdministracao: false,
        taxaAdm: 10,
      } as never,
      para: { garantia: "fiador", tipo: "residencial", semAdministracao: false } as never,
      documentos: DOCS,
      pessoas: { locatario: "pf", fiador: "pf", proprietario: "pf" },
      entregues: [],
      anexos: [],
      etapa: "minuta",
      linksAtivos: [],
      minutas: [],
      campos: {},
    } as never);
    expect(i.faltam).toEqual(
      expect.arrayContaining([COMPROVANTE_EC.fiador, COMPROVANTE_EC.locatario]),
    );
  });
});

describe("anexo antigo '(se casado)' conta como entregue", () => {
  it("o nome antigo é equivalente do novo só para o fiador", () => {
    expect(itensEquivalentes(COMPROVANTE_EC.fiador)).toEqual([
      COMPROVANTE_EC.fiador,
      CERTIDAO_FIADOR_ANTIGA,
    ]);
    expect(itensEquivalentes(COMPROVANTE_EC.locatario)).toEqual([COMPROVANTE_EC.locatario]);
    expect(temAnexoEquivalente(COMPROVANTE_EC.fiador, [CERTIDAO_FIADOR_ANTIGA])).toBe(true);
    expect(temAnexoEquivalente(COMPROVANTE_EC.locatario, [CERTIDAO_FIADOR_ANTIGA])).toBe(false);
  });
  it("troca de garantia: o anexo antigo tira o comprovante do fiador das faltas", () => {
    const base = {
      de: { garantia: "caucao", tipo: "residencial", semAdministracao: false, taxaAdm: 10 },
      para: { garantia: "fiador", tipo: "residencial", semAdministracao: false },
      documentos: DOCS,
      pessoas: { locatario: "pf", fiador: "pf", proprietario: "pf" },
      anexos: [],
      etapa: "minuta",
      linksAtivos: [],
      minutas: [],
      campos: {},
    };
    const sem = impactoDaTroca({ ...base, entregues: [] } as never);
    const com = impactoDaTroca({
      ...base,
      entregues: [{ item: CERTIDAO_FIADOR_ANTIGA, arquivado: false }],
    } as never);
    expect(sem.faltam).toContain(COMPROVANTE_EC.fiador);
    expect(com.faltam).not.toContain(COMPROVANTE_EC.fiador);
  });
});

describe("link do cliente mostra só o item da própria parte e não filtra por estado civil", () => {
  it("o link devolve a lista como veio do banco (sem esconder por estado civil)", () => {
    const itens = [
      { item: "RG/CNH do locatário", enviado: false },
      { item: COMPROVANTE_EC.locatario, enviado: false },
    ];
    expect(itensDoLink(itens)).toEqual(itens);
  });
  it("a lista de cada parte só contém o próprio comprovante", () => {
    for (const g of ["locatario", "proprietario", "fiador"] as const) {
      const outros = Object.entries(COMPROVANTE_EC)
        .filter(([k]) => k !== g)
        .map(([, v]) => v);
      const lista = listaComComprovante(g, []);
      expect(lista).toEqual([COMPROVANTE_EC[g]]);
      expect(lista.some((i) => outros.includes(i as never))).toBe(false);
    }
  });
});

describe("IA de documentos", () => {
  it("o item novo é lido como certidão (tipoDoItem)", () => {
    for (const i of Object.values(COMPROVANTE_EC)) expect(tipoDoItem(i)).toBe("certidao");
  });
  it("lendo a certidão de casamento ou de nascimento não grava *_regime", () => {
    for (const grupo of ["locatario", "proprietario", "fiador"] as const)
      for (const tipo_certidao of ["casamento", "nascimento"]) {
        const s = sugestoesDoDocumento("certidao", grupo, {
          tipo_certidao,
          regime_casamento: "Comunhão parcial de bens",
          pessoas_certidao: [],
        });
        expect(Object.keys(s).some((k) => k.endsWith("_regime"))).toBe(false);
      }
  });
});

describe("migration e rollback", () => {
  it("migration: backup, troca idempotente, regra antiga morta, sem GRANT novo", () => {
    expect(MIG).toMatch(
      /CREATE TABLE IF NOT EXISTS public\.locacao_config_documentos_bkp_20270530/,
    );
    expect(MIG).toMatch(/ON CONFLICT \(organization_id\) DO NOTHING/);
    expect(MIG).toMatch(
      /CREATE OR REPLACE FUNCTION public\.locacao_doc_conjugal[\s\S]*SELECT false/,
    );
    expect(MIG.replace(/^--.*$/gm, "")).not.toMatch(/\bGRANT\b/);
    expect(MIG).toMatch(/^BEGIN;/m);
    expect(MIG).toMatch(/^COMMIT;/m);
  });
  it("rollback restaura as listas do backup, volta a regra antiga e apaga o que criou", () => {
    expect(RB).toMatch(/SET documentos = b\.documentos/);
    expect(RB).toMatch(/\(se casad|\[\(\]\[\[:space:\]\]\*se/);
    for (const f of ["locacao_item_equiv", "locacao_comprovantes_ec", "locacao_comprovante_item"])
      expect(RB).toContain(`DROP FUNCTION public.${f}`);
    expect(RB).toMatch(/DROP TABLE public\.locacao_config_documentos_bkp_20270530/);
  });
  it("texto de ajuda do item", () => {
    expect(AJUDA_COMPROVANTE_EC).toBe(
      "Solteiro: certidão de nascimento. Casado, divorciado ou viúvo: certidão de casamento (com averbação, se houver).",
    );
  });
});
