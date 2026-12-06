// Textos da tela de Locação extraídos para serem verificáveis por teste (F2B-03, t_ab377ea8).
// Regra: a descrição não pode negar envio automático. Os documentos finais assinados são enviados pelo
// servidor ao registrar o PDF (registrarFinalLocacao → enviarFinalInterno "auto") quando a trava
// LOCACAO_DOCS_FINAIS_WHATSAPP=on está ligada (desligada por padrão). Os links de documentação e
// pré-análise só saem pelo botão "Abrir WhatsApp", com a equipe enviando.
export const DESCRICAO_TELA_LOCACAO =
  'Esteira da locação igual à da venda: o corretor preenche e sobe tudo. Os links de documentação e pré-análise só chegam ao cliente quando a equipe envia pelo botão "Abrir WhatsApp". Quando a equipe registra os documentos finais assinados e esse envio está ligado, o sistema os envia automaticamente ao locatário e ao proprietário pelo WhatsApp.';
