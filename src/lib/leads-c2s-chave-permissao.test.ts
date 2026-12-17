/**
 * t_2666f43c: 42501 do banco (ator que não é administrador da imobiliária nem da plataforma: admin de outra org,
 * corretor) mostra "Apenas o administrador desta imobiliária pode mexer na chave do C2S." — e não mais
 * "Não foi possível salvar agora". Só dados sintéticos; nenhuma rede (fetch falso que falha se for chamado).
 */
import { describe, expect, it, vi } from "vitest";
import {
  gerarLinkEAssinarC2s,
  gravarChaveC2s,
  removerChaveC2s,
  type DepsChave,
} from "@/lib/leads-c2s-chave.server";

const MSG = "Apenas o administrador desta imobiliária pode mexer na chave do C2S.";
const GENERICA = "Não foi possível salvar agora. Tente de novo.";
const CHAVE = "CHAVE-FALSA-SINTETICA-ORG-A-0001";

type Rpc = DepsChave["admin"]["rpc"];
function montar(falhaEm: string | null, code = "42501") {
  // C2S falso: só o /subscribe, sempre 200 (nenhuma rede real).
  const fetchFn = vi.fn(
    async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  );
  const admin: { rpc: Rpc } = {
    rpc: (async (fn: string) => {
      if (fn === falhaEm) return { data: null, error: { code, message: "x" } };
      if (fn === "lead_c2s_chave_status")
        return { data: { configurada: true, link_ativo: false }, error: null };
      if (fn === "lead_c2s_chave_da_org") return { data: CHAVE, error: null };
      return { data: null, error: null };
    }) as Rpc,
  };
  const deps: DepsChave = {
    usuario: { rpc: (async () => ({ data: "org-a", error: null })) as Rpc },
    admin,
    userId: "u1",
    fetchFn: fetchFn as unknown as typeof fetch,
    origem: "https://app.exemplo.test",
    requestId: "req-1",
  };
  return { deps, fetchFn };
}

describe("mensagem certa quando o banco recusa (42501)", () => {
  it("gravar", async () => {
    const e = await gravarChaveC2s(montar("lead_c2s_chave_gravar").deps, CHAVE).catch((x) => x);
    expect(e.message).toBe(MSG);
    expect(e.codigo).toBe("sem_permissao");
  });
  it("remover", async () => {
    const e = await removerChaveC2s(montar("lead_c2s_chave_remover").deps).catch((x) => x);
    expect(e.message).toBe(MSG);
  });
  for (const fn of ["lead_c2s_chave_status", "lead_c2s_chave_da_org", "lead_c2s_token_definir"]) {
    it(`link/assinatura: 42501 em ${fn}`, async () => {
      const { deps } = montar(fn);
      const e = await gerarLinkEAssinarC2s(deps, {
        acompanhar: false,
        confirmarRotacao: true,
      }).catch((x) => x);
      expect(e.message).toBe(MSG);
    });
  }
  it("link: 42501 antes de assinar não chama o C2S", async () => {
    const { deps, fetchFn } = montar("lead_c2s_chave_da_org");
    await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: true }).catch(
      () => null,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("outro erro do banco continua com a mensagem genérica", async () => {
    const e = await gravarChaveC2s(montar("lead_c2s_chave_gravar", "XX000").deps, CHAVE).catch(
      (x) => x,
    );
    expect(e.message).toBe(GENERICA);
  });
});
