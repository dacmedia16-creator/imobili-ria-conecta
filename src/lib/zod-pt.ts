/**
 * Mensagens do zod em português, campo a campo (Lote B4, t_0fc557c8).
 *
 * O zod 4 traz o texto padrão em inglês ("Too small: expected string...", "Invalid input..."). Em vez de
 * trocar o idioma de tudo com `z.config(z.locales.pt())` (que afetaria todas as telas de uma vez), cada
 * schema passa a mensagem explícita: `{ error: MSG }` no tipo e MSG em cada regra (min, max, formato).
 * Estes helpers só montam o mesmo schema com a mensagem; não mudam limite nem formato.
 */
import { z } from "zod";

export const DADOS_INVALIDOS = "Dados inválidos. Atualize a página e tente de novo.";
export const ID_INVALIDO = "Identificador inválido. Atualize a página e tente de novo.";
export const EMAIL_INVALIDO = "Digite um e-mail válido.";

/** Texto com mensagem própria para tipo errado ou campo ausente. */
export const textoPt = (msg: string) => z.string({ error: msg });

/** UUID (identificador interno): mesma regra de `z.string().uuid()`. */
export const uuidPt = (msg: string = ID_INVALIDO) => z.string({ error: msg }).uuid(msg);

/** E-mail: mesma regra de `z.string().trim().toLowerCase().email().max(255)`. */
export const emailPt = (msg: string = EMAIL_INVALIDO) =>
  z.string({ error: msg }).trim().toLowerCase().email(msg).max(255, "E-mail: até 255 caracteres.");

/** Objeto com mensagem própria quando a entrada inteira vem com tipo errado ou ausente. */
export const objetoPt = <T extends z.ZodRawShape>(shape: T, msg: string = DADOS_INVALIDOS) =>
  z.object(shape, { error: msg });
