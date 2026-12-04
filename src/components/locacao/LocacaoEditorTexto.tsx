// Editar o texto do contrato na tela (t_adc476cc; spec piloto-locacao §4, maquete B2).
// O texto vale SÓ para o contrato desta locação (nunca muda o modelo). Rascunho salvo sozinho (com bloqueio
// otimista), versões guardadas como minuta (origem "editada"), "Voltar à versão gerada" sem apagar o histórico,
// faixa de dados desatualizados (nunca sobrescreve o texto), cadeado nas cláusulas travadas com confirmação.
// No celular o editor é só leitura. O TipTap só é baixado quando o editor abre (lazy).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { mensagemErro } from "@/lib/errors";
import {
  guardarTextoComoMinuta,
  lerTextoContrato,
  linkArquivoLocacao,
  regerarTextoContrato,
  salvarRascunhoTexto,
} from "@/lib/locacao-db";
import type { ModeloContrato } from "@/lib/locacao-modelos";
import {
  MSG_CONCORRENCIA,
  camposMudaram,
  compararComGerado,
  docParaEditor,
  docParaParagrafos,
  docParaPdf,
  docsIguais,
  editorParaDoc,
  lerDoc,
  lerVersoes,
  referenciaComparacao,
  problemasParaGuardar,
  resumoMudancas,
  textoDoParagrafo,
  textoValeParaModelo,
  travadasAlteradas,
  type DocTexto,
  type EntradaPdf,
  type MudancaDado,
  type VersaoTexto,
} from "@/lib/locacao-texto";

const EditorTextoTiptap = lazy(() => import("./LocacaoEditorTiptap"));
const ESPERA_AUTOSAVE = 1500;

const quando = (iso: string) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

// ---------------------------------------------------------------------------------------------------------------
// Partes da tela (testadas em LocacaoEditorTexto.test.ts)

/** Botão "Editar texto do contrato" na Montagem: só aparece com modelo; mostra o motivo quando não pode. */
export function BotaoEditarTexto({
  temModelo,
  pode,
  motivo,
  desabilitado,
  aberto,
  onAbrir,
}: {
  temModelo: boolean;
  pode: boolean;
  motivo: string | null;
  desabilitado?: boolean;
  aberto?: boolean;
  onAbrir: () => void;
}) {
  if (!temModelo) return null;
  return (
    <Button
      variant="outline"
      disabled={desabilitado || aberto}
      onClick={onAbrir}
      title={motivo ?? undefined}
      data-testid="montagem-editar-texto"
    >
      {pode ? "Editar texto do contrato" : "Ver texto do contrato (somente leitura)"}
    </Button>
  );
}

/** Faixa amarela: os dados mudaram depois da edição (lista de campos; o texto nunca é sobrescrito). */
export function FaixaDadosDesatualizados({
  mudancas,
  podeEditar,
  onRegerar,
  onComparar,
}: {
  mudancas: MudancaDado[];
  podeEditar: boolean;
  onRegerar: () => void;
  onComparar: () => void;
}) {
  if (!mudancas.length) return null;
  return (
    <div
      role="status"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
      data-testid="texto-dados-mudaram"
    >
      <p>
        <b>Os dados mudaram depois da sua edição:</b> {resumoMudancas(mudancas)}.
      </p>
      <p className="text-xs">
        Seu texto foi mantido (nada foi trocado sozinho). Ajuste à mão, ou regere do modelo.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onComparar}>
          Ver comparação
        </Button>
        {podeEditar && (
          <Button size="sm" variant="outline" onClick={onRegerar}>
            Regerar do modelo
          </Button>
        )}
      </div>
    </div>
  );
}

const ROTULO_ORIGEM: Record<VersaoTexto["origem"], string> = {
  gerado: "gerada",
  editado: "editada",
  anexo: "anexada",
  externa: "de outra RE/MAX",
};

const ROTULO_ESTADO: Record<VersaoTexto["estado"], string> = {
  guardado: "guardada como minuta",
  arquivado: "arquivada",
  rascunho: "rascunho",
};

/** Painel de versões: v1 (gerada), v2 (editada)…, com Abrir, Comparar e Voltar à versão gerada. */
export function PainelVersoes({
  versoes,
  modeloAtual,
  podeEditar,
  onAbrir,
  onComparar,
  onVoltarGerada,
  onAbrirPdf,
  podeComparar,
}: {
  versoes: VersaoTexto[];
  modeloAtual: string;
  podeEditar: boolean;
  onAbrir: (v: VersaoTexto) => void;
  onComparar: (v: VersaoTexto) => void;
  /** Sem esta função toda versão com texto pode ser comparada; com ela, só as que têm referência. */
  podeComparar?: (v: VersaoTexto) => boolean;
  onVoltarGerada: () => void;
  /** Minuta sem texto guardado: abre o PDF (nada é recriado a partir dos dados atuais). */
  onAbrirPdf?: (v: VersaoTexto) => void;
}) {
  return (
    <aside className="space-y-2 rounded-md border p-3 text-sm" data-testid="texto-versoes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Versões do texto</p>
        {podeEditar && (
          <Button
            size="sm"
            variant="outline"
            onClick={onVoltarGerada}
            data-testid="texto-voltar-gerada"
          >
            Voltar à versão gerada
          </Button>
        )}
      </div>
      {versoes.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nenhuma versão guardada ainda. A primeira vem do modelo (gerada).
        </p>
      ) : (
        <ul className="space-y-1">
          {versoes.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-2" data-testid="texto-versao">
              <span>
                {v.versao ? `v${v.versao}` : "rascunho anterior"} ({ROTULO_ORIGEM[v.origem]}) ·{" "}
                {v.soPdf ? "só o PDF" : ROTULO_ESTADO[v.estado]}
                {v.minutaVersao ? ` · minuta v${v.minutaVersao}` : ""}
                {v.criadoEm ? ` · ${quando(v.criadoEm)}` : ""}
                {v.criadoPorNome ? ` · ${v.criadoPorNome}` : ""}
              </span>
              {v.travadaAlterada && (
                <span className="rounded bg-amber-100 px-1 text-xs text-amber-900">
                  🔒 cláusula travada alterada
                </span>
              )}
              {v.modeloChave && v.modeloChave !== modeloAtual && (
                <span className="rounded bg-muted px-1 text-xs">
                  gerada com a garantia anterior
                </span>
              )}
              {v.soPdf ? (
                onAbrirPdf &&
                v.minutaId && (
                  <Button size="sm" variant="ghost" onClick={() => onAbrirPdf(v)}>
                    Abrir PDF
                  </Button>
                )
              ) : (
                <>
                  <Button size="sm" variant="ghost" onClick={() => onAbrir(v)}>
                    Abrir
                  </Button>
                  {(podeComparar?.(v) ?? true) && (
                    <Button size="sm" variant="ghost" onClick={() => onComparar(v)}>
                      Comparar
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

/** Comparação com a versão gerada: parágrafos alterados/novos em destaque e os que saíram. */
export function Comparacao({
  gerado,
  atual,
  titulo,
  onFechar,
}: {
  gerado: DocTexto;
  atual: DocTexto;
  titulo: string;
  onFechar: () => void;
}) {
  const cmp = compararComGerado(gerado, atual);
  const alterados = new Set(cmp.alterados);
  return (
    <section className="space-y-2 rounded-md border p-3 text-sm" data-testid="texto-comparacao">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{titulo}</p>
        <Button size="sm" variant="ghost" onClick={onFechar}>
          Fechar
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {cmp.alterados.length} parágrafo(s) diferente(s) da versão gerada; {cmp.removidos.length}{" "}
        retirado(s).
      </p>
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {atual.paragrafos.map((p, i) =>
          alterados.has(i) ? (
            <p key={i} className="rounded bg-yellow-100 px-1 dark:bg-yellow-900/40">
              {textoDoParagrafo(p)}
            </p>
          ) : null,
        )}
        {cmp.removidos.map((t, i) => (
          <p key={`r${i}`} className="rounded bg-red-50 px-1 line-through dark:bg-red-950/40">
            {t}
          </p>
        ))}
      </div>
    </section>
  );
}

/** Texto somente leitura (versão anterior aberta, celular ou fora da etapa Minuta). */
export function TextoLeitura({ doc }: { doc: DocTexto }) {
  return (
    <div
      className="max-h-[60vh] space-y-2 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm"
      data-testid="texto-leitura"
    >
      {doc.paragrafos.map((p, i) => {
        const Tag = p.tipo === "titulo" ? "h4" : "p";
        const al = p.al === "centro" ? "text-center" : p.al === "justificado" ? "text-justify" : "";
        return (
          <Tag
            key={i}
            className={`${al} whitespace-pre-line ${p.tipo === "titulo" ? "font-bold underline" : ""}`}
          >
            {p.trava ? "🔒 " : ""}
            {p.trechos.map((x, j) => (x.n ? <b key={j}>{x.t}</b> : <span key={j}>{x.t}</span>))}
          </Tag>
        );
      })}
    </div>
  );
}

/** Rodapé com "Baixar PDF" e "Guardar como minuta"; com dados desatualizados exige "Conferi". */
export function RodapeGuardar({
  podeEditar,
  busy,
  desatualizado,
  conferi,
  setConferi,
  travaAlterada,
  problemas,
  onPdf,
  onGuardar,
}: {
  podeEditar: boolean;
  busy: boolean;
  desatualizado: boolean;
  conferi: boolean;
  setConferi: (v: boolean) => void;
  travaAlterada: boolean;
  problemas: string[];
  onPdf: () => void;
  onGuardar: () => void;
}) {
  const bloqueado = busy || problemas.length > 0 || (desatualizado && !conferi);
  return (
    <footer className="space-y-2">
      {problemas.length > 0 && podeEditar && (
        <ul className="list-disc pl-5 text-xs text-destructive" data-testid="texto-problemas">
          {problemas.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {travaAlterada && (
        <p className="text-xs text-amber-700" data-testid="texto-selo-trava">
          🔒 Cláusula travada alterada: a minuta fica marcada e o histórico registra a mudança.
        </p>
      )}
      {podeEditar && desatualizado && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={conferi}
            onChange={(e) => setConferi(e.target.checked)}
            data-testid="texto-conferi"
          />
          Conferi: o texto ainda bate com os dados
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={onPdf}>
          Baixar PDF para conferência
        </Button>
        {podeEditar && (
          <Button disabled={bloqueado} onClick={onGuardar} data-testid="texto-guardar">
            Guardar como minuta
          </Button>
        )}
      </div>
    </footer>
  );
}

/** "Guardar como minuta": confere, gera o PDF do texto editado e registra a minuta com origem "editada". */
export async function guardarComoMinuta(x: {
  locacaoId: string;
  nomePdf: string;
  modeloChave: string;
  doc: DocTexto;
  revisao: number;
  /** Editor em modo de edição (contratos, etapa Minuta, locação ativa, tela grande). */
  podeEditar: boolean;
  hashAtual: string;
  dadosAtuais: Record<string, string>;
  confirmaTrava: boolean;
  conferiDados: boolean;
  gerarPdf: (e: EntradaPdf[]) => Promise<Blob>;
  guardar?: typeof guardarTextoComoMinuta;
  onGuardada?: () => void | Promise<void>;
}): Promise<number> {
  if (!x.podeEditar) throw new Error("Somente leitura: o texto não pode ser guardado agora.");
  const problemas = problemasParaGuardar(x.modeloChave, x.doc);
  if (problemas.length) throw new Error(problemas.join(" "));
  const pdf = await x.gerarPdf(docParaPdf(x.doc));
  const r = await (x.guardar ?? guardarTextoComoMinuta)(x.locacaoId, pdf, x.nomePdf, {
    revisaoBase: x.revisao,
    hashAtual: x.hashAtual,
    dadosAtuais: x.dadosAtuais,
    confirmaTrava: x.confirmaTrava,
    conferiDados: x.conferiDados,
  });
  await x.onGuardada?.();
  return r.versao;
}

// ---------------------------------------------------------------------------------------------------------------
// Somente leitura fora da Montagem (assinatura, etapas seguintes, locação encerrada)

/** Quem vê o quadro de leitura: setor de contratos ou admin, depois da etapa Minuta ou com a locação encerrada. */
export function mostraTextoLeitura(x: {
  contratos: boolean;
  admin: boolean;
  etapa: string;
  situacao: string;
  vendoMinutaAtual: boolean;
}): boolean {
  if (!x.contratos && !x.admin) return false;
  if (x.situacao !== "ativa") return true;
  // Na etapa Minuta atual o editor da Montagem já mostra o texto e o histórico.
  return !(x.etapa === "minuta" && x.vendoMinutaAtual);
}

/**
 * Texto do contrato e histórico de versões em SOMENTE LEITURA (sem Montagem, que só abre na etapa Minuta). Usa só a
 * RPC de leitura (locacao_texto_ler); nenhuma ação de escrita aparece aqui.
 */
export function LocacaoTextoLeitura({ locacaoId, motivo }: { locacaoId: string; motivo: string }) {
  const [versoes, setVersoes] = useState<VersaoTexto[] | null>(null);
  const [erro, setErro] = useState("");
  const [aberta, setAberta] = useState<{
    v: VersaoTexto;
    doc: DocTexto;
    /** Presente quando o usuário pediu "Comparar": a versão gerada guardada usada como referência. */
    ref?: { v: VersaoTexto; doc: DocTexto };
  } | null>(null);
  useEffect(() => {
    let vivo = true;
    lerTextoContrato(locacaoId)
      .then((r) => {
        if (vivo) setVersoes(lerVersoes((r as Record<string, unknown> | null)?.versoes));
      })
      .catch((e) => vivo && setErro(mensagemErro(e, "Texto do contrato indisponível")));
    return () => {
      vivo = false;
    };
  }, [locacaoId]);
  const lerVersaoDoc = async (v: VersaoTexto) => {
    const t = (await lerTextoContrato(locacaoId, v.id)) as Record<string, unknown> | null;
    const d = lerDoc((t?.texto as Record<string, unknown> | null)?.conteudo);
    if (!d) throw new Error("Versão sem texto legível.");
    return d;
  };
  const abrir = async (v: VersaoTexto) => {
    try {
      setAberta({ v, doc: await lerVersaoDoc(v) });
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao abrir a versão"));
    }
  };
  /** Compara com a versão gerada GUARDADA no histórico (nada é recriado a partir dos dados atuais). */
  const comparar = async (v: VersaoTexto) => {
    const r = versoes ? referenciaComparacao(versoes, v) : null;
    if (!r) return;
    try {
      const [doc, refDoc] = await Promise.all([lerVersaoDoc(v), lerVersaoDoc(r)]);
      setAberta({ v, doc, ref: { v: r, doc: refDoc } });
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao comparar a versão"));
    }
  };
  const rotulo = (v: VersaoTexto) => (v.versao ? `v${v.versao}` : "Rascunho anterior");
  const abrirPdf = async (v: VersaoTexto) => {
    if (!v.minutaId) return;
    try {
      window.open(await linkArquivoLocacao("minuta", v.minutaId), "_blank", "noopener");
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao abrir o PDF"));
    }
  };
  return (
    <section className="space-y-3 rounded-lg border p-4" data-testid="locacao-texto-leitura">
      <header>
        <h3 className="font-semibold">Texto do contrato (somente leitura)</h3>
        <p className="text-xs text-muted-foreground">{motivo}</p>
      </header>
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : !versoes ? (
        <p className="text-sm">Carregando texto do contrato…</p>
      ) : (
        <>
          <PainelVersoes
            versoes={versoes}
            modeloAtual={versoes.find((v) => v.modeloChave)?.modeloChave ?? ""}
            podeEditar={false}
            onAbrir={(v) => void abrir(v)}
            onComparar={(v) => void comparar(v)}
            podeComparar={(v) => referenciaComparacao(versoes, v) !== null}
            onVoltarGerada={() => undefined}
            onAbrirPdf={(v) => void abrirPdf(v)}
          />
          {aberta?.ref ? (
            <Comparacao
              gerado={aberta.ref.doc}
              atual={aberta.doc}
              titulo={`${rotulo(aberta.v)} × ${rotulo(aberta.ref.v)} (gerada)`}
              onFechar={() => setAberta(null)}
            />
          ) : (
            aberta && (
              <div className="space-y-2">
                <p className="text-sm font-medium">{rotulo(aberta.v)} (somente leitura)</p>
                <TextoLeitura doc={aberta.doc} />
                <Button size="sm" variant="ghost" onClick={() => setAberta(null)}>
                  Fechar
                </Button>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Editor completo

/** Texto em edição + os dados em que ele se baseou (hash/dados). A revisão de concorrência fica em revisaoRef. */
type Base = { doc: DocTexto; hash: string; dados: Record<string, string> };
type Aberta = {
  v: VersaoTexto;
  doc: DocTexto;
  hash: string;
  dados: Record<string, string>;
  comparar: boolean;
};

const dadosDe = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x ?? "")]),
      )
    : {};

export function LocacaoEditorTexto({
  locacaoId,
  nomePdf,
  modelo,
  gerado,
  hashAtual,
  dadosAtuais,
  podeEditar,
  motivoLeitura,
  gerarPdf,
  onFechar,
  onGuardada,
}: {
  locacaoId: string;
  nomePdf: string;
  modelo: ModeloContrato;
  /** Texto gerado agora pelo modelo + dados salvos. */
  gerado: DocTexto;
  hashAtual: string;
  dadosAtuais: Record<string, string>;
  podeEditar: boolean;
  motivoLeitura: string | null;
  gerarPdf: (e: EntradaPdf[]) => Promise<Blob>;
  onFechar: () => void;
  onGuardada?: () => void | Promise<void>;
}) {
  const [base, setBase] = useState<Base | null>(null);
  const [doc, setDoc] = useState<DocTexto | null>(null);
  const [versaoEditor, setVersaoEditor] = useState(0);
  const [versoes, setVersoes] = useState<VersaoTexto[]>([]);
  const [salvoEm, setSalvoEm] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [conflito, setConflito] = useState(false);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const [conferi, setConferi] = useState(false);
  const [travaLiberada, setTravaLiberada] = useState(false);
  const [pedirTrava, setPedirTrava] = useState(false);
  const [pedirRegerar, setPedirRegerar] = useState(false);
  const [aberta, setAberta] = useState<Aberta | null>(null);
  const [compararAtual, setCompararAtual] = useState(false);
  const [local, setLocal] = useState<DocTexto | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  const [temRascunho, setTemRascunho] = useState(false);
  const pendente = useRef<number | null>(null);
  const revisaoRef = useRef(0);
  const chaveLocal = `locacao-texto:${locacaoId}:${modelo.chave}`;

  const carregar = useCallback(async () => {
    setErro("");
    setConflito(false);
    const r = (await lerTextoContrato(locacaoId)) as Record<string, unknown> | null;
    const vs = lerVersoes(r?.versoes);
    setVersoes(vs);
    const rasc = (r?.rascunho ?? null) as Record<string, unknown> | null;
    // Revisão da LOCAÇÃO (nunca reutilizada): qualquer gravação de outra aba depois desta leitura gera conflito.
    const revisao = Number(r?.revisao) || 0;
    let b: Base = { doc: gerado, hash: hashAtual, dados: dadosAtuais };
    const docRasc = rasc ? lerDoc(rasc.conteudo) : null;
    if (rasc && docRasc && textoValeParaModelo(String(rasc.modelo_chave ?? ""), modelo.chave)) {
      b = {
        doc: docRasc,
        hash: String(rasc.hash_dados ?? hashAtual),
        dados: dadosDe(rasc.dados),
      };
    } else {
      // Sem rascunho deste modelo: parte da última versão guardada deste modelo (se houver), senão do gerado.
      const ult = vs.find(
        (v) => v.estado === "guardado" && textoValeParaModelo(v.modeloChave, modelo.chave),
      );
      if (ult) {
        const t = (await lerTextoContrato(locacaoId, ult.id)) as Record<string, unknown> | null;
        const x = (t?.texto ?? null) as Record<string, unknown> | null;
        const d = x ? lerDoc(x.conteudo) : null;
        if (d)
          b = {
            doc: d,
            hash: String(x?.hash_dados ?? hashAtual),
            dados: dadosDe(x?.dados),
          };
      }
    }
    revisaoRef.current = revisao;
    setTemRascunho(Boolean(rasc));
    setBase(b);
    setDoc(b.doc);
    setVersaoEditor((n) => n + 1);
    setTravaLiberada(false);
    setConferi(false);
    try {
      const salvoLocal = lerDoc(JSON.parse(sessionStorage.getItem(chaveLocal) ?? "null"));
      setLocal(salvoLocal && !docsIguais(salvoLocal, b.doc) ? salvoLocal : null);
    } catch {
      setLocal(null);
    }
  }, [locacaoId, gerado, hashAtual, dadosAtuais, modelo.chave, chaveLocal]);

  useEffect(() => {
    void carregar().catch((e) => setErro(mensagemErro(e, "Texto do contrato indisponível")));
  }, [carregar]);
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const salvar = useCallback(
    async (
      d: DocTexto,
      meta?: { hash: string; dados: Record<string, string> },
    ): Promise<number> => {
      if (!base || !podeEditar) return revisaoRef.current;
      setSalvando(true);
      try {
        const r = await salvarRascunhoTexto(
          locacaoId,
          {
            conteudo: d,
            revisaoBase: revisaoRef.current,
            modeloChave: modelo.chave,
            modeloVersao: modelo.versao,
            hash: (meta ?? base).hash,
            dados: (meta ?? base).dados,
          },
          Boolean(meta),
        );
        revisaoRef.current = r.revisao;
        setTemRascunho(true);
        setSalvoEm(Date.now());
        try {
          sessionStorage.removeItem(chaveLocal);
        } catch {
          /* reserva local é só conveniência */
        }
        return r.revisao;
      } catch (e) {
        const msg = mensagemErro(e, "Falha ao salvar o rascunho");
        if (msg.includes(MSG_CONCORRENCIA.slice(0, 20))) setConflito(true);
        else toast.error(msg);
        throw e;
      } finally {
        setSalvando(false);
      }
    },
    [base, podeEditar, locacaoId, modelo.chave, modelo.versao, chaveLocal],
  );

  const mudou = (json: unknown) => {
    if (!podeEditar) return;
    const d = editorParaDoc(json);
    setDoc(d);
    try {
      sessionStorage.setItem(chaveLocal, JSON.stringify(d));
    } catch {
      /* sem espaço/privado: segue sem reserva local */
    }
    if (pendente.current) window.clearTimeout(pendente.current);
    pendente.current = window.setTimeout(() => {
      pendente.current = null;
      void salvar(d).catch(() => undefined);
    }, ESPERA_AUTOSAVE);
  };
  useEffect(
    () => () => {
      if (pendente.current) window.clearTimeout(pendente.current);
    },
    [],
  );

  const mudancas = useMemo(
    () => (base && base.hash !== hashAtual ? camposMudaram(base.dados, dadosAtuais) : []),
    [base, hashAtual, dadosAtuais],
  );
  const desatualizado = Boolean(base && base.hash !== hashAtual);
  const travaAlterada = doc ? travadasAlteradas(doc, modelo) : false;
  const problemas = doc ? problemasParaGuardar(modelo.chave, doc) : [];

  const regerar = async () => {
    setBusy(true);
    try {
      if (pendente.current) window.clearTimeout(pendente.current);
      await regerarTextoContrato(locacaoId, {
        conteudo: gerado,
        revisaoBase: revisaoRef.current,
        modeloChave: modelo.chave,
        modeloVersao: modelo.versao,
        hash: hashAtual,
        dados: dadosAtuais,
      });
      toast.success("Texto regerado do modelo. A edição anterior ficou no histórico.");
      await carregar();
    } catch (e) {
      const msg = mensagemErro(e, "Falha ao voltar à versão gerada");
      if (msg.includes(MSG_CONCORRENCIA.slice(0, 20))) setConflito(true);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const baixar = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      const blob = await gerarPdf(docParaPdf(doc));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nomePdf.replace(/\.pdf$/, "-texto-conferencia.pdf");
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao gerar PDF"));
    } finally {
      setBusy(false);
    }
  };

  const guardar = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      if (pendente.current) {
        window.clearTimeout(pendente.current);
        pendente.current = null;
      }
      // Garante que o rascunho no banco é exatamente o texto da tela.
      const rev = await salvar(doc);
      const v = await guardarComoMinuta({
        locacaoId,
        nomePdf,
        modeloChave: modelo.chave,
        doc,
        revisao: rev,
        podeEditar,
        hashAtual,
        dadosAtuais,
        confirmaTrava: travaAlterada && travaLiberada,
        conferiDados: desatualizado && conferi,
        gerarPdf,
        onGuardada,
      });
      toast.success(`Minuta v${v} guardada. Agora é só enviar ao corretor.`);
      await carregar();
    } catch (e) {
      const msg = mensagemErro(e, "Falha ao guardar a minuta");
      if (/Cláusula travada/.test(msg)) setPedirTrava(true);
      if (msg.includes(MSG_CONCORRENCIA.slice(0, 20))) setConflito(true);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const abrirVersao = async (v: VersaoTexto, comparar: boolean) => {
    try {
      const t = (await lerTextoContrato(locacaoId, v.id)) as Record<string, unknown> | null;
      const x = (t?.texto ?? null) as Record<string, unknown> | null;
      const d = lerDoc(x?.conteudo);
      if (!x || !d) throw new Error("Versão sem texto legível.");
      setAberta({
        v,
        doc: d,
        hash: String(x.hash_dados ?? ""),
        dados: dadosDe(x.dados),
        comparar,
      });
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao abrir a versão"));
    }
  };
  const abrirPdf = async (v: VersaoTexto) => {
    if (!v.minutaId) return;
    try {
      window.open(await linkArquivoLocacao("minuta", v.minutaId), "_blank", "noopener");
    } catch (e) {
      toast.error(mensagemErro(e, "Falha ao abrir o PDF"));
    }
  };
  /** Recupera alterações locais do navegador: mesmos dados-base do texto em edição. */
  const recuperarLocal = (d: DocTexto) => {
    setDoc(d);
    setVersaoEditor((n) => n + 1);
    void salvar(d).catch(() => undefined);
  };
  /**
   * "Usar como base" de uma versão anterior: o texto E os dados em que ela se baseou (hash/dados) vêm juntos — se os
   * dados atuais forem outros, a faixa aparece e guardar exige "Conferi". A revisão de concorrência continua a atual.
   */
  const usarComoBase = (a: Aberta) => {
    const meta = { hash: a.hash || hashAtual, dados: a.hash ? a.dados : dadosAtuais };
    setBase((b) => (b ? { ...b, doc: a.doc, ...meta } : b));
    setDoc(a.doc);
    setConferi(false);
    setVersaoEditor((n) => n + 1);
    setAberta(null);
    void salvar(a.doc, meta).catch(() => undefined);
  };

  if (erro)
    return (
      <p role="alert" className="text-sm text-destructive">
        {erro}
      </p>
    );
  if (!doc || !base) return <p className="text-sm">Carregando texto do contrato…</p>;
  const segundos = salvoEm ? Math.max(0, Math.round((agora - salvoEm) / 1000)) : null;
  return (
    <section className="space-y-3 rounded-lg border p-4" data-testid="locacao-editor-texto">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">Texto do contrato — {modelo.titulo}</h3>
          <p className="text-xs text-muted-foreground">
            Vale só para o contrato desta locação (o modelo não muda).{" "}
            {podeEditar ? "O rascunho é salvo sozinho." : motivoLeitura}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {podeEditar && (
            <span data-testid="texto-salvo">
              {salvando
                ? "salvando…"
                : segundos !== null
                  ? `salvo há ${segundos} s`
                  : temRascunho
                    ? "rascunho salvo"
                    : "ainda não editado"}
            </span>
          )}
          <Button size="sm" variant="ghost" onClick={onFechar}>
            Fechar editor
          </Button>
        </div>
      </header>
      {conflito && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          {MSG_CONCORRENCIA}
          <Button size="sm" variant="outline" onClick={() => void carregar()}>
            Recarregar
          </Button>
        </div>
      )}
      {local && podeEditar && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs">
          Há alterações deste navegador que não chegaram a ser salvas.
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              recuperarLocal(local);
              setLocal(null);
            }}
          >
            Recuperar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLocal(null)}>
            Descartar
          </Button>
        </div>
      )}
      <FaixaDadosDesatualizados
        mudancas={mudancas}
        podeEditar={podeEditar}
        onRegerar={() => setPedirRegerar(true)}
        onComparar={() => setCompararAtual(true)}
      />
      {compararAtual && (
        <Comparacao
          gerado={gerado}
          atual={doc}
          titulo="Seu texto × versão gerada com os dados atuais"
          onFechar={() => setCompararAtual(false)}
        />
      )}
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0">
          {podeEditar ? (
            <Suspense fallback={<p className="text-sm">Carregando editor…</p>}>
              <EditorTextoTiptap
                conteudo={docParaEditor(doc)}
                versaoConteudo={versaoEditor}
                editavel
                travaLiberada={travaLiberada}
                aoMudar={mudou}
                aoBloquearTrava={() => setPedirTrava(true)}
              />
            </Suspense>
          ) : (
            <TextoLeitura doc={doc} />
          )}
        </div>
        <div className="space-y-3">
          <PainelVersoes
            versoes={versoes}
            modeloAtual={modelo.chave}
            podeEditar={podeEditar}
            onAbrir={(v) => void abrirVersao(v, false)}
            onComparar={(v) => void abrirVersao(v, true)}
            onVoltarGerada={() => setPedirRegerar(true)}
            onAbrirPdf={(v) => void abrirPdf(v)}
          />
          {aberta && (
            <div className="space-y-2">
              {aberta.comparar ? (
                <Comparacao
                  gerado={gerado}
                  atual={aberta.doc}
                  titulo={`${aberta.v.versao ? `v${aberta.v.versao}` : "Rascunho anterior"} × versão gerada`}
                  onFechar={() => setAberta(null)}
                />
              ) : (
                <>
                  <p className="text-sm font-medium">
                    {aberta.v.versao ? `v${aberta.v.versao}` : "Rascunho anterior"} (somente
                    leitura)
                  </p>
                  <TextoLeitura doc={aberta.doc} />
                  <div className="flex gap-2">
                    {podeEditar && textoValeParaModelo(aberta.v.modeloChave, modelo.chave) && (
                      <Button size="sm" variant="outline" onClick={() => usarComoBase(aberta)}>
                        Usar como base
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setAberta(null)}>
                      Fechar
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <RodapeGuardar
        podeEditar={podeEditar}
        busy={busy || salvando}
        desatualizado={desatualizado}
        conferi={conferi}
        setConferi={setConferi}
        travaAlterada={travaAlterada}
        problemas={problemas}
        onPdf={() => void baixar()}
        onGuardar={() => void guardar()}
      />
      <p className="sr-only">{docParaParagrafos(doc).length} parágrafos</p>
      <ConfirmDialog
        open={pedirTrava}
        onOpenChange={setPedirTrava}
        title="Editar cláusula travada?"
        description="Este é o texto exigido pela seguradora/Loft; mudar pode invalidar a garantia. A mudança fica registrada no histórico e a minuta recebe o selo de cláusula travada alterada."
        confirmLabel="Entendi, liberar a edição"
        onConfirm={() => {
          setTravaLiberada(true);
          toast.info("Cláusulas travadas liberadas para edição nesta sessão.");
        }}
        testId="texto-confirmar-trava"
      />
      <ConfirmDialog
        open={pedirRegerar}
        onOpenChange={setPedirRegerar}
        title="Voltar à versão gerada?"
        description="O texto é regerado do modelo com os dados atuais. A edição atual não é apagada: fica no histórico de versões."
        confirmLabel="Voltar à versão gerada"
        onConfirm={() => void regerar()}
        testId="texto-confirmar-regerar"
      />
    </section>
  );
}
