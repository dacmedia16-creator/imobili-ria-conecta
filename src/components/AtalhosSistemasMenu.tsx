import type { ReactNode } from "react";
import type { AtalhoSistema } from "@/lib/porta-sistemas";

/**
 * t_84e7b953 (Denis 30/11): atalhos logo abaixo de "Meus sistemas" no menu lateral (computador e
 * gaveta do celular). Disponível: link comum na MESMA aba para o passe da Conta MAX (via=adm),
 * igual ao cartão. Indisponível: desabilitado com "em breve", igual ao cartão.
 */
export function AtalhosSistemasMenu({
  atalhos,
  collapsed,
  onNavigate,
  withTip,
}: {
  atalhos: AtalhoSistema[];
  collapsed: boolean;
  onNavigate?: () => void;
  withTip: (label: string, node: ReactNode) => ReactNode;
}) {
  return (
    <div
      data-testid="menu-atalhos-sistemas"
      className={collapsed ? "space-y-0.5" : "space-y-0.5 pl-4"}
    >
      {atalhos.map((a) => {
        const conteudo = (
          <>
            <img src={a.icon} alt="" className="h-4 w-4 shrink-0" aria-hidden />
            {!collapsed && <span className="min-w-0 flex-1 break-words">{a.label}</span>}
            {!collapsed && !a.href && (
              <span className="rounded-full bg-white/10 px-1.5 text-[10px] text-white/70">
                em breve
              </span>
            )}
          </>
        );
        const base = `relative flex min-w-0 touch-manipulation items-center max-md:min-h-11 rounded-md border-l-2 border-transparent py-2 text-sm leading-snug [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] ${collapsed ? "justify-center px-0" : "gap-3 pl-3 pr-3"}`;
        const nome = a.href ? a.label : `${a.label} (em breve)`;
        const node = a.href ? (
          <a
            key={a.id}
            href={a.href}
            onClick={onNavigate}
            aria-label={collapsed ? a.label : undefined}
            data-testid={`menu-atalho-${a.id}`}
            className={`${base} text-white/95 hover:bg-white/15 hover:text-white`}
          >
            {conteudo}
          </a>
        ) : (
          <span
            key={a.id}
            role="link"
            aria-disabled="true"
            aria-label={collapsed ? nome : undefined}
            data-testid={`menu-atalho-${a.id}`}
            className={`${base} cursor-not-allowed text-white/50`}
          >
            {conteudo}
          </span>
        );
        return <div key={a.id}>{withTip(nome, node)}</div>;
      })}
    </div>
  );
}
