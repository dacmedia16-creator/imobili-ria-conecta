// Página pública do link individual da PRÉ-APROVAÇÃO da locação (sem login). Mesmo visual aprovado do link da
// Documentação (t_6fafa9be), escopo próprio (t_b2ce1207): só mostra a parte do token (locatário ou fiador), nada de
// valores da negociação. Os campos seguem a garantia ATUAL da locação; tudo passa por server functions que validam
// o token no banco.
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AnexoMultiplo } from "@/components/locacao/AnexoMultiplo";
import { TOKEN_LINK_RE } from "@/lib/locacao-links";
import {
  extensaoDoc,
  faltaComprovanteRenda,
  faltasParte,
  MAX_ARQUIVOS_DOC,
  MAX_ARQUIVOS_RENDA,
  msgComprovanteRenda,
  reaisParaBanco,
  reaisParaTela,
  rendaTipoLabel,
  rendaTiposDe,
  separarArquivosLink,
  TAMANHO_MAX_DOC,
  type Garantia,
  type RendaTipo,
} from "@/lib/locacao";
import { supabase } from "@/integrations/supabase/client";
import {
  descartarArquivoLinkPreLocacao,
  enviarLinkPreLocacao,
  lerLinkPreLocacao,
  prepararArquivoLinkPreLocacao,
  registrarArquivoLinkPreLocacao,
  salvarLinkPreLocacao,
  type PreLinkResult,
} from "@/lib/locacao-pre-links.functions";
import { mensagemErro } from "@/lib/errors";
import { enviarArquivoConvite } from "@/lib/locacao-convite-envio";

type Campo = { k: string; label: string; tipo?: "date" | "email" | "tel" | "reais" | "cpf" };
const CAMPOS: Record<"locatario" | "fiador", Campo[]> = {
  locatario: [
    { k: "cpf", label: "CPF", tipo: "cpf" },
    { k: "nome", label: "Nome completo" },
    { k: "nascimento", label: "Data de nascimento", tipo: "date" },
    { k: "telefone", label: "Telefone", tipo: "tel" },
    { k: "email", label: "E-mail", tipo: "email" },
    { k: "renda", label: "Renda mensal (R$)", tipo: "reais" },
  ],
  fiador: [
    { k: "nome", label: "Nome completo" },
    { k: "cpf", label: "CPF", tipo: "cpf" },
    { k: "renda", label: "Renda mensal (R$)", tipo: "reais" },
    { k: "matricula", label: "Número da matrícula do imóvel" },
  ],
};
/** t_97233feb: aviso de arquivos que não couberam no limite (o texto vira nó React: nomes sempre escapados). */
const textoNaoAceitos = (nomes: string[]) =>
  `Atenção: ${nomes.length} ${nomes.length === 1 ? "arquivo não foi aceito" : "arquivos não foram aceitos"} porque o limite é de ${MAX_ARQUIVOS_DOC} arquivos: ${nomes.join(", ")}. O resto foi enviado. Fale com o corretor para ele incluir o que faltou.`;
const dia = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export const Route = createFileRoute("/locacao-pre/$token")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Pré-aprovação da locação" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});

function Page() {
  const { token } = Route.useParams();
  const [dados, setDados] = useState<PreLinkResult | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(false);
  const [carregando, setCarregando] = useState(true);
  // t_97233feb: nomes que não couberam no limite, vindos da resposta do envio (ao reabrir, vêm do ler).
  const [descartadosEnvio, setDescartadosEnvio] = useState<string[] | null>(null);
  const valido = TOKEN_LINK_RE.test(token);

  const aplicar = (r: PreLinkResult, comForm: boolean) => {
    setDados(r);
    if (comForm) {
      const d = { ...(r.dados ?? {}) };
      if (d.renda) d.renda = reaisParaTela(d.renda);
      setForm(d);
    }
  };
  const atualizar = async () => {
    const r = valido ? await lerLinkPreLocacao({ data: { token } }) : { ok: false };
    if (r.ok) aplicar(r, false);
    else setErro(true);
  };
  useEffect(() => {
    let ativo = true;
    if (!valido) {
      setErro(true);
      setCarregando(false);
      return;
    }
    void lerLinkPreLocacao({ data: { token } })
      .then((r) => {
        if (!ativo) return;
        if (r.ok) aplicar(r, true);
        else setErro(true);
        setCarregando(false);
      })
      .catch(() => {
        if (ativo) {
          setErro(true);
          setCarregando(false);
        }
      });
    return () => {
      ativo = false;
    };
  }, [token, valido]);

  const parte = dados?.parte === "fiador" ? "fiador" : "locatario";
  const campos = CAMPOS[parte].filter((c) => c.k !== "renda" || dados?.pede_renda);
  // t_e5abad95: caução — comprovante de renda (holerites OU extratos + 1 a 3 arquivos).
  const pedeComprovante = !!dados?.pede_comprovante_renda;
  // Decisão de Denis 03/12: locatário PJ escolhe extratos da empresa OU balanço/DRE.
  const pessoa = dados?.locatario_pj ? "pj" : "pf";
  const tipos = rendaTiposDe(pessoa);
  const rendaTipo: RendaTipo | null = tipos.includes(form.renda_tipo as RendaTipo)
    ? (form.renda_tipo as RendaTipo)
    : null;
  // Cada link é de UMA parte (locatário = comprovante de renda; fiador = matrícula) e `arquivos` lista só os dela.
  // Mesmo assim cada seção recebe apenas a sua lista, e o limite/contador é por campo.
  const { renda: arquivosRenda, matricula: arquivosMat } = separarArquivosLink(dados);
  const nArquivos = arquivosRenda.length;
  const jaAnexados = Math.max(0, dados?.ja_anexados ?? 0);
  const naoAceitos = descartadosEnvio ?? dados?.nao_aceitos ?? [];
  const banco = (): Record<string, string> => ({
    ...Object.fromEntries(
      campos.map((c) => [
        c.k,
        c.tipo === "reais" ? reaisParaBanco(form[c.k] ?? "") : (form[c.k] ?? "").trim(),
      ]),
    ),
    ...(pedeComprovante ? { renda_tipo: rendaTipo ?? "" } : {}),
  });
  // Mesma regra do banco (locacao_pre_parte_faltando + locacao_pre_link_enviar), pela garantia ATUAL da locação.
  const faltas = dados
    ? [
        ...faltasParte(parte, (dados.garantia ?? "seguro_fianca") as Garantia, banco()),
        ...(faltaComprovanteRenda({
          exigido: pedeComprovante,
          tipo: rendaTipo,
          arquivos: nArquivos,
          pessoa,
        })
          ? [msgComprovanteRenda(pessoa)]
          : []),
      ]
    : [];

  const agir = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(mensagemErro(e, "Não foi possível concluir. Tente novamente."));
    } finally {
      setBusy(false);
    }
  };
  const salvar = async (aviso = true) => {
    const reaisRuins = campos.filter(
      (c) => c.tipo === "reais" && (form[c.k] ?? "").trim() && !reaisParaBanco(form[c.k] ?? ""),
    );
    if (reaisRuins.length) throw new Error("Informe a renda em reais, por exemplo 7.800,00.");
    const r = await salvarLinkPreLocacao({ data: { token, dados: banco() } });
    if (!r.ok) throw new Error("Link indisponível ou dado inválido. Confira e tente de novo.");
    if (aviso) toast.success("Rascunho salvo");
  };
  const upload = (arquivo?: File) => {
    if (!arquivo) return;
    void agir(async () => {
      const ext = extensaoDoc(arquivo.name);
      if (!ext || arquivo.size > TAMANHO_MAX_DOC)
        throw new Error("Envie PDF ou imagem de até 16 MB.");
      // F2: upload que falha descarta a reserva pelo selo (senão a ficha fica ocupada).
      await enviarArquivoConvite({
        preparar: () => prepararArquivoLinkPreLocacao({ data: { token, ext } }),
        subir: (path, t) =>
          supabase.storage
            .from("locacao-documentos")
            .uploadToSignedUrl(path, t, arquivo, { contentType: arquivo.type || undefined }),
        registrar: (path, selo) =>
          registrarArquivoLinkPreLocacao({
            data: { token, path, nome: arquivo.name.slice(0, 200), selo },
          }),
        descartar: (path, selo) => descartarArquivoLinkPreLocacao({ data: { token, path, selo } }),
      });
      await atualizar();
      toast.success(parte === "fiador" ? "Matrícula recebida" : "Arquivo recebido");
    });
  };
  const enviar = () => {
    if (faltas.length) {
      toast.error(`Falta preencher: ${faltas.join(", ")}.`);
      return;
    }
    if (!window.confirm("Depois de enviar, você não poderá mais editar. Enviar ao corretor?"))
      return;
    void agir(async () => {
      await salvar(false);
      const r = await enviarLinkPreLocacao({ data: { token } });
      if (!r.ok)
        throw new Error(
          r.faltando?.length
            ? `Falta preencher: ${r.faltando.join(", ")}.`
            : "Link indisponível. Peça um novo ao corretor.",
        );
      const nao = Array.isArray(r.nao_aceitos)
        ? r.nao_aceitos.filter((n) => typeof n === "string")
        : [];
      setDescartadosEnvio(nao);
      await atualizar();
      toast.success("Enviado ao corretor");
      if (nao.length) toast.warning(textoNaoAceitos(nao));
    });
  };
  const nomeParte = parte === "fiador" ? "Fiador" : "Locatário";

  return (
    <div className="min-h-dvh bg-slate-100 text-slate-900 sm:px-3 sm:py-6">
      <main className="mx-auto max-w-xl overflow-hidden bg-white shadow-sm sm:rounded-xl">
        <header className="bg-[#003DA5] px-5 py-6 text-white">
          <p className="text-xs font-semibold tracking-widest opacity-80">MAX · LOCAÇÃO</p>
          <h1 className="mt-1 text-2xl font-bold">Pré-aprovação da locação</h1>
          <p className="mt-1 text-sm opacity-90">
            {dados
              ? `Formulário individual do ${nomeParte.toLowerCase()}. Seus dados seguem primeiro ao corretor.`
              : "Formulário individual. Seus dados seguem primeiro ao corretor."}
          </p>
        </header>
        <div className="space-y-5 p-5">
          {carregando && <p role="status">Carregando…</p>}
          {erro && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
              Link indisponível ou vencido. Peça um novo link ao seu corretor.
            </p>
          )}
          {dados && !erro && (
            <>
              <span className="inline-block rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold text-[#003DA5]">
                {nomeParte} ·{" "}
                {dados.status === "enviado"
                  ? "enviado"
                  : `link válido até ${dados.expira_em ? dia(dados.expira_em) : "—"}`}
              </span>
              {dados.status === "enviado" ? (
                <section role="status" className="space-y-3 text-center">
                  <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-2xl text-emerald-700">
                    ✓
                  </div>
                  <h2 className="text-xl font-bold">Enviado ao corretor</h2>
                  <p className="text-sm text-slate-600">
                    Recebemos seus dados. O corretor vai conferir e enviar para a pré-aprovação.
                    Para correções, fale com ele ou peça um novo link.
                  </p>
                  {naoAceitos.length > 0 && (
                    <p
                      role="alert"
                      data-testid="pre-link-nao-aceitos"
                      className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-left text-sm font-medium text-amber-900"
                    >
                      Atenção: {naoAceitos.length}{" "}
                      {naoAceitos.length === 1
                        ? "arquivo não foi aceito"
                        : "arquivos não foram aceitos"}{" "}
                      porque o limite é de {MAX_ARQUIVOS_DOC} arquivos: {naoAceitos.join(", ")}. O
                      resto foi enviado. Fale com o corretor para ele incluir o que faltou.
                    </p>
                  )}
                </section>
              ) : (
                <>
                  <section className="space-y-4">
                    <div>
                      <h2 className="text-lg font-bold">Preencha seus dados</h2>
                      <p className="text-sm text-slate-600">
                        {pedeComprovante
                          ? "Somente sua parte é exibida aqui. O único documento pedido agora é o comprovante de renda."
                          : "Somente sua parte é exibida aqui. Nenhum documento é obrigatório agora."}
                      </p>
                    </div>
                    {campos.map((c) => (
                      <div key={c.k} className="space-y-1">
                        <Label htmlFor={c.k}>{c.label}</Label>
                        <Input
                          id={c.k}
                          type={c.tipo === "date" ? "date" : c.tipo === "email" ? "email" : "text"}
                          inputMode={
                            c.tipo === "reais"
                              ? "decimal"
                              : c.tipo === "cpf"
                                ? "numeric"
                                : c.tipo === "tel"
                                  ? "tel"
                                  : undefined
                          }
                          placeholder={
                            c.tipo === "reais"
                              ? "0,00"
                              : c.tipo === "cpf"
                                ? "000.000.000-00"
                                : undefined
                          }
                          maxLength={c.tipo === "cpf" ? 14 : 200}
                          value={form[c.k] ?? ""}
                          onChange={(e) => setForm((f) => ({ ...f, [c.k]: e.target.value }))}
                        />
                      </div>
                    ))}
                  </section>
                  {pedeComprovante && (
                    <section className="space-y-2" data-testid="pre-link-comprovante-renda">
                      <h2 className="text-lg font-bold">
                        {pessoa === "pj"
                          ? "Comprovante de renda da empresa"
                          : "Comprovante de renda"}
                      </h2>
                      <p className="text-sm text-slate-600">
                        Escolha um e anexe de 1 a {MAX_ARQUIVOS_RENDA} arquivos (PDF ou imagem). Se
                        tudo estiver num PDF só, basta ele.
                      </p>
                      <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
                        {tipos.map((t) => (
                          <label
                            key={t}
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-3 text-sm font-medium ${
                              rendaTipo === t ? "border-[#003DA5] bg-blue-50" : "border-slate-200"
                            }`}
                          >
                            <input
                              type="radio"
                              name="renda_tipo"
                              value={t}
                              checked={rendaTipo === t}
                              onChange={() => setForm((f) => ({ ...f, renda_tipo: t }))}
                            />
                            {rendaTipoLabel(t, pessoa)}
                          </label>
                        ))}
                      </div>
                      <div className="rounded-lg border border-blue-100 p-3 text-sm">
                        {arquivosRenda.map((n, i) => (
                          <p key={`${n}-${i}`} className="font-semibold text-slate-800">
                            ✓ {n}
                          </p>
                        ))}
                        <div className={arquivosRenda.length ? "mt-2" : ""}>
                          <AnexoMultiplo
                            testid="link-renda"
                            total={arquivosRenda.length}
                            jaAnexados={jaAnexados}
                            disabled={busy}
                            onArquivo={upload}
                            className="text-xs text-slate-500"
                          />
                        </div>
                      </div>
                    </section>
                  )}
                  {dados.anexo_matricula && (
                    <section className="space-y-2">
                      <h2 className="text-lg font-bold">Matrícula do imóvel (opcional)</h2>
                      <div className="rounded-lg border border-blue-100 p-3 text-sm">
                        {arquivosMat.map((n, i) => (
                          <p key={`${n}-${i}`} className="font-semibold text-slate-800">
                            ✓ {n}
                          </p>
                        ))}
                        <div className={arquivosMat.length ? "mt-2" : ""}>
                          <AnexoMultiplo
                            testid="link-matricula"
                            total={arquivosMat.length}
                            jaAnexados={jaAnexados}
                            disabled={busy}
                            onArquivo={upload}
                            className="text-xs text-slate-500"
                          />
                        </div>
                      </div>
                    </section>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" disabled={busy} onClick={() => void agir(salvar)}>
                      Salvar rascunho
                    </Button>
                    <Button disabled={busy} onClick={enviar}>
                      Enviar ao corretor
                    </Button>
                  </div>
                  {faltas.length > 0 && (
                    <p className="text-xs text-slate-500" data-testid="pre-link-faltas">
                      Falta preencher: {faltas.join(", ")}.
                    </p>
                  )}
                  <p className="text-xs text-slate-500">
                    Após enviar, somente o corretor poderá corrigir ou emitir outro link.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
