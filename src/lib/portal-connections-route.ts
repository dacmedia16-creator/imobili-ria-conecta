// /conexoes-portais usa a mesma trava do piloto da /conectar-portal (t_b76e1142):
// sessão + módulo Feedback + admin/super_admin ativo + imobiliária do piloto (legacy_default).
export { guardPortalPilotRoute as guardPortalConnectionsRoute } from "./portal-pilot";
