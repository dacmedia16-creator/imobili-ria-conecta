import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AVISO_SEM_TELEFONE,
  ERRO_ABRIR_WHATSAPP,
  type ContatoPar,
} from "@/lib/oportunidades-contato";
import { contatoDoEncaixe } from "@/lib/oportunidades-contato.functions";
import {
  ORDEM_NIVEL,
  faixaTexto,
  type EncaixeCaptacao,
  type Nivel,
  type OpportunityPost,
} from "@/lib/oportunidades";
import { Button } from "@/components/ui/button";

// Selos do mural (SPEC t_041fa6ab §4): 🤝 amarelo, ⭐ verde, 💡 azul-claro (parcial sem valor).
// No celular cada selo/botão tem pelo menos 44 px de altura (regra "Hub pensado para o corretor").
const SELO =
  "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold md:text-[11px]";
/** Alvo de toque no celular (≥ 44 px); no computador volta ao tamanho do selo. */
const ALVO = "min-h-11 md:min-h-0";
export const SELO_GRUPO = `${SELO} border-[#f1c86b] bg-[#fff1d6] text-[#8a5a00]`;
export const SELO_EQUIPE = `${SELO} border-emerald-300 bg-emerald-50 text-emerald-800`;
export const SELO_SEM_VALOR = `${SELO} border-sky-300 bg-sky-50 text-sky-800`;
export const ROTULO_SEM_VALOR = "Pode servir — sem faixa de valor";

export type ParGrupoTela = { post: OpportunityPost; nivel: Nivel };
export type ParEquipeTela = EncaixeCaptacao & { nivel: Nivel };

/** Uma linha da lista aberta, já na ordem do cartão. */
type Linha = { key: string; texto: string; onNao: () => void };

const valorCaptacao = (c: EncaixeCaptacao) =>
  c.valor
    ? ` · ${faixaTexto({ kind: "oferta", valor: c.valor, valor_min: null, valor_max: null })}`
    : "";

/**
 * Conteúdo do slot de encaixes do cartão: selos + lista com "não encaixa".
 * Ordem da lista (§3.4): completo → sem valor; dentro do nível, os do grupo pela postagem mais
 * recente (o servidor já manda assim) e depois as captações da equipe.
 */
export function Encaixes({
  post,
  grupo,
  equipe,
  onNaoEncaixa,
  contatos,
}: {
  post: OpportunityPost;
  grupo: ParGrupoTela[];
  equipe: ParEquipeTela[];
  onNaoEncaixa: (post: OpportunityPost, targetId: string) => void;
  /** F2: só os pares de que a pessoa é parte (por id da linha). Ausente = sem botão. */
  contatos?: Record<string, ContatoPar>;
}) {
  const [aberto, setAberto] = useState(false);
  if (grupo.length === 0 && equipe.length === 0) return null;
  const procura = post.kind === "procura";
  const completosGrupo = grupo.filter((g) => g.nivel === "completo");
  const completosEquipe = equipe.filter((c) => c.nivel === "completo");
  const semValor = grupo.length + equipe.length - completosGrupo.length - completosEquipe.length;
  const alterna = () => setAberto((x) => !x);

  const linhas: (Linha & { ordem: number })[] = [
    ...grupo.map((g, i) => ({
      ordem: ORDEM_NIVEL[g.nivel] * 10_000 + i,
      key: g.post.id,
      texto:
        g.nivel === "sem_valor"
          ? `💡 ${g.post.kind === "oferta" ? "Oferta" : "Procura"} de ${g.post.corretor} · ${g.post.bairro ?? "—"} · ${faixaTexto(g.post)} · sem faixa de valor`
          : `🤝 ${g.post.kind === "oferta" ? "Oferta" : "Procura"} de ${g.post.corretor} · ${g.post.bairro ?? "—"} · ${faixaTexto(g.post)}`,
      // O par é sempre gravado como procura → alvo, para valer nos dois cartões.
      onNao: () => (procura ? onNaoEncaixa(post, g.post.id) : onNaoEncaixa(g.post, post.id)),
    })),
    ...equipe.map((c, i) => ({
      ordem: ORDEM_NIVEL[c.nivel] * 10_000 + 5_000 + i,
      key: c.id,
      texto:
        c.nivel === "sem_valor"
          ? `💡 Captação de ${c.captor_nome} · ${c.bairro ?? c.municipio ?? "—"}${valorCaptacao(c)} · sem faixa de valor`
          : `⭐ Captação de ${c.captor_nome} · ${c.bairro ?? c.municipio ?? "—"}${valorCaptacao(c)}`,
      onNao: () => onNaoEncaixa(post, c.id),
    })),
  ].sort((a, b) => a.ordem - b.ordem);

  return (
    <>
      <div className="flex flex-wrap gap-1.5 pt-1">
        {completosGrupo.length > 0 && (
          <button type="button" onClick={alterna} className={`${SELO_GRUPO} ${ALVO}`}>
            🤝 possível encaixe ({completosGrupo.length})
          </button>
        )}
        {completosEquipe.length > 0 && (
          <button type="button" onClick={alterna} className={`${SELO_EQUIPE} ${ALVO}`}>
            ⭐ encaixe com captação da equipe ({completosEquipe.length})
          </button>
        )}
        {semValor > 0 && (
          <button type="button" onClick={alterna} className={`${SELO_SEM_VALOR} ${ALVO}`}>
            💡 {ROTULO_SEM_VALOR} ({semValor})
          </button>
        )}
      </div>
      {grupo.length > 0 && !aberto && (
        <div className="text-xs text-muted-foreground">
          ↳{" "}
          {grupo
            .map(
              ({ post: g }) =>
                `${g.corretor} (${g.bairro ?? "—"}${g.valor ? `, ${faixaTexto(g)}` : ""})`,
            )
            .join("; ")}
        </div>
      )}
      {aberto && (
        <ul className="space-y-1 border-t pt-2 text-xs" data-testid="lista-encaixes">
          {linhas.map((l) => (
            <Par
              key={l.key}
              texto={l.texto}
              onNao={l.onNao}
              contato={contatos?.[l.key]}
              postId={post.id}
              targetId={l.key}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function Par({
  texto,
  onNao,
  contato,
  postId,
  targetId,
}: {
  texto: string;
  onNao: () => void;
  contato?: ContatoPar;
  postId: string;
  targetId: string;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-2">
      <span className="min-w-0 break-words">{texto}</span>
      <span className="flex flex-wrap items-center gap-x-1">
        {contato && <FalarCom contato={contato} postId={postId} targetId={targetId} />}
        <Button
          size="sm"
          variant="ghost"
          className="min-h-11 px-2 text-xs text-muted-foreground md:h-6 md:min-h-0 md:text-[11px]"
          onClick={onNao}
        >
          🚫 Não encaixa
        </Button>
      </span>
    </li>
  );
}

/**
 * Abre a aba NOVA já no toque (antes da resposta do servidor), porque o navegador do celular só
 * deixa abrir aba dentro do gesto; depois da espera da rede ele bloquearia. A aba nasce em branco
 * e sem ligação com o mural (opener = null); quando a URL chega, ela vai para o wa.me. O mural
 * nunca é trocado de página. null = o navegador barrou até no toque.
 */
function abrirAbaEmBranco(): Window | null {
  try {
    const w = window.open("", "_blank");
    if (w) w.opener = null;
    return w;
  } catch {
    return null;
  }
}
function fecharAba(w: Window | null) {
  try {
    w?.close();
  } catch {
    /* já fechada */
  }
}

/**
 * Botão "💬 Falar com {nome}" (F2, SPEC §3.6/§4): só aparece nos pares de que a pessoa é parte
 * (o servidor manda `contatos` só para esses). O telefone é buscado NO CLIQUE; a tela nunca o
 * guarda: recebe a URL pronta do wa.me e abre na aba aberta no toque.
 * Estados: normal / abrindo / sem telefone / erro (toast) / bloqueado (link "Abrir WhatsApp",
 * que abre em nova aba no toque seguinte, sem tirar a pessoa do mural).
 */
function FalarCom({
  contato,
  postId,
  targetId,
}: {
  contato: ContatoPar;
  postId: string;
  targetId: string;
}) {
  const buscar = useServerFn(contatoDoEncaixe);
  const [estado, setEstado] = useState<"normal" | "abrindo" | "sem_telefone">(
    contato.status === "grupo" ? "sem_telefone" : "normal",
  );
  const [linkBloqueado, setLinkBloqueado] = useState<string | null>(null);
  if (estado === "sem_telefone")
    return (
      <span className="px-2 text-xs text-muted-foreground" role="status">
        {AVISO_SEM_TELEFONE}
      </span>
    );
  if (linkBloqueado)
    return (
      <a
        href={linkBloqueado}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setLinkBloqueado(null)}
        className="inline-flex min-h-11 items-center rounded-md border border-emerald-300 px-3 text-xs font-semibold text-emerald-800 md:min-h-7 md:text-[11px]"
      >
        💬 Abrir WhatsApp com {contato.nome}
      </a>
    );
  async function falar() {
    const aba = abrirAbaEmBranco();
    setEstado("abrindo");
    try {
      const r = await buscar({ data: { postId, targetId } });
      if (r.status === "ok") {
        if (aba && !aba.closed) aba.location.href = r.url;
        else setLinkBloqueado(r.url);
        setEstado("normal");
      } else {
        fecharAba(aba); // sem aba órfã
        setEstado("sem_telefone");
      }
    } catch {
      fecharAba(aba); // sem aba órfã
      toast.error(ERRO_ABRIR_WHATSAPP);
      setEstado("normal");
    }
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="min-h-11 px-3 text-xs font-semibold text-emerald-800 md:h-7 md:min-h-0 md:text-[11px]"
      disabled={estado === "abrindo"}
      onClick={() => void falar()}
    >
      {estado === "abrindo" ? "Abrindo…" : `💬 Falar com ${contato.nome}`}
    </Button>
  );
}
