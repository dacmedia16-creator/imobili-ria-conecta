// Teto do corpo do suporte-satelite (A2-02). Maior do que os 64 KB padrão porque o chamado pode
// levar um print de até 1,5 MB (LIMITE_PRINT em protocolo.mjs), que viaja em base64 no JSON:
// ceil(1.500.000 × 4/3) + 64 = 2.000.064 bytes, mais textos (texto ≤ 4000 caracteres, rota, nome,
// user agent). 2,5 MiB cobre isso com folga e ainda barra corpos gigantes antes de ler tudo.
export const TETO_CORPO_SUPORTE = Math.floor(2.5 * 1024 * 1024);
