-- F3a · a chave por imobiliária nasce DESLIGADA em produção. As suítes F1/F2 (escritas antes da chave) rodam com a
-- Única ligada só dentro da transação desfeita do runner; a suíte F3a testa o desligado por conta própria.
UPDATE reativo_lote.rodada SET ativo = true;
