import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  agruparReativacao,
  foraDoReativo,
  placarPagina,
  situacaoReativacao,
  type ItemReativacao,
  type PlacarReativo,
} from "./leads-reativo";
import { montarMenuLateral } from "./menu-lateral";

// t_a740a3a1 (Denis 30/11/2026, maquete aprovada "aprovada pode construir"): página própria "Reativação",
// só do dono do Reativo, fora do Painel de leads. A trava de quem vê continua no banco (lead_reativo_e_dono).
const MIG = readFileSync("supabase/migrations/20270116120000_leads_reativacao_pagina.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270116120000_leads_reativacao_pagina.rollback.sql",
  "utf8",
);
const PAINEL = readFileSync("src/components/leads/LeadsPagina.tsx", "utf8");
const PAGINA = readFileSync("src/components/leads/ReativacaoPagina.tsx", "utf8");
const ROTA = readFileSync("src/routes/_authenticated/reativacao.tsx", "utf8");

const item = (p: Partial<ItemReativacao>): ItemReativacao => ({
  id: "x",
  nome: "Cliente",
  anuncio_codigo: null,
  situacao: null,
  motivo: null,
  enviado_em: null,
  lembrete_em: null,
  respondeu_em: null,
  resumo: null,
  ...p,
});

describe("Reativação — 3 grupos da página", () => {
  it("interesse, aguardando (inclui fila, enviado, lembrete, frio e falha) e sem interesse/sair", () => {
    const g = agruparReativacao([
      item({ id: "a", situacao: "retomado", resumo: "Quer visitar sábado" }),
      item({ id: "b", situacao: null }),
      item({ id: "c", situacao: "enviado", enviado_em: "2026-11-30T12:00:00Z" }),
      item({ id: "d", situacao: "lembrete" }),
      item({ id: "e", situacao: "frio" }),
      item({ id: "f", situacao: "falhou" }),
      item({ id: "g", situacao: "nao", motivo: "ja_comprou" }),
      item({ id: "h", situacao: "optout" }),
      item({ id: "i", situacao: "enviando" }),
    ]);
    expect(g.interesse.map((x) => x.id)).toEqual(["a"]);
    expect(g.aguardando.map((x) => x.id)).toEqual(["b", "c", "d", "e", "f", "i"]);
    expect(g.semInteresse.map((x) => x.id)).toEqual(["g", "h"]);
    expect(g.enviados).toBe(4); // c, d, e (frio já recebeu) e i (enviando); b na fila, f falhou
    expect(g.naFila).toBe(1);
  });
  it("etiqueta de cada situação em português", () => {
    expect(situacaoReativacao(item({ situacao: null })).texto).toBe("Ainda na fila");
    expect(situacaoReativacao(item({ situacao: "enviado" })).texto).toBe("Mensagem enviada");
    expect(situacaoReativacao(item({ situacao: "lembrete" })).texto).toBe("Lembrete enviado");
    expect(situacaoReativacao(item({ situacao: "frio" })).texto).toBe("Sem resposta");
    expect(situacaoReativacao(item({ situacao: "falhou" })).texto).toBe("Falha no envio");
    expect(situacaoReativacao(item({ situacao: "nao", motivo: "ja_comprou" })).texto).toBe(
      "Sem interesse · já comprou",
    );
    expect(situacaoReativacao(item({ situacao: "optout" })).texto).toBe("Pediu para sair");
  });
});

describe("Painel de leads — os leads do Reativo ficam fora", () => {
  it("tira só os ainda não distribuídos (ids da página); o resto fica igual e na mesma ordem", () => {
    const leads = [{ id: "1" }, { id: "r1" }, { id: "2" }, { id: "r2" }, { id: "3" }];
    expect(foraDoReativo(leads, new Set(["r1", "r2"])).map((l) => l.id)).toEqual(["1", "2", "3"]);
    expect(foraDoReativo(leads, new Set()).length).toBe(5);
  });
  it("quem não é dono não chama a lista (sem 403 no log); dono recebe os ids", async () => {
    const { idsNoReativoCom } = await import("./leads-reativo-ids");
    const chamadas: string[] = [];
    const rpc = (dono: boolean) => async (nome: string) => {
      chamadas.push(nome);
      if (nome === "lead_reativo_sou_dono") return { data: dono, error: null };
      return { data: [{ id: "r1" }, { id: "r2" }], error: null };
    };
    expect([...(await idsNoReativoCom(rpc(false)))]).toEqual([]);
    expect(chamadas).toEqual(["lead_reativo_sou_dono"]);
    chamadas.length = 0;
    expect([...(await idsNoReativoCom(rpc(true)))]).toEqual(["r1", "r2"]);
    expect(chamadas).toEqual(["lead_reativo_sou_dono", "lead_reativo_pagina"]);
  });
  it("Painel sem a aba/botão Reativo e sem 'Piloto: dados de teste.' (ia_canal não é tocado)", () => {
    expect(PAINEL).not.toMatch(/Piloto: dados de teste/);
    expect(PAINEL).not.toMatch(/botao-reativo|value="reativo"|<LeadsReativo/);
    expect(PAINEL).not.toMatch(/ia_canal/);
    expect(PAINEL).toMatch(/idsNoReativo\(\)/);
    expect(PAINEL).toMatch(/foraDoReativo\(/);
  });
});

describe("Reativação — placar do alto (5 números da maquete)", () => {
  it("enviados, interessados, faltam falar, vendas e valor vendido", () => {
    const p = {
      importados: 50,
      enviados: 20,
      interesse: 2,
      faltam_falar: 30,
      vendas: 1,
      vgv: 520000,
    } as PlacarReativo;
    // toLocaleString usa espaço não separável em "R$ 520.000": normaliza para comparar.
    expect(placarPagina(p).map((x) => [x.rotulo, x.valor.replace(/\s/g, " ")])).toEqual([
      ["Mensagens enviadas", "20"],
      ["Interessados", "2"],
      ["Faltam falar", "30"],
      ["Vendas", "1"],
      ["Valor vendido", "R$ 520.000"],
    ]);
    expect(placarPagina(p)[0].dica).toBe("de 50 do lote");
  });
});

describe("Reativação — menu e rota só do dono", () => {
  const base = {
    roles: ["admin", "super_admin", "gestor"],
    platformAdmin: false,
    exclusiveVisible: true,
    roomVisible: true,
    feedbackVisible: true,
    leadsVisible: true,
  };
  const tem = (ctx: Parameters<typeof montarMenuLateral>[0]) =>
    montarMenuLateral(ctx)
      .flatMap((g) => g.items)
      .some((i) => i.to === "/reativacao" && i.show);
  it("item aparece só quando o banco diz que é o dono E o módulo Leads está ligado", () => {
    expect(tem({ ...base, reativacaoVisible: true })).toBe(true);
    expect(tem({ ...base })).toBe(false);
    expect(tem({ ...base, reativacaoVisible: false })).toBe(false);
    expect(tem({ ...base, leadsVisible: false, reativacaoVisible: true })).toBe(false);
  });
  it("rota recusa quem não é dono; página tem o título do menu", () => {
    expect(ROTA).toMatch(/souDonoReativo\(\)/);
    expect(ROTA).toMatch(/redirect\(\{ to: "\/painel-leads" \}\)/);
    expect(PAGINA).toMatch(/title="Reativação"/);
    expect(PAGINA).toMatch(/Distribuir para corretor/);
    expect(PAGINA).toMatch(/Responderam com interesse/);
    expect(PAGINA).toMatch(/Aguardando resposta/);
    expect(PAGINA).toMatch(/Sem interesse \/ pediram para sair/);
  });
});

describe("Reativação — migration só aditiva", () => {
  const COD = MIG.split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
  it("cria só as 2 RPCs novas; não redefine função existente nem mexe em dados/config", () => {
    const criadas = [...COD.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map(
      (m) => m[1],
    );
    expect(criadas).toEqual(["lead_reativo_pagina", "lead_reativo_aviso_previa"]);
    expect(COD).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/);
    expect(COD).not.toMatch(/ALTER TABLE|POLICY|GRANT SELECT/);
  });
  it("as 2 RPCs exigem o dono e não abrem para anon", () => {
    for (const f of ["lead_reativo_pagina", "lead_reativo_aviso_previa"]) {
      const i = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${f}(`);
      expect(MIG.slice(i, MIG.indexOf("$function$;", i)), f).toMatch(
        /IF NOT public\.lead_reativo_e_dono\(_org\)/,
      );
      expect(MIG).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${f}\\([^)]*\\) FROM PUBLIC, anon`),
      );
    }
  });
  it("página não devolve telefone nem e-mail; prévia só de lead ainda no Reativo", () => {
    const i = MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_reativo_pagina(");
    const corpo = MIG.slice(i, MIG.indexOf("$function$;", i));
    expect(corpo).not.toMatch(/telefone|email/);
    expect(corpo).toMatch(/reativo_distribuido_em IS NULL/);
    const j = MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_reativo_aviso_previa(");
    expect(MIG.slice(j, MIG.indexOf("$function$;", j))).toMatch(/reativo_distribuido_em IS NULL/);
  });
  it("rollback apaga as 2 funções", () => {
    expect(RB).toMatch(/FUNCTION IF EXISTS public\.lead_reativo_pagina\(\)/);
    expect(RB).toMatch(/FUNCTION IF EXISTS public\.lead_reativo_aviso_previa\(uuid\)/);
  });
});
