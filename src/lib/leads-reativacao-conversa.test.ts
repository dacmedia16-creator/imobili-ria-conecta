import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autorConversa, ehMarcadorMidia, ordenarConversa } from "./leads-reativo";

// t_a375b24e (Denis 30/11/2026, tópico 6238): botão "Ver conversa" em cada lead da página Reativação.
// Reaproveita a consulta de Meus leads (lerConversaIa). Quem vê é decidido pela RLS do banco:
// lead_conversas_read = lead_ia_pode_ver(lead_id), que exclui lead do Reativo (lead_reativo_oculto) para
// quem não é o dono; lead_mensagens_read só deixa ler mensagem de conversa visível. Sem RPC nova.
const PAGINA = readFileSync("src/components/leads/ReativacaoPagina.tsx", "utf8");
const CONVERSA = readFileSync("src/components/leads/ReativacaoConversa.tsx", "utf8");

describe("Ver conversa — regras puras", () => {
  it("quem falou: cliente, a assistente pelo nome configurado, sistema", () => {
    expect(autorConversa("cliente", "Victoria")).toBe("Cliente");
    expect(autorConversa("ia", "Victoria")).toBe("Victoria");
    expect(autorConversa("ia", "  ")).toBe("Victoria");
    expect(autorConversa("sistema", "Victoria")).toBe("Sistema");
    expect(autorConversa("qualquer", "Victoria")).toBe("Sistema");
  });

  it("áudio ou arquivo vira marcador (texto gravado pelo banco quando chega mídia sem legenda)", () => {
    expect(ehMarcadorMidia("[áudio ou arquivo recebido]")).toBe(true);
    expect(ehMarcadorMidia("  [Áudio]  ")).toBe(true);
    expect(ehMarcadorMidia("[imagem]")).toBe(true);
    expect(ehMarcadorMidia("Mandei um áudio")).toBe(false);
    expect(ehMarcadorMidia("[sim]")).toBe(false);
    expect(ehMarcadorMidia(null)).toBe(false);
  });

  it("ordem cronológica, empate pelo id, sem alterar a lista original", () => {
    const orig = [
      { id: "c", created_at: "2026-11-30T12:00:02Z" },
      { id: "b", created_at: "2026-11-30T12:00:01Z" },
      { id: "a", created_at: "2026-11-30T12:00:01Z" },
      { id: "d", created_at: "2026-11-29T23:59:59-03:00" }, // = 30/11 02:59:59Z
    ];
    expect(ordenarConversa(orig).map((m) => m.id)).toEqual(["d", "a", "b", "c"]);
    expect(orig.map((m) => m.id)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("Ver conversa — tela", () => {
  it("botão nos 3 grupos: interesse (no bloco de ações) e nas linhas de aguardando e sem interesse", () => {
    expect(PAGINA.match(/<BotaoVerConversa/g)?.length).toBe(2);
    expect(PAGINA).toMatch(
      /<LinhaConsulta key=\{l\.id\} l=\{l\} onVer=\{\(\) => setConversa\(l\)\} \/>/,
    );
    expect(PAGINA).toMatch(
      /<LinhaConsulta key=\{l\.id\} l=\{l\} comResumo onVer=\{\(\) => setConversa\(l\)\} \/>/,
    );
    expect(PAGINA).toMatch(/<ReativacaoConversa\s+lead=\{conversa\}/);
  });

  it("reaproveita a consulta de Meus leads (RLS decide quem vê) e não grava nada", () => {
    expect(CONVERSA).toMatch(/import \{ lerConversaIa \} from "@\/lib\/leads-db"/);
    expect(CONVERSA).not.toMatch(
      /\.rpc\(|\.insert\(|\.update\(|\.delete\(|pararIa|enviarMensagemIa|responderComoCliente/,
    );
    expect(CONVERSA).toMatch(/ordenarConversa\(r\.mensagens\)/);
  });

  it("celular: abre em tela cheia com rolagem própria e botão com área de toque maior", () => {
    expect(CONVERSA).toMatch(/max-sm:h-\[100dvh\]/);
    expect(CONVERSA).toMatch(/overflow-y-auto/);
    expect(PAGINA).toMatch(/className="w-full sm:w-auto"/);
    expect(PAGINA).toMatch(/max-sm:h-10/);
  });

  it("mostra quem falou, data e hora, e marcador de áudio/arquivo; sem telefone", () => {
    expect(CONVERSA).toMatch(/autorConversa\(m\.autor, assistente\)/);
    expect(CONVERSA).toMatch(/hora\(m\.created_at\)/);
    expect(CONVERSA).toMatch(/Áudio ou arquivo/);
    expect(CONVERSA).not.toMatch(/telefone/);
  });
});
