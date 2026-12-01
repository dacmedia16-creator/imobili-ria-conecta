import { describe, expect, it } from "vitest";
import { aplicarModoEquipe, EQUIPE_DUVIDA, EQUIPE_PASSAR } from "./leads-ia-equipe";
import type { RespostaIa } from "./leads-ia";

// t_58a9a47d (Denis 01/12): na reativação da Única (30/11), a Victoria respondeu 3 vezes seguidas
// "Entendi! Anotei essa dúvida para a equipe. Quer ver mais alguma?". Conversa reconstruída sem nome nem telefone.
const resp = (resposta: string, dados: RespostaIa["dados"] = {}): RespostaIa => ({
  passo: "interesse",
  dados,
  resposta,
  resposta_falha: null,
  fim: null,
  resumo: null,
});
const DUVIDA_MODELO =
  "Entendi! O corretor confirma com você na visita ou no contato. Quer ver mais alguma?";

describe("modo equipe: sem repetir 'Anotei essa dúvida para a equipe' (t_58a9a47d)", () => {
  it("reproduz a conversa real: a 2ª dúvida não repete a frase, passa ao responsável e não pergunta 'quer ver mais alguma?'", () => {
    const antes = [
      "Entendi, essa casa no Jardim Itangua é uma ótima escolha! Anotei essa dúvida para a equipe. Quer ver mais alguma?",
    ];
    const r = aplicarModoEquipe(
      resp(DUVIDA_MODELO),
      "Estava vendo se aprovava já um comprador na casa",
      { ultimasIa: antes },
    );
    expect(r.resposta).not.toContain(EQUIPE_DUVIDA);
    expect(r.resposta).not.toMatch(/quer ver mais/i);
    expect(r.fim).toBe("qualificado"); // o banco grava a passagem e avisa o responsável (sino)
    expect(r.passo).toBe("fim");
    expect(r.resumo).toMatch(/aprovava já um comprador/);
    expect(r.resposta_falha).not.toMatch(/passar|corretor|\{corretor\}/);
  });

  it("reativação: na 1ª dúvida já diz UMA vez que passa para o responsável, sem inventar nem prometer", () => {
    const r = aplicarModoEquipe(
      resp("Que bom! O corretor confirma com você na visita ou no contato. Quer ver mais alguma?", {
        aquecer: true,
      }),
      "Gostaria de ver financiamento",
    );
    expect(r.fim).toBe("qualificado");
    expect(r.resposta).toBe("Que bom! Vou passar suas dúvidas para {corretor}.");
    expect(r.resposta).not.toMatch(/ligar|retorn|hoje|amanhã|prazo|aprovad|confirmad/i);
    expect(r.resposta_falha).toBe("Que bom! Anotei suas dúvidas aqui.");
  });

  it("'Vou passar seu pedido para a equipe' também não se repete (fotos 2 vezes)", () => {
    const r = aplicarModoEquipe(resp("Vou confirmar com o corretor."), "e as fotos?", {
      ultimasIa: [EQUIPE_PASSAR],
    });
    expect(r.resposta).not.toContain(EQUIPE_PASSAR);
    expect(r.resposta).toBe("Deixei seu pedido com a equipe.");
    // Na reativação, o mesmo caso nomeia o responsável (o banco troca {corretor}).
    const re = aplicarModoEquipe(
      resp("Vou confirmar com o corretor.", { aquecer: true }),
      "e as fotos?",
    );
    expect(re.resposta).toBe("Vou passar seu pedido para {corretor}.");
    expect(r.fim).toBe("qualificado");
  });

  it("Piloto C2S (sem reativação) na 1ª dúvida segue como antes: anota e continua", () => {
    const r = aplicarModoEquipe(resp(DUVIDA_MODELO), "aceita financiamento?");
    expect(r.resposta).toBe(`Entendi! ${EQUIPE_DUVIDA} Quer ver mais alguma?`);
    expect(r.fim).toBeNull();
  });

  it("sem dúvida nem passagem, não muda nada (mesmo com histórico)", () => {
    const r = aplicarModoEquipe(
      resp("A casa tem 3 quartos.", { aquecer: true }),
      "quantos quartos?",
      { ultimasIa: [EQUIPE_DUVIDA] },
    );
    expect(r.resposta).toBe("A casa tem 3 quartos.");
    expect(r.fim).toBeNull();
  });
});
