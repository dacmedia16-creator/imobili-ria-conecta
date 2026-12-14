import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const sql = (dir: string) =>
  readFileSync(`supabase/${dir}/20270427120000_checklist_por_captacao.sql`, "utf8")
    .replace(/--.*$/gm, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

test("checklist desde o rascunho: chave da captação, sem vínculo antecipado nem cópia do Feedback", () => {
  const up = sql("migrations");
  expect(up).toContain("unique (capture_id, action_id)");
  expect(up).toContain("foreign key (capture_id, organization_id)");
  expect(up).toContain("on conflict (capture_id, action_id) do nothing");
  expect(up).not.toMatch(
    /(?:insert into|update) public\.(?:exclusive_listing_links|owner_feedback_action_done)/,
  );
  expect(up).not.toMatch(/create or replace|drop trigger|create trigger owner_feedback_/);
  expect(up).toContain("public.owner_feedback_captura(");
  expect(up).toContain("before insert or update or delete on public.exclusive_capture_checklist");
  expect(up).toContain("checklist travado: captação ativa");
});

test("RPCs exclusivas para autenticados e rollback trava antes de conferir se há marcações", () => {
  const up = sql("migrations");
  const down = sql("rollback");
  for (const rpc of [
    "captacao_checklist(uuid)",
    "captacao_checklist_marcar(uuid, uuid, boolean)",
  ]) {
    expect(up).toContain(
      `revoke all on function public.${rpc} from public, anon, authenticated, service_role`,
    );
    expect(up).toContain(`grant execute on function public.${rpc} to authenticated;`);
    expect(down).toContain(`drop function public.${rpc};`);
  }
  expect(up).toContain("alter table public.exclusive_capture_checklist enable row level security");
  expect(down).toMatch(
    /begin; lock table public\.exclusive_capture_checklist in access exclusive mode; .*if exists .*raise exception .*drop table public\.exclusive_capture_checklist; commit;/,
  );
  expect(down).not.toMatch(/cascade|truncate|delete from|owner_feedback_action_done/);
});
