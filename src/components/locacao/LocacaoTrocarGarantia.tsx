// Trocar garantia / modelo com o contrato já montado + pedido de troca do corretor (t_4110c949; maquete §A1–A3).
// O banco decide tudo de novo (papel, etapa, trava, impacto); aqui só a tela. Nada é apagado: o que sai vai para
// "Garantia anterior (arquivado)".
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { GARANTIA_LABEL, type Garantia, type LocacaoDetalhe } from "@/lib/locacao";
import {
  cancelarPedidoTroca,
  lerTrocasGarantia,
  pedirTrocaGarantia,
  previaTrocaGarantia,
  recusarPedidoTroca,
  trocarGarantia,
} from "@/lib/locacao-db";
import {
  CAUCAO_LABEL,
  MOTIVO_MAX,
  SEGURADORA_LABEL,
  SEGURADORAS_TROCA,
  dadosTroca,
  lerPrevia,
  lerTrocas,
  linhasImpacto,
  motivoValido,
  pedidoSemMudanca,
  podePedirTroca,
  podeTrocar,
  trocaSemMudanca,
  type CaucaoTipo,
  type Combinacao,
  type EstadoTrocas,
  type Impacto,
  type PedidoAberto,
  type Seguradora,
  type TipoLocacao,
} from "@/lib/locacao-troca";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60";
const GARANTIAS = Object.keys(GARANTIA_LABEL) as Garantia[];

export type ApiTroca = {
  ler: (id: string) => Promise<unknown>;
  previa: (id: string, dados: Record<string, unknown>) => Promise<unknown>;
  trocar: (id: string, dados: Record<string, unknown>, pedidoId: string | null) => Promise<unknown>;
  pedir: (id: string, dados: Record<string, unknown>) => Promise<unknown>;
  cancelar: (pedidoId: string, fichaId?: string) => Promise<unknown>;
  recusar: (pedidoId: string, motivo: string, fichaId?: string) => Promise<unknown>;
};
const API_PADRAO: ApiTroca = {
  ler: lerTrocasGarantia,
  previa: previaTrocaGarantia,
  trocar: trocarGarantia,
  pedir: pedirTrocaGarantia,
  cancelar: cancelarPedidoTroca,
  recusar: recusarPedidoTroca,
};

type Quem = { usuarioId: string; papeis: readonly string[]; admin: boolean };
export type DetalheTroca = Pick<
  LocacaoDetalhe,
  "id" | "etapa" | "situacao" | "corretorId" | "assinatura" | "garantia"
>;

const quando = (iso: string) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

/** Quadro da troca: botões, faixas (última troca, pedido aberto) e o grupo "Garantia anterior (arquivado)". */
export function LocacaoTrocarGarantia({
  d,
  ctx,
  onTrocada,
  api = API_PADRAO,
  somenteLeitura = false,
}: {
  d: DetalheTroca;
  ctx: Quem;
  onTrocada: () => Promise<void> | void;
  api?: ApiTroca;
  /** F4 (t_d346878e): ficha arquivada mostra o resumo da troca (coluna T), sem pedir, trocar, recusar ou cancelar. */
  somenteLeitura?: boolean;
}) {
  const [estado, setEstado] = useState<EstadoTrocas | null>(null);
  const [aberto, setAberto] = useState<"troca" | "pedido" | "recusa" | null>(null);
  const [usarPedido, setUsarPedido] = useState<PedidoAberto | null>(null);
  const [busy, setBusy] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setEstado(lerTrocas(await api.ler(d.id)));
    } catch {
      setEstado(null);
    }
  }, [api, d.id]);
  useEffect(() => {
    void carregar();
  }, [carregar, d.etapa, d.garantia]);

  const situacao = {
    etapa: d.etapa,
    situacao: d.situacao,
    envioRegistrado: !!d.assinatura.enviadoEm,
  };
  const soConsulta = { ok: false as const, motivo: "Ficha arquivada: só consulta." };
  const troca = somenteLeitura ? soConsulta : podeTrocar(situacao, ctx);
  const pedido = somenteLeitura
    ? soConsulta
    : podePedirTroca(situacao, { souCorretorDaLocacao: d.corretorId === ctx.usuarioId });
  const ehContratos = !somenteLeitura && (ctx.admin || ctx.papeis.includes("contratos"));
  const bloqueioAssinatura =
    ehContratos && d.etapa === "assinatura" && !troca.ok && d.situacao === "ativa";
  const pa = estado?.pedidoAberto ?? null;
  const ultima = estado?.trocas[0] ?? null;

  const depois = async (msg: string) => {
    toast.success(msg);
    setAberto(null);
    setUsarPedido(null);
    await carregar();
    await onTrocada();
  };
  const rodar = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      await depois(msg);
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível concluir."));
    } finally {
      setBusy(false);
    }
  };

  if (!estado && !troca.ok && !pedido.ok && !bloqueioAssinatura) return null;

  return (
    <div className="space-y-2" data-testid="troca-garantia">
      {ultima && (
        <div
          className="rounded-md border border-blue-300 bg-blue-50 p-2 text-sm text-blue-900"
          data-testid="faixa-troca"
        >
          <ArrowLeftRight className="mr-1 inline h-4 w-4" />
          Garantia trocada em {quando(ultima.feitoEm)}
          {ultima.feitoPorNome ? ` por ${ultima.feitoPorNome}` : ""}: <b>{ultima.deRotulo}</b> →{" "}
          <b>{ultima.paraRotulo}</b>
          {ultima.deTipo !== ultima.paraTipo ? ` (${ultima.deTipo} → ${ultima.paraTipo})` : ""}.
          Motivo: {ultima.motivo}
        </div>
      )}

      {pa && ehContratos && (
        <div
          className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm"
          data-testid="faixa-pedido"
        >
          <p>
            <b>Pedido de troca do corretor: {pa.rotulo}</b>
            {pa.pedidoPorNome ? ` (${pa.pedidoPorNome}, ${quando(pa.pedidoEm)})` : ""}. Motivo:{" "}
            {pa.motivo}
          </p>
          <div className="flex flex-wrap gap-2">
            {troca.ok && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setUsarPedido(pa);
                  setAberto("troca");
                }}
              >
                Trocar garantia / modelo
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAberto("recusa")}>
              Recusar pedido
            </Button>
          </div>
        </div>
      )}
      {pa && pa.meu && !somenteLeitura && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
          data-testid="meu-pedido"
        >
          <span>
            Seu pedido de troca está aberto: <b>{pa.rotulo}</b>. Aguarde o setor de contratos.
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void rodar(() => api.cancelar(pa.id, d.id), "Pedido de troca cancelado")}
          >
            Cancelar pedido
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {troca.ok && !pa && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setAberto("troca")}>
            <ArrowLeftRight className="mr-1 h-4 w-4" /> Trocar garantia / modelo
          </Button>
        )}
        {pedido.ok && !pa && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setAberto("pedido")}>
            <ArrowLeftRight className="mr-1 h-4 w-4" /> Pedir troca de garantia/modelo
          </Button>
        )}
      </div>
      {bloqueioAssinatura && !troca.ok && (
        <p className="text-sm text-muted-foreground" data-testid="troca-bloqueada">
          🔒 {troca.motivo}
        </p>
      )}

      {aberto === "troca" && estado && (
        <DialogoTroca
          id={d.id}
          etapa={d.etapa}
          atual={estado.atual}
          pedido={usarPedido}
          api={api}
          onCancelar={() => {
            setAberto(null);
            setUsarPedido(null);
          }}
          onTrocada={(m) => depois(m)}
        />
      )}
      {aberto === "pedido" && estado && (
        <DialogoPedido
          atual={estado.atual}
          busy={busy}
          onCancelar={() => setAberto(null)}
          onPedir={(dados) =>
            rodar(() => api.pedir(d.id, dados), "Pedido enviado ao setor de contratos")
          }
        />
      )}
      {aberto === "recusa" && pa && (
        <DialogoRecusa
          busy={busy}
          onCancelar={() => setAberto(null)}
          onRecusar={(m) => rodar(() => api.recusar(pa.id, m, d.id), "Pedido de troca recusado")}
        />
      )}

      {estado && estado.arquivados.length > 0 && (
        <details className="rounded-md border p-2 text-sm" data-testid="garantia-arquivada">
          <summary className="cursor-pointer font-medium">
            Garantia anterior (arquivado) · {estado.arquivados.length} arquivo(s)
          </summary>
          <p className="mt-1 text-xs text-muted-foreground">
            Guardados, não apagados. Não contam como faltando nem entram no pacote. Voltando à
            garantia original, voltam a valer.
          </p>
          <ul className="mt-1 space-y-1">
            {estado.arquivados.map((a) => (
              <li key={a.id}>
                {a.detalhe} — {a.nome} · {quando(a.enviadoEm)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function SeletorCombinacao({
  valor,
  onChange,
  comTipo,
  atualComercial,
}: {
  valor: Combinacao & { imovelTipo?: string | null };
  onChange: (v: Combinacao & { imovelTipo?: string | null }) => void;
  comTipo: boolean;
  atualComercial?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div>
        <Label htmlFor="troca-garantia">Garantia</Label>
        <select
          id="troca-garantia"
          className={SELECT}
          value={valor.garantia}
          onChange={(e) => onChange({ ...valor, garantia: e.target.value as Garantia })}
        >
          {GARANTIAS.map((g) => (
            <option key={g} value={g}>
              {GARANTIA_LABEL[g]}
            </option>
          ))}
        </select>
      </div>
      {valor.garantia === "seguro_fianca" && (
        <div>
          <Label htmlFor="troca-seguradora">Seguradora</Label>
          <select
            id="troca-seguradora"
            className={SELECT}
            value={valor.seguradora ?? ""}
            onChange={(e) =>
              onChange({ ...valor, seguradora: (e.target.value || null) as Seguradora | null })
            }
          >
            <option value="">—</option>
            {SEGURADORAS_TROCA.map((s) => (
              <option key={s} value={s}>
                {SEGURADORA_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
      )}
      {(valor.garantia === "caucao" || valor.garantia === "outras") && (
        <div>
          <Label htmlFor="troca-caucao">Caução</Label>
          <select
            id="troca-caucao"
            className={SELECT}
            value={valor.cauTipo ?? ""}
            onChange={(e) =>
              onChange({ ...valor, cauTipo: (e.target.value || null) as CaucaoTipo | null })
            }
          >
            <option value="">—</option>
            {(Object.keys(CAUCAO_LABEL) as CaucaoTipo[]).map((c) => (
              <option key={c} value={c}>
                {CAUCAO_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
      )}
      {comTipo && (
        <>
          <div>
            <Label htmlFor="troca-tipo">Tipo</Label>
            <select
              id="troca-tipo"
              className={SELECT}
              value={valor.tipo}
              onChange={(e) => onChange({ ...valor, tipo: e.target.value as TipoLocacao })}
            >
              <option value="residencial">Residencial</option>
              <option value="comercial">Comercial</option>
            </select>
          </div>
          {atualComercial && valor.tipo === "residencial" && (
            <div>
              <Label htmlFor="troca-imovel">Imóvel</Label>
              <select
                id="troca-imovel"
                className={SELECT}
                value={valor.imovelTipo ?? ""}
                onChange={(e) => onChange({ ...valor, imovelTipo: e.target.value || null })}
              >
                <option value="">—</option>
                <option value="casa">Casa de rua</option>
                <option value="condominio">Condomínio</option>
              </select>
            </div>
          )}
          <div>
            <Label htmlFor="troca-adm">Administração</Label>
            <select
              id="troca-adm"
              className={SELECT}
              value={valor.semAdministracao ? "sem" : "com"}
              onChange={(e) => onChange({ ...valor, semAdministracao: e.target.value === "sem" })}
            >
              <option value="com">Com administração</option>
              <option value="sem">Só intermediação (1 aluguel)</option>
            </select>
          </div>
        </>
      )}
    </div>
  );
}

/** Diálogo "Trocar garantia / modelo" (maquete §A2): impacto vem da prévia do banco antes de gravar. */
export function DialogoTroca({
  id,
  etapa,
  atual,
  pedido,
  api,
  onCancelar,
  onTrocada,
}: {
  id: string;
  etapa: string;
  atual: EstadoTrocas["atual"];
  pedido: PedidoAberto | null;
  api: ApiTroca;
  onCancelar: () => void;
  onTrocada: (msg: string) => Promise<void> | void;
}) {
  const [para, setPara] = useState<Combinacao & { imovelTipo?: string | null }>(() => ({
    garantia: pedido?.paraGarantia ?? atual.garantia,
    seguradora: pedido ? pedido.paraSeguradora : atual.seguradora,
    cauTipo: pedido ? pedido.paraCauTipo : atual.cauTipo,
    tipo: atual.tipo,
    semAdministracao: atual.semAdministracao,
    imovelTipo: null,
  }));
  const [motivo, setMotivo] = useState(pedido?.motivo ?? "");
  const [entendi, setEntendi] = useState(false);
  const [impacto, setImpacto] = useState<Impacto | null>(null);
  const [erroPrevia, setErroPrevia] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const semMudanca = trocaSemMudanca(atual, para);

  useEffect(() => {
    let vivo = true;
    setImpacto(null);
    setEntendi(false);
    if (semMudanca) {
      setErroPrevia(null);
      return;
    }
    api
      .previa(id, dadosTroca(para, "", false))
      .then((r) => vivo && (setImpacto(lerPrevia(r)), setErroPrevia(null)))
      .catch((e) => vivo && setErroPrevia(errorMessage(e, "Não foi possível calcular o impacto.")));
    return () => {
      vivo = false;
    };
  }, [api, id, para, semMudanca]);

  const pode = !!impacto && !semMudanca && motivoValido(motivo) && entendi && !busy;
  const confirmar = async () => {
    setBusy(true);
    try {
      await api.trocar(id, dadosTroca(para, motivo, true), pedido?.id ?? null);
      await onTrocada(
        impacto?.devolvida
          ? "Garantia trocada. A locação voltou para a Documentação e o corretor foi avisado."
          : "Garantia trocada. Gere e guarde a nova versão da minuta.",
      );
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível trocar a garantia."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="space-y-3 rounded-md border p-3"
      data-testid="dialogo-troca"
      role="dialog"
      aria-label="Trocar garantia / modelo"
    >
      <p className="font-medium">Trocar garantia / modelo</p>
      <p className="text-xs text-muted-foreground">
        Nada é apagado. O que sair fica guardado em “Garantia anterior (arquivado)”. Atual:{" "}
        {GARANTIA_LABEL[atual.garantia]}
        {etapa === "assinatura" ? " · Assinatura (sem envio registrado)" : ""}.
      </p>
      <SeletorCombinacao
        valor={para}
        onChange={setPara}
        comTipo
        atualComercial={atual.tipo === "comercial"}
      />
      <div>
        <Label htmlFor="troca-motivo">Motivo (obrigatório)</Label>
        <Textarea
          id="troca-motivo"
          value={motivo}
          maxLength={MOTIVO_MAX}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>
      {semMudanca && (
        <p className="text-sm text-amber-700">
          Nada mudou: escolha uma garantia, tipo ou modelo diferente.
        </p>
      )}
      {erroPrevia && <p className="text-sm text-destructive">{erroPrevia}</p>}
      {impacto && (
        <div className="rounded-md bg-muted p-2 text-sm" data-testid="impacto">
          <p className="font-medium">O que vai acontecer</p>
          <ul className="list-disc pl-5">
            {linhasImpacto(impacto).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={entendi}
          disabled={!impacto}
          onChange={(e) => setEntendi(e.target.checked)}
        />
        Entendi: a minuta atual deixa de valer.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onCancelar} disabled={busy}>
          Cancelar
        </Button>
        <Button disabled={!pode} onClick={() => void confirmar()}>
          Confirmar troca
        </Button>
      </div>
    </div>
  );
}

/** Pedido do corretor (item 6): garantia desejada + motivo. Seguradora/caução opcionais. */
export function DialogoPedido({
  atual,
  busy,
  onCancelar,
  onPedir,
}: {
  atual: EstadoTrocas["atual"];
  busy: boolean;
  onCancelar: () => void;
  onPedir: (dados: Record<string, unknown>) => Promise<void> | void;
}) {
  const [v, setV] = useState<Combinacao>(() => ({ ...atual, seguradora: null, cauTipo: null }));
  const [motivo, setMotivo] = useState("");
  const igual = pedidoSemMudanca(atual, v);
  const pode = !igual && motivoValido(motivo) && !busy;
  return (
    <div
      className="space-y-3 rounded-md border p-3"
      data-testid="dialogo-pedido"
      role="dialog"
      aria-label="Pedir troca de garantia/modelo"
    >
      <p className="font-medium">Pedir troca de garantia/modelo</p>
      <p className="text-xs text-muted-foreground">
        Quem troca é o setor de contratos. Ele recebe o pedido no sistema e por WhatsApp.
      </p>
      <SeletorCombinacao valor={v} onChange={setV} comTipo={false} />
      <div>
        <Label htmlFor="pedido-motivo">Motivo (obrigatório)</Label>
        <Textarea
          id="pedido-motivo"
          value={motivo}
          maxLength={MOTIVO_MAX}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>
      {igual && <p className="text-sm text-amber-700">Escolha uma garantia diferente da atual.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onCancelar} disabled={busy}>
          Cancelar
        </Button>
        <Button
          disabled={!pode}
          onClick={() =>
            void onPedir({
              garantia: v.garantia,
              ...(v.garantia === "seguro_fianca" && v.seguradora
                ? { seguradora: v.seguradora }
                : {}),
              ...((v.garantia === "caucao" || v.garantia === "outras") && v.cauTipo
                ? { cau_tipo: v.cauTipo }
                : {}),
              motivo: motivo.trim(),
            })
          }
        >
          Enviar pedido
        </Button>
      </div>
    </div>
  );
}

export function DialogoRecusa({
  busy,
  onCancelar,
  onRecusar,
}: {
  busy: boolean;
  onCancelar: () => void;
  onRecusar: (motivo: string) => Promise<void> | void;
}) {
  const [motivo, setMotivo] = useState("");
  return (
    <div
      className="space-y-2 rounded-md border p-3"
      data-testid="dialogo-recusa"
      role="dialog"
      aria-label="Recusar pedido"
    >
      <Label htmlFor="recusa-motivo">Motivo da recusa (obrigatório)</Label>
      <Textarea
        id="recusa-motivo"
        value={motivo}
        maxLength={MOTIVO_MAX}
        onChange={(e) => setMotivo(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onCancelar} disabled={busy}>
          Cancelar
        </Button>
        <Button
          disabled={busy || !motivoValido(motivo)}
          onClick={() => void onRecusar(motivo.trim())}
        >
          Recusar pedido
        </Button>
      </div>
    </div>
  );
}
