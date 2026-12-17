-- Controle RED da F2: pela fila comum/antiga (1ª automática e reserva do atendimento), um lead da
-- Reativação da Única sem lote ainda seria escolhido e reservado. Depois da F2a, nenhum dos dois.
DO $$ DECLARE l uuid:=uid(1001); cv uuid;
BEGIN
  UPDATE lead_config SET ia_primeira_auto=true, ia_envio_allowlist=public.lead_ia_contatos('15910001001',NULL);
  UPDATE leads SET created_at=now() WHERE id=l;
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),l,'ziontalk','ativa') RETURNING id INTO cv;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status,created_at) VALUES(uid(-1),cv,'ia','Oi','pendente',now());
  IF EXISTS(SELECT FROM public.lead_ia_primeira_auto_proximo() WHERE lead_id=l)
     OR EXISTS(SELECT FROM public.lead_ia_envio_reservar(l)) THEN
    RAISE EXCEPTION 'fila comum sem lote';
  END IF;
END $$;
