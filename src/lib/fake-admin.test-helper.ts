/**
 * Cliente service_role falso para testes de escopo de unidade: aceita select/eq/in, `maybeSingle()` e
 * `await` direto (lista). `failTable` faz qualquer leitura daquela tabela devolver erro.
 */
export type Rows = Record<string, Array<Record<string, unknown>>>;

export function fakeAdmin(rows: Rows, failTable?: string) {
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const run = () => (rows[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const err = () => (failTable === table ? { message: "x" } : null);
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          filters.push((r) => r[col] === val);
          return q;
        },
        in: (col: string, vals: unknown[]) => {
          filters.push((r) => vals.includes(r[col]));
          return q;
        },
        maybeSingle: async () => {
          if (err()) return { data: null, error: err() };
          const hit = run();
          if (hit.length > 1) return { data: null, error: { message: "multiple rows" } };
          return { data: hit[0] ?? null, error: null };
        },
        then: (ok: (v: { data: unknown; error: unknown }) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve(err() ? { data: null, error: err() } : { data: run(), error: null }).then(
            ok,
            ko,
          ),
      };
      return q;
    },
  };
}
