// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { InfoDot } from "@/components/dashboard/shared";
import {
  ID_SEM_EQUIPE,
  INFO_PREMIO_LANCAMENTO,
  linhaRankingEquipe,
  type RankingEquipeRpc,
} from "./desempenho-ranking-equipes";
import { minhaProducaoPorPessoa, type ParticipacaoOc } from "./desempenho-minha-producao";

// PR2a da SPEC t_9394be96 (D3/D4), cartão t_19dc1a2c. A linha "Sem equipe" e o texto do prêmio já estavam na main
// (migration 20261225120000, conferida na produção em 05/12/2026); aqui a conta precisa fechar também com a Minha
// produção (que passou a somar todos os papéis) e o tooltip precisa abrir no mouse e no toque.
// (jsdom: import.meta.url não é file://, por isso o caminho parte da raiz do repositório)
const tela = readFileSync(
  path.resolve(process.cwd(), "src/routes/_authenticated/visao-executiva.tsx"),
  "utf8",
);

afterEach(cleanup);

// Mesmas vendas da suíte SQL (supabase/tests/minha_producao_listas_org_base.sql) e a resposta do ranking de equipes
// que a suíte confere no banco: TA (C1 + líder L1), Sem equipe (SE, IN e G1) e Coordenação de lançamento (CO).
const PARTICIPACOES: ParticipacaoOc[] = [
  { sale_id: "V1", user_id: "C1", papel: "corretor_captador", valor: 5000 },
  { sale_id: "V1", user_id: "C1", papel: "corretor_vendedor", valor: 4000 },
  { sale_id: "V1", user_id: "L1", papel: "lider_captador", valor: 500 },
  { sale_id: "V1", user_id: "IN", papel: "indicador_vendedor", valor: 300 },
  { sale_id: "V2", user_id: "C1", papel: "corretor_vendedor", valor: 6000 },
  { sale_id: "V2", user_id: "CO", papel: "coordenador_lancamento", valor: 800 },
  { sale_id: "V3", user_id: "SE", papel: "corretor_captador", valor: 3000 },
  { sale_id: "V3", user_id: "SE", papel: "corretor_vendedor", valor: 2000 },
  { sale_id: "V3", user_id: "G1", papel: "gestor", valor: 200 },
  {
    sale_id: "V3",
    user_id: null,
    papel: "indicador_captador",
    valor: 999,
    sem_cadastro_confirmado: true,
  },
];
const RANKING_EQUIPES: RankingEquipeRpc[] = [
  {
    team_id: "TA",
    team_nome: "Equipe TA",
    linha: "equipe",
    vendas_fechadas: 2,
    comissao: 15500,
    taxa_devolucao: 0,
  },
  {
    team_id: null,
    team_nome: null,
    linha: "sem_equipe",
    vendas_fechadas: 2,
    comissao: 5500,
    taxa_devolucao: 0,
  },
  {
    team_id: null,
    team_nome: null,
    linha: "coordenacao_lancamento",
    vendas_fechadas: 1,
    comissao: 800,
    taxa_devolucao: 0,
  },
];

describe("ranking de equipes: linha Sem equipe (D3)", () => {
  it("linha Sem equipe aparece e a soma das linhas fecha com a soma das pessoas (Minha produção)", () => {
    const linhas = RANKING_EQUIPES.map((r) => ({ ...linhaRankingEquipe(r), comissao: r.comissao }));
    expect(linhas.map((l) => l.id)).toContain(ID_SEM_EQUIPE);
    expect(linhas.find((l) => l.id === ID_SEM_EQUIPE)?.nome).toBe("Sem equipe");
    const somaLinhas = linhas.reduce((s, l) => s + l.comissao, 0);
    const somaPessoas = Object.values(minhaProducaoPorPessoa(PARTICIPACOES)).reduce(
      (s, p) => s + p.comissao,
      0,
    );
    expect(somaLinhas).toBe(21800);
    expect(somaPessoas).toBe(somaLinhas);
  });
});

describe("tooltip do prêmio de Lançamento (D4)", () => {
  it("está presente na coluna Comissão do ranking por equipe", () => {
    expect(tela).toContain("infoComissao={INFO_PREMIO_LANCAMENTO}");
    expect(tela).toMatch(
      /<InfoDot text=\{infoComissao\} label="Sobre o prêmio de Lançamento" inline \/>/,
    );
  });

  it("abre no toque (celular) e fecha no segundo toque", () => {
    render(<InfoDot text={INFO_PREMIO_LANCAMENTO} label="Sobre o prêmio de Lançamento" inline />);
    const botao = screen.getByRole("button", { name: "Sobre o prêmio de Lançamento" });
    const dica = screen.getByRole("tooltip");
    expect(dica.textContent).toBe(INFO_PREMIO_LANCAMENTO);
    expect(botao.getAttribute("aria-describedby")).toBe(dica.id);
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(dica.className).toMatch(/(^|\s)opacity-0(\s|$)/);
    fireEvent.click(botao); // o toque no celular chega como click
    expect(botao.getAttribute("aria-expanded")).toBe("true");
    expect(dica.className).toMatch(/(^|\s)opacity-100(\s|$)/);
    fireEvent.click(botao);
    expect(botao.getAttribute("aria-expanded")).toBe("false");
  });

  it("aparece ao passar o mouse (classe de hover do grupo) e no foco pelo teclado", () => {
    render(<InfoDot text={INFO_PREMIO_LANCAMENTO} label="Sobre o prêmio de Lançamento" inline />);
    const dica = screen.getByRole("tooltip");
    expect(dica.parentElement?.className).toMatch(/(^|\s)group\/info(\s|$)/);
    expect(dica.className).toContain("group-hover/info:opacity-100");
    expect(dica.className).toContain("peer-focus-visible:opacity-100");
  });
});
