import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Pill } from "@/components/visual/base";
import { ArquivarVendaDialog } from "./ArquivarVendaDialog";
import { LeadConversaIa } from "@/components/leads/LeadConversaIa";
import { LeadTarefas } from "@/components/leads/LeadTarefas";
import { AjudaInfo } from "@/components/visual/AjudaInfo";
import { errorMessage } from "@/lib/errors";
import {
  AVISO_TROCA_DONO_C2S,
  aguardandoMeuAceite,
  avisarTrocaDonoC2s,
  ETAPA_LABEL,
  ETAPA_TOM,
  ORIGEM_LABEL,
  prazoDoLead,
  proximasEtapas,
  resumoPortal,
  seloC2sSemDono,
  textoEvento,
  textoPrazo,
  type CapturaOpcao,
  type Etapa,
  type Lead,
  type LeadConfig,
  type LeadEvento,
  type MotivoPerda,
  type Pessoa,
} from "@/lib/leads";
import {
  aceitarLead,
  anotarLead,
  arquivarLead,
  atribuirLead,
  desarquivarLead,
  listarEventos,
  mudarEtapa,
  registrarLigacao,
} from "@/lib/leads-db";
import { podeArquivar, podeDesarquivar, validarArquivar } from "@/lib/leads-arquivo";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });

/** t_4ee24958 (D5): imóvel de interesse digitado; só vira link se o texto INTEIRO começar com http:// ou https://. */
function ImovelInteresse({ texto }: { texto: string }) {
  if (/^https?:\/\//i.test(texto)) {
    return (
      <a
        href={texto}
        target="_blank"
        rel="noopener noreferrer"
        className="block break-all text-primary underline underline-offset-2"
      >
        {texto}
      </a>
    );
  }
  return <span className="block break-words">{texto}</span>;
}

/** Gaveta com dados do lead, etapa, responsável (gestor) e linha do tempo. */
export function LeadDetalhe({
  lead,
  gestor,
  lider = false,
  onArchived,
  userId,
  config,
  pessoas,
  capturas,
  motivos,
  onClose,
  onChanged,
  crm,
  eventosVersao = 0,
}: {
  /** Muda quando a tela de fora grava eventos no lead aberto (ex.: "✅ Feito" do CRM): relê a linha do tempo. */
  eventosVersao?: number;
  /** Tela do CRM: bloco próprio (funil, próximo contato, converter); a etapa muda pelo quadro. */
  crm?: ReactNode;
  lead: Lead | null;
  gestor: boolean;
  lider?: boolean;
  onArchived?: (id: string) => void;
  userId: string | undefined;
  config: LeadConfig;
  pessoas: Pessoa[];
  capturas: CapturaOpcao[];
  motivos: MotivoPerda[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [erroEventos, setErroEventos] = useState(false);
  const [eventos, setEventos] = useState<LeadEvento[] | null>(null);
  const [etapa, setEtapa] = useState<Etapa | "">("");
  const [motivo, setMotivo] = useState("");
  const [obs, setObs] = useState("");
  const [nota, setNota] = useState("");
  const [resp, setResp] = useState("");
  const [busy, setBusy] = useState(false);
  const [versao, setVersao] = useState(0);
  const [avisoC2sAberto, setAvisoC2sAberto] = useState(false);
  const [arqAberto, setArqAberto] = useState(false);
  const [arqMotivo, setArqMotivo] = useState("");
  const [arqObs, setArqObs] = useState("");

  useEffect(() => {
    setAvisoC2sAberto(false);
    setArqAberto(false);
    setArqMotivo("");
    setArqObs("");
    setEtapa("");
    setMotivo("");
    setObs("");
    setNota("");
    setResp(lead?.responsavel_id ?? "");
  }, [lead?.id, lead?.responsavel_id]);

  const leadId = lead?.id ?? null;
  const exigirCompleto = !!crm && lead?.funil === "venda";
  useEffect(() => {
    if (!leadId) return;
    let alive = true;
    setEventos(null);
    setErroEventos(false);
    listarEventos(leadId, exigirCompleto)
      .then((e) => alive && setEventos(e))
      .catch(() => {
        if (alive) setErroEventos(true);
      });
    return () => {
      alive = false;
    };
  }, [leadId, versao, eventosVersao, exigirCompleto]);

  if (!lead) return null;
  const nomeDe = (id: string | null) =>
    pessoas.find((p) => p.id === id)?.nome ?? (id ? "Pessoa" : "—");
  const ultimo = eventos
    ?.slice()
    .reverse()
    .find((e) => e.tipo === "contato_feito");
  const captura = capturas.find((c) => c.id === lead.capture_id);
  const imovelTexto = lead.imovel_interesse?.trim() || "";
  // Antes do aceite, o responsável só vê o botão Aceitar (o banco também recusa atendimento sem aceite).
  const precisaAceitar = aguardandoMeuAceite(lead, userId);
  const venda = (lead.funil ?? "venda") === "venda";
  const gestaoArquivo = gestor || (venda && lider);
  const opcoes =
    precisaAceitar || crm || (venda && lead.arquivado_em)
      ? []
      : proximasEtapas(lead.etapa, gestor).filter((e) => !venda || e !== "perdido");
  const prazo = textoPrazo(prazoDoLead(lead, config));
  const seloC2s = seloC2sSemDono(lead, gestor);
  const avisoTrocaC2s = avisarTrocaDonoC2s(lead, config);
  const podeAtender = !precisaAceitar && (gestor || lead.responsavel_id === userId);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setVersao((v) => v + 1);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível concluir."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={Boolean(lead)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        className={
          crm
            ? "w-full overflow-y-auto sm:max-w-lg [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:whitespace-normal [&_input]:min-h-11 [&_select]:min-h-11"
            : "w-full overflow-y-auto sm:max-w-lg"
        }
      >
        <SheetHeader>
          <SheetTitle className="break-words">{lead.nome}</SheetTitle>
          <SheetDescription>
            Origem: {ORIGEM_LABEL[lead.origem]} · criado em {dataHora(lead.created_at)}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {/* No CRM a etapa já aparece no bloco "CRM · funil" com o nome do funil: não repetir
                com outro nome e outra cor (item 15 t_532125eb). */}
            {!crm && <Pill tom={ETAPA_TOM[lead.etapa]}>{ETAPA_LABEL[lead.etapa]}</Pill>}
            <span className="text-muted-foreground">
              {crm ? "Na etapa atual desde" : "desde"} {dataHora(lead.etapa_em)}
            </span>
            {lead.simulado && <Pill tom="slate">Simulado</Pill>}
          </div>
          {lead.arquivado_em && (
            <section
              className="space-y-2 rounded-lg border border-slate-300 bg-muted/40 p-3"
              data-testid="lead-arquivado"
            >
              <p>
                <strong>Arquivado</strong> em {dataHora(lead.arquivado_em)} · motivo:{" "}
                {motivos.find((m) => m.id === lead.arquivado_motivo_id)?.nome ?? "—"}
                {lead.arquivado_obs ? ` — ${lead.arquivado_obs}` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                Fora da lista, do CRM e da fila do dia. Disponível para a reativação.
              </p>
              {podeDesarquivar(lead, gestaoArquivo) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run(() => desarquivarLead(lead.id), "Lead desarquivado: voltou para a lista.")
                  }
                >
                  Desarquivar
                </Button>
              )}
            </section>
          )}
          {prazo && !lead.arquivado_em && (
            <p className="rounded-md border border-amber-300/60 bg-amber-50 px-2 py-1 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              Prazo: {prazo}
            </p>
          )}

          {precisaAceitar && (
            <section className="space-y-2 rounded-lg border border-primary/40 p-3">
              <h3 className="font-medium">Este lead chegou para você</h3>
              <p className="text-muted-foreground">
                Aceite para começar o atendimento. Se não aceitar no prazo, ele vai para o próximo
                corretor da vez.
              </p>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => run(() => aceitarLead(lead.id), "Lead aceito.")}
              >
                Aceitar lead
              </Button>
            </section>
          )}

          <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1">
            {lead.contatoIndisponivel ? (
              <dd>
                Não foi possível carregar o contato.{" "}
                <Button onClick={onChanged}>Tentar de novo</Button>
              </dd>
            ) : lead.contato_liberado ? (
              <>
                <dt className="text-muted-foreground">Telefone</dt>
                <dd className="break-all">{lead.telefone ?? "—"}</dd>
                <dt className="text-muted-foreground">E-mail</dt>
                <dd className="break-all">{lead.email ?? "—"}</dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">Contato</dt>
                <dd className="text-muted-foreground">Aparece depois que o lead for aceito.</dd>
              </>
            )}
            {resumoPortal(lead) && (
              <>
                <dt className="text-muted-foreground">Portal</dt>
                <dd>{resumoPortal(lead)}</dd>
              </>
            )}
            <dt className="flex items-start gap-1 text-muted-foreground">
              Responsável
              <AjudaInfo texto="O corretor que cuida deste lead." />
            </dt>
            <dd>
              {lead.responsavel_id ? nomeDe(lead.responsavel_id) : "Sem responsável"}
              {seloC2s && (
                <span className="mt-1 block">
                  <Pill tom="amber">{seloC2s}</Pill>
                </span>
              )}
            </dd>
            <dt className="text-muted-foreground">Imóvel</dt>
            <dd className="min-w-0 break-words">
              {/* t_4ee24958 (D5): texto livre primeiro (link se começar com http(s)://), depois a captação vinculada. */}
              {imovelTexto && <ImovelInteresse texto={imovelTexto} />}
              {lead.capture_id && (
                <span className="block">
                  {`${captura ? [captura.tipo, captura.bairro].filter(Boolean).join(" · ") || "Captação" : "Captação"} — captador: ${nomeDe(lead.captador_id)}`}
                </span>
              )}
              {!imovelTexto && !lead.capture_id && "—"}
            </dd>
            {lead.etapa === "perdido" && (
              <>
                <dt className="text-muted-foreground">Motivo</dt>
                <dd>
                  {motivos.find((m) => m.id === lead.motivo_perda_id)?.nome ?? "—"}
                  {lead.motivo_perda_obs ? ` — ${lead.motivo_perda_obs}` : ""}
                </dd>
              </>
            )}
          </dl>
          {lead.mensagem && (
            <p className="whitespace-pre-wrap rounded-md border bg-muted/40 p-2">{lead.mensagem}</p>
          )}

          {crm && venda && (
            <p>
              Último contato:{" "}
              {erroEventos
                ? "Histórico indisponível"
                : !eventos
                  ? "Carregando…"
                  : ultimo
                    ? `${dataHora(ultimo.created_at)} · ${textoEvento({ ...ultimo, nota: null }, nomeDe)}`
                    : "Sem registro de Feito"}
            </p>
          )}
          {crm}

          {/* Tarefas do lead (t_e2f9a8f3): quem vê o lead vê as tarefas; cria quem pode atender. */}
          {!precisaAceitar && (
            <LeadTarefas
              leadId={lead.id}
              userId={userId}
              podeCriar={!!userId}
              nomeDe={nomeDe}
              onChanged={onChanged}
            />
          )}

          {opcoes.length > 0 && (
            <section className="space-y-2 rounded-lg border p-3">
              <h3 className="flex items-center gap-1 font-medium">
                Mudar etapa
                <AjudaInfo texto="Em que fase do atendimento o lead está. Mude quando o atendimento avança ou para." />
              </h3>
              <select
                className={SELECT}
                value={etapa}
                onChange={(e) => setEtapa(e.target.value as Etapa | "")}
                aria-label="Nova etapa"
              >
                <option value="">Escolha a etapa…</option>
                {opcoes.map((e) => (
                  <option key={e} value={e}>
                    {ETAPA_LABEL[e]}
                  </option>
                ))}
              </select>
              {etapa === "perdido" && (
                <>
                  <select
                    className={SELECT}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    aria-label="Motivo da perda"
                  >
                    <option value="">Motivo da perda…</option>
                    {motivos.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </select>
                  <Textarea
                    value={obs}
                    onChange={(e) => setObs(e.target.value)}
                    maxLength={1000}
                    placeholder="Observação (opcional)"
                  />
                </>
              )}
              <Button
                size="sm"
                disabled={busy || !etapa || (etapa === "perdido" && !motivo)}
                onClick={() =>
                  etapa && run(() => mudarEtapa(lead.id, etapa, motivo, obs), "Etapa atualizada.")
                }
              >
                Salvar etapa
              </Button>
            </section>
          )}

          {gestor && (
            <section className="space-y-2 rounded-lg border p-3">
              <h3 className="flex items-center gap-1 font-medium">
                Responsável
                <AjudaInfo texto="O corretor que cuida deste lead. “Atribuir” passa o lead para outra pessoa." />
              </h3>
              <select
                className={SELECT}
                value={resp}
                onChange={(e) => setResp(e.target.value)}
                aria-label="Responsável"
              >
                <option value="">Escolha…</option>
                {pessoas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                    {p.id === lead.captador_id ? " (captador do imóvel)" : ""}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !resp || resp === lead.responsavel_id}
                onClick={() =>
                  avisoTrocaC2s
                    ? setAvisoC2sAberto(true)
                    : run(() => atribuirLead(lead.id, resp), "Responsável atualizado.")
                }
              >
                Atribuir
              </Button>
              {/* t_f5201c46: lead C2S com a chave ligada: avisa, sem travar (confirmar atribui igual). */}
              <ConfirmDialog
                open={avisoC2sAberto}
                onOpenChange={setAvisoC2sAberto}
                title="Trocar o corretor deste lead?"
                description={<p data-testid="aviso-troca-c2s">{AVISO_TROCA_DONO_C2S}</p>}
                confirmLabel="Atribuir mesmo assim"
                onConfirm={() =>
                  void run(() => atribuirLead(lead.id, resp), "Responsável atualizado.")
                }
              />
            </section>
          )}

          {podeAtender && (
            <section className="space-y-2 rounded-lg border p-3">
              <h3 className="flex items-center gap-1 font-medium">
                Anotação ou ligação
                <AjudaInfo texto="Registre aqui o que foi conversado com o cliente. Fica salvo na linha do tempo do lead." />
              </h3>
              <p className="text-xs text-muted-foreground">
                Anotação, ligação e mudança de etapa contam como atendimento. Só abrir o lead não
                conta.
              </p>
              <Textarea
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                maxLength={2000}
                placeholder="Ex.: liguei, cliente pediu retorno amanhã"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !nota.trim()}
                onClick={() =>
                  run(async () => {
                    await anotarLead(lead.id, nota);
                    setNota("");
                  }, "Anotação salva.")
                }
              >
                Salvar anotação
              </Button>{" "}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await registrarLigacao(lead.id, nota);
                    setNota("");
                  }, "Ligação registrada.")
                }
              >
                Registrar ligação
              </Button>
            </section>
          )}

          {podeArquivar(lead, userId, gestaoArquivo) && (
            <section className="space-y-2 rounded-lg border p-3" data-testid="lead-arquivar">
              <h3 className="flex items-center gap-1 font-medium">
                Arquivar
                <AjudaInfo texto="Tira o lead da sua lista, do CRM e da fila do dia. O lead fica na aba “Arquivados” e disponível para a reativação. Só o gestor desarquiva." />
              </h3>
              {!arqAberto ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setArqAberto(true)}
                >
                  Arquivar lead
                </Button>
              ) : venda ? (
                <ArquivarVendaDialog
                  key={lead.id}
                  lead={lead}
                  motivos={motivos}
                  onClose={() => setArqAberto(false)}
                  onArchived={(id) => {
                    onClose();
                    if (onArchived) onArchived(id);
                    else onChanged();
                  }}
                />
              ) : (
                <>
                  <select
                    className={SELECT}
                    value={arqMotivo}
                    onChange={(e) => setArqMotivo(e.target.value)}
                    aria-label="Motivo do arquivamento"
                  >
                    <option value="">Motivo do arquivamento…</option>
                    {motivos.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </select>
                  {motivos.length === 0 && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      A imobiliária ainda não tem motivos cadastrados.
                    </p>
                  )}
                  <Textarea
                    value={arqObs}
                    onChange={(e) => setArqObs(e.target.value)}
                    maxLength={1000}
                    placeholder="Observação (opcional)"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy || validarArquivar(arqMotivo, arqObs) !== null}
                      onClick={() =>
                        run(async () => {
                          await arquivarLead(lead.id, arqMotivo, arqObs);
                          setArqAberto(false);
                          onClose();
                        }, "Lead arquivado.")
                      }
                    >
                      Confirmar arquivamento
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setArqAberto(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}

          <LeadConversaIa
            key={`${lead.id}-${versao}`}
            leadId={lead.id}
            gestor={gestor}
            podeAtender={podeAtender}
            onChanged={() => {
              setVersao((v) => v + 1);
              onChanged();
            }}
          />

          <section className="space-y-2">
            <h3 className="font-medium">Linha do tempo</h3>
            {erroEventos ? (
              <p role="alert">
                Histórico indisponível.{" "}
                <Button onClick={() => setVersao((v) => v + 1)}>Tentar de novo</Button>
              </p>
            ) : eventos === null ? (
              <p className="text-muted-foreground">Carregando…</p>
            ) : eventos.length === 0 ? (
              <p className="text-muted-foreground">Sem registros.</p>
            ) : (
              <ol className="space-y-2 border-l pl-3">
                {eventos.map((e) => (
                  <li key={e.id}>
                    <div className="text-xs text-muted-foreground">
                      {dataHora(e.created_at)} · {nomeDe(e.autor_id)}
                    </div>
                    <div>{textoEvento(e, nomeDe)}</div>
                    {/* contato_feito: a observação já vem no texto do evento (textoEvento); não repetir. */}
                    {e.nota && e.tipo !== "contato_feito" && (
                      <div className="whitespace-pre-wrap text-muted-foreground">{e.nota}</div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
