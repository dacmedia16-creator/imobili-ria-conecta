import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { receberLeadC2s, type RpcC2s } from "./leads-c2s.server";

// t_01675911 (Denis 01/12/2026): "eu não quero receber esse leads de corretores q não tem cadastro no adm max".
// Antes: corretor do C2S sem cadastro ativo no ADM -> lead ia para o responsável padrão (Denis).
// Agora: o lead não entra; o banco responde 'sem_corretor' e o servidor devolve 200 (o C2S não reenvia).
// O comportamento no Postgres foi provado no ensaio em produção desfeito (fora do repo, com dados reais).
const ARQ = "supabase/migrations/20270119120000_leads_c2s_sem_corretor.sql";
const RBA = "docs/sql/rollback/20270119120000_leads_c2s_sem_corretor.rollback.sql";
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(ARQ);
const RB = ler(RBA);
const ANTES = readFileSync("supabase/migrations/20270105120000_crm_funil_locacao.sql", "utf8");
const TOKEN = "A".repeat(43);
const bloco = (src: string, nome: string) => {
  const i = src.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  expect(i, nome).toBeGreaterThanOrEqual(0);
  return src.slice(i, src.indexOf("$function$;", i) + 11);
};
const LEAD = {
  data: {
    id: "abc123",
    attributes: {
      created_at: "2026-12-01T10:00:00-03:00",
      customer: { name: "Cliente Fictício", phone: "5511900000001" },
      seller: { email: "sem-cadastro@example.com", name: "Corretor Sem Cadastro" },
    },
  },
};
const post = (rpc: RpcC2s) =>
  receberLeadC2s(
    new Request(`https://app/api/leads/c2s/${TOKEN}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(LEAD),
    }),
    TOKEN,
    rpc,
  );

describe("C2S: corretor sem cadastro ativo no ADM não importa (t_01675911)", () => {
  it("servidor: 'sem_corretor' do banco vira 200, sem log de dado pessoal", async () => {
    const logs: string[] = [];
    const spy = vi
      .spyOn(console, "error")
      .mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    const r = await post(vi.fn(async () => ({ data: { r: "sem_corretor" }, error: null })));
    spy.mockRestore();
    expect(r.status).toBe(200); // antes: 503 (resposta inesperada) e o C2S reenviaria para sempre
    expect(await r.json()).toEqual({ r: "sem_corretor" });
    expect(logs.join("\n")).not.toMatch(/Cliente Fictício|5511900000001|sem-cadastro@example\.com/);
  });

  it("banco: sem correspondência não usa o responsável padrão e para antes de criar o lead", () => {
    expect(MIG, ARQ).not.toBe("");
    const f = bloco(MIG, "lead_c2s_receber");
    expect(f).not.toMatch(/ia_corretor_passagem_id/);
    const i = f.indexOf("IF _resp IS NULL THEN");
    expect(i).toBeGreaterThan(0);
    const ramo = f.slice(i, f.indexOf("END IF;", i));
    expect(ramo).toMatch(/RETURN jsonb_build_object\('r', 'sem_corretor'\)/);
    // a recusa vem antes de inserir lead, evento, sino ou aviso
    for (const depois of [
      "lead_inserir(",
      "lead_notificar(",
      "lead_avisos_corretor",
      "lead_eventos",
    ])
      expect(f.indexOf(depois), depois).toBeGreaterThan(i);
    // e antes de ler dados do cliente
    expect(f.indexOf("_a->'customer'")).toBeGreaterThan(i);
  });

  it("banco: o registro técnico é só contagem (sem dado pessoal), sem aviso", () => {
    const f = bloco(MIG, "lead_c2s_receber");
    const ramo = f.slice(f.indexOf("IF _resp IS NULL THEN"), f.indexOf("'sem_corretor'"));
    expect(ramo).toMatch(
      /INSERT INTO public\.lead_c2s_ignorados AS g \(organization_id, dia, motivo\)/,
    );
    expect(ramo).toMatch(/DO UPDATE SET n = g\.n \+ 1/);
    expect(ramo).not.toMatch(
      /_s->>|_a->|_nome|_tel|_mail|_ext|lead_notificar|lead_avisos_corretor/,
    );
    const tab = MIG.slice(MIG.indexOf("CREATE TABLE IF NOT EXISTS public.lead_c2s_ignorados"));
    expect(tab.slice(0, tab.indexOf(");"))).not.toMatch(
      /nome|telefone|email|externo|seller|lead_id/,
    );
    expect(MIG).toMatch(/ALTER TABLE public\.lead_c2s_ignorados ENABLE ROW LEVEL SECURITY/);
    expect(MIG).toMatch(
      /REVOKE ALL ON public\.lead_c2s_ignorados FROM PUBLIC, anon, authenticated/,
    );
  });

  it("banco: corretor cadastrado segue igual (aceito, sem prazo, sino e aviso WhatsApp 'c2s')", () => {
    const f = bloco(MIG, "lead_c2s_receber");
    expect(f).toMatch(/lead_c2s_responsavel\(_c\.organization_id, _s->>'email', _s->>'name'\)/);
    expect(f).toMatch(/sem_prazo = _resp IS NOT NULL/);
    expect(f).toMatch(/aceito_em = CASE WHEN _resp IS NOT NULL THEN now\(\) END/);
    expect(f).toMatch(/PERFORM public\.lead_notificar\(_resp/);
    expect(f).toMatch(
      /IF _c\.c2s_aviso_whats THEN[\s\S]*'c2s', 'Novo lead do C2S \(texto montado no envio\)\.'/,
    );
    expect(f).toMatch(
      /IF EXISTS \(SELECT 1 FROM public\.leads WHERE[^)]*externo_id = _ext\) THEN\s+RETURN jsonb_build_object\('r', 'duplicado'\)/,
    );
  });

  it("só esta função muda: responsável padrão dos outros fluxos fica", () => {
    expect(MIG.match(/CREATE OR REPLACE FUNCTION/g)?.length).toBe(1);
    expect(MIG).not.toMatch(/UPDATE public\.lead_config|ia_corretor_passagem_id\s*=/);
    expect(MIG).not.toMatch(/FUNCTION public\.(lead_c2s_responsavel|lead_pode_ser_responsavel)\(/);
    expect(MIG).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.lead_c2s_receber\(text, jsonb\) TO service_role/,
    );
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.lead_c2s_receber\(text, jsonb\) FROM PUBLIC, anon, authenticated/,
    );
  });

  it("rollback volta o corpo anterior (responsável padrão) e apaga a contagem", () => {
    expect(RB, RBA).not.toBe("");
    const volta = bloco(RB, "lead_c2s_receber").replace(/;$/, "");
    const antes = bloco(ANTES, "lead_c2s_receber").replace(/;$/, "");
    expect(volta.trim()).toBe(antes.trim());
    expect(RB).toMatch(/DROP TABLE IF EXISTS public\.lead_c2s_ignorados/);
    expect(RB).not.toMatch(/^DELETE FROM public\.leads/m);
  });
});
