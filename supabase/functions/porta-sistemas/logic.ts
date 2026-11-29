// Consulta servidor-a-servidor, sem expor dados pessoais ao navegador.
// O satélite autentica com o segredo de sync já compartilhado com o ADM.
// deno-lint-ignore no-explicit-any
type Admin = any;
export type Satelite = "estudo" | "visita";

export function segredoIgual(recebido: string | null, esperado: string | undefined): boolean {
  if (!esperado || esperado.length < 32 || !recebido || recebido.length !== esperado.length)
    return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i++) diff |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  return diff === 0;
}

export async function checarPorta(
  admin: Admin,
  pedido: { sub: string; email: string; satelite: Satelite; org: string },
) {
  const { sub, email, satelite, org } = pedido;
  // Os IDs locais dos satélites não são IDs do ADM. O mapa impede cruzar imobiliárias.
  // Plataforma é caso separado: o satélite só envia org=platform após verificar seu papel local.
  const { data: vinculo, error: vinculoErro } = await admin
    .from("conta_max_identity_links")
    .select("adm_user_id, active")
    .eq("workos_user_id", sub)
    .maybeSingle();
  if (vinculoErro) return { status: 503, error: "verification_unavailable" };
  // Vínculo revogado nunca passa. Sem vínculo ainda (nunca entrou no ADM pelo Google):
  // aceita só UMA conta do ADM com o mesmo e-mail verificado; nada é gravado aqui.
  if (vinculo && vinculo.active !== true) return { status: 403, error: "adm_account_required" };
  let admUserId = vinculo?.adm_user_id as string | undefined;
  if (!admUserId) {
    const { data: ids, error: idsErro } = await admin.rpc("conta_max_auth_user_ids_by_email", {
      _email: email,
    });
    if (idsErro || !Array.isArray(ids)) return { status: 503, error: "verification_unavailable" };
    const lista = ids
      .map((r: { id?: unknown } | string) => String(typeof r === "string" ? r : (r?.id ?? "")))
      .filter((id: string) => id.length > 0);
    if (lista.length !== 1) return { status: 403, error: "adm_account_required" };
    admUserId = lista[0];
  }
  const { data: usuario, error: usuarioErro } = await admin.auth.admin.getUserById(admUserId);
  if (usuarioErro) return { status: 503, error: "verification_unavailable" };
  const u = usuario?.user;
  if (
    !u ||
    String(u.email ?? "")
      .trim()
      .toLowerCase() !== email ||
    (u.banned_until && new Date(u.banned_until).getTime() > Date.now())
  ) {
    return { status: 403, error: "adm_account_required" };
  }
  if (org === "platform") {
    const { data: plataforma, error: plataformaErro } = await admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", u.id)
      .maybeSingle();
    if (plataformaErro) return { status: 503, error: "verification_unavailable" };
    return plataforma
      ? { status: 200, allowed: true }
      : { status: 403, error: "organization_mismatch" };
  }
  const coluna = satelite === "estudo" ? "estudo_org_id" : "visita_imobiliaria_id";
  const { data: mapa, error: mapaErro } = await admin
    .from("sync_org_map")
    .select("adm_org_id, mode")
    .eq(coluna, org)
    .maybeSingle();
  if (mapaErro) return { status: 503, error: "verification_unavailable" };
  if (!mapa || mapa.mode !== "live") return { status: 403, error: "organization_not_mapped" };
  const { data: membro, error: membroErro } = await admin
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", u.id)
    .eq("ativo", true)
    .eq("organization_id", mapa.adm_org_id)
    .maybeSingle();
  if (membroErro) return { status: 503, error: "verification_unavailable" };
  if (!membro) return { status: 403, error: "organization_mismatch" };
  const { data: imob, error: imobErro } = await admin
    .from("organizations")
    .select("id")
    .eq("id", mapa.adm_org_id)
    .eq("status", "ativa")
    .maybeSingle();
  if (imobErro) return { status: 503, error: "verification_unavailable" };
  return imob ? { status: 200, allowed: true } : { status: 403, error: "adm_account_required" };
}
