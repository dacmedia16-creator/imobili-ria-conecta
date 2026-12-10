// F6 (t_76fcf7ef) — conferidor do TOTAL=11 (SPEC t_00bd5f3c §9 F6). Lê os relatórios JSON do Vitest dos 3
// arquivos e exige cada caso numerado com status PASSOU (pulado/pendente/ausente = falha):
//   1 2 3 6 7 9 10 → src/routes/_authenticated/perfil.bloqueio-como-outro.route.test.tsx
//   4 5            → src/routes/senha.bloqueio-como-outro.navegacao.test.tsx (roteador real, login só Google)
//   8              → src/routes/_authenticated/perfil.bloqueio-como-outro.homolog.test.tsx (HOMOLOGAÇÃO)
//   11             → este total: os 10 acima passaram, cada um exatamente uma vez.
// Uso: node e2e/entrar-como-bloqueios/total.mjs <local.json> <caso8-homolog.json>
// Saída: só número do caso, status e o total; nenhum dado pessoal.
import { readFileSync } from "node:fs";

const ESPERADO = {
  1: "perfil.bloqueio-como-outro.route.test.tsx",
  2: "perfil.bloqueio-como-outro.route.test.tsx",
  3: "perfil.bloqueio-como-outro.route.test.tsx",
  4: "senha.bloqueio-como-outro.navegacao.test.tsx",
  5: "senha.bloqueio-como-outro.navegacao.test.tsx",
  6: "perfil.bloqueio-como-outro.route.test.tsx",
  7: "perfil.bloqueio-como-outro.route.test.tsx",
  8: "perfil.bloqueio-como-outro.homolog.test.tsx",
  9: "perfil.bloqueio-como-outro.route.test.tsx",
  10: "perfil.bloqueio-como-outro.route.test.tsx",
};
const achados = {};
for (const arq of process.argv.slice(2)) {
  const j = JSON.parse(readFileSync(arq, "utf8"));
  for (const f of j.testResults ?? []) {
    const nome = f.name.split("/").pop();
    for (const t of f.assertionResults ?? []) {
      const m = /^(\d+)\.\s/.exec(t.title);
      if (!m || !ESPERADO[m[1]] || ESPERADO[m[1]] !== nome) continue;
      (achados[m[1]] ??= []).push(t.status);
    }
  }
}
let ok = 0;
let falhas = 0;
for (const n of Object.keys(ESPERADO)) {
  const st = achados[n] ?? [];
  const passou = st.length === 1 && st[0] === "passed";
  passou ? ok++ : falhas++;
  console.log(`caso ${n}: ${passou ? "ok" : "FALHA"} [${st.join(",") || "ausente"}]`);
}
const total11 = falhas === 0 && ok === 10;
total11 ? ok++ : falhas++;
console.log(`caso 11: ${total11 ? "ok" : "FALHA"} [10 casos passaram, nenhum pulado]`);
console.log(`TOTAL=11 ok=${ok} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
