import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { GradeFotos, EstadoFoto } from "./GradeFotos";
import { MeusVouchers } from "./MeusVouchers";
import { useAuth } from "@/lib/auth";

import { agoraSP, type Acao, type AgendaPessoal } from "@/lib/pedidos-fotos";
import {
  chaveDia,
  dataCurta,
  dinheiro,
  hora,
  isoSaoPaulo,
  quando,
  sessaoAtiva,
  situacaoImovel,
  vouchersUsaveis,
} from "@/lib/vouchers-fotos";
import { intervaloFoto, cruza } from "@/lib/grade-fotos";

function SemImovel() {
  const [permitido, set] = useState(false);
  const { roles, platformContext } = useAuth();
  const pode =
    !!platformContext ||
    roles.some((r) => ["corretor", "gestor", "team_leader", "admin", "super_admin"].includes(r));
  useEffect(() => {
    let ativo = true;
    if (pode)
      void import("@/lib/exclusive-captures-guard")
        .then((m) => m.guardExclusiveRoute())
        .then(
          () => {
            if (ativo) set(true);
          },
          () => {
            if (ativo) set(false);
          },
        );
    return () => {
      ativo = false;
    };
  }, [pode]);
  return (
    <p>
      Para pedir uma sessão, você precisa de uma captação aprovada e ativa, sem sessão aberta.{" "}
      {permitido && (
        <Button asChild variant="outline" className="min-h-11">
          <Link to="/exclusividades">Captações</Link>
        </Button>
      )}
    </p>
  );
}
const controle =
  "block w-full min-w-0 min-h-11 scroll-my-24 rounded-md border bg-background p-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-primary";
const pago = "pago";
export type OpcoesPedido = {
  agenda: AgendaPessoal;
  captacao?: string;
  onDia: (dia: string) => void;
  onAcao: (a: Acao) => void;
  limpar: () => void;
  erro: string;
};
export function PedirFotos({ agenda, captacao, onDia, onAcao, limpar, erro }: OpcoesPedido) {
  const { grade, resumo, dia } = agenda;
  const atual = grade.dias.find((d) => d.data === dia)!;
  const elegiveis = resumo.imoveis.filter((i) => situacaoImovel(i).pode);
  const inicial =
    elegiveis.find((i) => i.id === captacao)?.id ??
    (!captacao && elegiveis.length === 1 ? elegiveis[0].id : "");
  const [imovelId, escolher] = useState(inicial);
  const imovel = elegiveis.find((i) => i.id === imovelId);
  const [selecao, abrir] = useState<{ dia: string; modo: "fixo" | "outro" } | null>(null);
  const modo = selecao && selecao.dia === dia ? selecao.modo : null;
  const [hm, iniciar] = useState("");
  const personalizado = modo === "outro";
  const inicio = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hm) ? isoSaoPaulo(dia, hm) : "";
  const fim = inicio ? new Date(Date.parse(inicio) + 7200000).toISOString() : "";
  const campo = useRef<HTMLInputElement>(null),
    titulo = useRef<HTMLHeadingElement>(null);
  const sit = situacaoImovel(imovel);
  const vouchers = sit.comVoucher ? vouchersUsaveis(resumo.vouchers, dia) : [];
  // Fixar a escolha, até quando era sugestão. Nunca cair no pagador particular
  // se o voucher desaparecer na releitura, na virada ou na troca de data.
  const [pagamento, pagar] = useState(vouchers[0]?.id ?? pago);
  const voucher = vouchers.find((v) => v.id === pagamento);
  const invalido = pagamento !== pago && !voucher;
  const impedimento = !grade.fotografo_valido
    ? "Fale com a administração para definir o fotógrafo."
    : !grade.aberta
      ? "A agenda está pausada. Fale com a administração."
      : resumo.bloqueado_ate
        ? `Você desmarcou 3 sessões em 30 dias. Novos pedidos estão bloqueados até ${quando(resumo.bloqueado_ate)}. Consulte Minha agenda.`
        : null;
  const pode = !impedimento && elegiveis.length > 0;
  const proprias = resumo.minhas_sessoes.filter(sessaoAtiva);
  const fora = proprias.filter(
    (s) =>
      (chaveDia(s.inicio) === dia &&
        !atual.blocos.some((b) => Date.parse(b.inicio) === Date.parse(s.inicio))) ||
      (chaveDia(s.inicio) < dia && Date.parse(s.fim) > Date.parse(isoSaoPaulo(dia, "00:00"))),
  );
  const ocupado =
    inicio &&
    (proprias.some((s) => cruza(s, { inicio, fim })) ||
      atual.blocos.some(
        (b) => b.estado !== "livre" && Date.parse(b.inicio) === Date.parse(inicio),
      ));
  const problema = !inicio
    ? "Informe a hora de início."
    : Date.parse(inicio) <= agoraSP(agenda)
      ? "Escolha um horário futuro."
      : ocupado || !atual.personalizado
        ? "Não há duas horas livres a partir desse horário. Tente outro início ou escolha outra data."
        : null;
  function selecionar(tipo: typeof modo, h = "") {
    limpar();
    abrir(tipo ? { dia, modo: tipo } : null);
    iniciar(h);
    requestAnimationFrame(() => {
      (tipo === "outro" ? campo : titulo).current?.focus();
    });
  }
  function trocar(id: string) {
    escolher(id);
    limpar();
    const proximo = elegiveis.find((i) => i.id === id);
    if (!imovel && situacaoImovel(proximo).comVoucher)
      pagar(vouchersUsaveis(resumo.vouchers, dia)[0]?.id ?? pago);
  }
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      {impedimento ? (
        <p role="alert">{impedimento}</p>
      ) : (
        <p data-testid="bloco-fotografo">
          Fotógrafo: {resumo.fotografo_nome ?? "da imobiliária"}. Só o fotógrafo confirma a reserva.
        </p>
      )}
      {!elegiveis.length && !impedimento && <SemImovel />}
      <GradeFotos
        grade={grade}
        dia={dia}
        aPartirDe={grade.hoje}
        onDia={(d) => {
          if (d !== dia) {
            selecionar(null);
            onDia(d < grade.hoje ? grade.hoje : d);
          }
        }}
        onLivre={pode ? (b) => selecionar("fixo", hora(b.inicio)) : undefined}
      >
        {fora.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-semibold">Fora da grade</h3>
            {fora.map((s) => (
              <p key={s.id}>
                {chaveDia(s.inicio) < dia ? "Continuação · " : ""}
                {intervaloFoto(s)}{" "}
                <EstadoFoto estado={s.status === "aguardando" ? "pendente" : "reservado"} />
              </p>
            ))}
          </div>
        )}
        {pode && (
          <>
            {atual.personalizado ? (
              <Button
                variant="outline"
                className="h-auto min-h-11 w-full whitespace-normal"
                onClick={() => selecionar("outro")}
              >
                Solicitar horário personalizado
              </Button>
            ) : (
              <p>Não há duas horas livres para começar neste dia. Escolha outra data.</p>
            )}
            {modo && (
              <div className="space-y-3 rounded-xl border border-primary/40 p-3">
                <h3 ref={titulo} tabIndex={-1} className="font-semibold">
                  {personalizado ? "Horário personalizado" : "Confira seu pedido"}
                </h3>
                {personalizado && (
                  <>
                    <p className="text-sm">
                      Escolha qualquer início futuro, inclusive à noite. Vamos conferir as duas
                      horas ao enviar.
                    </p>
                    <label className="block">
                      Início
                      <input
                        className={controle}
                        ref={campo}
                        type="time"
                        name="inicio"
                        autoComplete="off"
                        step="60"
                        value={hm}
                        onChange={(e) => {
                          limpar();
                          iniciar(e.target.value);
                        }}
                      />
                    </label>
                  </>
                )}
                <div aria-live="polite" className="tabular-nums">
                  {inicio && <p className="font-semibold">{intervaloFoto({ inicio, fim })}</p>}
                  <p>Duração: 2 horas{fim && ` · Término: ${hora(fim)}`}</p>
                  {problema && <p>{problema}</p>}
                </div>
                {((!imovel && imovelId) || (captacao && !inicial && !imovel)) && (
                  <p>O imóvel do pedido não está disponível. Escolha outro.</p>
                )}
                <label className="block">
                  Imóvel
                  <select
                    aria-label="Imóvel"
                    name="imovel"
                    autoComplete="off"
                    className={controle}
                    value={imovel?.id ?? ""}
                    onChange={(e) => trocar(e.target.value)}
                  >
                    <option value="" disabled>
                      Escolha o imóvel
                    </option>
                    {elegiveis.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.imovel}
                      </option>
                    ))}
                  </select>
                </label>
                {sit.motivo && <p>{sit.motivo}</p>}
                {imovel && (
                  <>
                    <label className="block">
                      Pagamento
                      <select
                        aria-label="Pagamento"
                        name="pagamento"
                        autoComplete="off"
                        className={controle}
                        value={invalido ? "" : pagamento}
                        onChange={(e) => {
                          limpar();
                          pagar(e.target.value);
                        }}
                      >
                        {invalido && (
                          <option value="" disabled>
                            Escolha o pagamento
                          </option>
                        )}
                        {vouchers.map((v) => (
                          <option key={v.id} value={v.id}>
                            Voucher {v.seq} · até {dataCurta(v.vence_em)}
                          </option>
                        ))}
                        <option value={pago}>Sem voucher · eu pago</option>
                      </select>
                    </label>
                    <p>
                      {imovel.imovel} ·{" "}
                      {invalido
                        ? "Voucher indisponível. Escolha o pagamento."
                        : voucher
                          ? "A imobiliária paga. Se o fotógrafo recusar, o voucher volta para você."
                          : `Você paga após a sessão. Valor atual: ${dinheiro(resumo.valor_sessao)}.`}
                    </p>
                  </>
                )}
                {erro && <p role="alert">{erro}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" className="min-h-11" onClick={() => selecionar(null)}>
                    Voltar
                  </Button>
                  <Button
                    className="min-h-11"
                    disabled={!!problema || !imovel || invalido}
                    onClick={() => {
                      if (imovel && !problema && !invalido)
                        onAcao({
                          personalizado,
                          pedido: {
                            _capture: imovel.id,
                            _inicio: inicio,
                            _voucher: voucher?.id ?? null,
                          },
                        });
                    }}
                  >
                    Pedir sessão
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </GradeFotos>
      <MeusVouchers resumo={resumo} comBotao={false} />
    </div>
  );
}
