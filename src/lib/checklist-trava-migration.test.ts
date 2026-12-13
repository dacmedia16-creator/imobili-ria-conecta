import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Contrato de instalação no CI. A regressão com DELETE real está em checklist-trava.sql.
const arquivo = "20270424120000_checklist_trava_captacao_ativa.sql";
function sql(pasta: string) {
  return readFileSync(new URL(`../../supabase/${pasta}/${arquivo}`, import.meta.url), "utf8")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ");
}

it("protege a ação de checklist antes da cascata e desfaz a proteção no rollback", () => {
  const mig = sql("migrations");
  const rb = sql("rollback");
  expect(mig).toMatch(
    /CREATE TRIGGER owner_feedback_actions_trava BEFORE DELETE [^;]*ON public\.owner_feedback_actions FOR EACH ROW EXECUTE FUNCTION public\.owner_feedback_actions_trava\(\);/,
  );
  expect(mig).toMatch(
    /OLD\.list = 'checklist'.*d\.action_id = OLD\.id.*owner_feedback_checklist_travado\(d\.organization_id, d\.listing_code\).*ERRCODE = '42501'/,
  );
  expect(rb).toContain(
    "DROP TRIGGER IF EXISTS owner_feedback_actions_trava ON public.owner_feedback_actions;",
  );
  expect(rb).toContain("DROP FUNCTION IF EXISTS public.owner_feedback_actions_trava();");
});
