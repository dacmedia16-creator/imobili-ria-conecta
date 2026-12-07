import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERTA_DUPLICADO,
  ORIGENS_PAINEL,
  alertaDuplicado,
  erroOrigemTexto,
  estadoCartao,
  normalizarPainel,
  urlC2s,
  urlDaOrigem,
} from "./leads-origens";
import { mensagemErroLead } from "./leads";
import { enviarAvisosCorretor } from "./leads-ia-retorno.server";
import { receberLeadGrupoOlx, _zerarFalhasToken } from "./leads-grupo-olx.server";
import { receberLeadC2s } from "./leads-c2s.server";

// t_badc5082 (PR1 da SPEC t_96df44f9): painel "Origens dos leads", aviso "portal" e configuração inicial desligada.
// A suíte de banco (BEGIN…ROLLBACK na homologação) está em scripts/leads-origens-test/run.sh; aqui: regras da tela,
// travas do texto das migrations, log sem dado pessoal e a prova de que o aviso sai pelo canal global da Única.
const MIG = readFileSync("supabase/migrations/20270219120000_leads_origens_painel.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270219120000_leads_origens_painel.rollback.sql",
  "utf8",
);
const CFG = readFileSync(
  "supabase/migrations/20270220120000_leads_origens_eleita_volute.sql",
  "utf8",
);
const RBCFG = readFileSync(
  "docs/sql/rollback/20270220120000_leads_origens_eleita_volute.rollback.sql",
  "utf8",
);
const fn = (txt: string, nome: string) => {
  const i = txt.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  expect(i, nome).toBeGreaterThanOrEqual(0);
  return txt.slice(i, txt.indexOf("$function$;", i) + 11);
};
const ELEITA = "318bb5db-8c3d-4c40-8b13-e92ec5ad8273";
const VOLUTE = "b775f8ae-4269-471a-93bb-5901ea87e310";

describe("painel: regras da tela", () => {
  it("5 cartões na ordem da maquete; ZAP, Chaves e C2S ativos, Imovelweb e Cliquei Mudei 'Aguardando o portal'", () => {
    expect([...ORIGENS_PAINEL]).toEqual([
      "grupo_olx",
      "chavesnamao",
      "imovelweb",
      "cliqueimudei",
      "c2s",
    ]);
    expect(estadoCartao({ origem: "grupo_olx", ligado: true })).toBe("ligado");
    expect(estadoCartao({ origem: "c2s", ligado: false })).toBe("desligado");
    // t_11a77c19 (PR2a): o Chaves na Mão sai de "Aguardando o portal".
    expect(estadoCartao({ origem: "chavesnamao", ligado: false })).toBe("desligado");
    expect(estadoCartao({ origem: "chavesnamao", ligado: true })).toBe("ligado");
    // t_9da5244f: a Cliquei Mudei sai de "Aguardando o portal"; só o Imovelweb continua.
    expect(estadoCartao({ origem: "imovelweb", ligado: true })).toBe("aguardando");
    expect(estadoCartao({ origem: "cliqueimudei", ligado: true })).toBe("ligado");
  });
  it("alerta de duplicado só com C2S E algum portal ligados", () => {
    const l = (o: string, ligado: boolean) => ({ origem: o as "c2s", ligado });
    expect(alertaDuplicado([l("c2s", true), l("grupo_olx", true)])).toBe(true);
    expect(alertaDuplicado([l("c2s", true), l("grupo_olx", false)])).toBe(false);
    expect(alertaDuplicado([l("c2s", false), l("grupo_olx", true)])).toBe(false);
    expect(ALERTA_DUPLICADO).toMatch(/pode chegar lead duplicado/);
  });
  it("URL completa só a partir do token recém-gerado; portais sem formato não geram URL", () => {
    expect(urlDaOrigem("grupo_olx", "https://app/", "T".repeat(43))).toBe(
      `https://app/api/leads/grupo-olx/${"T".repeat(43)}`,
    );
    expect(urlC2s("https://app", "x")).toBe("https://app/api/leads/c2s/x");
    expect(() => urlDaOrigem("imovelweb", "https://app", "x")).toThrow();
  });
  it("normaliza a resposta do banco (ordem fixa, origem desconhecida ignorada, sem token)", () => {
    const p = normalizarPainel({
      aviso_whats: true,
      origens: [
        { origem: "c2s", ligado: true, total: 3, ultimo_erro: "sem_corretor" },
        { origem: "outra", ligado: true },
      ],
    });
    expect(p.origens.map((o) => o.origem)).toEqual([...ORIGENS_PAINEL]);
    expect(p.origens[4]).toMatchObject({ ligado: true, total: 3, ultimo_erro: "sem_corretor" });
    expect(p.juntar_horas).toBe(24);
    expect(JSON.stringify(p)).not.toMatch(/token|hash/);
  });
  it("último erro é só código, traduzido para o administrador", () => {
    expect(erroOrigemTexto("limite")).toMatch(/600/);
    expect(erroOrigemTexto(null)).toBe("—");
    expect(mensagemErroLead("Apenas o administrador gera ou desliga o link")).toMatch(
      /administrador/,
    );
    expect(mensagemErroLead("Origem ainda indisponivel (aguardando o portal)")).toMatch(
      /ainda não está disponível/,
    );
  });
});

describe("migration 20270219120000: travas", () => {
  it("parte dos corpos de PRODUÇÃO (md5 conferido) e mantém search_path/SECURITY DEFINER", () => {
    for (const m of [
      "b97c350e5c3cede20f3f189e19f29db9",
      "a1ef245e171ce01976196eb03f6cdf2b",
      "b8d43561aa692d76b966252f0b9cafbf",
      "22519b37ad42e14b66a880438e03095e",
    ]) {
      expect(MIG).toContain(m);
      expect(RB).toContain(m);
    }
    for (const n of [
      "lead_grupo_olx_receber",
      "lead_c2s_receber",
      "lead_grupo_olx_token",
      "lead_avisos_corretor_reservar",
    ]) {
      expect(fn(MIG, n)).toMatch(/SECURITY DEFINER\n SET search_path TO ''\n/);
      expect(fn(RB, n)).toMatch(/SECURITY DEFINER\n SET search_path TO ''\n/);
    }
    expect(MIG).toMatch(/Atributo diferente da produção/);
  });
  it("D3: link do Grupo ZAP e funções novas exigem administrador (leads_admin)", () => {
    const t = fn(MIG, "lead_grupo_olx_token");
    expect(t).toMatch(/IF NOT public\.leads_admin\(\) THEN/);
    expect(t).not.toMatch(/leads_gestor/);
    for (const n of [
      "lead_origens_painel",
      "lead_origem_token",
      "lead_portal_aviso_configurar",
      "lead_portal_prontidao",
    ])
      expect(fn(MIG, n)).toMatch(
        /IF NOT public\.leads_admin\(\) THEN\s+RAISE EXCEPTION '[^']+' USING ERRCODE = '42501'/,
      );
  });
  it("D1/D2: lead_origens com RLS, sem GRANT ao app, só códigos (sem texto livre)", () => {
    expect(MIG).toMatch(/ALTER TABLE public\.lead_origens ENABLE ROW LEVEL SECURITY/);
    expect(MIG).toMatch(/REVOKE ALL ON public\.lead_origens FROM PUBLIC, anon, authenticated/);
    expect(MIG).not.toMatch(/GRANT [A-Z, ]+ ON public\.lead_origens TO (authenticated|anon)/);
    expect(MIG).toMatch(/ultimo_erro text CHECK \(ultimo_erro ~ '\^\[a-z_\]\{1,30\}\$'\)/);
    expect(MIG).not.toMatch(
      /CREATE TABLE IF NOT EXISTS public\.lead_origens \([^;]*(nome|telefone|email|mensagem)/,
    );
    expect(fn(MIG, "lead_origens_painel")).not.toMatch(/'token|token_hash'|'hash/);
  });
  it("C2S: só contador, nenhum fluxo novo (sem juntar, sem aviso portal)", () => {
    const c = fn(MIG, "lead_c2s_receber");
    expect(c.match(/lead_origem_contar\(/g)).toHaveLength(10);
    expect(c).not.toMatch(/lead_portal_juntar|lead_portal_avisos|'portal'/);
    expect(fn(MIG, "lead_origem_token")).toMatch(/lead_c2s_token_gerar\(_org, now\(\)\)/);
  });
  it("ZAP: contador por resultado e limite de 600/h só da origem grupo_olx", () => {
    const z = fn(MIG, "lead_grupo_olx_receber");
    expect(z.match(/lead_origem_contar\(_org, 'grupo_olx', '[a-z_]+'\)/g)).toHaveLength(8);
    expect(z).toMatch(
      /AND origem = 'grupo_olx'\n\s+AND created_at > now\(\) - interval '1 hour'\) >= 600/,
    );
    expect(z).toMatch(/PERFORM public\.lead_distribuir\(_id, NULL, 'grupo zap', NULL\)/);
  });
  it("D5: aviso 'portal' idempotente para o responsável da vez, chave própria, juntado não reavisa", () => {
    expect(MIG).toMatch(
      /ADD COLUMN IF NOT EXISTS portal_aviso_whats boolean NOT NULL DEFAULT false/,
    );
    expect(MIG).toMatch(/'reativacao',\s+'portal'\)\)/);
    const e = fn(MIG, "lead_portal_aviso_enfileirar");
    expect(e).toMatch(/VALUES \(NEW\.organization_id, NEW\.id, NEW\.responsavel_id, 'portal'/);
    expect(e).toMatch(
      /ON CONFLICT \(lead_id, evento\) DO UPDATE\s+SET user_id = EXCLUDED\.user_id, texto = EXCLUDED\.texto, status = 'pendente'[^;]*WHERE a\.status <> 'enviando' AND a\.user_id IS DISTINCT FROM EXCLUDED\.user_id/,
    );
    expect(e).toMatch(/c\.portal_aviso_whats/);
    expect(e).toMatch(/NEW\.simulado/);
    expect(MIG).toMatch(/AFTER INSERT OR UPDATE OF responsavel_id ON public\.leads/);
    const r = fn(MIG, "lead_avisos_corretor_reservar");
    expect(r).toMatch(/OR \(a\.evento = 'portal' AND c\.portal_aviso_whats\)\)/);
    expect(r).toMatch(/AND l\.responsavel_id = a\.user_id/);
    expect(r).toMatch(/lead_portal_aviso_texto\(_a\.lead_id\)/);
    // o bloco "juntado" do ZAP não cria lead nem aviso
    const z = fn(MIG, "lead_grupo_olx_receber");
    const juntado = z.slice(
      z.indexOf("IF _ja IS NOT NULL THEN"),
      z.indexOf("RETURN jsonb_build_object('r', 'juntado')"),
    );
    expect(juntado).not.toMatch(/lead_avisos_corretor|lead_inserir/);
  });
  it("funções internas só para o servidor; nenhuma chamada externa na migration", () => {
    for (const n of ["lead_origem_contar(uuid, text, text)", "lead_portal_aviso_texto(uuid)"]) {
      expect(MIG).toContain(`REVOKE ALL ON FUNCTION public.${n} FROM PUBLIC, anon, authenticated;`);
      expect(MIG).toContain(`GRANT EXECUTE ON FUNCTION public.${n} TO service_role;`);
    }
    expect(MIG).toContain(
      "REVOKE ALL ON FUNCTION public.lead_portal_aviso_enfileirar() FROM PUBLIC, anon, authenticated;",
    );
    // ("ziontalk" aparece só como valor de ia_canal no corpo de produção da reserva, não como chamada.)
    expect(MIG + CFG).not.toMatch(/net\.http|http_post|pg_net|send_message|https?:\/\//i);
  });
  it("rollback desfaz tudo e confere o md5 de produção", () => {
    for (const s of [
      "DROP TRIGGER IF EXISTS zz_lead_portal_aviso ON public.leads",
      "DROP TABLE IF EXISTS public.lead_origens",
      "DROP COLUMN IF EXISTS portal_aviso_whats",
      "DELETE FROM public.lead_avisos_corretor WHERE evento = 'portal'",
      "DROP FUNCTION IF EXISTS public.lead_origem_contar(uuid, text, text)",
    ])
      expect(RB).toContain(s);
    expect(RB).toMatch(/não voltou igual à produção/);
    expect(RB).not.toMatch(/lead_origem_contar\(_org/);
  });
});

describe("migration 20270220120000: Eleita e Volute desligadas (D8)", () => {
  it("cria lead_config com rodízio e tudo desligado, sem tocar em ia_ativa nem gerar token", () => {
    expect(CFG).toContain(ELEITA);
    expect(CFG).toContain(VOLUTE);
    expect(CFG).toMatch(
      /INSERT INTO public\.lead_config \(organization_id, distribuicao, portal_aviso_whats, c2s_aviso_whats\)/,
    );
    expect(CFG).toMatch(/'rodizio', false, false/);
    expect(CFG).toMatch(/ON CONFLICT \(organization_id\) DO NOTHING/);
    expect(CFG).not.toMatch(/ia_ativa\s*=|token_hash\s*=|SET\s+portal_aviso_whats\s*=\s*true/i);
    expect(CFG).toMatch(/RAISE EXCEPTION 'Eleita\/Volute com origem ou aviso ligado/);
  });
  it("rollback para se já houver lead ou origem ligada", () => {
    expect(RBCFG).toMatch(/já têm leads/);
    expect(RBCFG).toMatch(/desligue pelo painel/);
  });
});

describe("aviso sai pelo número da Única (canal global)", () => {
  afterEach(() => vi.restoreAllMocks());
  it("enviarAvisosCorretor usa a chave global do servidor, sem olhar a imobiliária do aviso", async () => {
    const fetchFn = vi.fn(async () => new Response("", { status: 201 }));
    const avisoResultado = vi.fn(async () => undefined);
    // Dois avisos "portal" de imobiliárias diferentes (Eleita e Volute): mesma chave, mesmo endpoint.
    const n = await enviarAvisosCorretor(null, {
      env: { LEADS_IA_ENVIO_REAL: "on", ZIONTALK_LEADS_IA_API_KEY: "chave-da-unica" },
      fetchFn: fetchFn as unknown as typeof fetch,
      avisosReservar: async () => ({
        data: [
          { aviso_id: "a1", telefone: "15999990001", texto: "Novo lead de portal (Eleita)" },
          { aviso_id: "a2", telefone: "15999990002", texto: "Novo lead de portal (Volute)" },
        ],
        error: null,
      }),
      avisoResultado,
    });
    expect(n).toBe(2);
    const auth = (fetchFn.mock.calls as unknown as [string, RequestInit][]).map(
      ([u, i]) => `${u} ${(i.headers as Record<string, string>).Authorization}`,
    );
    expect(new Set(auth).size).toBe(1);
    expect(auth[0]).toContain(`Basic ${btoa("chave-da-unica:")}`);
    expect(avisoResultado).toHaveBeenCalledWith("a1", true);
    expect(avisoResultado).toHaveBeenCalledWith("a2", true);
  });
  it("sem a trava geral ligada nada é reservado nem enviado", async () => {
    const avisosReservar = vi.fn();
    expect(
      await enviarAvisosCorretor(null, { env: {}, avisosReservar, avisoResultado: vi.fn() }),
    ).toBe(0);
    expect(avisosReservar).not.toHaveBeenCalled();
  });
  it("o código do envio não tem canal por imobiliária (nada de ia_canal_numero/organization_id no envio)", () => {
    const src = readFileSync("src/lib/leads-ia-retorno.server.ts", "utf8");
    const i = src.indexOf("export async function enviarAvisosCorretor(");
    const corpo = src.slice(i, src.indexOf("\n}\n", i));
    expect(corpo).toMatch(/escolherCanal\(deps\.env, deps\.fetchFn\)/);
    expect(corpo).not.toMatch(/organization|ia_canal_numero|chipDoLead/);
  });
});

describe("log sem dado pessoal (ZAP e C2S)", () => {
  afterEach(() => vi.restoreAllMocks());
  const NOME = "Fulana Ficticia Logteste";
  const TEL = "15988887777";
  const MAIL = "fulana.logteste@exemplo.test";
  const TOKEN = "Z".repeat(43);
  it("erros do banco e respostas inesperadas não levam corpo, nome, telefone, e-mail nem token ao console", async () => {
    _zerarFalhasToken();
    const logs: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, m).mockImplementation(
        (...a: unknown[]) => void logs.push(a.map(String).join(" ")),
      );
    const corpo = JSON.stringify({ originLeadId: "L1", name: NOME, phone: TEL, email: MAIL });
    const req = (u: string, b: string) =>
      new Request(u, {
        method: "POST",
        headers: { authorization: `Basic ${btoa("x:y")}` },
        body: b,
      });
    await receberLeadGrupoOlx(
      req(`https://app/api/leads/grupo-olx/${TOKEN}`, corpo),
      TOKEN,
      async () => ({
        data: null,
        error: { code: "XX000", message: `falhou ${NOME} ${TEL}` } as { code: string },
      }),
    );
    await receberLeadGrupoOlx(
      req(`https://app/api/leads/grupo-olx/${TOKEN}`, corpo),
      TOKEN,
      async () => {
        throw new Error(`boom ${NOME}`);
      },
    );
    await receberLeadGrupoOlx(
      req(`https://app/api/leads/grupo-olx/${TOKEN}`, corpo),
      TOKEN,
      async () => ({
        data: { r: "?" },
        error: null,
      }),
    );
    const c2s = JSON.stringify({
      data: { id: "K1", attributes: { customer: { name: NOME, phone: TEL, email: MAIL } } },
    });
    await receberLeadC2s(req(`https://app/api/leads/c2s/${TOKEN}`, c2s), TOKEN, async () => ({
      data: null,
      error: { code: "XX000", message: `falhou ${NOME}` } as { code: string },
    }));
    const tudo = logs.join("\n");
    expect(logs.length).toBeGreaterThan(0);
    for (const proibido of [NOME, TEL, MAIL, TOKEN, "Basic", "originLeadId"])
      expect(tudo).not.toContain(proibido);
  });
});
