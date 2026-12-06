// t_737ad55e (T14 + travas do texto da migration/rollback). O banco real tem a suíte SQL própria
// (supabase/tests/run-leads-distribuicao.sh, BEGIN…ROLLBACK na homologação).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIG_PADRAO, DISTRIBUICAO_LABEL, prazoDoLead, textoPrazo, type Lead } from "./leads";
import {
  avisoEquipe,
  avisoFilaGeral,
  camposDoModo,
  moverNaFila,
  normalizarFila,
  payloadDistribuicao,
  prazoRotulo,
  semColunaDistribuicao,
  validarDistribuicao,
  CONFIG_DIST_PADRAO,
} from "./leads-distribuicao";

const MIG = readFileSync("supabase/migrations/20270224120000_leads_distribuicao_modos.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270224120000_leads_distribuicao_modos.rollback.sql",
  "utf8",
);

const agora = new Date("2026-12-07T12:00:00Z");
const lead = (p: Partial<Lead>): Lead =>
  ({
    id: "l1",
    nome: "Cliente Ficticio",
    etapa: "novo",
    responsavel_id: "u1",
    atribuido_em: "2026-12-07T11:50:00Z",
    created_at: "2026-12-07T11:50:00Z",
    aceito_em: null,
    ultima_interacao_em: null,
    no_banco_desde: null,
    sem_prazo: false,
    ...p,
  }) as Lead;

describe("prazo do lead (T14)", () => {
  it("usa prazo_aceite_ate quando o lead tem (ex.: 30 min da equipe)", () => {
    const p = prazoDoLead(
      lead({ prazo_aceite_ate: "2026-12-07T12:20:00Z" }),
      { ...CONFIG_PADRAO, prazo_aceite_min: 60 },
      agora,
    );
    expect(p).toMatchObject({ tipo: "aceite", restante: 20 * 60_000 });
    expect(textoPrazo(p)).toBe("Aceitar em 20 min");
  });
  it("sem prazo gravado (lead antigo): cálculo de antes, atribuido_em + prazo_aceite_min", () => {
    const p = prazoDoLead(lead({}), { ...CONFIG_PADRAO, prazo_aceite_min: 60 }, agora);
    expect(p).toMatchObject({ tipo: "aceite", restante: 50 * 60_000 });
    const p2 = prazoDoLead(
      lead({ prazo_aceite_ate: null }),
      { ...CONFIG_PADRAO, prazo_aceite_min: 60 },
      agora,
    );
    expect(p2).toEqual(p);
  });
  it("lead da noite aguardando: 'Entra na fila às 8h'; depois da hora, volta ao normal", () => {
    const l = lead({ responsavel_id: null, distribuir_apos: "2026-12-07T13:00:00Z" });
    expect(textoPrazo(prazoDoLead(l, CONFIG_PADRAO, agora))).toBe("Entra na fila às 8h");
    expect(prazoDoLead(l, CONFIG_PADRAO, new Date("2026-12-07T13:05:00Z")).tipo).toBe(
      "sem_responsavel",
    );
  });
});

describe("rótulos dos modos (T14)", () => {
  it("4 modos + o antigo", () => {
    expect(DISTRIBUICAO_LABEL).toEqual({
      captador: "Dono da captação",
      captador_equipe: "Captador + rodízio na equipe",
      rodizio: "Rodízio normal",
      manual: "Manual (gestor distribui)",
      captador_depois_rodizio: "Captador, depois rodízio geral (antigo)",
    });
  });
});

describe("regras da tela", () => {
  it("campos por modo", () => {
    expect(camposDoModo("captador")).toMatchObject({
      prazoCaptador: true,
      captadorSemAceite: true,
      semImovel: true,
      prazoEquipe: false,
    });
    expect(camposDoModo("captador_equipe")).toMatchObject({
      prazoEquipe: true,
      fimEquipe: true,
      fila: "equipes",
    });
    expect(camposDoModo("rodizio")).toMatchObject({
      prazoRodizio: true,
      rodizioSemAceite: true,
      semImovel: false,
      fila: "geral",
    });
    expect(camposDoModo("manual")).toMatchObject({ foraHorario: false, fila: null });
  });
  it("valida modo e prazos como o banco", () => {
    expect(validarDistribuicao(null, CONFIG_DIST_PADRAO)).toMatch(/4 modos/);
    expect(validarDistribuicao("rodizio", { ...CONFIG_DIST_PADRAO, prazo_aceite_min: 0 })).toMatch(
      /24 horas/,
    );
    expect(
      validarDistribuicao("rodizio", { ...CONFIG_DIST_PADRAO, prazo_aceite_equipe_min: 4 }),
    ).toMatch(/equipe/);
    expect(validarDistribuicao("rodizio", CONFIG_DIST_PADRAO)).toBeNull();
  });
  it("payload com os 8 parâmetros da RPC", () => {
    expect(Object.keys(payloadDistribuicao("manual", CONFIG_DIST_PADRAO))).toEqual([
      "_modo",
      "_prazo_captador_min",
      "_prazo_equipe_min",
      "_sem_imovel",
      "_fim_equipe",
      "_rodizio_sem_aceite",
      "_captador_sem_aceite",
      "_fora_horario",
    ]);
  });
  it("mover na fila", () => {
    expect(moverNaFila(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moverNaFila(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moverNaFila(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });
  it("avisos sem nome: todos pausados, equipe sem colegas", () => {
    expect(avisoFilaGeral([{ user_id: "a", nome: "x", posicao: 1, pausado: true }])).toMatch(
      /Banco/,
    );
    expect(avisoFilaGeral([{ user_id: "a", nome: "x", posicao: 1, pausado: false }])).toBeNull();
    const eq = {
      team_id: "t",
      nome: "E",
      membros: [{ user_id: "a", nome: "x", posicao: 1, pausado: false }],
    };
    expect(avisoEquipe(eq, "gestor")).toMatch(/gestor/);
  });
  it("normaliza a resposta do banco (valor desconhecido = padrão)", () => {
    const f = normalizarFila({
      config: { distribuicao: "xyz", dist_fim_equipe: "gestor" },
      geral: null,
    });
    expect(f.config.distribuicao).toBe("captador_depois_rodizio");
    expect(f.config.dist_fim_equipe).toBe("gestor");
    expect(f.geral).toEqual([]);
  });
  it("rótulo do prazo", () => {
    expect([15, 60, 120, 1440].map(prazoRotulo)).toEqual([
      "15 min",
      "1 hora",
      "2 horas",
      "24 horas",
    ]);
  });
  it("detecta a coluna da distribuição ausente (site antes do banco)", () => {
    expect(
      semColunaDistribuicao({
        code: "42703",
        message: "column leads.prazo_aceite_ate does not exist",
      }),
    ).toBe(true);
    expect(
      semColunaDistribuicao({ code: "42703", message: "column leads.arquivado_em does not exist" }),
    ).toBe(false);
  });
});

describe("migration e rollback (travas de texto)", () => {
  it("aditiva: nenhuma tabela/coluna existente é apagada; Eleita/Volute não são ligadas", () => {
    expect(MIG).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(MIG).not.toMatch(/318bb5db|b775f8ae/);
    // Nenhuma imobiliária troca de modo na migration (só a RPC grava o que o admin escolher: SET distribuicao = _modo).
    expect(MIG).not.toMatch(/SET distribuicao = '/i);
    expect(MIG).toMatch(/SET distribuicao = _modo,/);
  });
  it("funções recriadas mantêm SECURITY DEFINER e search_path '' (como em produção)", () => {
    for (const f of [
      "lead_distribuir",
      "leads_processar_prazos",
      "lead_rodizio_proximo",
      "lead_atribuir",
      "lead_config_salvar",
    ]) {
      const i = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${f}(`);
      expect(i, f).toBeGreaterThan(0);
      expect(MIG.slice(i, i + 400), f).toMatch(/SECURITY DEFINER\n SET search_path TO ''/);
    }
  });
  it("tabelas novas sem acesso direto; RPCs sem anon", () => {
    expect(MIG).toMatch(
      /REVOKE ALL ON TABLE public\.lead_fila, public\.lead_fila_pausa FROM PUBLIC, anon, authenticated/,
    );
    expect(MIG).toMatch(/ENABLE ROW LEVEL SECURITY/);
    for (const f of [
      "lead_distribuicao_salvar",
      "lead_fila_ler",
      "lead_fila_ordenar",
      "lead_fila_pausar",
    ])
      expect(MIG).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${f}\\([^)]*\\) FROM PUBLIC, anon;`),
      );
  });
  it("rollback: trava por md5, devolve os corpos de produção e apaga só o que criou", () => {
    expect(RB).toMatch(/decidir antes de desfazer/);
    expect(RB).toMatch(/Rollback não devolveu o corpo de produção/);
    expect(RB).toMatch(/lead_distribuir=0393a84859ec41bd5da6d3058f6d2e62/);
    expect(RB).toMatch(/WHERE distribuicao IN \('captador', 'captador_equipe'\)/);
    expect(RB).not.toMatch(
      /DELETE FROM public\.leads|DELETE FROM public\.lead_eventos|DELETE FROM public\.lead_avisos/,
    );
    const drops = [...RB.matchAll(/DROP (TABLE|FUNCTION|TRIGGER) IF EXISTS (public\.)?(\w+)/g)].map(
      (m) => m[3],
    );
    expect(drops.sort()).toEqual(
      [
        "lead_distribuicao_salvar",
        "lead_equipe_do",
        "lead_equipe_proximo",
        "lead_fila",
        "lead_fila_elegivel",
        "lead_fila_ler",
        "lead_fila_ordenar",
        "lead_fila_pausa",
        "lead_fila_pausar",
        "lead_prazo_ate_limpar",
        "lead_prazo_ate_limpar",
        "lead_proxima_abertura",
      ].sort(),
    );
  });
});
