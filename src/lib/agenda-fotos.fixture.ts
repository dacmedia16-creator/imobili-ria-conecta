// Somente testes. Dados sintéticos e dias fixos de São Paulo.
import type { SessaoFoto } from "./vouchers-fotos";
export const dia = "2026-12-18";
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const iso = (h: string, d = dia) => `${d}T${h}:00-03:00`;
export const add = (t: string, horas: number) =>
  new Date(Date.parse(t) + horas * 3600000).toISOString();
export function exemplo(
  n: number,
  inicio: string,
  status: SessaoFoto["status"] = "aguardando",
): SessaoFoto {
  return {
    id: id(n),
    inicio,
    fim: add(inicio, 2),
    status,
    imovel: `Exemplo ${n}`,
    endereco: `Rua ${n}`,
    corretor_id: id(501),
    capture_id: id(600 + n),
    corretor_nome: `Pessoa ${n}`,
    corretor_telefone: "0000",
    paga_por: "corretor",
    voucher_id: null,
    feita_em: null,
    valor_congelado: null,
    cobranca_status: null,
    cobrado_em: null,
    cancelada_em: null,
    cancelada_papel: null,
    motivo_cancelamento: null,
  };
}
export class BancoFotos {
  org = id(801);
  uid = id(301);
  roles = ["fotografo"];
  designado: string | null = this.uid;
  admin = false;
  ligado = true;
  valido = true;
  auto = true;
  acesso = true;
  agora = iso("07:00");
  sessoes = [
    exemplo(1, iso("08:00"), "confirmada"),
    exemplo(2, iso("15:00")),
    exemplo(3, iso("19:00")),
    exemplo(4, iso("23:30")),
    exemplo(5, iso("13:00", "2026-12-17"), "recusada"),
    exemplo(6, iso("09:00", "2025-01-01")),
    exemplo(7, iso("10:00", "2025-01-02"), "confirmada"),
  ];
  faixas: { id: string; grupo: string | null; tipo: string; inicio: string; fim: string }[] = [];
  chamadas: { fn: string; args: Record<string, string> }[] = [];
  falha = "";
  get hoje() {
    return add(this.agora, -3).slice(0, 10);
  }
  get escritas() {
    return this.chamadas.filter((c) =>
      [
        "photo_responder",
        "photo_desmarcar",
        "photo_marcar_feita",
        "photo_bloquear_dia",
        "photo_faixa_salvar",
        "photo_faixa_remover",
      ].includes(c.fn),
    );
  }
  responder(fn: string, args: Record<string, string>): unknown {
    this.chamadas.push({ fn, args });
    const { _de, _ate, _apos, _session, _dia, _inicio, _fim, _id } = args;
    const foto = this.designado === this.uid && this.valido;
    const cruza = (s: { inicio: string; fim: string }) =>
      Date.parse(s.inicio) < Date.parse(iso("00:00", _ate)) + 86400000 &&
      Date.parse(s.fim) > Date.parse(iso("00:00", _de));
    const ativos = this.sessoes.filter((s) => ["aguardando", "confirmada"].includes(s.status));
    if (fn === this.falha) return { code: "XX000" };
    switch (fn) {
      case "user_roles":
        return this.roles.map((role) => ({ role, organization_id: this.org }));
      case "is_platform_super_admin":
        return false;
      case "current_org_id":
        return this.org;
      case "vouchers_fotos_enabled":
        return this.ligado;
      case "photo_meu_resumo":
        return this.acesso
          ? {
              hoje: this.hoje,
              eh_admin: this.admin,
              eh_fotografo: foto,
              fotografo_id: this.designado,
              fotografo_nome: "Profissional",
              eh_financeiro: false,
              valor_sessao: 100,
              imoveis: [{ imovel: "Pessoal privado" }],
              minhas_sessoes: [],
              vouchers: [],
            }
          : { code: "42501" };
      case "photo_abertos":
        return ativos.filter((s) => !_apos || s.id > _apos).slice(0, 100);
      case "photo_horarios_livres":
        return [];
      case "photo_agenda_listar":
        return { faixas: this.faixas.filter(cruza), sessoes: this.sessoes.filter(cruza) };
      case "photo_grade": {
        const dias = [];
        for (
          let data = _de;
          this.auto && data <= _ate;
          data = add(iso("00:00", data), 24).slice(0, 10)
        ) {
          const dow = new Date(data).getUTCDay(),
            pausa = dow > 0 && dow < 6;
          const doDia = ativos.filter((s) => add(s.inicio, -3).startsWith(data));
          const blocos = (pausa ? ["08", "10", "14", "16"] : dow === 6 ? ["08", "10"] : []).map(
            (h) => {
              const inicio = iso(`${h}:00`, data),
                fim = add(inicio, 2),
                a = Date.parse(inicio),
                b = Date.parse(fim);
              const exato = doDia.find((s) => Date.parse(s.inicio) === a);
              const ocupado = [...ativos, ...this.faixas].some(
                (s) => Date.parse(s.inicio) < b && Date.parse(s.fim) > a,
              );
              const motivo = exato
                ? exato.status === "aguardando"
                  ? "pendente"
                  : "reservado"
                : a <= Date.parse(this.agora)
                  ? "passado"
                  : !this.valido
                    ? "fechado"
                    : ocupado
                      ? "ocupado"
                      : "livre";
              return {
                inicio,
                fim,
                motivo,
                estado: ["passado", "fechado", "ocupado"].includes(motivo)
                  ? "indisponivel"
                  : motivo,
              };
            },
          );
          dias.push({
            data,
            blocos,
            pausa,
            fechamento: pausa ? 18 : dow === 6 ? 12 : 0,
            personalizado: this.valido && data >= this.hoje,
            pendentes: doDia.filter((s) => s.status === "aguardando").length,
            reservas: doDia.filter((s) => s.status === "confirmada").length,
            livres: blocos.filter((b) => b.estado === "livre").length,
          });
        }
        return {
          automatica: this.auto,
          hoje: this.hoje,
          agora: this.agora,
          fotografo_valido: this.valido,
          aberta: this.auto && this.valido,
          dias,
        };
      }
      case "photo_faixa_salvar":
      case "photo_bloquear_dia": {
        const chave = id(900 + this.chamadas.length);
        this.faixas.push({
          id: chave,
          grupo: _dia ? chave : null,
          tipo: "bloqueio",
          inicio: _dia ? iso("00:00", _dia) : _inicio,
          fim: _dia ? add(iso("00:00", _dia), 24) : _fim,
        });
        return chave;
      }
      case "photo_faixa_remover":
        this.faixas = this.faixas.filter((f) => f.id !== _id);
        return true;
      case "photo_responder":
      case "photo_desmarcar":
      case "photo_marcar_feita": {
        const s = this.sessoes.find((s) => s.id === _session)!;
        s.motivo_cancelamento = args._motivo || null;
        if (fn === "photo_marcar_feita") {
          s.status = "feita";
          s.valor_congelado = 123;
          return { valor_congelado: 123 };
        }
        if (fn === "photo_desmarcar") {
          s.status = "cancelada";
          return { papel: "fotografo", desmarcacoes_30d: 0, bloqueado_ate: null };
        }
        s.status = args._confirmar ? "confirmada" : "recusada";
        return s.status;
      }
      default:
        return { code: "42883" };
    }
  }
}
