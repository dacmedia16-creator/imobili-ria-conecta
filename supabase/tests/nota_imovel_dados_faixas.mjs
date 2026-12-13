// Nota do imóvel F3 (t_1bac7401): conta quantas captações caem em cada faixa e na provisória, a partir dos
// números devolvidos por nota_imovel_dados no ensaio com dado real (arquivo JSON sem nome, telefone nem texto),
// usando o módulo de cálculo da F1 (src/lib/nota-imovel.ts, sem imports). Imprime SÓ contagens e, para os exemplos
// A/B/C da maquete, os números de T1/T2/T4 e o total.
// Uso: node supabase/tests/nota_imovel_dados_faixas.mjs <caminho do nota-imovel.ts da F1> <nota_dados.json>
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [modPath, jsonPath] = process.argv.slice(2);
if (!modPath || !jsonPath) {
  console.log("uso: node nota_imovel_dados_faixas.mjs <nota-imovel.ts> <nota_dados.json>");
  process.exit(1);
}
const { calcularNota } = await import(pathToFileURL(modPath).href);
const linhas = JSON.parse(readFileSync(jsonPath, "utf8"));
if (!Array.isArray(linhas)) {
  console.log("ERRO: JSON não é lista");
  process.exit(1);
}

const faixas = {};
let provisorias = 0;
let semNota = 0;
const exemplos = [];
for (const l of linhas) {
  const r = calcularNota(l);
  if (r.semNota) {
    semNota++;
    continue;
  }
  if (r.provisoria) provisorias++;
  const nome = r.faixa?.nome ?? r.faixa?.rotulo ?? r.faixa?.id ?? String(r.faixa);
  const chave = `${nome}${r.provisoria ? " provisoria" : ""}`;
  faixas[chave] = (faixas[chave] ?? 0) + 1;
  if (l.exemplo) {
    exemplos.push(
      `exemplo_${l.exemplo} T1=${r.t1.n} T2=${r.t2.n} T3=${r.t3.n ?? "falta"} T4=${r.t4.n} ` +
        `T5=${r.t5.n ?? "falta"} total=${r.totalTexto} faixa=${nome} provisoria=${r.provisoria}`,
    );
  }
}
console.log(`captacoes=${linhas.length} com_nota=${linhas.length - semNota} sem_nota=${semNota} provisorias=${provisorias}`);
for (const k of Object.keys(faixas).sort()) console.log(`faixa ${k}=${faixas[k]}`);
for (const e of exemplos.sort()) console.log(e);
