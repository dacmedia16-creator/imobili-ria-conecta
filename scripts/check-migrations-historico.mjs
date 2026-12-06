#!/usr/bin/env node
// Trava do histórico de migrations (Lote B1, A1-07).
// Compara a lista de versões gravada em produção (supabase_migrations.schema_migrations)
// com os arquivos de supabase/migrations e falha (código ≠ 0) se houver divergência.
// Leia scripts/README-check-migrations-historico.md antes de usar. Não acessa banco nenhum.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RE_ARQUIVO = /^(\d{14})_(.+)\.sql$/;
const RE_VERSAO = /^\d{14}$/;

/** Lê os arquivos .sql de um diretório de migrations: [{ versao, nome, arquivo }]. */
export function lerMigrationsRepo(dir) {
  const itens = [];
  const ignorados = [];
  for (const arquivo of readdirSync(dir).sort()) {
    if (!arquivo.endsWith(".sql")) continue;
    const m = RE_ARQUIVO.exec(arquivo);
    if (!m) {
      ignorados.push(arquivo);
      continue;
    }
    itens.push({ versao: m[1], nome: m[2], arquivo });
  }
  return { itens, ignorados };
}

/**
 * Converte a saída de `SELECT version, name FROM supabase_migrations.schema_migrations`
 * em [{ versao, nome }]. Aceita:
 *  - JSON: array de objetos { version, name } (formato da Management API / psql json_agg);
 *  - texto: uma linha por versão, separada por "|", tab, "," ou espaço (psql -tA, CSV).
 *    name vazio, ausente ou NULL vira "".
 */
export function lerListaProducao(texto) {
  const t = texto.trim();
  if (!t) return [];
  if (t.startsWith("[")) {
    const dados = JSON.parse(t);
    return dados.map((r) => ({
      versao: String(r.version ?? r.versao ?? "").trim(),
      nome: normalizarNome(r.name ?? r.nome),
    }));
  }
  const linhas = [];
  for (const bruta of t.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (
      !linha ||
      /^version\b/i.test(linha) ||
      /^[-+]+$/.test(linha) ||
      /^\(\d+ rows?\)$/.test(linha)
    )
      continue;
    const m = /^(\S+?)\s*(?:[|\t,]|\s)\s*(.*)$/.exec(linha);
    const versao = (m ? m[1] : linha).trim();
    const nome = m ? m[2] : "";
    linhas.push({ versao, nome: normalizarNome(nome) });
  }
  return linhas;
}

function normalizarNome(n) {
  if (n === null || n === undefined) return "";
  const s = String(n)
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();
  return s.toUpperCase() === "NULL" ? "" : s;
}

/**
 * Compara as duas listas. Devolve { ok, problemas: { soRepo, soProducao, nomeVazio,
 * duplicadaRepo, duplicadaProducao, versaoInvalida }, totais }.
 */
export function compararHistorico(repo, producao) {
  const problemas = {
    soRepo: [],
    soProducao: [],
    nomeVazio: [],
    duplicadaRepo: [],
    duplicadaProducao: [],
    versaoInvalida: [],
  };
  const porVersaoRepo = new Map();
  for (const r of repo) {
    const lista = porVersaoRepo.get(r.versao) ?? [];
    lista.push(r.arquivo ?? `${r.versao}_${r.nome}.sql`);
    porVersaoRepo.set(r.versao, lista);
  }
  for (const [versao, arquivos] of porVersaoRepo) {
    if (arquivos.length > 1) problemas.duplicadaRepo.push({ versao, arquivos });
  }
  const porVersaoProd = new Map();
  for (const p of producao) {
    if (!RE_VERSAO.test(p.versao)) {
      problemas.versaoInvalida.push(p.versao);
      continue;
    }
    if (porVersaoProd.has(p.versao)) problemas.duplicadaProducao.push(p.versao);
    porVersaoProd.set(p.versao, p.nome);
    if (!p.nome) problemas.nomeVazio.push(p.versao);
  }
  for (const versao of porVersaoRepo.keys()) {
    if (!porVersaoProd.has(versao))
      problemas.soRepo.push({ versao, arquivos: porVersaoRepo.get(versao) });
  }
  for (const [versao, nome] of porVersaoProd) {
    if (!porVersaoRepo.has(versao)) problemas.soProducao.push({ versao, nome });
  }
  const ok = Object.values(problemas).every((l) => l.length === 0);
  return { ok, problemas, totais: { repo: repo.length, producao: producao.length } };
}

/** Texto do relatório para o terminal. */
export function formatarRelatorio(resultado) {
  const { ok, problemas, totais } = resultado;
  const linhas = [
    `Histórico de migrations: produção ${totais.producao} × repo ${totais.repo} arquivos.`,
  ];
  if (ok) {
    linhas.push("OK: as duas listas batem e nenhuma versão está sem name.");
    return linhas.join("\n");
  }
  const sec = (titulo, itens, fmt) => {
    if (!itens.length) return;
    linhas.push(`FALHA — ${titulo} (${itens.length}):`);
    for (const i of itens) linhas.push(`  - ${fmt(i)}`);
  };
  sec(
    "só no repo (arquivo sem linha em schema_migrations)",
    problemas.soRepo,
    (i) => `${i.versao} ${i.arquivos.join(", ")}`,
  );
  sec(
    "só em produção (linha sem arquivo em supabase/migrations)",
    problemas.soProducao,
    (i) => `${i.versao} ${i.nome || "(sem name)"}`,
  );
  sec("name vazio/NULL em produção", problemas.nomeVazio, (v) => v);
  sec(
    "timestamp duplicado no repo",
    problemas.duplicadaRepo,
    (i) => `${i.versao}: ${i.arquivos.join(", ")}`,
  );
  sec("versão repetida na lista de produção", problemas.duplicadaProducao, (v) => v);
  sec(
    "versão inválida na lista de produção (esperado 14 dígitos)",
    problemas.versaoInvalida,
    (v) => v,
  );
  return linhas.join("\n");
}

function lerEntrada(arq) {
  if (!arq || arq === "-") return readFileSync(0, "utf8");
  return readFileSync(arq, "utf8");
}

export function main(
  argv = process.argv.slice(2),
  { stdout = console.log, stderr = console.error } = {},
) {
  let dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  let arq;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dir") dir = argv[++i];
    else if (argv[i] === "-h" || argv[i] === "--help") {
      stdout(
        "Uso: node scripts/check-migrations-historico.mjs [--dir supabase/migrations] <lista.txt|lista.json|->",
      );
      return 0;
    } else arq = argv[i];
  }
  let producao;
  try {
    producao = lerListaProducao(lerEntrada(arq));
  } catch (e) {
    stderr(`Não consegui ler a lista de produção: ${e.message}`);
    return 2;
  }
  if (!producao.length) {
    stderr("Lista de produção vazia: rode o SELECT do README e passe o resultado.");
    return 2;
  }
  const { itens, ignorados } = lerMigrationsRepo(dir);
  if (ignorados.length)
    stderr(
      `Aviso: arquivos .sql fora do padrão <14 dígitos>_<nome>.sql ignorados: ${ignorados.join(", ")}`,
    );
  const res = compararHistorico(itens, producao);
  (res.ok ? stdout : stderr)(formatarRelatorio(res));
  return res.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
