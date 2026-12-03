// Grupos de imobiliárias (multiunidade, t_f96ddf5a). Só o dono da plataforma: rota guardada por
// guardPlatformRoute, servidor com assertPlatformAdmin e banco conferindo auth.uid() de novo.
// Uma imobiliária fica em no máximo um grupo. Só imobiliárias do mesmo grupo podem ter a 2ª unidade
// liberada (Usuários da plataforma → Unidades). Retirar do grupo nunca apaga liberações: se alguém
// depende do grupo, a tela mostra quantos e o banco barra até Denis revogar a 2ª unidade dessas pessoas.
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Network, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ListSkeleton, PageHeader } from "@/components/visual/base";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { guardPlatformRoute } from "./plataforma.imobiliarias";
import {
  criarGrupoFn,
  definirGrupoDaImobiliariaFn,
  painelGruposFn,
  renomearGrupoFn,
} from "@/lib/platform-groups.functions";
import type { PainelGrupos } from "@/lib/platform-groups.server";
import { textoEvento } from "@/lib/platform-groups-texto";

export const Route = createFileRoute("/_authenticated/plataforma/grupos")({
  head: () => ({ meta: [{ title: "Grupos de imobiliárias" }] }),
  beforeLoad: guardPlatformRoute,
  component: GruposImobiliarias,
});

const dataHora = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Sao_Paulo",
      })
    : "";

type Acao =
  | { tipo: "criar" }
  | { tipo: "renomear"; groupId: string; nome: string }
  | { tipo: "incluir"; groupId: string; nome: string }
  | {
      tipo: "retirar";
      groupId: string;
      grupo: string;
      orgId: string;
      org: string;
      dependentes: number;
    };

export function GruposImobiliarias() {
  const loadFn = useServerFn(painelGruposFn);
  const criarFn = useServerFn(criarGrupoFn);
  const renomearFn = useServerFn(renomearGrupoFn);
  const definirFn = useServerFn(definirGrupoDaImobiliariaFn);
  const [info, setInfo] = useState<PainelGrupos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [acao, setAcao] = useState<Acao | null>(null);
  const [nome, setNome] = useState("");
  const [orgEscolhida, setOrgEscolhida] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setInfo(await loadFn());
    } catch (e) {
      setErro(errorMessage(e, "Não foi possível carregar os grupos."));
    }
  }, [loadFn]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const abrir = (a: Acao) => {
    setAcao(a);
    setNome(a.tipo === "renomear" ? a.nome : "");
    setOrgEscolhida(null);
  };

  const executar = async (fn: () => Promise<unknown>, ok: string) => {
    setSalvando(true);
    try {
      await fn();
      toast.success(ok);
      setAcao(null);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível concluir."));
    } finally {
      setSalvando(false);
    }
  };

  const confirmar = () => {
    if (!acao) return;
    if (acao.tipo === "criar")
      return executar(() => criarFn({ data: { nome } }), "Grupo criado. Fica registrado.");
    if (acao.tipo === "renomear")
      return executar(
        () => renomearFn({ data: { groupId: acao.groupId, nome } }),
        "Grupo renomeado. Fica registrado.",
      );
    if (acao.tipo === "incluir" && orgEscolhida)
      return executar(
        () => definirFn({ data: { orgId: orgEscolhida, groupId: acao.groupId } }),
        "Imobiliária incluída no grupo. Fica registrado.",
      );
    if (acao.tipo === "retirar" && acao.dependentes === 0)
      return executar(
        () => definirFn({ data: { orgId: acao.orgId, groupId: null } }),
        "Imobiliária retirada do grupo. Fica registrado.",
      );
  };

  const nomeOk = nome.trim().length >= 2 && nome.trim().length <= 120;
  const podeConfirmar =
    !salvando &&
    !!acao &&
    ((acao.tipo === "criar" && nomeOk) ||
      (acao.tipo === "renomear" && nomeOk && nome.trim() !== acao.nome) ||
      (acao.tipo === "incluir" && !!orgEscolhida) ||
      (acao.tipo === "retirar" && acao.dependentes === 0));

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Network}
        title="Grupos de imobiliárias"
        description="Só imobiliárias do mesmo grupo podem ter a 2ª unidade liberada para uma pessoa. Cada imobiliária fica em no máximo um grupo. Tudo o que muda aqui fica registrado."
        actions={
          <Button onClick={() => abrir({ tipo: "criar" })}>
            <Plus className="mr-1 h-4 w-4" /> Criar grupo
          </Button>
        }
      />

      {erro && <p className="text-sm text-destructive">{erro}</p>}
      {!info && !erro && <ListSkeleton rows={3} label="Carregando grupos" />}

      {info && (
        <>
          {info.grupos.length === 0 && <EmptyState icon={Network}>Nenhum grupo criado.</EmptyState>}
          <div className="grid gap-4 md:grid-cols-2" data-testid="lista-grupos">
            {info.grupos.map((g) => (
              <Card key={g.id} data-testid={`grupo-${g.id}`}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                  <div>
                    <CardTitle className="text-base">{g.nome}</CardTitle>
                    <p className="text-xs text-muted-foreground">
                      {g.imobiliarias.length} imobiliária(s) · criado em {dataHora(g.criado_em)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Renomear ${g.nome}`}
                    onClick={() => abrir({ tipo: "renomear", groupId: g.id, nome: g.nome })}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </CardHeader>
                <CardContent className="space-y-2">
                  {g.imobiliarias.length === 0 && (
                    <p className="text-sm text-muted-foreground">Nenhuma imobiliária no grupo.</p>
                  )}
                  <ul className="space-y-2">
                    {g.imobiliarias.map((o) => (
                      <li
                        key={o.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"
                      >
                        <span className="font-medium">{o.nome}</span>
                        <div className="flex items-center gap-2">
                          {o.status !== "ativa" && (
                            <Badge variant="outline">{o.status ?? "—"}</Badge>
                          )}
                          {o.dependentes > 0 && (
                            <Badge variant="secondary">
                              {o.dependentes} pessoa(s) com 2ª unidade
                            </Badge>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              abrir({
                                tipo: "retirar",
                                groupId: g.id,
                                grupo: g.nome,
                                orgId: o.id,
                                org: o.nome,
                                dependentes: o.dependentes,
                              })
                            }
                          >
                            Retirar do grupo
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={info.sem_grupo.length === 0}
                    onClick={() => abrir({ tipo: "incluir", groupId: g.id, nome: g.nome })}
                  >
                    <Plus className="mr-1 h-4 w-4" /> Incluir imobiliária
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Imobiliárias sem grupo</CardTitle>
            </CardHeader>
            <CardContent>
              {info.sem_grupo.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todas estão em algum grupo.</p>
              ) : (
                <ul className="flex flex-wrap gap-2" data-testid="sem-grupo">
                  {info.sem_grupo.map((o) => (
                    <li key={o.id}>
                      <Badge variant="outline">{o.nome}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Histórico</CardTitle>
            </CardHeader>
            <CardContent>
              {info.auditoria.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma alteração registrada.</p>
              ) : (
                <ul className="space-y-1 text-sm" data-testid="historico-grupos">
                  {info.auditoria.map((e, i) => (
                    <li key={i}>
                      {textoEvento(e)} — por {e.quem} em {dataHora(e.em)}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Dialog open={!!acao} onOpenChange={(o) => !o && setAcao(null)}>
        <DialogContent>
          {acao?.tipo === "criar" && (
            <DialogHeader>
              <DialogTitle>Criar grupo</DialogTitle>
              <DialogDescription>Depois inclua as imobiliárias do grupo.</DialogDescription>
            </DialogHeader>
          )}
          {acao?.tipo === "renomear" && (
            <DialogHeader>
              <DialogTitle>Renomear grupo</DialogTitle>
              <DialogDescription>Nome atual: {acao.nome}</DialogDescription>
            </DialogHeader>
          )}
          {(acao?.tipo === "criar" || acao?.tipo === "renomear") && (
            <div className="space-y-1">
              <Label htmlFor="nome-grupo">Nome do grupo</Label>
              <Input
                id="nome-grupo"
                value={nome}
                maxLength={120}
                onChange={(e) => setNome(e.target.value)}
                autoFocus
              />
            </div>
          )}
          {acao?.tipo === "incluir" && (
            <>
              <DialogHeader>
                <DialogTitle>Incluir imobiliária em {acao.nome}</DialogTitle>
                <DialogDescription>
                  Só aparecem imobiliárias sem grupo. Para mudar uma de grupo, retire-a do grupo
                  atual antes.
                </DialogDescription>
              </DialogHeader>
              <fieldset className="space-y-1">
                <legend className="sr-only">Imobiliárias sem grupo</legend>
                {info?.sem_grupo.map((o) => (
                  <label key={o.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="org-incluir"
                      checked={orgEscolhida === o.id}
                      onChange={() => setOrgEscolhida(o.id)}
                    />
                    {o.nome}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          {acao?.tipo === "retirar" && (
            <DialogHeader>
              <DialogTitle>
                Retirar {acao.org} do grupo {acao.grupo}
              </DialogTitle>
              <DialogDescription asChild>
                <div className="space-y-2">
                  {acao.dependentes > 0 ? (
                    <p data-testid="aviso-dependentes">
                      {acao.dependentes} pessoa(s) têm a 2ª unidade liberada que depende deste
                      grupo. Nada é retirado automaticamente: retire a 2ª unidade delas antes, em
                      Usuários da plataforma → Unidades, e volte aqui.
                    </p>
                  ) : (
                    <p>
                      Ninguém depende deste grupo nesta imobiliária. Depois de retirada, ela deixa
                      de poder ser ligada às outras do grupo.
                    </p>
                  )}
                </div>
              </DialogDescription>
            </DialogHeader>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAcao(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void confirmar()} disabled={!podeConfirmar}>
              {acao?.tipo === "retirar" ? "Confirmar retirada" : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
