// Equipe sem líder (t_182cb2f2): regra do formulário + coerência com a migration 20270127120000.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROTULO_SEM_LIDER,
  SEM_LIDER,
  dadosEquipe,
  idsValidos,
  liderInicial,
  nomeLider,
  podeSalvarEquipe,
} from "./equipe-lider";

const GESTOR = "11111111-1111-4111-8111-111111111111";
const TL = "22222222-2222-4222-8222-222222222222";

describe("criar equipe sem líder", () => {
  it("admin cria com 'Definir depois' → lider_id null", () => {
    expect(podeSalvarEquipe("Equipe Norte", SEM_LIDER, true)).toBe(true);
    expect(
      dadosEquipe("create", { nome: " Equipe Norte ", cor: "#000", lider: SEM_LIDER }, true),
    ).toEqual({
      nome: "Equipe Norte",
      cor: "#000",
      lider_id: null,
      parent_team_id: null,
    });
  });

  it("admin cria sub-equipe sem líder mantendo a equipe-mãe", () => {
    expect(
      dadosEquipe(
        "create-sub",
        { nome: "Sub", cor: "#1", lider: SEM_LIDER, parentId: "pai" },
        true,
      ),
    ).toEqual({ nome: "Sub", cor: "#1", lider_id: null, parent_team_id: "pai" });
  });

  it("sem escolher nada não salva (nem admin)", () => {
    expect(podeSalvarEquipe("Equipe", "", true)).toBe(false);
    expect(dadosEquipe("create", { nome: "Equipe", cor: "#0", lider: "" }, true)).toBeNull();
  });

  it("nome vazio não salva", () => {
    expect(podeSalvarEquipe("  ", SEM_LIDER, true)).toBe(false);
  });
});

describe("editar para adicionar (ou tirar) o líder depois", () => {
  it("equipe sem líder abre com 'Definir depois' para o admin e grava o líder escolhido", () => {
    expect(liderInicial({ lider_id: null }, [{ id: GESTOR }, { id: TL }], true)).toBe(SEM_LIDER);
    expect(dadosEquipe("edit", { nome: "Equipe", cor: "#0", lider: TL }, true)).toEqual({
      nome: "Equipe",
      cor: "#0",
      lider_id: TL,
    });
  });

  it("admin tira o líder de uma equipe (volta a sem líder)", () => {
    expect(liderInicial({ lider_id: GESTOR }, [], true)).toBe(GESTOR);
    expect(
      dadosEquipe("edit", { nome: "Equipe", cor: "#0", lider: SEM_LIDER }, true)?.lider_id,
    ).toBeNull();
  });

  it("criação com um único candidato já vem com ele escolhido; com vários, obriga a escolher", () => {
    expect(liderInicial(undefined, [{ id: GESTOR }], true)).toBe(GESTOR);
    expect(liderInicial(undefined, [{ id: GESTOR }, { id: TL }], true)).toBe("");
  });
});

describe("gestor não-admin não cria nem deixa equipe sem líder", () => {
  it("'Definir depois' não vale para gestor", () => {
    expect(podeSalvarEquipe("Equipe", SEM_LIDER, false)).toBe(false);
    expect(
      dadosEquipe("create", { nome: "Equipe", cor: "#0", lider: SEM_LIDER }, false),
    ).toBeNull();
    expect(
      dadosEquipe("create-sub", { nome: "Sub", cor: "#0", lider: SEM_LIDER, parentId: "p" }, false),
    ).toBeNull();
  });

  it("gestor que abre equipe sem líder precisa escolher um líder", () => {
    expect(liderInicial({ lider_id: null }, [{ id: GESTOR }], false)).toBe("");
    expect(dadosEquipe("edit", { nome: "Equipe", cor: "#0", lider: GESTOR }, false)?.lider_id).toBe(
      GESTOR,
    );
  });
});

describe("tela e consultas com equipe sem líder", () => {
  it("lista mostra 'Sem líder definido' em vez de '—'", () => {
    expect(nomeLider(null, {})).toBe(ROTULO_SEM_LIDER);
    expect(ROTULO_SEM_LIDER).toBe("Sem líder definido");
    expect(nomeLider(GESTOR, { [GESTOR]: { nome: "Gestor" } })).toBe("Gestor");
  });

  it("ids de líder nulos saem antes de buscar perfis", () => {
    expect(idsValidos([null, GESTOR, undefined, GESTOR, TL])).toEqual([GESTOR, TL]);
  });
});

describe("migration 20270127120000 × rollback", () => {
  const ler = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  const mig = ler("supabase/migrations/20270127120000_equipe_sem_lider.sql");
  const rb = ler("supabase/rollback/20270127120000_equipe_sem_lider.rollback.sql");

  it("migration solta o NOT NULL, aceita NULL no gatilho e exige líder não nulo para quem não é admin", () => {
    expect(mig).toMatch(/ALTER COLUMN lider_id DROP NOT NULL/);
    expect(mig).toMatch(/NEW\.lider_id IS NOT NULL\s+AND NOT public\.has_any_role/);
    expect(mig).toMatch(/lider_id IS NOT NULL\s+AND \(/);
    expect(mig).toMatch(/coalesce\(t\.lider_id = auth\.uid\(\)/);
  });

  it("rollback para se houver equipe sem líder e volta o NOT NULL", () => {
    expect(rb).toMatch(/lider_id IS NULL/);
    expect(rb).toMatch(/RAISE EXCEPTION 'Rollback parado/);
    expect(rb).toMatch(/ALTER COLUMN lider_id SET NOT NULL/);
    expect(rb).not.toMatch(/NEW\.lider_id IS NOT NULL/);
  });
});
