// Transporte sintético da rota do corretor e da jornada no Chrome.
import { BancoFotos, add, exemplo, id, iso } from "./agenda-fotos.fixture.ts";
import type { Voucher } from "./vouchers-fotos";
export class Pedidos extends BancoFotos {
  roles = ["corretor"];
  uid = id(501);
  designado: string | null = id(450);
  sessoes: BancoFotos["sessoes"] = [
    { ...exemplo(42, iso("09:00", "2026-12-17"), "recusada"), motivo_cancelamento: "Chuva" },
    { ...exemplo(99, iso("19:00")), corretor_id: id(999) },
  ];
  imoveis = [1, 2];
  vouchers: Voucher[] = [2, 1].map((seq) => ({
    id: id(800 + seq),
    mes_ref: "2026-12-01",
    seq,
    gerado_em: iso("01:00"),
    vence_em: seq === 1 ? "2026-12-31" : "2027-01-31",
    status: "disponivel",
    sessao_id: null,
    imovel: null,
  }));
  bloqueio: string | null = null;
  qtd = 0;
  override responder(fn: string, args: Record<string, string>) {
    const r = super.responder(fn, args);
    if (fn === this.falha || !this.acesso || !r || typeof r !== "object") return r;
    if (fn === "photo_financeiro")
      return { mes_ref: args._mes, remax: [], a_cobrar: [], remax_total: 0, a_cobrar_total: 0 };
    if (fn === "photo_staff_listar") return [];
    if (fn === "photo_meu_resumo")
      return {
        ...r,
        eh_financeiro: this.admin || this.roles.includes("financeiro"),
        mes: { mes_ref: "2026-12-01", assinadas: 3, meta: 3, faltam: 0, vence_em: "2027-01-31" },
        bloqueado_ate: this.bloqueio,
        desmarcacoes_30d: this.qtd,
        vouchers: this.vouchers,
        imoveis: this.imoveis.map((n) => ({
          id: id(n),
          imovel: `Casa ${n}`,
          tem_sessao_aberta: this.sessoes.some(
            (s) => s.capture_id === id(n) && ["aguardando", "confirmada"].includes(s.status),
          ),
          voucher_ja_usado: false,
        })),
        minhas_sessoes: this.sessoes.filter((s) => s.corretor_id === this.uid),
      };
    if (fn === "photo_desmarcar") {
      const v = this.vouchers.find((v) => v.sessao_id === args._session);
      if (v) Object.assign(v, { status: "disponivel", sessao_id: null, imovel: null });
      if (++this.qtd === 3) {
        this.bloqueio = add(this.agora, 168);
        this.qtd = 0;
      }
      return { papel: "corretor", bloqueado_ate: this.bloqueio, desmarcacoes_30d: this.qtd };
    }
    if (fn === "photo_agendar") {
      const t = Date.parse(args._inicio);
      if (
        [
          ...this.sessoes.filter((s) => !["cancelada", "recusada"].includes(s.status)),
          ...this.faixas,
        ].some((s) => Date.parse(s.inicio) < t + 7200000 && Date.parse(s.fim) > t)
      )
        return { code: "23P01" };
      const s = exemplo(100 + this.sessoes.length, args._inicio);
      const v = this.vouchers.find((v) => v.id === args._voucher);
      if (v) Object.assign(v, { status: "agendado", sessao_id: s.id, imovel: "Casa" });
      Object.assign(s, {
        capture_id: args._capture,
        corretor_id: this.uid,
        voucher_id: args._voucher,
        paga_por: v ? "imobiliaria" : "corretor",
      });
      this.sessoes.push(s);
      return s.id;
    }
    return r;
  }
}
