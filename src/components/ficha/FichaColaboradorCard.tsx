/**
 * Card somente leitura com a ficha de UM colaborador (t_02c8d570).
 * Mostra só o que a tela "Ficha dos colaboradores" já recebeu para a linha: sem consulta nova,
 * sem edição. Fecha com o X, Esc e clique fora (Dialog do shadcn/Radix).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { FileDown, X } from "lucide-react";
import { Pill } from "@/components/visual/base";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  dataBr,
  dataHoraSp,
  filhosComFaixas,
  fotoValida,
  iniciaisNome,
  rotuloPapeis,
  textoPendencias,
  type Colaborador,
} from "@/lib/ficha-colaborador";
import { textoComemora } from "@/lib/data-nascimento";

const VAZIO = "—";
const ou = (v: string | null | undefined) => (v && v.trim() ? v : VAZIO);

export function FichaColaboradorCard({
  colaborador: c,
  labels,
  onClose,
  onPdf,
  gerandoPdf,
}: {
  colaborador: Colaborador | null;
  labels: Record<string, string>;
  onClose: () => void;
  onPdf?: (c: Colaborador) => void;
  gerandoPdf?: boolean;
}) {
  return (
    <Dialog open={!!c} onOpenChange={(aberto) => !aberto && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="ficha-card">
        {c && (
          <>
            <DialogHeader className="pr-8 text-left">
              <div className="flex min-w-0 items-center gap-3">
                <FotoAmpliavel colaborador={c}>
                  <Avatar className="h-14 w-14 border" data-testid="ficha-card-avatar">
                    <AvatarImage
                      src={fotoValida(c.avatar_url)}
                      alt={c.nome}
                      className="object-cover"
                    />
                    <AvatarFallback
                      className="bg-primary/10 text-base font-semibold text-primary"
                      role="img"
                      aria-label={c.nome}
                    >
                      {iniciaisNome(c.nome)}
                    </AvatarFallback>
                  </Avatar>
                </FotoAmpliavel>
                <div className="min-w-0 flex-1">
                  <DialogTitle className="break-words">{c.nome}</DialogTitle>
                  <DialogDescription className="break-all">{ou(c.email)}</DialogDescription>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {c.completa ? (
                  <Pill tom="green">Ficha completa</Pill>
                ) : (
                  <Pill tom="amber">Ficha pendente</Pill>
                )}
                {c.cadastro_pendente.length ? (
                  <Pill tom="amber">Cadastro pendente</Pill>
                ) : (
                  <Pill tom="green">Cadastro completo</Pill>
                )}
              </div>
            </DialogHeader>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Secao titulo="Dados gerais">
                <Item rotulo="Papel">{ou(rotuloPapeis(c.papeis, labels))}</Item>
                <Item rotulo="Equipe">{ou(c.equipes.join(", "))}</Item>
                <Item rotulo="Nascimento">{ou(dataBr(c.data_nascimento))}</Item>
                <Item rotulo="Comemora aniversário">
                  {ou(textoComemora(c.comemora_aniversario))}
                </Item>
                <Item rotulo="Pendências do cadastro">
                  {c.cadastro_pendente.length ? (
                    <span className="text-amber-700 dark:text-amber-400">
                      {textoPendencias(c.cadastro_pendente)}
                    </span>
                  ) : (
                    "Nenhuma"
                  )}
                </Item>
                <Item rotulo="Religião">{ou(c.religiao)}</Item>
              </Secao>

              <Secao titulo="Família e saúde">
                <Item rotulo="Filhos">{ou(filhosComFaixas(c))}</Item>
                <Item rotulo="Plano de saúde">
                  {c.tem_plano_saude == null
                    ? VAZIO
                    : c.tem_plano_saude
                      ? ou(c.plano_saude)
                      : "Não tem"}
                </Item>
                <Item rotulo="Hospital de preferência">{ou(c.hospital_preferencia)}</Item>
              </Secao>

              <Secao titulo="Contato de emergência">
                <Item rotulo="Nome">{ou(c.emergencia_nome)}</Item>
                <Item rotulo="Parentesco">{ou(c.emergencia_parentesco)}</Item>
                <Item rotulo="Telefone">{ou(c.emergencia_telefone)}</Item>
              </Secao>

              <Secao titulo="Ficha">
                <Item rotulo="Preenchida em">{ou(dataHoraSp(c.preenchida_em))}</Item>
                <Item rotulo="Atualizada em">{ou(dataHoraSp(c.updated_at))}</Item>
              </Secao>
            </div>

            {onPdf && (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  data-testid="ficha-card-pdf"
                  onClick={() => onPdf(c)}
                  disabled={gerandoPdf}
                >
                  <FileDown className="h-4 w-4" aria-hidden />
                  {gerandoPdf ? "Gerando…" : "PDF desta ficha"}
                </Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Foto ampliável (F2, t_edd1cdfe; SPEC t_76608e99 §6). Com foto http(s) válida, a foto pequena vira um botão que
 * abre a foto grande por cima do cartão (segundo Dialog do Radix, aninhado). Fecha pelo X, por Esc ou ao tocar fora
 * da foto; fechar a foto não fecha o cartão e o foco volta para a foto pequena. Sem foto (ou URL não http) não é
 * botão. Foto que não carrega mostra as iniciais e "Não foi possível abrir a foto.". Usa a mesma URL que o cartão
 * já mostra: nenhuma consulta nova.
 */
function FotoAmpliavel({
  colaborador: c,
  children,
}: {
  colaborador: Colaborador;
  children: ReactNode;
}) {
  const url = fotoValida(c.avatar_url);
  const [aberta, setAberta] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  // Outra pessoa no cartão (ou outra foto) começa do zero.
  useEffect(() => {
    setAberta(false);
    setFalhou(false);
  }, [c.user_id, url]);

  if (!url) return <>{children}</>;
  return (
    <>
      <button
        ref={botao}
        type="button"
        data-testid="ficha-card-foto-ampliar"
        aria-label={`Ampliar foto de ${c.nome}`}
        title="Ampliar foto"
        aria-haspopup="dialog"
        className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        onClick={() => {
          setFalhou(false);
          setAberta(true);
        }}
      >
        {children}
      </button>
      <DialogPrimitive.Root open={aberta} onOpenChange={setAberta}>
        <DialogPortal>
          <DialogOverlay className="z-[60] bg-black/90" />
          <DialogPrimitive.Content
            data-testid="ficha-foto-grande"
            aria-describedby={undefined}
            // Tela inteira: o fundo escuro é a própria área do diálogo; tocar nele (fora da foto e do nome) fecha.
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAberta(false);
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              botao.current?.focus();
            }}
          >
            {falhou ? (
              <div className="flex flex-col items-center gap-3 px-4 text-center">
                <div
                  role="img"
                  aria-label={c.nome}
                  className="flex h-40 w-40 items-center justify-center rounded-full bg-primary/20 text-5xl font-semibold text-white"
                >
                  {iniciaisNome(c.nome)}
                </div>
                <p className="text-sm text-white" data-testid="ficha-foto-erro">
                  Não foi possível abrir a foto.
                </p>
              </div>
            ) : (
              <img
                src={url}
                alt={`Foto de ${c.nome}`}
                data-testid="ficha-foto-grande-img"
                className="block max-h-[85dvh] max-w-[100dvw] object-contain"
                onError={() => setFalhou(true)}
              />
            )}
            <DialogPrimitive.Title className="max-w-[100dvw] break-words px-4 text-center text-base font-medium text-white">
              {c.nome}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Fechar foto"
              title="Fechar foto"
              data-testid="ficha-foto-fechar"
              className="absolute right-2 top-2 inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="h-5 w-5" aria-hidden />
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      </DialogPrimitive.Root>
    </>
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border bg-muted/30 p-3">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {titulo}
      </h3>
      <dl className="space-y-2">{children}</dl>
    </section>
  );
}

function Item({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="text-sm">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}
