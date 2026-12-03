import type { EventoGrupo } from "./platform-groups.server";

/** Texto do histórico da tela "Grupos de imobiliárias" (t_f96ddf5a). */
export function textoEvento(e: EventoGrupo): string {
  switch (e.acao) {
    case "CRIAR_GRUPO":
      return `Grupo ${e.nome_novo ?? e.grupo} criado`;
    case "ENTRAR":
      return `${e.imobiliaria ?? "Imobiliária"} entrou no grupo ${e.grupo}`;
    case "SAIR":
      return `${e.imobiliaria ?? "Imobiliária"} saiu do grupo ${e.grupo}`;
    case "RENOMEAR":
      return `Grupo ${e.nome_anterior ?? ""} renomeado para ${e.nome_novo ?? e.grupo}`;
  }
}
