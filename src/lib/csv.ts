export function exportCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown) => {
    const s = v == null ? "" : String(v);
    // Excel em português só lê número com vírgula decimal: 1234.56 -> 1234,56.
    // Só number ou texto 100% numérico decimal; datas, códigos e texto não casam. Sem milhar.
    // Número não leva aspas (a vírgula decimal não é separador: o separador é ;).
    if ((typeof v === "number" || typeof v === "string") && /^-?\d+\.\d+$/.test(s)) {
      return s.replace(".", ",");
    }
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(";"), ...rows.map((r) => headers.map((h) => escape(r[h])).join(";"))];
  const csv = "﻿" + lines.join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
