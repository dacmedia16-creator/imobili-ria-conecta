import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import {
  adicionarTestemunhaExtra,
  candidatosExtra,
  extrasProblemas,
  removerTestemunhaExtra,
  testemunhaExtraErros,
  type CandidatoExtra,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";

type Passo = "fechado" | "escolher" | "sistema" | "digitar";

/**
 * Confirmação antes de remover uma testemunha extra (SPEC t_1877a57d §4, item 4; decisão P4: confirmar,
 * sem "Desfazer"). Mesmo texto na tela e no teste. A digitada avisa que, para voltar, é preciso digitar
 * de novo (o e-mail não fica guardado na tela).
 */
export const TEXTO_REMOVER_TESTEMUNHA_CADASTRADA = (nome: string) =>
  `Remover ${nome} da lista de quem vai assinar?`;
export const TEXTO_REMOVER_TESTEMUNHA_DIGITADA = (nome: string) =>
  `Remover ${nome} da lista de quem vai assinar? Para voltar, será preciso digitar o nome e o e-mail de novo.`;
export const textoConfirmarRemoverTestemunha = (x: { nome: string; origem: string }) =>
  x.origem === "usuario"
    ? TEXTO_REMOVER_TESTEMUNHA_CADASTRADA(x.nome)
    : TEXTO_REMOVER_TESTEMUNHA_DIGITADA(x.nome);

/**
 * "Mais testemunhas" da captação (t_e0053841): além das testemunhas 1 e 2, quem gere pode pôr mais
 * gente — pessoa do sistema (sem digitar nada) ou digitada na hora (só nome completo + e-mail). Elas
 * assinam pela Clicksign e não saem no PDF. A tela nunca mostra o e-mail delas depois de salvar.
 * Quem só acompanha vê só os nomes. O banco confere tudo de novo.
 */
export function TestemunhasExtras({
  db,
  captureId,
  testemunhas,
  podeTrocar,
  onChange,
}: {
  db: SupabaseClient;
  captureId: string;
  testemunhas: TestemunhasCaptacao;
  /** Captação antes da assinatura e sem envelope ativo (o banco confere de novo). */
  podeTrocar: boolean;
  onChange: (t: TestemunhasCaptacao | null) => void;
}) {
  const t = testemunhas;
  const extras = t.extras ?? [];
  const max = t.extrasMax ?? 10;
  const gerir = t.podeGerir && podeTrocar;
  const travado = t.podeGerir && !podeTrocar;
  const [passo, setPasso] = useState<Passo>("fechado");
  const [busy, setBusy] = useState(false);
  const [lista, setLista] = useState<CandidatoExtra[] | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [tocado, setTocado] = useState(false);
  const [erroBanco, setErroBanco] = useState<string | null>(null);

  useEffect(() => {
    setPasso("fechado");
    setLista(null);
  }, [captureId]);

  const fechar = () => {
    setPasso("fechado");
    setBusca("");
    setNome("");
    setEmail("");
    setTocado(false);
    setErroBanco(null);
  };

  const carregarLista = async () => {
    setLista(null);
    setErroLista(null);
    try {
      setLista(await candidatosExtra(db, captureId));
    } catch (e) {
      setErroLista(errorMessage(e, "Não foi possível carregar as pessoas do sistema"));
    }
  };

  const salvar = async (p: { userId: string } | { nome: string; email: string }) => {
    setBusy(true);
    setErroBanco(null);
    try {
      onChange(await adicionarTestemunhaExtra(db, captureId, p));
      toast.success("Testemunha adicionada.");
      fechar();
    } catch (e) {
      // Fica na tela (com saída): corrigir e salvar de novo, ou escolher outra pessoa.
      setErroBanco(errorMessage(e, "Não foi possível adicionar a testemunha"));
    } finally {
      setBusy(false);
    }
  };

  const remover = async (x: { id: string; nome: string; origem: string }) => {
    // Voltar/Cancelar na confirmação: nada muda e nada é chamado.
    if (!window.confirm(textoConfirmarRemoverTestemunha(x))) return;
    setBusy(true);
    try {
      onChange(await removerTestemunhaExtra(db, captureId, x.id));
      toast.success("Testemunha removida.");
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível remover a testemunha"));
    } finally {
      setBusy(false);
    }
  };

  const filtrados = useMemo(() => {
    if (!t.aplica) return [];
    const q = busca.trim().toLowerCase();
    return (lista ?? []).filter((c) => !q || c.nome.toLowerCase().includes(q));
  }, [lista, busca, t.aplica]);
  const erros = testemunhaExtraErros({ nome, email });
  const problemas = extrasProblemas(t);

  // Extras assinam só pela Clicksign: imobiliária sem Clicksign na captação não vê o bloco.
  if (!t.aplica) return null;
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="testemunhas-extras">
      <p className="font-medium">Mais testemunhas</p>
      {extras.length === 0 ? (
        <p className="text-muted-foreground" data-testid="extras-vazio">
          Sem testemunhas extras.
        </p>
      ) : (
        <ul className="space-y-1" data-testid="extras-lista">
          {extras.map((x, i) => (
            <li key={x.id} className="flex min-h-11 flex-wrap items-center gap-2">
              <span>
                Testemunha {i + 3}: {x.nome || "sem nome"}
              </span>
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                {x.origem === "usuario" ? "Cadastrada" : "Digitada"}
              </span>
              {gerir && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-11"
                  disabled={busy}
                  aria-label={`Remover ${x.nome}`}
                  onClick={() => void remover(x)}
                >
                  Remover
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {problemas.length > 0 && (
        <ul
          role="status"
          className="list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-6 pr-3 text-amber-900"
        >
          {problemas.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {travado && (
        <p className="text-muted-foreground" data-testid="extras-travado">
          Contrato já enviado: não dá mais para mudar as testemunhas.
        </p>
      )}
      {gerir && passo === "fechado" && (
        <>
          <Button
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            disabled={busy || extras.length >= max}
            onClick={() => setPasso("escolher")}
          >
            + Adicionar testemunha
          </Button>
          <p className="text-xs text-muted-foreground">
            {extras.length >= max
              ? `Já são ${max} testemunhas extras, o máximo por captação.`
              : "Elas recebem o link da assinatura no e-mail. Não precisa de CPF."}
          </p>
        </>
      )}
      {gerir && passo === "escolher" && (
        <div className="grid gap-2 sm:grid-cols-3" data-testid="extras-escolher">
          <Button
            className="min-h-11"
            onClick={() => {
              setPasso("sistema");
              void carregarLista();
            }}
          >
            Pessoa do sistema
          </Button>
          <Button className="min-h-11" variant="outline" onClick={() => setPasso("digitar")}>
            Digitar na hora
          </Button>
          <Button className="min-h-11" variant="ghost" onClick={fechar}>
            Cancelar
          </Button>
        </div>
      )}
      {gerir && passo === "sistema" && (
        <div className="space-y-2" data-testid="extras-sistema">
          <Label htmlFor="extras-busca">Buscar pelo nome</Label>
          <Input
            id="extras-busca"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            disabled={busy}
          />
          {erroLista ? (
            <div role="alert" className="space-y-2 text-amber-900">
              <p>{erroLista}</p>
              <Button
                size="sm"
                className="min-h-11"
                variant="outline"
                onClick={() => void carregarLista()}
              >
                Tentar de novo
              </Button>
            </div>
          ) : lista === null ? (
            <p className="text-muted-foreground">Carregando…</p>
          ) : filtrados.length === 0 ? (
            <p className="text-muted-foreground">Ninguém encontrado. Use “Digitar na hora”.</p>
          ) : (
            <ul className="max-h-64 space-y-1 overflow-y-auto">
              {filtrados.map((c) => (
                <li key={c.id}>
                  <Button
                    variant="outline"
                    className="min-h-11 w-full justify-start whitespace-normal text-left"
                    disabled={busy || !c.ok}
                    onClick={() => void salvar({ userId: c.id })}
                  >
                    {c.nome}
                    {c.ok ? "" : ` — falta ${c.falta ?? "cadastro"}`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {erroBanco && (
            <p role="alert" className="text-amber-900">
              {erroBanco}
            </p>
          )}
          <Button size="sm" variant="ghost" className="min-h-11" disabled={busy} onClick={fechar}>
            Cancelar
          </Button>
        </div>
      )}
      {gerir && passo === "digitar" && (
        <form
          className="grid gap-2"
          data-testid="extras-digitar"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTocado(true);
            if (erros.length) return;
            void salvar({ nome, email });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="extra-nome">Nome completo</Label>
            <Input
              id="extra-nome"
              autoComplete="off"
              maxLength={200}
              value={nome}
              disabled={busy}
              onChange={(e) => setNome(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="extra-email">E-mail (recebe o link da assinatura)</Label>
            <Input
              id="extra-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              maxLength={254}
              value={email}
              disabled={busy}
              onChange={(e) => setEmail(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              O link da assinatura vai para este e-mail. Confira com a própria pessoa.
            </p>
          </div>
          {tocado && erros.length > 0 && (
            <p role="alert" className="text-amber-900">
              Falta: {erros.join(", ")}.
            </p>
          )}
          {erroBanco && (
            <p role="alert" className="text-amber-900">
              {erroBanco}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11" disabled={busy}>
              Salvar testemunha
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={busy}
              onClick={fechar}
            >
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
