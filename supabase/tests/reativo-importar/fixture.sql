-- F4 · fixture do laboratório (efêmero, sintético). O recorte de leads do laboratório não tem as colunas que a importação grava.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS mensagem text, ADD COLUMN IF NOT EXISTS etapa_em timestamptz, ADD COLUMN IF NOT EXISTS anuncio_codigo text,
  ADD COLUMN IF NOT EXISTS portal_transacao text, ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS sem_prazo boolean DEFAULT false;
ALTER TABLE leads ALTER COLUMN id SET DEFAULT gen_random_uuid();  -- produção tem o mesmo default
-- Rodada vazia: a coorte e a prova da fixture da F1 saem; a importação monta tudo por conta própria.
DELETE FROM reativo_lote.prova; DELETE FROM reativo_lote.coorte; DELETE FROM reativo_lote.modelo; DELETE FROM reativo_lote.canal;
DELETE FROM leads WHERE externo_id LIKE 'c2s-reativ:%' AND externo_id NOT IN ('c2s-reativ:1001','c2s-reativ:1002');
UPDATE reativo_lote.rodada SET saude_ate=NULL, historico_ate=NULL, conciliados=0, ativo=false;
