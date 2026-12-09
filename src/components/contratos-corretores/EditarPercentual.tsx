/**
 * Contrato do corretor v2 — F2 (cartão t_070d6985; SPEC t_3fcef02a §5/§9): completar o contrato de uma pessoa —
 * data de início, percentual (40/45/60/70) e prazo final (só 60/70).
 * Grava pelas funções publicadas, sem ampliar poderes:
 *   - início: `contrato_corretor_salvar(_user, _data, null)` — só a data; o prazo em meses NUNCA é pedido nem
 *     inventado (migration 20270415120000: meses não informados = mantém os que já existiam);
 *   - percentual/prazo final: `contrato_corretor_percentual_salvar(_user, _percentual, _prazo_final)`.
 * "Salvar de novo" compara com o que JÁ ESTÁ GRAVADO (atualizado a cada etapa que deu certo), não com a foto da
 * abertura: devolver um campo ao valor antigo depois de uma gravação parcial também é gravado.
 * O banco confere o papel (admin/super_admin da imobiliária da sessão), o alvo e as regras; aqui a tela só evita
 * pedidos que o banco recusaria e explica o que falta em português simples.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { editarData } from "@/lib/data-mascara";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { dataContratoIso, dataContratoPt, hojeContratoSP } from "@/components/ContratoUsuarioCampos";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { PERCENTUAIS, temPrazoFinal, type Percentual } from "@/lib/contrato-percentual";

/** O que o diálogo precisa da pessoa (cópia fixada ao abrir: a lista pode ser relida por trás). */
export type AlvoPercentual = {
  user_id: string;
  nome: string;
  data_contrato: string | null;
  prazo_meses: number | null;
  percentual: Percentual | null;
  prazo_final: string | null;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pt = (iso: string | null) => (iso && ISO.test(iso) ? dataContratoPt(iso) : "");

type Falha = { texto: string; bloqueia: boolean };
/** Texto fixo por tipo de recusa; nunca repete a mensagem do servidor. Sempre diz a saída que funciona. */
function falhaDe(code: string | undefined): Falha {
  if (code === "42501")
    return {
      texto:
        "Você não tem permissão para editar este contrato. Toque em Fechar e peça a um administrador da imobiliária.",
      bloqueia: true,
    };
  if (code === "22023")
    return {
      texto:
        "O banco não aceitou estes dados. Confira o início, o percentual e o prazo final e toque em Salvar de novo.",
      bloqueia: false,
    };
  return {
    texto: "Não consegui salvar. Confira a internet e toque em Salvar de novo.",
    bloqueia: false,
  };
}

function CampoData({
  id,
  rotulo,
  nomeDia,
  valor,
  aoMudar,
  minimo,
}: {
  id: string;
  rotulo: string;
  /** Prefixo do nome de cada dia no calendário (ex.: "Prazo" → "Prazo 31/12/2027"). */
  nomeDia: string;
  valor: string;
  aoMudar: (v: string) => void;
  /** Dias antes deste (ISO) ficam desligados no calendário. */
  minimo: string | null;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  const [calendario, setCalendario] = useState(false);
  const selecionada = dataContratoIso(valor);
  const [mesVisivel, setMesVisivel] = useState(
    () => selecionada?.slice(0, 7) ?? hojeContratoSP().slice(0, 7),
  );
  const [ano, mes] = mesVisivel.split("-").map(Number);
  const inicioSemana = new Date(Date.UTC(ano, mes - 1, 1)).getUTCDay();
  const dias = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const mudarMes = (passos: number) => {
    const d = new Date(Date.UTC(ano, mes - 1 + passos, 1));
    setMesVisivel(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  };
  useLayoutEffect(() => {
    if (cursor.current !== null && ref.current && document.activeElement === ref.current) {
      ref.current.setSelectionRange(cursor.current, cursor.current);
    }
    cursor.current = null;
  });
  return (
    <div>
      <label htmlFor={`campo-${id}`} className="block text-sm font-medium">
        {rotulo}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={`campo-${id}`}
          ref={ref}
          aria-label={rotulo}
          data-testid={`campo-${id}`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={10}
          placeholder="dd/mm/aaaa"
          className="block min-h-12 min-w-0 flex-1 rounded-lg border px-3 text-base"
          value={valor}
          onChange={(e) => {
            const r = editarData(valor, e.target.value, e.target.selectionStart);
            cursor.current = r.cursor;
            if (r.valor === valor) {
              e.target.value = valor;
              e.target.setSelectionRange(r.cursor, r.cursor);
            }
            aoMudar(r.valor);
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="h-12 min-w-12"
          aria-label={`Abrir calendário: ${rotulo.toLowerCase()}`}
          aria-expanded={calendario}
          data-testid={`abrir-calendario-${id}`}
          onClick={() => setCalendario((v) => !v)}
        >
          <CalendarDays className="h-5 w-5" />
        </Button>
      </div>
      {calendario && (
        <div
          className="mt-2 rounded-lg border p-0 sm:p-2"
          role="group"
          aria-label={`Calendário: ${rotulo.toLowerCase()}`}
          data-testid={`calendario-${id}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2 p-1 sm:p-0">
            <Button
              type="button"
              variant="outline"
              className="h-11 min-w-11"
              aria-label="Mês anterior"
              onClick={() => mudarMes(-1)}
            >
              ‹
            </Button>
            <span className="text-sm font-semibold capitalize">
              {new Intl.DateTimeFormat("pt-BR", {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              }).format(new Date(Date.UTC(ano, mes - 1, 1)))}
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-11 min-w-11"
              aria-label="Próximo mês"
              onClick={() => mudarMes(1)}
            >
              ›
            </Button>
          </div>
          <div className="grid grid-cols-[repeat(7,minmax(2.75rem,1fr))]">
            {Array.from({ length: inicioSemana }, (_, i) => (
              <span key={`v${i}`} />
            ))}
            {Array.from({ length: dias }, (_, i) => {
              const iso = `${mesVisivel}-${String(i + 1).padStart(2, "0")}`;
              const antes = !!minimo && iso < minimo;
              return (
                <button
                  key={iso}
                  type="button"
                  aria-label={`${nomeDia} ${dataContratoPt(iso)}`}
                  aria-pressed={selecionada === iso}
                  disabled={antes}
                  className="h-11 min-h-11 w-full min-w-11 rounded-md text-sm hover:bg-muted disabled:opacity-40 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  onClick={() => {
                    aoMudar(dataContratoPt(iso));
                    setCalendario(false);
                  }}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function EditarPercentual({
  alvo,
  db,
  aoFechar,
  aoSalvar,
}: {
  alvo: AlvoPercentual;
  db: SupabaseClient;
  /** `gravou` = alguma parte já foi gravada (ex.: o início sim, o percentual não): a lista precisa ser relida. */
  aoFechar: (gravou: boolean) => void;
  aoSalvar: (nome: string) => void;
}) {
  const [percentual, setPercentual] = useState<Percentual | null>(alvo.percentual);
  const [prazo, setPrazo] = useState(pt(alvo.prazo_final));
  const [inicioAberto, setInicioAberto] = useState(!alvo.data_contrato);
  const [inicioData, setInicioData] = useState(pt(alvo.data_contrato));
  const [salvando, setSalvando] = useState(false);
  const [falha, setFalha] = useState<Falha | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  // O que está GRAVADO no banco: começa com a leitura da lista e muda a cada etapa que o banco aceitou.
  // "Salvar de novo" compara com isto (não com a abertura): só vai o que ainda difere do gravado.
  const [base, setBase] = useState({
    inicio: alvo.data_contrato,
    percentual: alvo.percentual,
    prazo: alvo.prazo_final,
  });
  const gravou = useRef(false);

  const comPrazo = temPrazoFinal(percentual);
  const prazoIso = comPrazo && prazo ? dataContratoIso(prazo) : null;
  const prazoInvalido = comPrazo && !!prazo && !prazoIso;

  // Início: só a data (sem prazo em meses). Vazio com início gravado = não dá para apagar aqui.
  const inicioTexto = inicioData.trim();
  const inicioDigitado = inicioTexto ? dataContratoIso(inicioTexto) : null;
  const inicioErro = inicioTexto
    ? inicioDigitado
      ? null
      : "Confira a data de início: use dd/mm/aaaa com uma data que existe."
    : base.inicio
      ? "Falta a data de início."
      : null;
  const inicioIso = !inicioErro && inicioDigitado !== base.inicio ? inicioDigitado : null;
  const inicioMudou = inicioIso !== null;
  const inicioEfetivo = inicioIso ?? base.inicio;
  const prazoAntesDoInicio =
    !!prazoIso && !!inicioEfetivo && ISO.test(inicioEfetivo) && prazoIso < inicioEfetivo;
  const prazoGravar = comPrazo ? prazoIso : null;
  const pctMudou =
    percentual !== null && (percentual !== base.percentual || prazoGravar !== base.prazo);

  const podeSalvar =
    !salvando &&
    !falha?.bloqueia &&
    !prazoInvalido &&
    !prazoAntesDoInicio &&
    !inicioErro &&
    (pctMudou || inicioMudou);
  // R6: tinha prazo final (60/70) e vai para 40/45 → o prazo será apagado; pede confirmação antes.
  const apagaPrazo = !!base.prazo && percentual !== null && !comPrazo;
  const limparFalha = () => {
    if (!falha?.bloqueia) setFalha(null);
  };

  const gravar = async () => {
    setSalvando(true);
    setFalha(null);
    // Valores desta tentativa (fixados no toque): a etapa compara com a base viva, não com a abertura.
    const novoInicio = inicioIso;
    const novoPct = pctMudou ? { percentual: percentual!, prazo: prazoGravar } : null;
    const feitas: string[] = [];
    let atual = { ...base };
    const fazerInicio = async () => {
      if (!novoInicio || novoInicio === atual.inicio) return null;
      const { error } = await db.rpc("contrato_corretor_salvar", {
        _user: alvo.user_id,
        _data: novoInicio,
        _prazo: null, // nunca inventa meses: o banco mantém os que já existiam
      });
      if (error) return (error as { code?: string }).code ?? "rede";
      atual = { ...atual, inicio: novoInicio };
      return null;
    };
    const fazerPct = async () => {
      if (
        !novoPct ||
        (novoPct.percentual === atual.percentual && novoPct.prazo === atual.prazo)
      )
        return null;
      if (!PERCENTUAIS.includes(novoPct.percentual)) return "22023";
      const { error } = await db.rpc("contrato_corretor_percentual_salvar", {
        _user: alvo.user_id,
        _percentual: novoPct.percentual,
        _prazo_final: novoPct.prazo,
      });
      if (error) return (error as { code?: string }).code ?? "rede";
      atual = { ...atual, percentual: novoPct.percentual, prazo: novoPct.prazo };
      return null;
    };
    // Ordem que o banco sempre aceita (prazo final ≥ início nas duas funções): se o novo início passa do
    // prazo final GRAVADO, grava antes o percentual/prazo novo; senão o início primeiro.
    const pctPrimeiro = !!novoInicio && !!atual.prazo && novoInicio > atual.prazo;
    const etapas = pctPrimeiro
      ? ([
          ["percentual", fazerPct],
          ["início", fazerInicio],
        ] as const)
      : ([
          ["início", fazerInicio],
          ["percentual", fazerPct],
        ] as const);
    const fixar = () => {
      if (feitas.length) gravou.current = true;
      setBase(atual);
    };
    try {
      for (const [nome, etapa] of etapas) {
        const antes = atual;
        const code = await etapa();
        if (atual !== antes) feitas.push(nome);
        if (code) {
          fixar();
          const f = falhaDe(code === "rede" ? undefined : code);
          const outra = nome === "início" ? "percentual" : "início";
          const parcial = feitas.includes(outra) ? `O ${outra} foi salvo, mas o ${nome} não. ` : "";
          setFalha({ texto: parcial + f.texto, bloqueia: f.bloqueia });
          setSalvando(false);
          return;
        }
      }
      fixar();
      setSalvando(false);
      aoSalvar(alvo.nome);
    } catch {
      fixar();
      setFalha(falhaDe(undefined));
      setSalvando(false);
    }
  };
  const tocarSalvar = () => {
    if (!podeSalvar) return;
    if (apagaPrazo && pctMudou) setConfirmar(true);
    else void gravar();
  };
  const fechar = () => aoFechar(gravou.current);

  return (
    <>
      <Dialog
        open
        onOpenChange={(aberto) => {
          if (!aberto && !salvando) fechar();
        }}
      >
        <DialogContent
          data-testid="editar-percentual"
          className="max-h-[92dvh] overflow-y-auto max-md:w-[calc(100%-1.5rem)]"
        >
          <DialogHeader>
            <DialogTitle>{alvo.nome}</DialogTitle>
            <DialogDescription>
              {base.inicio ? `Início: ${pt(base.inicio)}` : "Sem data de início"}
            </DialogDescription>
          </DialogHeader>
          {inicioAberto ? (
            <div
              onChangeCapture={limparFalha}
              onClickCapture={limparFalha}
              data-testid="bloco-inicio"
            >
              <CampoData
                id="data-inicio"
                rotulo="Data de início"
                nomeDia="Início"
                valor={inicioData}
                aoMudar={setInicioData}
                minimo={null}
              />
              {!base.inicio && !inicioTexto && (
                <p className="mt-1 text-sm text-amber-800" data-testid="falta-inicio">
                  Falta a data de início. Pode salvar o percentual agora e completar depois.
                </p>
              )}
              {inicioErro && (
                <p role="alert" className="mt-1 text-sm text-red-700">
                  {inicioErro}
                </p>
              )}
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="min-h-12 w-full"
              data-testid="mudar-inicio"
              onClick={() => setInicioAberto(true)}
            >
              Mudar início
            </Button>
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Percentual</legend>
            <div className="grid grid-cols-4 gap-2">
              {PERCENTUAIS.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={percentual === p}
                  data-testid={`pct-${p}`}
                  onClick={() => {
                    setPercentual(p);
                    limparFalha();
                  }}
                  className={`min-h-12 rounded-lg border text-base font-semibold ${percentual === p ? "border-blue-700 bg-blue-700 text-white" : "bg-white"}`}
                >
                  {p}%
                </button>
              ))}
            </div>
          </fieldset>
          {percentual === null && (
            <p className="text-sm text-red-700" data-testid="falta-percentual">
              Falta escolher o percentual.
            </p>
          )}
          {percentual !== null && !comPrazo && (
            <p className="text-sm text-slate-600" data-testid="sem-prazo-final">
              {percentual}%: contrato sem prazo final.
            </p>
          )}
          {comPrazo && (
            <div className="space-y-1">
              <CampoData
                id="prazo-final"
                rotulo="Prazo final"
                nomeDia="Prazo"
                valor={prazo}
                aoMudar={(v) => {
                  setPrazo(v);
                  limparFalha();
                }}
                minimo={inicioEfetivo}
              />
              <p className="text-xs text-slate-600">
                Toque no calendário ou digite só os números, ex.: 31122027.
              </p>
              {!prazo && (
                <p className="text-sm text-amber-800" data-testid="falta-prazo">
                  Falta o prazo final ({percentual}%). Pode salvar agora e completar depois.
                </p>
              )}
              {prazoInvalido && (
                <p role="alert" className="text-sm text-red-700">
                  Confira o prazo final: use dd/mm/aaaa com uma data que existe.
                </p>
              )}
              {prazoAntesDoInicio && (
                <p role="alert" className="text-sm text-red-700">
                  O prazo final precisa ser no dia do início ou depois ({pt(inicioEfetivo)}).
                </p>
              )}
            </div>
          )}
          {falha && (
            <p
              role="alert"
              data-testid="erro-salvar"
              className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm"
            >
              {falha.texto}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-12"
              disabled={salvando}
              onClick={fechar}
            >
              {falha?.bloqueia ? "Fechar" : "Cancelar"}
            </Button>
            <Button
              type="button"
              className="min-h-12"
              data-testid="salvar-percentual"
              disabled={!podeSalvar}
              onClick={tocarSalvar}
            >
              {salvando ? "Salvando…" : falha && !falha.bloqueia ? "Salvar de novo" : "Salvar"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* Confirmação própria (não o ConfirmDialog compartilhado): botões de 48 px para o celular. */}
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent
          data-testid="confirmar-apagar-prazo"
          className="max-md:w-[calc(100%-1.5rem)]"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar o prazo final?</AlertDialogTitle>
            <AlertDialogDescription>
              O prazo final será apagado. Com {percentual ?? ""}% o contrato não tem prazo final.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="mt-0 min-h-12">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={cn(buttonVariants({ variant: "destructive" }), "min-h-12")}
              onClick={() => void gravar()}
            >
              Apagar e salvar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
