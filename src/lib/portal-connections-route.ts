// /conexoes-portais usa a mesma trava do piloto da /conectar-portal (t_b76e1142):
// sessão + módulo Feedback + admin/super_admin ativo da imobiliária atual (sem trava de piloto desde t_57203a51).
export { guardPortalPilotRoute as guardPortalConnectionsRoute } from "./portal-pilot";
