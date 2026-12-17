// Upload de documento da esteira de vendas (t_466f3a28): usa o helper do cartão A (upload-documento.ts).
// HEIC/HEIF -> JPG, imagem grande reduzida, tipo pela extensão quando o type vem vazio; ext/contentType do
// objeto no storage seguem o arquivo convertido. Erro de formato/tamanho sobe com texto claro (a tela mostra toast).
import { supabase } from "@/integrations/supabase/client";
import { storageOrganizationPath } from "@/lib/storage-org";
import { MAX_BYTES_PADRAO, prepararArquivoParaUpload } from "@/lib/upload-documento";

export const ACCEPT_DOCUMENTO_VENDA = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif";

/** Prepara, sobe ao bucket sale-documents e devolve path + nome final (para o insert_sale_document). */
export async function enviarArquivoVenda(
  relativoSemArquivo: string,
  file: File,
): Promise<{ path: string; fileName: string }> {
  const prep = await prepararArquivoParaUpload(file, { maxBytes: MAX_BYTES_PADRAO });
  const path = await storageOrganizationPath(
    `${relativoSemArquivo}/${crypto.randomUUID()}.${prep.ext}`,
  );
  const { error } = await supabase.storage
    .from("sale-documents")
    .upload(path, prep.file, { upsert: false, contentType: prep.contentType });
  if (error) throw error;
  return { path, fileName: prep.file.name };
}
