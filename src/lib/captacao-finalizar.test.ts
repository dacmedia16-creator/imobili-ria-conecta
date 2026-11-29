import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MOTIVOS_FINALIZAR,
  abaDaCaptacao,
  descricaoParaEnvio,
  podeFinalizar,
  podeReabrir,
  seloFinalizada,
  validarFinalizacao,
} from "@/lib/captacao-finalizar";
import { filtrarCaptacoes, type MinhaCaptacao } from "@/lib/minha-carreira";

// t_bea96dd2: "Finalizar captação" com motivo obrigatório, reabrir e permissão.
const DONO = "u-dono";
const OUTRO = "u-outro";
const aprovada = { status: "aprovada" as const, captor_id: DONO, archived_at: null };
const finalizada = {
  ...aprovada,
  archived_at: "2026-11-29T12:00:00Z",
  finalizada_at: "2026-11-29T12:00:00Z",
};

describe("motivos da finalização (tela)", () => {
  it("lista fechada com os 4 motivos pedidos", () => {
    expect(MOTIVOS_FINALIZAR.map((m) => m.id)).toEqual([
      "venda_fora",
      "fim_exclusividade",
      "cancelada",
      "outros",
    ]);
  });

  it.each([
    ["venda_fora", "Finalizada — Venda feita fora do sistema"],
    ["fim_exclusividade", "Finalizada — Fim da exclusividade"],
    ["cancelada", "Finalizada — Captação cancelada"],
  ])("motivo %s passa sem descrição e mostra o selo certo", (motivo, selo) => {
    expect(validarFinalizacao(motivo, "")).toBeNull();
    expect(seloFinalizada(motivo, null)).toBe(selo);
  });

  it("Outros com descrição passa; o selo mostra a descrição", () => {
    expect(validarFinalizacao("outros", "Proprietário vai alugar")).toBeNull();
    expect(seloFinalizada("outros", "Proprietário vai alugar")).toBe(
      "Finalizada — Proprietário vai alugar",
    );
    expect(descricaoParaEnvio("outros", "  Proprietário   vai alugar ")).toBe(
      "Proprietário vai alugar",
    );
  });

  it("trocou de 'Outros' para outro motivo: a descrição digitada não é enviada", () => {
    expect(descricaoParaEnvio("cancelada", "texto que ficou escondido")).toBeNull();
    expect(validarFinalizacao("cancelada", "x".repeat(300))).toBeNull();
  });

  it("Outros sem descrição (vazio, espaços ou curta) bloqueia", () => {
    for (const d of ["", "   ", "ab", "\u00a0\u00a0\u00a0", "..."])
      expect(validarFinalizacao("outros", d)).toMatch(/descreva o motivo/i);
  });

  it("sem motivo ou motivo fora da lista bloqueia; descrição longa demais bloqueia", () => {
    expect(validarFinalizacao("", "")).toMatch(/escolha o motivo/i);
    expect(validarFinalizacao(null, "")).toMatch(/escolha o motivo/i);
    expect(validarFinalizacao("motivo_inventado", "")).toMatch(/escolha o motivo/i);
    expect(validarFinalizacao("outros", "x".repeat(201))).toMatch(/muito longa/i);
  });
});

describe("quem pode finalizar e reabrir (tela)", () => {
  it("dono e gestor/admin podem; outro corretor (ou outra imobiliária) não", () => {
    expect(podeFinalizar(aprovada, DONO, false, false)).toBe(true);
    expect(podeFinalizar(aprovada, OUTRO, true, false)).toBe(true);
    expect(podeFinalizar(aprovada, OUTRO, false, false)).toBe(false);
    expect(podeFinalizar(aprovada, null, true, false)).toBe(false);
  });

  it("só aprovada, não arquivada, não finalizada e não vendida pelo sistema", () => {
    expect(podeFinalizar({ ...aprovada, status: "enviada" }, DONO, false, false)).toBe(false);
    expect(podeFinalizar({ ...aprovada, archived_at: "x" }, DONO, false, false)).toBe(false);
    expect(podeFinalizar(finalizada, DONO, false, false)).toBe(false);
    expect(podeFinalizar(aprovada, DONO, false, true)).toBe(false);
  });

  it("reabrir: só finalizada; dono ou gestor; outro corretor não", () => {
    expect(podeReabrir(finalizada, DONO, false)).toBe(true);
    expect(podeReabrir(finalizada, OUTRO, true)).toBe(true);
    expect(podeReabrir(finalizada, OUTRO, false)).toBe(false);
    expect(podeReabrir(aprovada, DONO, false)).toBe(false);
  });

  it("lista: finalizada vai para a aba própria; arquivada continua em Arquivadas", () => {
    expect(abaDaCaptacao(aprovada)).toBe("ativas");
    expect(abaDaCaptacao({ archived_at: "x" })).toBe("arquivadas");
    expect(abaDaCaptacao(finalizada)).toBe("finalizadas");
  });
});

const cap = (over: Partial<MinhaCaptacao>): MinhaCaptacao => ({
  capture_id: "a",
  imovel: "Casa — Centro",
  status: "aprovada",
  listing_code: null,
  coletado_em: null,
  views: 10,
  contacts: 0,
  parado: true,
  vence_em: null,
  dias_restantes: null,
  ...over,
});

describe("Minhas captações: filtro Finalizadas", () => {
  const lista = [
    cap({ capture_id: "a" }),
    cap({ capture_id: "b", parado: false }),
    cap({ capture_id: "f", status: "finalizada", parado: null, finalizada_motivo: "cancelada" }),
  ];
  it("Todas e Só paradas escondem a finalizada; Finalizadas mostra só ela", () => {
    expect(filtrarCaptacoes(lista, "todas").map((c) => c.capture_id)).toEqual(["a", "b"]);
    expect(filtrarCaptacoes(lista, "paradas").map((c) => c.capture_id)).toEqual(["a"]);
    expect(filtrarCaptacoes(lista, "finalizadas").map((c) => c.capture_id)).toEqual(["f"]);
  });
  it("reaberta (volta como aprovada) reaparece em Todas", () => {
    const reaberta = lista.map((c) =>
      c.capture_id === "f" ? { ...c, status: "aprovada", finalizada_motivo: null } : c,
    );
    expect(filtrarCaptacoes(reaberta, "todas")).toHaveLength(3);
    expect(filtrarCaptacoes(reaberta, "finalizadas")).toHaveLength(0);
  });
});

const V = "20270112120000_captacao_finalizar_motivo";
const ler = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const migration = ler(`supabase/migrations/${V}.sql`);
const rollback = ler(`supabase/rollback/${V}.rollback.sql`);
const corpo = (sql: string, fn: string) => {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  expect(i).toBeGreaterThanOrEqual(0);
  return sql.slice(i, sql.indexOf("END $function$;", i));
};

describe("migration da finalização (banco)", () => {
  it("aditiva: 4 colunas novas + regra; nenhuma policy muda e nada é apagado", () => {
    for (const c of ["finalizada_motivo", "finalizada_descricao", "finalizada_at", "finalizada_by"])
      expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${c}`);
    expect(migration).toContain(
      "finalizada_motivo IN ('venda_fora', 'fim_exclusividade', 'cancelada', 'outros')",
    );
    // descrição: obrigatória em Outros, proibida nos demais; quem finalizou sempre gravado
    expect(migration).toContain(
      "(finalizada_motivo = 'outros' AND char_length(finalizada_descricao) BETWEEN 3 AND 200)",
    );
    expect(migration).toContain("(finalizada_motivo <> 'outros' AND finalizada_descricao IS NULL)");
    expect(migration).toContain("finalizada_by IS NOT NULL AND archived_at IS NOT NULL");
    expect(migration).not.toMatch(/(CREATE|ALTER|DROP)\s+POLICY|ROW LEVEL SECURITY/i);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+public\./i);
    expect(migration).not.toMatch(/exclusive_plan_done/);
  });

  it("finalizar: confere organização (can_view), dono ou gestor, motivo e Outros com descrição", () => {
    const f = corpo(migration, "exclusive_finalizar");
    expect(f).toContain("NOT public.exclusive_can_view(_id, _me)");
    expect(f).toContain("_c.captor_id <> _me AND NOT public.exclusive_is_manager(_id, _me)");
    expect(f).toContain("public.exclusive_finalizar_rotulo(_motivo) IS NULL");
    expect(f).toContain("IF _motivo <> 'outros' THEN _d := NULL;");
    expect(f).toContain("ELSIF _d IS NULL OR char_length(_d) < 3 OR _d !~ '[[:alnum:]]' THEN");
    expect(f).toContain("public.exclusive_captacao_vendida(_id)");
    // sai das cobranças pelo mesmo caminho do Arquivar
    expect(f).toContain("archived_at = now(), archived_by = _me");
    expect(f).toContain("'finalizada'");
  });

  it("reabrir: mesmas pessoas; limpa motivo e arquivamento (volta a cobrar)", () => {
    const f = corpo(migration, "exclusive_reabrir");
    expect(f).toContain("NOT public.exclusive_can_view(_id, _me)");
    expect(f).toContain("_c.captor_id <> _me AND NOT public.exclusive_is_manager(_id, _me)");
    expect(f).toContain("archived_at = NULL, archived_by = NULL");
    expect(f).toContain("finalizada_motivo = NULL");
    expect(f).toContain("'reaberta'");
  });

  it("Desarquivar recusa a finalizada; Arquivar continua igual", () => {
    const f = corpo(migration, "exclusive_archive");
    expect(f).toContain(
      "_c.finalizada_at IS NOT NULL THEN RAISE EXCEPTION 'Captação finalizada: use Reabrir",
    );
    expect(f).toContain("ELSIF _action = 'arquivar' THEN");
  });

  it("Minhas captações devolve a finalizada como 'finalizada', sem parado nem vencimento", () => {
    const f = corpo(migration, "minhas_captacoes");
    expect(f).toContain("WHEN c.finalizada_at IS NOT NULL THEN 'finalizada'");
    // vendida pelo sistema tem prioridade sobre finalizada
    expect(f.indexOf("THEN 'vendida'")).toBeLessThan(f.indexOf("THEN 'finalizada'"));
    expect(f).toContain("(c.archived_at IS NULL OR c.finalizada_at IS NOT NULL)");
    expect(f).toContain("caps.status IN ('vendida', 'finalizada')");
    // vencimento só para 'aprovada' (a finalizada não entra)
    expect(f).toContain("WHERE caps.status = 'aprovada' AND caps.signed_on IS NOT NULL");
  });

  it("permissões: RPCs para authenticated; rótulo interno fechado", () => {
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.exclusive_finalizar(uuid, text, text) TO authenticated, service_role;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.exclusive_reabrir(uuid) TO authenticated, service_role;",
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.exclusive_finalizar_rotulo(text) FROM PUBLIC, anon, authenticated;",
    );
  });

  it("rollback volta os 2 corpos, remove as 3 funções, a regra e as 4 colunas", () => {
    expect(corpo(rollback, "exclusive_archive")).not.toContain("finalizada");
    expect(corpo(rollback, "minhas_captacoes")).not.toContain("finalizada");
    for (const fn of [
      "exclusive_finalizar(uuid, text, text)",
      "exclusive_reabrir(uuid)",
      "exclusive_finalizar_rotulo(text)",
    ])
      expect(rollback).toContain(`DROP FUNCTION IF EXISTS public.${fn};`);
    expect(rollback).toContain("DROP CONSTRAINT IF EXISTS exclusive_captures_finalizada_check");
    for (const c of ["finalizada_motivo", "finalizada_descricao", "finalizada_at", "finalizada_by"])
      expect(rollback).toContain(`DROP COLUMN IF EXISTS ${c}`);
  });
});
