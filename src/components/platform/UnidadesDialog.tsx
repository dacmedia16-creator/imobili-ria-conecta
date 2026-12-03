import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ROLE_LABEL, type AppRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import {
  liberarSegundaUnidadeFn,
  retirarSegundaUnidadeFn,
  unidadesDaPessoaFn,
} from "@/lib/platform-units.functions";
import type { UnidadesDaPessoa } from "@/lib/platform-units.server";

/** Ordem dos papéis na escolha; NENHUM vem marcado (admin nunca por padrão). */
export const PAPEIS_ESCOLHA: AppRole[] = [
  "corretor",
  "gestor",
  "team_leader",
  "juridico",
  "financeiro",
  "lancamento",
  "staff",
  "fotografo",
  "locacao",
  "admin",
  "super_admin",
];

const dataHora = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Sao_Paulo",
      })
    : "";

const rotulo = (r: string) => ROLE_LABEL[r as AppRole] ?? r;

/**
 * Unidades da pessoa (Fase 3 multiunidade, t_bd292506). Só existe na tela da plataforma, que já é
 * restrita ao dono da plataforma; o servidor e o banco conferem de novo.
 */
export function UnidadesDialog({
  user,
  onClose,
}: {
  user: { id: string; nome: string };
  onClose: () => void;
}) {
  const loadFn = useServerFn(unidadesDaPessoaFn);
  const grantFn = useServerFn(liberarSegundaUnidadeFn);
  const revokeFn = useServerFn(retirarSegundaUnidadeFn);
  const [info, setInfo] = useState<UnidadesDaPessoa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [destino, setDestino] = useState<string | null>(null);
  const [papeis, setPapeis] = useState<AppRole[]>([]);
  const [retirar, setRetirar] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setInfo(await loadFn({ data: { userId: user.id } }));
    } catch (e) {
      setErro(errorMessage(e, "Não foi possível carregar as unidades."));
    }
  }, [loadFn, user.id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // t_ec131334: a escolha de papéis abre no fim do diálogo; em tela baixa ela nascia fora da área visível e
  // parecia que "nada abriu" (só o fundo escuro). Rola até ela e põe o foco no 1º papel.
  const caixaPapeis = useRef<HTMLFieldSetElement | null>(null);
  useEffect(() => {
    const el = caixaPapeis.current;
    if (!destino || !el) return;
    el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    el.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus({ preventScroll: true });
  }, [destino]);

  const escolher = (org: string | null) => {
    setDestino(org);
    setPapeis([]); // sempre começa sem nenhum papel marcado
    setRetirar(null);
  };

  const confirmarLiberar = async () => {
    if (!destino || papeis.length === 0) return;
    setSalvando(true);
    try {
      await grantFn({ data: { userId: user.id, orgId: destino, roles: papeis as never } });
      toast.success("Unidade liberada. A troca fica registrada.");
      escolher(null);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível liberar a unidade."));
    } finally {
      setSalvando(false);
    }
  };

  const confirmarRetirar = async () => {
    if (!retirar) return;
    setSalvando(true);
    try {
      await revokeFn({ data: { userId: user.id, orgId: retirar } });
      toast.success("Unidade retirada. Dá para liberar de novo quando quiser.");
      setRetirar(null);
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível retirar a unidade."));
    } finally {
      setSalvando(false);
    }
  };

  const nomeDestino = info?.unidades.find((u) => u.id === destino)?.nome;
  const nomeRetirar = info?.unidades.find((u) => u.id === retirar)?.nome;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Unidades da pessoa</DialogTitle>
          <DialogDescription>
            {user.nome}
            {info?.grupo ? ` — grupo ${info.grupo}` : ""}. Só o dono da plataforma libera ou retira
            a 2ª unidade, e só entre unidades do mesmo grupo.
          </DialogDescription>
        </DialogHeader>

        {erro && <p className="text-sm text-destructive">{erro}</p>}
        {!info && !erro && <p className="text-sm text-muted-foreground">Carregando…</p>}

        {info && (
          <div className="space-y-4">
            {!info.grupo && (
              <p
                className="rounded-md border p-2 text-sm text-muted-foreground"
                data-testid="sem-grupo"
              >
                A unidade desta pessoa não está em nenhum grupo: não há 2ª unidade para liberar.
              </p>
            )}
            <ul className="space-y-2" data-testid="lista-unidades">
              {info.unidades.map((u) => (
                <li key={u.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{u.nome}</span>
                    {u.situacao === "origem" && <Badge variant="secondary">Origem</Badge>}
                    {u.situacao === "liberada" && (
                      <Badge className="bg-emerald-600 hover:bg-emerald-600">Liberada</Badge>
                    )}
                    {u.situacao === "disponivel" && <Badge variant="outline">Não liberada</Badge>}
                  </div>
                  {u.papeis.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Papéis: {u.papeis.map(rotulo).join(", ")}
                    </p>
                  )}
                  {u.situacao === "liberada" && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Liberada por {u.liberadoPor ?? "—"} em {dataHora(u.liberadoEm)}
                    </p>
                  )}
                  <div className="mt-2 flex gap-2">
                    {u.situacao === "disponivel" && (
                      <Button size="sm" variant="outline" onClick={() => escolher(u.id)}>
                        Liberar esta unidade
                      </Button>
                    )}
                    {u.situacao === "liberada" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive"
                        onClick={() => {
                          escolher(null);
                          setRetirar(u.id);
                        }}
                      >
                        Retirar esta unidade
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {destino && (
              <fieldset
                ref={caixaPapeis}
                data-testid="escolha-papeis"
                className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:bg-amber-950/30"
              >
                <legend className="px-1 text-sm font-semibold">
                  Papéis em {nomeDestino} (obrigatório)
                </legend>
                <p className="mb-2 text-xs text-muted-foreground">
                  Marque um a um. Nada é copiado da unidade de origem.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {PAPEIS_ESCOLHA.map((r) => (
                    <label key={r} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={papeis.includes(r)}
                        onChange={(e) =>
                          setPapeis((cur) =>
                            e.target.checked ? [...cur, r] : cur.filter((x) => x !== r),
                          )
                        }
                      />
                      {ROLE_LABEL[r]}
                    </label>
                  ))}
                </div>
                {papeis.length === 0 && (
                  <p className="mt-2 text-xs text-amber-800" role="note">
                    Escolha ao menos um papel para liberar.
                  </p>
                )}
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => escolher(null)}>
                    Cancelar
                  </Button>
                  <Button
                    size="sm"
                    disabled={salvando || papeis.length === 0}
                    onClick={() => void confirmarLiberar()}
                  >
                    {salvando ? "Liberando…" : "Confirmar liberação"}
                  </Button>
                </div>
              </fieldset>
            )}

            {retirar && (
              <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm dark:bg-red-950/30">
                <p>
                  Retirar {nomeRetirar}? A pessoa perde o acesso a essa unidade na hora e os papéis
                  de lá são removidos. Os dados continuam; dá para liberar de novo depois.
                </p>
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setRetirar(null)}>
                    Cancelar
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={salvando}
                    onClick={() => void confirmarRetirar()}
                  >
                    {salvando ? "Retirando…" : "Confirmar retirada"}
                  </Button>
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-1 text-sm font-semibold">Histórico</h3>
              {info.historico.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nenhuma liberação registrada.</p>
              ) : (
                <ul className="space-y-1 text-xs" data-testid="historico-unidades">
                  {info.historico.map((h, i) => (
                    <li key={`${h.em}-${i}`}>
                      {dataHora(h.em)} — {h.acao === "GRANT" ? "Liberada" : "Retirada"} {h.unidade}{" "}
                      por {h.quem}
                      {h.papeis.length ? ` (${h.papeis.map(rotulo).join(", ")})` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
