// F6 (t_76fcf7ef) — conferidor do TOTAL das suítes automáticas LOCAIS (SPEC t_00bd5f3c §9 F6). Lê o relatório
// JSON do Vitest e exige cada caso numerado com status PASSOU, exatamente uma vez, e 0 testes pulados nos 2
// arquivos (pulado/pendente/ausente = falha):
//   1 2 3 6 7 9 10 → src/routes/_authenticated/perfil.bloqueio-como-outro.route.test.tsx
//   4 5            → src/routes/senha.bloqueio-como-outro.navegacao.test.tsx (roteador real, login só Google)
//   11             → este total: os 9 acima passaram, os 2 arquivos estão no relatório e nada foi pulado.
// O caso 8 (E2E na homologação) NÃO entra neste gate (decisão do MAX Principal na 2ª devolução): o ensaio foi
// feito uma vez e a prova fica como evidência histórica no cartão t_76fcf7ef, não como código no repositório.
// Uso: node e2e/entrar-como-bloqueios/total.mjs <local.json>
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
  9: "perfil.bloqueio-como-outro.route.test.tsx",
  10: "perfil.bloqueio-como-outro.route.test.tsx",
};
const ARQUIVOS = new Set(Object.values(ESPERADO));
const vistos = new Set();
const achados = {};
let pulados = 0;
for (const arq of process.argv.slice(2)) {
  const j = JSON.parse(readFileSync(arq, "utf8"));
  for (const f of j.testResults ?? []) {
    const nome = f.name.split("/").pop();
    if (!ARQUIVOS.has(nome)) continue;
    vistos.add(nome);
    for (const t of f.assertionResults ?? []) {
      if (t.status !== "passed" && t.status !== "failed") pulados++;
      const m = /^(\d+)\.\s/.exec(t.title);
      if (!m || ESPERADO[m[1]] !== nome) continue;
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
const total = falhas === 0 && ok === 9 && pulados === 0 && vistos.size === ARQUIVOS.size;
total ? ok++ : falhas++;
console.log(
  `caso 11: ${total ? "ok" : "FALHA"} [9 casos passaram; pulados=${pulados}; arquivos=${vistos.size}/2]`,
);
console.log("caso 8: fora do gate (evidência histórica da homologação no cartão t_76fcf7ef)");
console.log(`TOTAL=10 ok=${ok} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
