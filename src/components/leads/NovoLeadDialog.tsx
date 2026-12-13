import { useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import {
  LeadJaSeuErro,
  MSG_LEAD_JA_SEU,
  ORIGEM_LABEL,
  ORIGENS,
  validarNovoLead,
  type CapturaOpcao,
  type NovoLeadForm,
  type Origem,
  type Pessoa,
} from "@/lib/leads";
import { criarLead } from "@/lib/leads-db";
import type { Funil } from "@/lib/crm";
import { cn } from "@/lib/utils";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/** t_d0b4389b: os 3 funis, na ordem da maquete; subtítulo em palavras do dia a dia. */
const TIPOS: ReadonlyArray<{ v: Funil; nome: string; sub: string }> = [
  { v: "venda", nome: "Venda", sub: "comprador" },
  { v: "captacao", nome: "Captação", sub: "proprietário" },
  { v: "locacao", nome: "Locação", sub: "aluguel" },
];

const VAZIO: NovoLeadForm = {
  nome: "",
  telefone: "",
  email: "",
  origem: "manual",
  mensagem: "",
  captureId: "",
  responsavelId: "",
};

/**
 * Cadastro manual de lead. Nenhuma mensagem é enviada ao cliente.
 * `gestor` (padrão true, como na LeadsPagina): escolhe responsável e imóvel. `gestor=false` (corretor/team leader,
 * t_b9bc4578): sem Responsável e sem Imóvel de interesse; o lead fica com quem cadastrou (o banco força isso).
 * t_d0b4389b: "Tipo de lead" (Venda / Captação / Locação) no topo, pré-marcado com `funilInicial` (padrão Venda) e
 * reiniciado a cada abertura; `onCreated` devolve o funil escolhido. Adendo de Denis 12/12: sem responsável escolhido o
 * lead fica com quem cadastrou ("Fica comigo"), sem rodízio e sem IA (o banco decide).
 */
export function NovoLeadDialog({
  open,
  onOpenChange,
  pessoas,
  capturas,
  onCreated,
  gestor = true,
  onLeadExistente,
  funilInicial = "venda",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pessoas: Pessoa[];
  capturas: CapturaOpcao[];
  onCreated: (funil: Funil) => void;
  gestor?: boolean;
  /** t_d0b4389b: funil pré-marcado ao abrir (o CRM passa o da aba aberta). */
  funilInicial?: Funil;
  /** t_bfdac791: contato repetido de lead do próprio autor -> abre esse lead (id vindo do banco). */
  onLeadExistente?: (leadId: string) => void;
}) {
  const [f, setF] = useState<NovoLeadForm>(() => ({ ...VAZIO, funil: funilInicial }));
  const [busy, setBusy] = useState(false);
  // D7: sem useEffect de sincronização por aba — ao ABRIR (open passa a true) o funil volta ao funilInicial.
  const [abertoAntes, setAbertoAntes] = useState(open);
  if (open !== abertoAntes) {
    setAbertoAntes(open);
    if (open) setF((x) => ({ ...x, funil: funilInicial }));
  }
  const funil: Funil = f.funil ?? "venda";
  const set = <K extends keyof NovoLeadForm>(k: K, v: NovoLeadForm[K]) =>
    setF((x) => ({ ...x, [k]: v }));

  const salvar = async () => {
    const erro = validarNovoLead(f);
    if (erro) {
      toast.error(erro);
      return;
    }
    setBusy(true);
    try {
      // Não gestor: nunca envia responsável nem captação (o banco também recusa responsável alheio).
      await (gestor
        ? criarLead(f)
        : criarLead({ ...f, captureId: "", responsavelId: "" }, { comResponsavel: false }));
      toast.success("Lead cadastrado.");
      setF(VAZIO);
      onOpenChange(false);
      onCreated(funil);
    } catch (e) {
      // t_bfdac791 (resposta 3): o contato já é de um lead DELE -> avisa, fecha e abre o lead existente.
      if (e instanceof LeadJaSeuErro && onLeadExistente) {
        toast.info(MSG_LEAD_JA_SEU);
        setF(VAZIO);
        onOpenChange(false);
        onLeadExistente(e.leadId);
        return;
      }
      toast.error(errorMessage(e, "Não foi possível cadastrar."));
    } finally {
      setBusy(false);
    }
  };

  // Adendo de Denis 12/12: o imóvel só fica vinculado ao lead; com "Fica comigo" o lead NÃO vai ao captador.
  const escolherCaptura = (id: string) => setF((x) => ({ ...x, captureId: id }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo lead</DialogTitle>
          <DialogDescription>
            Cadastro manual. Nada é enviado ao cliente. Telefone ou e-mail é obrigatório.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <span id="lead-tipo" className="text-sm font-medium leading-none">
              Tipo de lead
            </span>
            <div
              role="radiogroup"
              aria-label="Tipo de lead"
              className="grid grid-cols-3 gap-2"
              data-testid="lead-tipo"
            >
              {TIPOS.map((t) => {
                const on = funil === t.v;
                return (
                  <button
                    key={t.v}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-funil={t.v}
                    disabled={busy}
                    onClick={() => set("funil", t.v)}
                    className={cn(
                      "flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border-2 px-1 py-1.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      on
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-input bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    <span className="flex items-center gap-1">
                      {/* ✓ visível (não só a cor); o estado vai ao leitor de tela por aria-checked. */}
                      {on && (
                        <span aria-hidden="true" data-testid="lead-tipo-check">
                          ✓
                        </span>
                      )}
                      {t.nome}
                    </span>
                    <span
                      className={cn(
                        "text-xs font-normal",
                        on ? "text-primary-foreground/85" : "text-muted-foreground",
                      )}
                    >
                      {t.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="lead-nome">Nome</Label>
            <Input
              id="lead-nome"
              value={f.nome}
              maxLength={120}
              onChange={(e) => set("nome", e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="lead-tel">Telefone</Label>
              <Input
                id="lead-tel"
                inputMode="tel"
                value={f.telefone}
                onChange={(e) => set("telefone", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="lead-email">E-mail</Label>
              <Input
                id="lead-email"
                type="email"
                value={f.email}
                maxLength={160}
                onChange={(e) => set("email", e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="lead-origem">Origem</Label>
            <select
              id="lead-origem"
              className={SELECT}
              value={f.origem}
              onChange={(e) => set("origem", e.target.value as Origem)}
            >
              {ORIGENS.map((o) => (
                <option key={o} value={o}>
                  {ORIGEM_LABEL[o]}
                </option>
              ))}
            </select>
          </div>
          {gestor ? (
            <>
              <div className="grid gap-1">
                <Label htmlFor="lead-imovel">Imóvel de interesse (captação)</Label>
                <select
                  id="lead-imovel"
                  className={SELECT}
                  value={f.captureId}
                  onChange={(e) => escolherCaptura(e.target.value)}
                >
                  <option value="">Sem imóvel</option>
                  {capturas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {[c.tipo, c.bairro].filter(Boolean).join(" · ") || "Captação"} —{" "}
                      {c.captador ?? "captador"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="lead-resp">Responsável</Label>
                <select
                  id="lead-resp"
                  className={SELECT}
                  value={f.responsavelId}
                  onChange={(e) => set("responsavelId", e.target.value)}
                >
                  {/* Adendo de Denis 12/12: sem escolha, o lead fica com quem cadastrou (sem rodízio). */}
                  <option value="">Fica comigo</option>
                  {pessoas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">O lead fica com você.</p>
          )}
          <div className="grid gap-1">
            <Label htmlFor="lead-msg">Mensagem do cliente</Label>
            <Textarea
              id="lead-msg"
              value={f.mensagem}
              maxLength={4000}
              onChange={(e) => set("mensagem", e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={busy}>
            Cadastrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
