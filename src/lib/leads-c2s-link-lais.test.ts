import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_c7337977 (Denis 01/12/2026): o aviso WhatsApp do lead C2S ao corretor leva o link da conversa da Laís no C2S.
// O comportamento ponta a ponta (webhook -> texto) é provado no Postgres pela suíte supabase/tests/leads_c2s_link_lais.sql
// (bash supabase/tests/run-leads-c2s-link-lais.sh: funções atuais FALHAM, migration nova PASSA tudo,
// suíte do aviso limpo continua 19/19, rollback volta os corpos idênticos).
// Aqui: o texto com e sem link e as travas do arquivo (quem recebe, quando, fila e idempotência não mudam).
const MIG_PATH = "supabase/migrations/20270120120000_leads_c2s_link_lais.sql";
const RB_PATH = "docs/sql/rollback/20270120120000_leads_c2s_link_lais.rollback.sql";
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(MIG_PATH);
const RB = ler(RB_PATH);
// Recebimento de partida = o do PR #458 (t_01675911), que publica antes deste.
const SEM_CORRETOR = readFileSync(
  "supabase/migrations/20270119120000_leads_c2s_sem_corretor.sql",
  "utf8",
);
const LIMPO = readFileSync("supabase/migrations/20270114120000_leads_c2s_aviso_limpo.sql", "utf8");
const SUITE = ler("supabase/tests/leads_c2s_link_lais.sql");
const bloco = (src: string, nome: string) => {
  const i = src.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  if (i < 0) return "";
  return src.slice(i, src.indexOf("$function$;", i) + 11);
};
// Mesma regra da função lead_c2s_lais_url (o regex é extraído do próprio arquivo da migration).
const regexDaMigration = () => {
  const m = bloco(MIG, "lead_c2s_lais_url").match(/'\((https:[^']+)\)\(\?!\[0-9a-z-\]\)', 'i'/);
  return m ? new RegExp(`(${m[1].replace(/\\\\/g, "\\")})(?![0-9a-z-])`, "i") : null;
};

describe("aviso C2S com o link da conversa da Laís (Denis 01/12)", () => {
  it("migration e rollback existem, com versão única e depois do #458", () => {
    expect(MIG, MIG_PATH).not.toBe("");
    expect(RB, RB_PATH).not.toBe("");
    const versoes = readdirSync("supabase/migrations").map((f) => f.split("_")[0]);
    expect(versoes.filter((v) => v === "20270120120000")).toHaveLength(1);
    expect(versoes.filter((v) => v === "20270119120000")).toHaveLength(1);
  });

  it("texto com link: bloco da Laís logo antes do 📍; sem link: igual ao de hoje", () => {
    const f = bloco(MIG, "lead_c2s_aviso_texto");
    expect(f).toContain("E'🤖 *Conversa com a Laís*\\n' || l.c2s_lais_url");
    expect(f).toContain("_rod := concat_ws(E'\\n\\n', _lais, _rod);");
    // sem link, _lais é NULL e concat_ws devolve o rodapé de antes: o resto do corpo é idêntico ao modelo aprovado
    const semLais = f
      .replace(/ _lais text;/, "")
      .replace(/\n {2}-- t_c7337977:[^\n]*\n[^\n]*\n[^\n]*\n {2}_rod := concat_ws[^\n]*\n\n/, "\n");
    expect(semLais).toBe(bloco(LIMPO, "lead_c2s_aviso_texto"));
  });

  it("só aceita a URL da Laís no formato exato (sem domínio parecido nem lixo grudado)", () => {
    const re = regexDaMigration();
    expect(re).not.toBeNull();
    const pega = (t: string) => t.match(re as RegExp)?.[1]?.toLowerCase() ?? null;
    const ok = "https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000aaaa";
    expect(pega(`*Você pode ler a conversa completa através do link:* ${ok}`)).toBe(ok);
    expect(pega(`${ok.toUpperCase().replace("HTTPS", "https")}.`)).toBe(ok);
    expect(pega(ok.replace("casa.lais.ai", "casa.lais.ai.golpe.com"))).toBeNull();
    expect(pega(ok.replace("https", "http"))).toBeNull();
    expect(pega(`${ok}XYZ`)).toBeNull();
    expect(MIG).toMatch(/CHECK \(c2s_lais_url IS NULL OR c2s_lais_url ~ '\^https:\/\/casa/);
  });

  it("recebimento: só grava a URL; quem recebe, quando, fila e idempotência iguais", () => {
    const novo = bloco(MIG, "lead_c2s_receber");
    const antigo = bloco(SEM_CORRETOR, "lead_c2s_receber");
    const limpo = novo
      .replace(" _lais text;", "")
      .replace(/ {2}-- t_c7337977:[^\n]*\n {2}_lais := public\.lead_c2s_lais_url\(_msgs\);\n/, "")
      .replace(" c2s_lais_url = _lais,", "");
    expect(novo).not.toBe(antigo);
    expect(limpo).toBe(antigo);
    expect(novo).toContain("ON CONFLICT (lead_id, evento) DO NOTHING");
    // regra do #458 preservada: sem cadastro = não importa (sem fallback para o responsável padrão)
    expect(novo).toContain("RETURN jsonb_build_object('r', 'sem_corretor');");
    expect(novo).not.toContain("ia_corretor_passagem_id");
    expect(novo).toContain(
      "IF _criado < _c.c2s_desde THEN RETURN jsonb_build_object('r', 'antigo')",
    );
  });

  it("não mexe em fila, chave, Nicole, chips, freio ou avisos de venda", () => {
    const codigo = MIG.replace(/--[^\n]*/g, "");
    expect(codigo).not.toMatch(
      /lead_avisos_corretor_reservar|lead_reativo_|c2s_aviso_whats\s*=|ia_ativa\s*=|aquecer_|sale/i,
    );
    expect(codigo).toContain(
      "REVOKE ALL ON FUNCTION public.lead_c2s_lais_url(jsonb) FROM PUBLIC, anon, authenticated;",
    );
    expect(codigo).toContain(
      "REVOKE ALL ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) FROM PUBLIC, anon, authenticated;",
    );
    expect(codigo).not.toMatch(/GRANT [^;]*TO (anon|authenticated)/);
  });

  it("rollback volta os corpos de antes e apaga helper e coluna", () => {
    expect(bloco(RB, "lead_c2s_receber")).toBe(bloco(SEM_CORRETOR, "lead_c2s_receber"));
    expect(bloco(RB, "lead_c2s_aviso_texto")).toBe(bloco(LIMPO, "lead_c2s_aviso_texto"));
    expect(RB).toContain("DROP FUNCTION IF EXISTS public.lead_c2s_lais_url(jsonb);");
    expect(RB).toContain("ALTER TABLE public.leads DROP COLUMN IF EXISTS c2s_lais_url;");
  });

  it("suíte do banco cobre com e sem link, link falso e reenvio", () => {
    for (const c of [
      "com link: texto final exato",
      "sem link: texto igual ao de hoje",
      "link falso/fora do formato: sem link",
      "reenvio: lead e aviso inalterados",
      "idempotência: 1 aviso c2s por lead",
      "corretor sem cadastro (#458): não importa, sem aviso",
    ])
      expect(SUITE).toContain(`'${c}'`);
  });
});
