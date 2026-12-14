import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { dataLocal } from "./conferencia-anuncio";
import {
  codigoValido,
  codeKey,
  mostraAvisoLigacaoAutomatica,
  type ListingContext,
} from "@/lib/feedback-captacao";
import {
  listingAutoDesfazer,
  listingDecide,
  listingLink,
  listingUnlink,
} from "@/lib/feedback-captacao-db";
import { SugestoesSite } from "./SugestoesSite";
import {
  ComparacaoAnuncio,
  Coleta,
  Metricas,
  type Consulta,
  type Escolha,
} from "./ComparacaoAnuncio";
import {
  codigoManual,
  conferir,
  conflito,
  contexto,
  falha,
  sugestoes,
  vigente,
  mesmaCaptacao,
  type Identidade,
} from "./conferencia-anuncio";

type Site = Awaited<ReturnType<typeof sugestoes>>;
type Resultado = {
  status: "ativo" | "aguardando_gestor" | "encerrado" | "recusado";
  codigo: string;
  id?: string;
};
const mudou = "A ligação mudou. Confira o estado atual e, se precisar, procure o gestor.";
const incerto = "Não foi possível confirmar o resultado. Atualize a ligação.";
const gravado = "Alteração registrada. Atualize a ligação para ver o resultado.";
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function mensagem(e: unknown) {
  return e instanceof Error && e.message === conflito ? conflito : falha;
}
function reconciliar(ctx: ListingContext, r: Resultado) {
  const l = vigente(ctx);
  if (r.status === "encerrado" || r.status === "recusado")
    return l ? mudou : r.status === "recusado" ? "Pedido recusado." : "Ligação desfeita.";
  if (
    !l ||
    l.status !== r.status ||
    codeKey(l.listing_code) !== codeKey(r.codigo) ||
    (r.id && r.id !== l.id)
  )
    return mudou;
  return l.status === "ativo" ? "Anúncio ligado à captação." : "Enviado para o gestor confirmar.";
}

// Uma instância por versão salva. O detalhe também separa as sessões e desmonta ao recarregar.
export function AnuncioPortais(props: Identidade) {
  return <Bloco key={JSON.stringify(props)} {...props} />;
}
function Bloco(props: Identidade) {
  const { captureId: id, imovel, arquivada } = props;
  const [ctx, setCtx] = useState<ListingContext>();
  const [site, setSite] = useState<Site | null>();
  const [aviso, setAviso] = useState("");
  const [retry, setRetry] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [raw, setRaw] = useState("");
  const [outro, setOutro] = useState(false);
  const [escolha, setEscolha] = useState<Escolha>();
  const [consulta, setConsulta] = useState<Consulta>();
  const [erro, setErro] = useState("");
  const geracao = useRef(0),
    tentativa = useRef(0),
    busca = useRef(0);
  const trava = useRef(false);
  const retorno = useRef<HTMLDivElement>(null);
  const foco = useRef<{ origem: Escolha["origem"]; indice: number } | null>(null),
    aberto = useRef(false);
  const resultado = useRef<Resultado | null>(null);
  const entrada = useRef<ListingContext | undefined>(undefined);
  const buscarSite = useCallback(
    async (prefix: string) => {
      const n = ++busca.current;
      setSite(undefined);
      try {
        const s = await sugestoes(id, prefix);
        if (n === busca.current) setSite(s);
      } catch {
        if (n === busca.current) setSite(null);
      }
    },
    [id],
  );
  const carregar = useCallback(async () => {
    const n = ++geracao.current;
    busca.current++;
    tentativa.current++;
    setCtx(undefined);
    setSite(undefined);
    setRetry(false);
    setEscolha(undefined);
    setConsulta(undefined);
    setErro("");
    try {
      const c = await contexto(id);
      if (n !== geracao.current) return;
      if (!igual(entrada.current, c)) {
        setRaw("");
        setOutro(false);
        aberto.current = false;
      }
      entrada.current = c;
      setCtx(c);
      if (resultado.current) {
        setAviso(reconciliar(c, resultado.current));
        resultado.current = null;
      } else setAviso((a) => (a === incerto ? mudou : a === falha ? "" : a));
      const l = vigente(c);
      if (
        c.prefix &&
        (l ? l.status === "aguardando_gestor" && c.is_manager : c.can_link && !arquivada)
      )
        void buscarSite(c.prefix);
    } catch {
      if (n === geracao.current) {
        setAviso((a) => a || falha);
        setRetry(true);
      }
    } finally {
      if (n === geracao.current) {
        trava.current = false;
        setOcupado(false);
      }
    }
  }, [id, arquivada, buscarSite]);
  useLayoutEffect(
    () => () => {
      geracao.current++;
      tentativa.current++;
      busca.current++;
      trava.current = true;
    },
    [],
  );
  useEffect(() => {
    void carregar();
  }, [carregar]);
  useLayoutEffect(() => {
    if (!escolha && ctx && foco.current) {
      const { origem, indice } = foco.current;
      const buttons = retorno.current?.querySelectorAll<HTMLButtonElement>(
        origem === "site" ? "article button" : origem === "livre" ? "details button" : "button",
      );
      buttons?.[origem === "manual" ? buttons.length - 1 : indice]?.focus();
      foco.current = null;
    }
  }, [escolha, ctx]);
  const link = ctx && vigente(ctx);
  const inteiro = outro || !ctx?.prefix;
  const manual = codigoManual(raw, ctx?.prefix ?? null, inteiro);
  async function verificar(selecao: Escolha) {
    if (!ctx || trava.current) return;
    const n = ++tentativa.current;
    setEscolha(selecao);
    setConsulta(undefined);
    setErro("");
    setAviso("");
    try {
      const r = await conferir(id, selecao.code, ctx.prefix);
      if (n === tentativa.current) setConsulta(r);
    } catch (e) {
      if (n === tentativa.current) setErro(mensagem(e));
    }
  }
  function escolher(code: string, el: HTMLButtonElement, origem: Escolha["origem"] = "site") {
    if (!ctx || trava.current || !codigoValido(code)) return;
    const botoes = retorno.current!.querySelectorAll(
      origem === "site" ? "article button" : origem === "livre" ? "details button" : "button",
    );
    foco.current = { origem, indice: Array.from(botoes).indexOf(el) };
    aberto.current = !!retorno.current?.querySelector("details")?.open;
    const exatos = site?.items.filter((s) => s.code === code);
    void verificar({
      code,
      origem,
      item: exatos?.length === 1 ? exatos[0] : undefined,
      coleta: site?.coleta ?? null,
    });
  }
  function cancelar() {
    tentativa.current++;
    setEscolha(undefined);
    setConsulta(undefined);
    setErro("");
  }
  async function executar(
    acao: "confirmar" | "recusar" | "desligar" | "desfazer",
    motivo?: string,
  ) {
    if (!ctx || trava.current) return;
    const positivo = acao === "confirmar";
    if (positivo && (!escolha || !consulta || erro)) return;
    if (!positivo && !link) return;
    trava.current = true;
    setOcupado(true);
    setAviso("");
    foco.current = null;
    const n = ++geracao.current;
    busca.current++;
    tentativa.current++;
    let enviou = false;
    try {
      // Não há CAS na RPC: ainda existe uma janela entre esta leitura e a gravação em outra aba.
      // Sem evidência do site a via manual continua independente (com ateste).
      const reverSite = positivo && escolha?.item && ctx.prefix;
      const [atual, par, mesma, siteAtual] = await Promise.all([
        contexto(id),
        positivo ? conferir(id, escolha!.code, ctx.prefix) : null,
        mesmaCaptacao(props),
        reverSite ? sugestoes(id, reverSite) : null,
      ]);
      if (n !== geracao.current) return;
      if (!mesma) {
        setAviso("A captação mudou. Atualize a página e confira o imóvel novamente.");
        setCtx(undefined);
        return;
      }
      if (
        !igual(ctx, atual) ||
        (positivo && !igual(consulta, par)) ||
        (siteAtual && !igual(siteAtual, site))
      ) {
        setAviso(mudou);
        await carregar();
        return;
      }
      const codigo = link?.listing_code ?? escolha!.code;
      enviou = true;
      if (!link) {
        const status = await listingLink(id, codigo);
        if (n !== geracao.current) return;
        if (status !== "ativo" && status !== "aguardando_gestor") throw Error(incerto);
        resultado.current = { status, codigo };
      } else {
        if (acao === "desfazer") await listingAutoDesfazer(id);
        else if (acao === "desligar") await listingUnlink(id, motivo!);
        else await listingDecide(link.id, positivo, motivo);
        if (n !== geracao.current) return;
        resultado.current = {
          status: positivo ? "ativo" : acao === "recusar" ? "recusado" : "encerrado",
          codigo,
          id: link.id,
        };
      }
      entrada.current = undefined;
      setAviso(gravado);
      await carregar();
    } catch (e) {
      if (n !== geracao.current) return;
      setAviso(enviou ? incerto : mensagem(e));
      setCtx(undefined);
      setRetry(true);
    } finally {
      if (n === geracao.current) {
        cancelar();
        setOcupado(false);
        trava.current = false;
      }
    }
  }
  function pedirMotivo(acao: "recusar" | "desligar") {
    const motivo = window
      .prompt(
        acao === "recusar" ? "Motivo da recusa:" : "Informe o motivo para desligar o anúncio:",
      )
      ?.trim();
    if (motivo) void executar(acao, motivo);
    else if (motivo === "") setAviso("Informe o motivo para continuar.");
  }
  return (
    <Card data-testid="anuncio-portais" className="min-w-0 [overflow-wrap:anywhere]">
      <CardHeader className="px-4 pb-2">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Megaphone size={18} />
          Anúncio nos portais
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-4 text-base [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:py-2 [&_button]:text-base [&_button]:whitespace-normal">
        {aviso && (
          <p
            role="alert"
            className={
              retry || aviso === mudou ? "rounded-lg bg-red-50 p-3 text-red-950" : "font-medium"
            }
          >
            {aviso}
          </p>
        )}
        {retry ? (
          <Button type="button" onClick={() => void carregar()}>
            {resultado.current || aviso === incerto ? "Atualizar ligação" : "Tentar de novo"}
          </Button>
        ) : ocupado ? (
          <p role="status">Conferindo e atualizando a ligação…</p>
        ) : !ctx ? (
          aviso.startsWith("A captação mudou") ? null : (
            <p role="status">Verificando a ligação…</p>
          )
        ) : escolha ? (
          <ComparacaoAnuncio
            escolha={escolha}
            imovel={imovel}
            consulta={consulta}
            erro={erro}
            gestor={ctx.is_manager}
            cancelar={cancelar}
            repetir={() => void verificar(escolha)}
            confirmar={() => void executar("confirmar")}
          />
        ) : (
          <div ref={retorno} className="space-y-4">
            {link ? (
              <>
                {mostraAvisoLigacaoAutomatica(link) && (
                  <div
                    data-testid="aviso-ligacao-automatica"
                    className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950"
                  >
                    <p>Ligamos sua captação ao anúncio {link.listing_code} — não é este?</p>
                    <Button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Desfazer a ligação com o anúncio ${link.listing_code}? Ele não será ligado de novo automaticamente a esta captação.`,
                          )
                        )
                          void executar("desfazer");
                      }}
                    >
                      Desfazer
                    </Button>
                  </div>
                )}
                <div className="space-y-2 rounded-lg bg-muted p-3">
                  <strong className="font-mono">{link.listing_code}</strong>
                  <p>
                    {link.status === "ativo" ? "Ativo" : "Aguardando confirmação do gestor"} ·{" "}
                    {link.origem === "automatica" ? "Automática" : "Manual"} em{" "}
                    {dataLocal(link.linked_at)}
                  </p>
                  {link.decided_at && <p>Decisão em {dataLocal(link.decided_at)}</p>}
                  <Coleta seen={link.seen} code={link.listing_code} segunda={ctx.next_monday} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {link.status === "ativo" ? (
                    <Link
                      className="inline-flex min-h-11 items-center underline"
                      to="/feedback"
                      search={{ codigo: link.listing_code }}
                    >
                      Abrir Feedback ao proprietário
                    </Link>
                  ) : (
                    ctx.is_manager && (
                      <>
                        <Button
                          type="button"
                          onClick={(e) => escolher(link.listing_code, e.currentTarget, "pedido")}
                        >
                          Conferir este anúncio
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => pedirMotivo("recusar")}
                        >
                          Recusar
                        </Button>
                      </>
                    )
                  )}
                  {ctx.can_link &&
                    (!link.outro_id || link.status !== "ativo" || ctx.is_manager) && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => pedirMotivo("desligar")}
                      >
                        Desligar / trocar
                      </Button>
                    )}
                </div>
              </>
            ) : !ctx.can_link || arquivada ? (
              <p>Para ligar um anúncio, a captação precisa estar aprovada e não arquivada.</p>
            ) : (
              <>
                <p>Confira o endereço e o número antes de ligar.</p>
                {ctx.prefix &&
                  (site === undefined ? (
                    <p role="status">Buscando sugestões da RE/MAX…</p>
                  ) : site === null ? (
                    <div>
                      <p role="alert">
                        Sugestões da RE/MAX indisponíveis. Você pode digitar o código.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void buscarSite(ctx.prefix!)}
                      >
                        Tentar de novo
                      </Button>
                    </div>
                  ) : (
                    <SugestoesSite {...site} onEscolher={escolher} />
                  ))}
                <details
                  className="rounded-lg border p-3"
                  open={aberto.current}
                  onToggle={(e) => {
                    aberto.current = e.currentTarget.open;
                  }}
                >
                  <summary className="min-h-11 cursor-pointer py-2 font-semibold">
                    Não encontrou? Ver outros anúncios
                  </summary>
                  <h3 className="font-semibold">Seus anúncios ainda sem captação</h3>
                  <p>
                    {ctx.latest_collection
                      ? `Última coleta: ${dataLocal(ctx.latest_collection)}`
                      : "Ainda sem coleta."}
                  </p>
                  {ctx.suggestions.length ? (
                    ctx.suggestions.slice(0, 8).map((s, i) => (
                      <div key={i} className="space-y-2 border-t py-3">
                        <strong className="font-mono">{s.code}</strong>
                        <Metricas dados={s} />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={(e) => escolher(s.code, e.currentTarget, "livre")}
                        >
                          Conferir este anúncio
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p>Nenhum anúncio livre. Digite o código abaixo.</p>
                  )}
                </details>
                {ctx.prefix ? (
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={outro}
                      onChange={(e) => {
                        setOutro(e.target.checked);
                        setRaw("");
                      }}
                    />
                    O anúncio está no ID de outro corretor
                  </label>
                ) : (
                  <p>Sem ID RE/MAX. Preencha em Meu perfil ou digite o código completo.</p>
                )}
                <div className="space-y-2">
                  <label className="block min-h-11 font-semibold" htmlFor="codigo-anuncio">
                    {inteiro ? (
                      "Código completo do anúncio"
                    ) : (
                      <>
                        Número final do anúncio · ID RE/MAX{" "}
                        <span className="font-mono">{ctx.prefix}</span>
                      </>
                    )}
                  </label>
                  <Input
                    id="codigo-anuncio"
                    aria-describedby="formato-anuncio"
                    autoComplete="off"
                    className="h-11 font-mono text-base"
                    value={raw}
                    onChange={(e) => setRaw(e.target.value)}
                    inputMode={inteiro ? "text" : "numeric"}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                  />
                  <p id="formato-anuncio">
                    {inteiro
                      ? "9 dígitos do ID, hífen, X ou XX e 1 a 6 dígitos."
                      : "Digite 1 a 6 dígitos ou cole o código completo do seu ID."}
                  </p>
                  {raw && !manual && (
                    <p role="alert" className="bg-red-50 p-2 text-red-950">
                      {!inteiro && codigoValido(raw)
                        ? "Use a opção de outro ID."
                        : "Confira o formato do código."}
                    </p>
                  )}
                  {manual && <p className="font-mono">{manual}</p>}
                  <Button
                    type="button"
                    disabled={!manual}
                    onClick={(e) => escolher(manual, e.currentTarget, "manual")}
                  >
                    Conferir este anúncio
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
