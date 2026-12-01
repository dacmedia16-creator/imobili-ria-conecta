import type { PartyRow } from "@/lib/database.types";
import { parteSortKey } from "@/lib/status";

const clean = (v: string | null | undefined) => v?.trim() || null;
const norm = (v: string | null | undefined) =>
  (clean(v) ?? "")
    .toLowerCase()
    .replace(/[\s.,;–-]+/g, " ")
    .trim();

type Genero = "m" | "f" | null;

/** Pessoa física já com os campos certos (titular ou cônjuge gravado nas colunas antigas). */
type Pessoa = {
  nome: string;
  nacionalidade: string | null;
  estadoCivil: string | null;
  regime: string | null;
  profissao: string | null;
  rg: string | null;
  cpf: string | null;
  email: string | null;
  endereco: string | null;
};

/** O cadastro não tem campo de gênero: deduz pelo estado civil ou pela nacionalidade digitados
 * ("casada", "brasileira" → feminino). Sem pista clara devolve null, e o texto usa a forma "(a)". */
export function generoDe(p: Pick<Pessoa, "estadoCivil" | "nacionalidade">): Genero {
  // Estado civil só indica gênero quando tem flexão conhecida ("união estável" não tem).
  const ec = (clean(p.estadoCivil) ?? "").toLowerCase().split(/\s+/)[0] ?? "";
  const m = /^(casad|solteir|divorciad|viúv|viuv|separad)(a|o)$/.exec(ec);
  if (m) return m[2] === "a" ? "f" : "m";
  const nac = (clean(p.nacionalidade) ?? "").toLowerCase().split(/\s+/)[0] ?? "";
  if (!nac || nac.endsWith("(a)")) return null;
  if (/a$/.test(nac)) return "f";
  if (/o$/.test(nac)) return "m";
  return null;
}

const flex = (g: Genero, m: string, f: string, ambos: string) =>
  g === "m" ? m : g === "f" ? f : ambos;
/** "casado(a)" → "casado"/"casada" quando o gênero é conhecido; o resto fica como foi digitado. */
const ajusta = (texto: string, g: Genero) =>
  g ? texto.replace(/o\(a\)/g, g === "m" ? "o" : "a") : texto;
const casadoDe = (p: Pessoa) => /^casad/.test(norm(p.estadoCivil));
/** Endereço sem ponto final, porque a frase continua depois dele. */
const semPonto = (v: string) => v.replace(/[.,;\s]+$/, "");

/** "comunhão parcial" / "Comunhão parcial de bens" → "comunhão parcial de bens". */
function regimeTexto(regime: string): string {
  const r = regime.charAt(0).toLowerCase() + regime.slice(1);
  return /\bbens\b/i.test(r) ? r : `${r} de bens`;
}

/** Nome, nacionalidade, profissão, RG/CPF e e-mail (sem estado civil nem endereço). */
function identificacao(p: Pessoa): string[] {
  const g = generoDe(p);
  const docs = [
    p.rg ? `RG. n.º ${p.rg}` : null,
    p.cpf ? `${p.rg ? "do " : ""}CPF/MF n.º ${p.cpf}` : null,
  ]
    .filter(Boolean)
    .join(" e ");
  return [
    p.nome.toUpperCase(),
    p.nacionalidade && ajusta(p.nacionalidade, g),
    p.profissao,
    docs ? `${flex(g, "portador", "portadora", "portador(a)")} do ${docs}` : null,
    p.email ? `endereço eletrônico: ${p.email}` : null,
  ].filter((x): x is string => !!x);
}

function pessoaSozinha(p: Pessoa): string {
  const g = generoDe(p);
  const ec = clean(p.estadoCivil) ?? (p.regime ? flex(g, "casado", "casada", "casado(a)") : null);
  return (
    [
      ...identificacao(p),
      ec ? `${ajusta(ec, g)}${p.regime ? ` em regime de ${regimeTexto(p.regime)}` : ""}` : null,
      p.endereco
        ? `${flex(g, "residente e domiciliado", "residente e domiciliada", "residente e domiciliado(a)")} na ${semPonto(p.endereco)}`
        : null,
    ]
      .filter(Boolean)
      .join(", ") + ","
  );
}

function casal(a: Pessoa, b: Pessoa): string {
  const ga = generoDe(a),
    gb = generoDe(b);
  const regime = a.regime ?? b.regime;
  const endereco = a.endereco ?? b.endereco;
  return (
    [
      ...identificacao(a),
      `${flex(ga, "casado", "casada", "casado(a)")}${regime ? ` em regime de ${regimeTexto(regime)}` : ""}, com ${identificacao(b).join(", ")}`,
      endereco
        ? `${ga === "f" && gb === "f" ? "ambas residentes e domiciliadas" : "ambos residentes e domiciliados"} na ${semPonto(endereco)}`
        : null,
    ]
      .filter(Boolean)
      .join(", ") + ","
  );
}

function titular(p: PartyRow, nome: string): Pessoa {
  return {
    nome,
    nacionalidade: clean(p.nacionalidade),
    estadoCivil: clean(p.estado_civil),
    regime: clean(p.regime_casamento),
    profissao: clean(p.profissao),
    rg: clean(p.rg),
    cpf: clean(p.cpf_cnpj),
    email: clean(p.email),
    endereco: clean(p.endereco),
  };
}

/** Cônjuge das colunas conjuge_* (saíram da tela em 26/10; vendas antigas ainda têm esses dados). */
function conjugeLegado(p: PartyRow, nome: string): Pessoa {
  return {
    nome,
    nacionalidade: clean(p.conjuge_nacionalidade),
    estadoCivil: null,
    regime: null,
    profissao: clean(p.conjuge_profissao),
    rg: clean(p.conjuge_rg),
    cpf: clean(p.conjuge_cpf),
    email: null,
    endereco: clean(p.conjuge_endereco),
  };
}

function pessoaJuridica(p: PartyRow, nome: string): string {
  return (
    [
      nome,
      clean(p.cnpj) ? `inscrita no CNPJ sob nº ${clean(p.cnpj)}` : null,
      clean(p.endereco) ? `com sede em ${clean(p.endereco)}` : null,
      clean(p.nome)
        ? `representada por ${clean(p.nome)}${clean(p.cpf_cnpj) ? `, CPF nº ${clean(p.cpf_cnpj)}` : ""}${clean(p.rg) ? `, RG nº ${clean(p.rg)}` : ""}`
        : null,
    ]
      .filter(Boolean)
      .join(", ") + "."
  );
}

/** Texto do botão "Copiar qualificação completa", no modelo do jurídico (pedido de Denis 01/12).
 * Casal do mesmo lado (duas partes "casado(a)" com o mesmo endereço, ou titular + cônjuge antigo)
 * vira um parágrafo só: "…, casado em regime de … de bens, com …, ambos residentes e domiciliados na …,".
 * Quem não tem cônjuge no contrato fica em parágrafo próprio. Campo vazio some do texto. */
export function qualificacaoCompleta(parties: Record<string, PartyRow>): string {
  const papeis = Object.keys(parties)
    .filter((papel) => /^(vendedor|comprador)_\d+$/.test(papel))
    .sort((a, b) => {
      const x = parteSortKey(a),
        y = parteSortKey(b);
      return x[0] - y[0] || x[1] - y[1];
    });
  const lados = (["vendedor", "comprador"] as const).map((tipo) => {
    type Item = { pj: string } | { pf: Pessoa; conjuge: Pessoa | null };
    const itens = papeis
      .filter((papel) => papel.startsWith(`${tipo}_`))
      .flatMap((papel): Item[] => {
        const p = parties[papel];
        const nome = clean(p.razao_social) ?? clean(p.nome);
        if (!nome) return [];
        if (p.tipo_pessoa === "juridica") return [{ pj: pessoaJuridica(p, nome) }];
        const conj = clean(p.conjuge_nome);
        return [{ pf: titular(p, nome), conjuge: conj ? conjugeLegado(p, conj) : null }];
      });
    const usados = new Set<number>();
    const textos: string[] = [];
    itens.forEach((item, i) => {
      if (usados.has(i)) return;
      if ("pj" in item) return void textos.push(item.pj);
      const a = item.pf;
      if (item.conjuge) {
        const b = item.conjuge;
        textos.push(
          !b.endereco || norm(b.endereco) === norm(a.endereco)
            ? casal(a, b)
            : `${pessoaSozinha(a)}\n\n${pessoaSozinha(b)}`,
        );
        return;
      }
      const j =
        casadoDe(a) && a.endereco
          ? itens.findIndex(
              (o, k) =>
                k > i &&
                !usados.has(k) &&
                "pf" in o &&
                !o.conjuge &&
                casadoDe(o.pf) &&
                norm(o.pf.endereco) === norm(a.endereco),
            )
          : -1;
      if (j < 0) return void textos.push(pessoaSozinha(a));
      usados.add(j);
      textos.push(casal(a, (itens[j] as { pf: Pessoa }).pf));
    });
    return textos.length
      ? `${tipo === "vendedor" ? "VENDEDORES" : "COMPRADORES"}:\n${textos.join("\n\n")}`
      : "";
  });
  return lados.filter(Boolean).join("\n\n");
}

export function listaDocumentos(
  docs: { file_name: string | null; tipo: string; parte: string; status: string }[],
  nomeTipo: (tipo: string) => string,
  nomeParte: (parte: string) => string,
): string {
  return docs
    .map(
      (d) =>
        `${nomeParte(d.parte)} — ${nomeTipo(d.tipo)}${d.file_name ? ` (${d.file_name})` : ""}: ${
          { pendente: "Pendente", enviado: "Enviado", aprovado: "Aprovado", recusado: "Recusado" }[
            d.status
          ] ?? d.status
        }`,
    )
    .join("\n");
}
