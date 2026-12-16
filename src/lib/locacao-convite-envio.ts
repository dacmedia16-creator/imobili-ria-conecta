/**
 * F2 · Envio de arquivo pelos convites públicos (link da Documentação e link da Pré-aprovação).
 * Mesmo fluxo nas duas rotas: preparar (reserva + URL assinada + selo) → subir direto ao bucket →
 * registrar (consumir → registrar → liberar no servidor). Se o upload falhar no navegador, descarta a
 * reserva pelo selo antes de avisar o cliente, para a ficha não ficar ocupada (não arquivar / 55000).
 */
export type PreparoConvite = { ok: boolean; path?: string; token?: string; selo?: string };

export async function enviarArquivoConvite(o: {
  preparar: () => Promise<PreparoConvite>;
  subir: (path: string, token: string) => Promise<{ error: unknown }>;
  registrar: (path: string, selo: string) => Promise<{ ok: boolean }>;
  descartar: (path: string, selo: string) => Promise<{ ok: boolean }>;
}) {
  const p = await o.preparar();
  if (!p.ok || !p.path || !p.token || !p.selo) throw new Error("Link indisponível.");
  let falhou = false;
  try {
    falhou = !!(await o.subir(p.path, p.token)).error;
  } catch {
    falhou = true;
  }
  if (falhou) {
    // Falha do descarte não esconde a falha do envio; o servidor registra no log a liberação falha.
    await o.descartar(p.path, p.selo).catch(() => undefined);
    throw new Error("Não foi possível enviar o arquivo.");
  }
  const r = await o.registrar(p.path, p.selo);
  if (!r.ok) throw new Error("Arquivo não registrado.");
}
