/** t_f5201c46: o site pode sair antes da migration 20270504120000 (colunas c2s_sem_dono / c2s_acompanhar). */
export function semColunaC2s(error: { code?: string; message?: string }): boolean {
  const m = error.message ?? "";
  const colunaFalta =
    error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(m);
  return colunaFalta && /c2s_sem_dono|c2s_acompanhar/i.test(m);
}
