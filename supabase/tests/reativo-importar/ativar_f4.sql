-- F4 · as suítes F1/F2 são anteriores à base legal por rodada: grava o texto exato uma vez (prova relaxada exige).
UPDATE reativo_lote.rodada SET base_legal = reativo_lote.base_legal_texto();
