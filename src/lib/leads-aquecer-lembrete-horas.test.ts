import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// t_763ba6d7 (Denis 01/12): o lembrete da reativação sai 2 HORAS depois da 1ª mensagem (era 3 dias), sempre dentro da
// janela seg-sáb 9h-19h. O "frio" continua 3 dias depois do lembrete, num prazo separado. O comportamento no banco
// (borda das 19h, domingo, 9h, travas, limite do chip, intervalo, frio) é provado na homologação por
// supabase/tests/run-leads-aquecer-lembrete-horas.sh. Aqui: tela/RPC e o texto da migration.

const rpc = vi.fn(async (..._a: unknown[]) => ({ data: null, error: null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a) },
}));

const { salvarAquecer, validarAquecer } = await import("./leads-aquecer-db");

const MIG = readFileSync(
  "supabase/migrations/20270124120000_leads_aquecer_lembrete_horas.sql",
  "utf8",
);
const RB = readFileSync(
  "docs/sql/rollback/20270124120000_leads_aquecer_lembrete_horas.rollback.sql",
  "utf8",
);
const TELA = readFileSync("src/components/leads/LeadsAquecerConfig.tsx", "utf8");

const base = { ativo: true, dias: 30, limite_dia: 15, rampa_inicio: 10, rampa_passo: 1 };

describe("lembrete em horas: tela e RPC", () => {
  beforeEach(() => rpc.mockClear());

  it("aceita 2 horas e frio de 3 dias; recusa fora dos limites", () => {
    expect(validarAquecer({ ...base, lembrete_horas: 2, frio_dias: 3 })).toBeNull();
    expect(validarAquecer({ ...base, lembrete_horas: 0, frio_dias: 3 })).toMatch(/Lembrete/);
    expect(validarAquecer({ ...base, lembrete_horas: 73, frio_dias: 3 })).toMatch(/Lembrete/);
    expect(validarAquecer({ ...base, lembrete_horas: 2.5, frio_dias: 3 })).toMatch(/Lembrete/);
    expect(validarAquecer({ ...base, lembrete_horas: 2, frio_dias: 0 })).toMatch(/Frio/);
    expect(validarAquecer({ ...base, lembrete_horas: 2, frio_dias: 15 })).toMatch(/Frio/);
  });

  it("salvar manda as horas do lembrete e os dias do frio (separados)", async () => {
    await salvarAquecer({ ...base, lembrete_horas: 2, frio_dias: 3 });
    expect(rpc).toHaveBeenCalledWith("lead_aquecer_salvar", {
      _ativo: true,
      _dias: 30,
      _limite_dia: 15,
      _rampa_inicio: 10,
      _rampa_passo: 1,
      _lembrete_horas: 2,
      _frio_dias: 3,
    });
  });

  it("a tela mostra 'Lembrete após (horas)' e 'Frio após o lembrete (dias)'", () => {
    expect(TELA).toMatch(/Lembrete após \(horas\)/);
    expect(TELA).toMatch(/Frio após o lembrete \(dias\)/);
    expect(TELA).toMatch(/campo\("lembrete_horas"\)/);
    expect(TELA).toMatch(/campo\("frio_dias"\)/);
    expect(TELA).not.toMatch(/Lembrete após \(dias\)/);
  });
});

describe("lembrete em horas: migration e rollback (texto)", () => {
  it("lembrete conta em HORAS (padrão 2) e o frio usa o prazo próprio (padrão 3, copiado do de hoje)", () => {
    expect(MIG).toMatch(/aquecer_lembrete_horas integer NOT NULL DEFAULT 2/);
    expect(MIG).toMatch(/CHECK \(aquecer_lembrete_horas BETWEEN 1 AND 72\)/);
    expect(MIG).toMatch(/aquecer_frio_dias integer NOT NULL DEFAULT 3/);
    expect(MIG).toMatch(/SET aquecer_frio_dias = aquecer_lembrete_dias/);
    expect(MIG).toMatch(
      /a\.enviado_em <= now\(\) - make_interval\(hours => _c\.aquecer_lembrete_horas\)/,
    );
    expect(MIG).toMatch(
      /a\.lembrete_em <= now\(\) - make_interval\(days => _c\.aquecer_frio_dias\)/,
    );
    expect(MIG).toMatch(
      /a\.enviado_em <= now\(\) - make_interval\(days => 2 \* _c\.aquecer_frio_dias\)/,
    );
  });

  it("a janela continua a mesma trava (seg-sáb 9h-19h) e o envio segue 1 por chip livre", () => {
    const f = MIG.slice(MIG.indexOf("FUNCTION public.lead_aquecer_preparar_chips"));
    expect(f).toMatch(/public\.lead_aquecer_horario\(c\.ia_domingo, _agora\)/);
    expect(f).toMatch(/k\.proximo_em IS NULL OR k\.proximo_em <= now\(\)/);
    expect(f).toMatch(/< least\(_c\.aquecer_limite_dia/);
  });

  it("textos das mensagens não mudam (a migration não toca em lead_aquecer_texto)", () => {
    expect(MIG).not.toMatch(/FUNCTION public\.lead_aquecer_texto/);
  });

  it("rollback volta as funções sem horas e tira as colunas e a versão nova do salvar", () => {
    const corpos = RB.slice(
      RB.indexOf("CREATE OR REPLACE"),
      RB.indexOf("UPDATE public.lead_config"),
    );
    expect(corpos).not.toMatch(/lembrete_horas|frio_dias/);
    expect(RB).toMatch(/COLUMN IF EXISTS aquecer_lembrete_horas/);
    expect(RB).toMatch(/COLUMN IF EXISTS aquecer_frio_dias/);
    expect(RB).toMatch(/SET aquecer_lembrete_dias = aquecer_frio_dias/);
    expect(RB).toMatch(
      /FUNCTION IF EXISTS public\.lead_aquecer_salvar\(boolean, integer, integer, integer, integer, integer, integer\)/,
    );
  });
});
