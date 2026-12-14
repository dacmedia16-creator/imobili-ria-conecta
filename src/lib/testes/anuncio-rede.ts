// Fixture sintética compartilhada pelo Vitest e pela prova em Chromium. Nada sai do fetch local.
import { codeKey } from "@/lib/feedback-captacao";
export const CAP = "c0000000-0000-4000-8000-000000000001",
  B = CAP.slice(0, -1) + "2";
export const prefix = "630000000",
  code = prefix + "-007",
  livre = prefix + "XX0019",
  outro = "639999999-007";
export const date = "2026-03-01T12:00:00Z",
  url = "https://www.remax.com.br/pt-br/imoveis/casa/630000000-007";
export const item = {
  code,
  confianca: "alta",
  rua: "Rua das Nuvens",
  numero: "42A",
  bairro: "Central",
  cidade: "Cidade Azul",
  tipo: "casa",
  area: 110,
  quartos: 2,
  preco: 390000,
  transacao: "venda",
  motivos: ["mesma rua", "mesmo número", "30 m do endereço da captação", "PrivadoMotivo"],
  url,
};
export const seen = (c: string) => ({
  listing_code: c,
  collected_on: "2026-02-28",
  portals: ["zap"],
  contacts: null,
  views: 0,
});
export const link = (status = "ativo", listing_code = code, origem = "manual") => ({
  id: "f0000000-0000-4000-8000-000000000001",
  status,
  listing_code,
  origem,
  outro_id: !listing_code.startsWith(prefix),
  linked_at: date,
  decided_at: null,
  linked_by_nome: "PrivadoLigou",
  decided_by_nome: "PrivadoDecidiu",
  seen: seen(listing_code),
});
export const roles: Record<string, string> = {
  A: "admin",
  S: "super_admin",
  C: "corretor",
  O: "corretor",
  G: "gestor",
  T: "team_leader",
  F: "gestor",
  L: "staff",
  B: "admin",
  X: "",
};
export function fixture(col = "C", role = roles[col]) {
  const user = { id: col },
    session = {
      user,
      access_token: `teste.${btoa(JSON.stringify({ session_id: col, sub: col })).replace(/=+$/, "")}.teste`,
      refresh_token: "ficticio",
      expires_at: 2000000000,
    };
  const auth = {
    session: col === "X" ? null : session,
    user: col === "X" ? null : user,
    roles: [role],
    loading: false,
    hasRole: (r: string) => role === r,
    hasAny: (rs: string[]) => rs.includes(role),
  };
  const calls: {
    path: string;
    body: Record<string, string>;
    authorized: boolean;
    method: string;
  }[] = [];
  const st = {
    auth,
    org: col === "B" ? "B" : "A",
    active: true,
    enabled: true,
    access: "ASCGT".includes(col),
    manager: "ASGT".includes(col),
    captor: "C",
    calls,
    manual: false,
    archived: false,
    status: "aprovada",
    discarded: false,
    unit: "Unidade Azul",
    owner: "Pessoa Fictícia",
    imovel: {
      tipo_imovel: "Casa",
      endereco: "Rua das Nuvens, 42A",
      bairro: "Central",
      municipio: "Cidade Azul",
    },
    prefix: prefix as string | null,
    link: null as ReturnType<typeof link> | null,
    items: [{ ...item }],
    free: [{ code: livre, portals: ["zap"], views: 16 }],
    latest: "2026-02-28" as string | null,
    seen: seen(code) as unknown,
    conflict: false,
    intercept: async (
      _path: string,
      _body: Record<string, string>,
    ): Promise<Response | undefined> => undefined,
  };
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init),
      u = new URL(req.url),
      path = u.pathname.replace(/^\/rest\/v1\/(rpc\/)?/, ""),
      body = JSON.parse((await req.text()) || "{}");
    const authorized = req.headers.get("authorization") === `Bearer ${session.access_token}`;
    calls.push({ path, body, authorized, method: req.method });
    if (u.hostname !== "anuncio.invalid" || !authorized) return json({}, 403);
    const override = await st.intercept(path, body);
    if (override) return override;
    const id = u.searchParams.get("id")?.slice(3) ?? CAP;
    const single = req.headers.get("accept")?.includes("vnd.pgrst.object");
    const next_monday = "2026-03-02";
    switch (path) {
      case "is_platform_super_admin":
        return json(false);
      case "current_org_id":
        return json(st.org);
      case "exclusive_capture_enabled":
        return json(st.enabled);
      case "user_roles":
        return json([{ role }]);
      case "profiles":
        return json(single ? { ativo: st.active } : [{ ativo: st.active }]);
      case "exclusive_captures": {
        if (!st.access || st.discarded || ![CAP, B].includes(id))
          return json({ code: "PGRST116", message: "Sem acesso" }, 406);
        const row = {
          id,
          organization_id: "A",
          unit_id: "u",
          template: "campolim",
          status: st.status,
          manual: st.manual,
          captor_id: st.captor,
          broker_name: "PrivadoCorretor",
          broker_cpf: "",
          broker_creci: "",
          created_at: date,
          updated_at: date,
          created_on_sp: "2026-03-01",
          signed_on: "2026-02-28",
          archived_at: st.archived ? date : null,
          form_data: {
            imovel: {
              ...st.imovel,
              complemento: "PrivadoBloco",
              numero_matricula: "PrivadoRegistro",
            },
            proprietario_1: {
              nome_completo: st.owner,
              email: "PrivadoEmail",
              telefone_1: "PrivadoFone",
              cpf: "PrivadoCpf",
            },
            proprietario_2: { nome_completo: "PrivadoSegundo" },
            proprietarios_extras: [{ nome_completo: "PrivadoExtra" }],
            ficha: { quartos: "2" },
            data_assinatura: "2026-02-28",
            dossie: ["fotos"],
          },
        };
        return json(single ? row : [row]);
      }
      case "exclusive_units":
        return json([
          { id: "u", nome: st.unit, organization_id: "A", cidade: "Cidade Verde", estado: "SP" },
        ]);
      case "exclusive_documents":
        return json([
          {
            id: "doc",
            capture_id: id,
            kind: "assinado",
            storage_path: "p.pdf",
            file_name: "p.pdf",
            created_at: date,
          },
        ]);
      case "exclusive_history_view":
        return json([{ id: "hist", action: "aprovar", created_at: date }]);
      case "exclusive_auto_tela":
        return json({
          modo: "so_registrar",
          manual: st.manual,
          data_travada: false,
          avaliacao: null,
        });
      case "exclusive_venda_da_captacao":
        return json({ pode_virar: false, venda: null });
      case "exclusive_listing_context":
        return json({
          prefix: st.prefix,
          link: st.link,
          is_manager: st.manager,
          can_link: !st.archived && st.status === "aprovada",
          suggestions: st.prefix ? st.free : [],
          latest_collection: st.latest,
          next_monday,
        });
      case "exclusive_site_suggestions":
        return json({ prefix: st.prefix, coleta: date, items: st.items });
      case "exclusive_listing_check":
        return json({
          valid: true,
          code: codeKey(body._code),
          own_prefix: body._code.slice(0, 9) === st.prefix,
          conflict: st.conflict ? { label: "PrivadoConflito", capture_id: B } : null,
          seen: st.seen,
          next_monday,
          id_owner_nome: "PrivadoId",
        });
      case "exclusive_listing_link":
        st.link = link(
          st.manager || body._code.slice(0, 9) === st.prefix ? "ativo" : "aguardando_gestor",
          body._code,
        );
        return json(st.link.status);
      case "exclusive_listing_decide":
        if (st.link) st.link.status = body._approve ? "ativo" : "recusado";
        return json(null);
      case "exclusive_listing_unlink":
      case "exclusive_listing_auto_desfazer":
        if (st.link) st.link.status = "encerrado";
        return json(null);
      default:
        return json([]);
    }
  };
  return { st, transport };
}
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
