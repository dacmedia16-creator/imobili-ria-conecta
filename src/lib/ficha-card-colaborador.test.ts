// t_02c8d570 — clicar no nome abre card somente leitura com a ficha da pessoa.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const aqui = dirname(fileURLToPath(import.meta.url));
const ler = (p: string) => readFileSync(resolve(aqui, p), "utf8");
const tela = ler("../routes/_authenticated/ficha-colaboradores.tsx");
const card = ler("../components/ficha/FichaColaboradorCard.tsx");

describe("Ficha dos colaboradores — card da pessoa", () => {
  it("o nome é um botão acessível que abre o card com a linha já carregada", () => {
    expect(tela).toContain('data-testid="ficha-abrir-card"');
    expect(tela).toContain('type="button"');
    expect(tela).toContain("onClick={() => setAberto(c)}");
    expect(tela).toContain("<FichaColaboradorCard");
  });

  it("card usa o Dialog do projeto (X, Esc e clique fora) e não consulta nem grava nada", () => {
    expect(card).toContain('from "@/components/ui/dialog"');
    expect(card).toContain("onOpenChange={(aberto) => !aberto && onClose()}");
    expect(card).not.toMatch(/supabase|ficha-colaborador-db|\.rpc\(|<Input|<input|<textarea/);
  });

  // F3 (t_c4231a16; SPEC t_76608e99 §5, decisão de Denis 10/12): o cartão desenha a lista única `secoesFicha` e
  // campo vazio é OMITIDO (sem traço). Os rótulos de sempre continuam na lista; o comportamento é provado na rota
  // real em FichaColaboradorCard.completo.route.test.tsx.
  it("mostra todos os campos pedidos pela lista única secoesFicha, sem traço para vazio", () => {
    const lib = ler("./ficha-colaborador.ts");
    for (const r of [
      "Papel",
      "Equipe",
      "Nascimento",
      "Pendências do cadastro",
      "Filhos",
      "Plano de saúde",
      "Hospital de preferência",
      "Parentesco",
      "Telefone",
      "Religião",
      "Preenchida em",
      "Atualizada em",
    ])
      expect(lib).toContain(`"${r}"`);
    expect(card).toContain("secoesFicha(c, labels)");
    expect(card).not.toContain('const VAZIO = "—"');
    expect(card).toContain("c.email");
  });

  it("PDF desta ficha reaproveita a exportação existente (mesmo registro), com 1 pessoa", () => {
    expect(card).toContain("PDF desta ficha");
    expect(tela).toContain('onPdf={(c) => exportar("pdf", c)}');
    expect(tela).toContain("const alvo = uma ? [uma] : filtrada;");
    expect(tela).toContain("await registrarExportacaoFichas(formato, alvo.length);");
    expect(tela).toContain("colaboradores: alvo,");
  });
});
