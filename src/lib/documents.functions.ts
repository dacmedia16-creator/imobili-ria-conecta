import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { buscarCep, COLUNAS_ENDERECO, enderecoDaExtracao, mesmaRua } from "@/lib/endereco-imovel";
import { dadosDaCertidaoParaParte } from "@/lib/conferencia-documentos-venda";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, TablesInsert, TablesUpdate } from "@/integrations/supabase/types";
import {
  AI_UNAVAILABLE_MESSAGE,
  geminiHttpError,
  isAiUnavailableError,
} from "@/lib/ai-indisponivel";
import { reportAiUnavailableSafe } from "@/lib/ai-indisponivel.server";

type ExtractionData = Record<string, Json | undefined>;
type RetryableError = Error & { retryable?: boolean };
type GeminiResponse = {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string }> };
  }>;
};

const MODEL = "gemini-flash-latest";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const ExtractInput = z.object({ documentId: z.string().uuid() });
const ApplyInput = z.object({ saleId: z.string().uuid() });

/**
 * Extrai dados estruturados de um documento anexado usando a API do Google Gemini.
 * Salva o resultado em `document_extractions` para uso posterior no preenchimento.
 */
export const extractDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => ExtractInput.parse(input))
  .handler(async ({ data, context }) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY não configurada");

    const supabase = context.supabase;

    const { data: doc, error: docErr } = await supabase
      .from("sale_documents")
      .select("id, sale_id, organization_id, storage_path, file_name, tipo, parte")
      .eq("id", data.documentId)
      .maybeSingle();
    if (docErr || !doc) throw new Error(docErr?.message ?? "Documento não encontrado");
    if (!doc.storage_path || !doc.file_name) throw new Error("Documento sem arquivo associado");

    await supabase.from("sale_documents").update({ extraction_status: "pending" }).eq("id", doc.id);
    await supabase
      .from("document_extractions")
      .upsert(
        { document_id: doc.id, sale_id: doc.sale_id, status: "pending", error: null },
        { onConflict: "document_id" },
      );

    // Baixa o arquivo do storage (bucket privado — cliente autenticado do usuário)
    const { data: blob, error: dlErr } = await supabase.storage
      .from("sale-documents")
      .download(doc.storage_path);
    if (dlErr || !blob) {
      await markFailed(supabase, doc.id, doc.sale_id, dlErr?.message ?? "Falha ao baixar arquivo");
      return { ok: false as const, error: dlErr?.message ?? "Falha ao baixar arquivo" };
    }

    const buf = Buffer.from(await blob.arrayBuffer());
    const b64 = buf.toString("base64");
    const ext = (doc.file_name.split(".").pop() ?? "").toLowerCase();
    const mime =
      ext === "pdf"
        ? "application/pdf"
        : ext === "png"
          ? "image/png"
          : ext === "webp"
            ? "image/webp"
            : "image/jpeg";

    const prompt = buildPromptForType(doc.tipo, doc.file_name, doc.parte);

    const callGemini = async (): Promise<ExtractionData> => {
      // Chave no cabeçalho (não na URL), para não aparecer em logs de requisição.
      const res = await fetch(GEMINI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: "Você extrai dados estruturados de documentos brasileiros (RG, CPF, comprovantes, matrícula de imóvel, IPTU, certidões). Responda APENAS com JSON válido, sem markdown, sem comentários.",
              },
            ],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: b64 } }],
            },
          ],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192 },
        }),
      });

      if (!res.ok) {
        const txt = await res.text();
        // 402 (crédito) e 429 (cota) não adianta repetir na hora; 5xx costuma ser passageiro.
        // Os dois primeiros ganham código identificável (IA_SEM_CREDITO / IA_COTA_EXCEDIDA).
        throw geminiHttpError(res.status, txt.slice(0, 300));
      }
      const json = (await res.json()) as GeminiResponse;
      const finishReason = json.candidates?.[0]?.finishReason;
      const text: string = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const parsed = safeParseJson(text);
      if (!parsed) {
        const err = new Error(
          finishReason && finishReason !== "STOP"
            ? `Resposta incompleta da IA (${finishReason})`
            : "Resposta não é JSON válido",
        ) as RetryableError;
        err.retryable = true;
        throw err;
      }
      return parsed;
    };

    let raw: ExtractionData | null = null;
    try {
      try {
        raw = await callGemini();
      } catch (err: unknown) {
        if (!(err instanceof Error && "retryable" in err && err.retryable)) throw err;
        raw = await callGemini(); // uma segunda tentativa: falhas de parse/corte costumam ser passageiras
      }
    } catch (err: unknown) {
      // Detalhe cru (pode incluir corpo da resposta do Gemini) só vai pro log do servidor e pro
      // registro em document_extractions -- devolver isso direto pro client expunha detalhe interno
      // da API terceira numa mensagem de toast, sem necessidade nenhuma pra quem só quer saber que
      // falhou.
      const detail = err instanceof Error ? err.message : "Falha na extração";
      console.error(`extractDocument falhou (doc ${doc.id}):`, detail);
      await markFailed(supabase, doc.id, doc.sale_id, detail);
      if (isAiUnavailableError(err)) {
        await reportAiUnavailableSafe({
          orgId: doc.organization_id,
          userId: context.userId,
          origem: "vendas",
          code: err.aiUnavailable,
          httpStatus: err.httpStatus,
          documentId: doc.id,
        });
        return { ok: false as const, error: AI_UNAVAILABLE_MESSAGE, aiUnavailable: true as const };
      }
      return {
        ok: false as const,
        error:
          "Não foi possível ler o documento automaticamente. Tente novamente ou preencha os dados manualmente.",
      };
    }

    await supabase
      .from("document_extractions")
      .upsert(
        { document_id: doc.id, sale_id: doc.sale_id, status: "done", raw_json: raw, error: null },
        { onConflict: "document_id" },
      );
    await supabase.from("sale_documents").update({ extraction_status: "done" }).eq("id", doc.id);

    return { ok: true as const, data: raw };
  });

/**
 * Aplica os dados extraídos aos campos da venda / partes / pagamento,
 * preenchendo APENAS campos ainda vazios (nunca sobrescreve dados do usuário).
 * Retorna a lista de campos preenchidos.
 */
export const applySaleExtractions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => ApplyInput.parse(input))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const userId = context.userId;
    const filled: string[] = [];

    const { data: todasExtracoes } = await supabase
      .from("document_extractions")
      // FK nomeada: a multiempresa (1b) adicionou uma 2ª FK composta (document_id, organization_id)
      // e o embed sem dica fica ambíguo no PostgREST (PGRST201).
      .select(
        "raw_json, sale_documents!document_extractions_document_id_fkey(tipo, parte, deleted_at)",
      )
      .eq("sale_id", data.saleId)
      .eq("status", "done");

    // Documento excluído (arquivado) não pode continuar alimentando a venda: o corretor trocou o
    // arquivo justamente porque estava errado (ex.: RG do 2º comprador enviado no 1º) — t_ca148813.
    const extractions = (todasExtracoes ?? []).filter((e) => !e.sale_documents?.deleted_at);
    if (!extractions.length) return { filled };

    // Merge: acumula sugestões por escopo
    const salePatch: Record<string, Json | undefined> = {};
    const paymentPatch: Record<string, Json | undefined> = {};
    const partiesPatch: Record<string, Record<string, Json | undefined>> = {};
    const certidoesPorPapel: Record<string, Json[]> = {};
    let enderecoComCep = false;

    for (const ext of extractions) {
      const r = (ext.raw_json ?? {}) as ExtractionData;
      const tipo: string = ext.sale_documents?.tipo ?? "outros";
      const parte: string = ext.sale_documents?.parte ?? "outros";

      // Campos do imóvel (matrícula, IPTU) — só se documento é do imóvel/outros
      if (parte === "imovel" || parte === "outros") {
        assign(salePatch, "matricula", r.matricula ?? r.numero_matricula);
        assign(salePatch, "imovel_id", r.codigo_imovel);
        assign(salePatch, "iptu", r.iptu ?? r.numero_iptu ?? r.inscricao_iptu);
        assign(salePatch, "imovel_endereco", r.endereco_imovel);
        if (r.endereco_imovel || r.endereco_cep || r.endereco_logradouro) {
          const partes = enderecoDaExtracao(r);
          // Documento com CEP (geralmente IPTU) define as partes: vale mais que matrícula sem CEP.
          if (partes.cep && !enderecoComCep) {
            enderecoComCep = true;
            for (const k of Object.keys(COLUNAS_ENDERECO) as (keyof typeof COLUNAS_ENDERECO)[])
              if (partes[k]) salePatch[COLUNAS_ENDERECO[k]] = partes[k];
          } else {
            for (const k of Object.keys(COLUNAS_ENDERECO) as (keyof typeof COLUNAS_ENDERECO)[])
              assign(salePatch, COLUNAS_ENDERECO[k], partes[k]);
          }
        }
        if (r.valor_venal) assign(salePatch, "valor_anunciado", num(r.valor_venal));
        if (r.valor_negociado) assign(salePatch, "valor_negociado", num(r.valor_negociado));
        // Só a matrícula tem a descrição completa do imóvel — um IPTU ou uma CND de condomínio
        // (outro documento do grupo "imovel") também podem preencher "observacoes_imovel" com
        // texto próprio deles (ex.: "certifico que não há débitos..."), e como o merge só respeita
        // ordem de chegada (não qual documento é o certo), esse texto errado podia "ganhar" da
        // descrição real da matrícula.
        // A descrição da matrícula é aplicada por RPC, que confere a extração real e trava o
        // campo no banco; não entra no patch genérico do corretor.

        // Pagamento (só de docs do imóvel/contrato/outros)
        if (r.entrada_valor) assign(paymentPatch, "entrada_valor", num(r.entrada_valor));
        if (r.financiamento_valor) {
          assign(paymentPatch, "financiamento", true);
          assign(paymentPatch, "financiamento_valor", num(r.financiamento_valor));
        }
        if (r.forma_pagamento) assign(salePatch, "forma_pagamento", r.forma_pagamento);
      }

      // Partes — a "parte" do documento decide o papel (comprador_1/2 ou vendedor_1/2).
      // Documentos do imóvel/outros não alimentam partes, exceto se tiverem nome_proprietario (vendedor_1).
      let papel: string | null = null;
      if (/^(comprador|vendedor)_\d+$/.test(parte)) {
        papel = parte;
      } else if (r.nome_proprietario) papel = "vendedor_1"; // matrícula com proprietário → vendedor

      // Nome/RG/CPF/profissão/e-mail/telefone só valem de documento de identidade (RG, CPF ou CNH) —
      // certidão e comprovante de endereço podem ser de outra pessoa (cônjuge, terceiro) e não devem
      // sobrescrever/atribuir dados de identidade à parte errada.
      const isIdentidade = tipo === "rg" || tipo === "cpf" || tipo === "cnh";
      // Cartão CNPJ/Última Alteração Contratual só existem pra parte marcada como pessoa jurídica —
      // roteiam CNPJ/razão social (da empresa) SOMADOS aos campos de pessoa física do representante
      // (rg/cpf/nome vêm de outro documento, ex. RG/CNH dele — ver ramo abaixo).
      const isPessoaJuridica = tipo === "cartao_cnpj" || tipo === "ultima_alteracao_contratual";
      const viaMatricula = papel === "vendedor_1" && (parte === "imovel" || parte === "outros");
      // Endereço só vem do comprovante de endereço — é o único documento com esse propósito.
      const endereco = tipo === "comprovante_endereco" ? r.endereco : null;
      // Regime de casamento só vem da certidão (rg/cpf/cnh não têm esse dado).
      const regimeCasamento = tipo === "certidao" ? r.regime_casamento : null;
      if (papel && isPessoaJuridica) {
        const email = r.email;
        const tel = r.telefone ?? r.celular;
        if (r.razao_social || r.cnpj || endereco || email || tel) {
          const p = (partiesPatch[papel] ??= {});
          assign(p, "razao_social", r.razao_social);
          // Coluna própria (cnpj) — não é cpf_cnpj, que agora guarda sempre o CPF do representante.
          assign(p, "cnpj", r.cnpj);
          assign(p, "endereco", endereco);
          assign(p, "email", email);
          assign(p, "telefone", tel);
        }
      } else if (papel) {
        // Certidão: profissão/nacionalidade por pessoa; resolvido mais abaixo contra a parte real.
        if (tipo === "certidao" && Array.isArray(r.pessoas_certidao)) {
          (certidoesPorPapel[papel] ??= []).push(...r.pessoas_certidao);
          partiesPatch[papel] ??= {};
        }
        const nome = isIdentidade
          ? (r.nome ?? r.nome_completo)
          : viaMatricula
            ? r.nome_proprietario
            : null;
        const rg = isIdentidade ? (r.rg ?? r.numero_rg) : null;
        const cpf = isIdentidade
          ? (r.cpf ?? r.cpf_cnpj ?? r.cnpj)
          : viaMatricula
            ? r.cpf_proprietario
            : null;
        const prof = isIdentidade ? r.profissao : null;
        // Nacionalidade só de documento de identidade da própria parte (certidão traz cônjuge).
        const nacionalidade = isIdentidade ? r.nacionalidade : null;
        const email = isIdentidade ? r.email : null;
        const tel = isIdentidade ? (r.telefone ?? r.celular) : null;
        if (
          nome ||
          rg ||
          cpf ||
          prof ||
          nacionalidade ||
          email ||
          tel ||
          endereco ||
          regimeCasamento
        ) {
          const p = (partiesPatch[papel] ??= {});
          assign(p, "nome", nome);
          assign(p, "rg", rg);
          assign(p, "cpf_cnpj", cpf);
          assign(p, "profissao", prof);
          assign(p, "nacionalidade", nacionalidade);
          assign(p, "email", email);
          assign(p, "telefone", tel);
          assign(p, "endereco", endereco);
          assign(p, "regime_casamento", regimeCasamento);
        }
      }
    }

    // CEP encontrado: rua/bairro/cidade/UF oficiais do ViaCEP prevalecem (só o CEP sai daqui).
    if (typeof salePatch.imovel_cep === "string") {
      const via = await buscarCep(salePatch.imovel_cep);
      const ruaDoc =
        typeof salePatch.imovel_logradouro === "string" ? salePatch.imovel_logradouro : null;
      if (via && !mesmaRua(ruaDoc, via.logradouro)) {
        delete salePatch.imovel_cep; // CEP não bate com a rua do documento: corretor confere.
      } else if (via) {
        if (via.logradouro) salePatch.imovel_logradouro = via.logradouro;
        if (via.bairro) salePatch.imovel_bairro = via.bairro;
        if (via.cidade) salePatch.imovel_cidade = via.cidade;
        if (via.uf) salePatch.imovel_uf = via.uf;
      }
    }

    // Aplica na venda (só campos vazios)
    if (Object.keys(salePatch).length) {
      const { data: cur } = await supabase
        .from("sales")
        .select("*")
        .eq("id", data.saleId)
        .maybeSingle();
      const patch: Record<string, Json | undefined> = {};
      const current = cur as unknown as Record<string, Json | undefined> | null;
      for (const [k, v] of Object.entries(salePatch)) {
        if (v == null || v === "") continue;
        if (current?.[k] == null || current[k] === "") {
          patch[k] = v;
          filled.push(`sale.${k}`);
        }
      }
      if (Object.keys(patch).length)
        await supabase
          .from("sales")
          .update(patch as TablesUpdate<"sales">)
          .eq("id", data.saleId);
    }

    // RPC verifica documento da mesma imobiliária, conteúdo da extração e campo vazio;
    // grava a origem de IA e ativa a trava sem permitir texto arbitrário vindo do cliente.
    if (
      extractions.some((ext) => {
        const raw = (ext.raw_json ?? {}) as ExtractionData;
        return ext.sale_documents?.tipo === "matricula" && !!raw.observacoes_imovel;
      })
    ) {
      const { data: aplicada, error: descricaoError } = await supabase.rpc(
        "aplicar_descricao_matricula",
        { _sale_id: data.saleId },
      );
      if (descricaoError) throw descricaoError;
      if (aplicada) filled.push("sale.imovel_observacoes");
    }

    // Pagamento (upsert)
    if (Object.keys(paymentPatch).length) {
      const { data: pay } = await supabase
        .from("sale_payment")
        .select("*")
        .eq("sale_id", data.saleId)
        .maybeSingle();
      const patch: Record<string, Json | undefined> = { sale_id: data.saleId };
      const currentPayment = pay as unknown as Record<string, Json | undefined> | null;
      let any = false;
      for (const [k, v] of Object.entries(paymentPatch)) {
        if (v == null || v === "") continue;
        if (!currentPayment || currentPayment[k] == null || currentPayment[k] === "") {
          patch[k] = v;
          filled.push(`payment.${k}`);
          any = true;
        }
      }
      if (any) {
        if (pay)
          await supabase
            .from("sale_payment")
            .update(patch as TablesUpdate<"sale_payment">)
            .eq("sale_id", data.saleId);
        else await supabase.from("sale_payment").insert(patch as TablesInsert<"sale_payment">);
      }
    }

    // Partes
    for (const [papel, fields] of Object.entries(partiesPatch)) {
      const { data: cur } = await supabase
        .from("sale_parties")
        .select("*")
        .eq("sale_id", data.saleId)
        .eq("papel", papel)
        .maybeSingle();
      const patch: Record<string, Json | undefined> = {};
      const currentParty = cur as unknown as Record<string, Json | undefined> | null;
      // Profissão/nacionalidade da certidão só da pessoa que bate com esta parte (CPF ou nome).
      const daCertidao = dadosDaCertidaoParaParte(certidoesPorPapel[papel], {
        nome: currentParty?.nome || fields.nome,
        cpf_cnpj: currentParty?.cpf_cnpj || fields.cpf_cnpj,
      });
      if (daCertidao) {
        assign(fields, "profissao", daCertidao.profissao);
        assign(fields, "nacionalidade", daCertidao.nacionalidade);
      }
      let any = false;
      for (const [k, v] of Object.entries(fields)) {
        if (v == null || v === "") continue;
        if (!currentParty || currentParty[k] == null || currentParty[k] === "") {
          patch[k] = v;
          filled.push(`${papel}.${k}`);
          any = true;
        }
      }

      // CPF extraído (ou já existente na parte) também tenta achar/ligar um cliente já cadastrado —
      // mesma lógica de PartiesStep.saveAll no client, só que precisa rodar aqui de novo porque a
      // IA escreve direto no banco sem passar pela tela (o onBlur do campo CPF nunca dispara nesse
      // caminho, então sem isso o reconhecimento de cliente nunca aconteceria pra parte preenchida
      // por documento).
      const cpfFinal = textValue(patch.cpf_cnpj) ?? cur?.cpf_cnpj;
      const normalizado = String(cpfFinal ?? "").replace(/\D/g, "");
      // Busca sempre pelo documento: se a parte estava ligada ao cadastro de outro CPF (vínculo
      // velho após correção do documento — t_d1738ada), religa no cadastro certo em vez de manter.
      const { data: clienteExistente } =
        normalizado.length >= 11
          ? await supabase
              .from("clientes")
              .select("*")
              .eq("cpf_cnpj_normalizado", normalizado)
              .maybeSingle()
          : { data: null };
      const vinculoCerto = !!clienteExistente && clienteExistente.id === cur?.cliente_id;
      if (normalizado.length >= 11 && !vinculoCerto) {
        if (clienteExistente) {
          patch.cliente_id = clienteExistente.id;
          any = true;
          const currentClient = clienteExistente as unknown as Record<string, Json | undefined>;
          for (const k of ["nome", "rg", "profissao", "email", "telefone", "endereco"]) {
            const jaTem = currentParty?.[k] ?? patch[k];
            if (!jaTem && currentClient[k]) {
              patch[k] = currentClient[k];
              filled.push(`${papel}.${k}`);
            }
          }
        } else {
          const { data: novoCliente, error: novoClienteError } = await supabase
            .from("clientes")
            .insert({
              tipo_pessoa: cur?.tipo_pessoa ?? "fisica",
              nome: textValue(patch.nome) ?? cur?.nome ?? null,
              cpf_cnpj: cpfFinal,
              rg: textValue(patch.rg) ?? cur?.rg ?? null,
              profissao: textValue(patch.profissao) ?? cur?.profissao ?? null,
              email: textValue(patch.email) ?? cur?.email ?? null,
              telefone: textValue(patch.telefone) ?? cur?.telefone ?? null,
              endereco: textValue(patch.endereco) ?? cur?.endereco ?? null,
              created_by: userId ?? null,
            })
            .select("id")
            .single();
          if (novoCliente) {
            patch.cliente_id = novoCliente.id;
            any = true;
          } else if (novoClienteError?.code === "23505") {
            // Corrida com PartiesStep.saveAll (usuário digitando o mesmo CPF na tela ao mesmo tempo
            // em que a IA grava a extração do documento) — o cliente já foi criado pelo outro lado.
            const { data: clienteDeNovo } = await supabase
              .from("clientes")
              .select("id")
              .eq("cpf_cnpj_normalizado", normalizado)
              .maybeSingle();
            if (clienteDeNovo) {
              patch.cliente_id = clienteDeNovo.id;
              any = true;
            }
          }
        }
      }

      if (any) {
        // Antes o erro era ignorado: se o banco recusasse, a parte (ex.: comprador_2) simplesmente
        // não existia e ninguém era avisado (t_ca148813). Agora a falha chega ao corretor.
        const { error: parteError } = cur
          ? await supabase
              .from("sale_parties")
              .update(patch as TablesUpdate<"sale_parties">)
              .eq("id", cur.id)
          : await supabase.from("sale_parties").insert({
              ...(patch as Omit<TablesInsert<"sale_parties">, "sale_id" | "papel">),
              sale_id: data.saleId,
              papel,
            });
        if (parteError) throw new Error(`Não foi possível gravar ${papel}: ${parteError.message}`);
      }
    }

    return { filled };
  });

// ---------------- helpers ----------------

async function markFailed(
  supabase: SupabaseClient<Database>,
  docId: string,
  saleId: string,
  err: string,
) {
  await supabase.from("sale_documents").update({ extraction_status: "failed" }).eq("id", docId);
  await supabase
    .from("document_extractions")
    .upsert(
      { document_id: docId, sale_id: saleId, status: "failed", error: err },
      { onConflict: "document_id" },
    );
}

function textValue(value: Json | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function assign(obj: Record<string, Json | undefined>, key: string, val: Json | undefined) {
  if (val == null || val === "") return;
  if (obj[key] == null || obj[key] === "") obj[key] = val;
}

function num(v: Json | undefined): number | null {
  if (v == null) return null;
  if (typeof v === "number") return v;
  const s = String(v)
    .replace(/[^\d,.-]/g, "")
    .replace(/\.(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function safeParseJson(text: string): ExtractionData | null {
  const t = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/, "")
    .replace(/```\s*$/, "");
  try {
    const parsed: unknown = JSON.parse(t);
    return isExtractionData(parsed) ? parsed : null;
  } catch {
    // O retorno pode conter texto em volta do JSON; a extração abaixo é o fallback esperado.
  }
  const m = t.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const parsed: unknown = JSON.parse(m[0]);
      return isExtractionData(parsed) ? parsed : null;
    } catch {
      // JSON parcial/inválido é tratado pelo retorno nulo abaixo.
    }
  }
  return null;
}

function isExtractionData(value: unknown): value is ExtractionData {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function buildPromptForType(tipo: string, filename: string, parte: string): string {
  const parteMatch = parte.match(/^(comprador|vendedor)_(\d+)$/);
  const pessoaLabel = parteMatch
    ? `${parteMatch[2]}º CLIENTE ${parteMatch[1] === "comprador" ? "COMPRADOR" : "VENDEDOR"}`
    : null;
  const parteHint = pessoaLabel
    ? `\n\nATENÇÃO: Este documento pertence ao ${pessoaLabel} da venda. Os dados pessoais extraídos devem ser atribuídos a essa pessoa.`
    : parte === "imovel"
      ? "\n\nATENÇÃO: Este documento é do IMÓVEL (não é documento pessoal)."
      : "";
  const base = `Documento: ${filename} (tipo declarado: ${tipo}).${parteHint}\n\nExtraia os campos abaixo do documento. Se um campo não estiver presente, use null. Responda em JSON puro (sem markdown).`;
  const commonPessoal = `\n\nCampos pessoais possíveis:
{
  "nome": string|null,
  "cpf": string|null,
  "rg": string|null,
  "data_nascimento": string|null,
  "estado_civil": string|null,
  "regime_casamento": string|null,
  "nacionalidade": string|null,
  "profissao": string|null,
  "endereco": string|null,
  "email": string|null,
  "telefone": string|null
}
Se o documento for uma certidão de casamento, "regime_casamento" é o regime de bens declarado nela (ex.: "Comunhão parcial de bens", "Comunhão universal de bens", "Separação total de bens", "Separação obrigatória de bens", "Participação final nos aquestos").`;
  // Certidão traz mais de uma pessoa: cada uma com seus próprios dados, para o sistema gravar
  // profissão/nacionalidade só na parte que bater (t_ca148813). Campos acima continuam iguais.
  const certidaoPessoasHint = `\n\nSe for certidão (casamento, nascimento etc.), inclua também "pessoas_certidao": uma lista com CADA pessoa principal citada (ex.: os dois cônjuges), cada item no formato {"nome": string|null, "cpf": string|null, "profissao": string|null, "nacionalidade": string|null}. Copie a profissão e a nacionalidade de cada pessoa exatamente como estão na certidão e nunca misture os dados de uma pessoa com os da outra. Não inclua pais, testemunhas ou oficial do cartório.`;
  // "observacoes_imovel" só entra no schema pedido pra matrícula — é o único documento com a
  // descrição completa do imóvel. Deixar esse campo disponível também pra IPTU/CND de condomínio
  // fazia a IA "achar" algo pra preencher ali (ex.: o texto de "não há débitos" da CND), que depois
  // podia vencer a descrição real da matrícula na hora de mesclar os documentos (ver applySaleExtractions).
  const commonImovel = (incluirObservacoes: boolean) => `\n\nCampos do imóvel possíveis:
{
  "matricula": string|null,
  "codigo_imovel": string|null,
  "iptu": string|null,
  "inscricao_iptu": string|null,
  "endereco_imovel": string|null,
  "endereco_cep": string|null,
  "endereco_logradouro": string|null,
  "endereco_numero": string|null,
  "endereco_complemento": string|null,
  "endereco_bairro": string|null,
  "endereco_cidade": string|null,
  "endereco_uf": string|null,
  "area_total": string|null,
  "area_construida": string|null,
  "valor_venal": string|null,
  "nome_proprietario": string|null,
  "cpf_proprietario": string|null${incluirObservacoes ? ',\n  "area_privativa": string|null,\n  "observacoes_imovel": string|null' : ""}
}`;
  // Matrícula traz a descrição completa do imóvel (cômodos, medidas, confrontações, unidade,
  // bloco/torre, vaga de garagem, fração ideal etc.) — sem essa instrução explícita a IA tende a
  // devolver um resumo curto (ou nada) em vez do texto integral que o corretor quer aproveitar.
  // Endereço: o texto completo continua em "endereco_imovel" (como sempre foi); as partes
  // separadas alimentam o relatório por bairro/cidade.
  const enderecoHint = `\n\nEm "endereco_imovel" mantenha o endereço completo como consta no documento. Preencha também as partes separadas: "endereco_logradouro" (tipo e nome da via, sem número), "endereco_numero", "endereco_complemento" (apto, bloco, torre, casa, unidade, lote/quadra), "endereco_bairro" (o bairro ou loteamento; não use zona fiscal como "Região Sul"), "endereco_cidade", "endereco_uf" (sigla) e "endereco_cep" (só se aparecer no documento; nunca invente).`;
  const matriculaDescricaoHint = `\n\nATENÇÃO: em "observacoes_imovel", copie a descrição COMPLETA e literal do imóvel exatamente como consta na matrícula (o parágrafo que descreve o imóvel: cômodos, área privativa/comum, medidas, confrontações, unidade, bloco/torre, vaga de garagem, fração ideal etc.) — transcreva o texto integral, não resuma. NÃO copie texto de certidões de débito, IPTU ou outros documentos — só o que está literalmente na matrícula. Em "area_privativa", informe a área privativa (ou área real privativa) da unidade autônoma, como escrita na matrícula (ex.: "54,80 m²"); deixe null em casa ou terreno sem área privativa. Nunca use a fração ideal do terreno como área privativa.`;
  const commonPessoaJuridica = `\n\nCampos de pessoa jurídica possíveis:
{
  "razao_social": string|null,
  "cnpj": string|null,
  "endereco": string|null,
  "email": string|null,
  "telefone": string|null
}`;
  const isPessoaJuridica = tipo === "cartao_cnpj" || tipo === "ultima_alteracao_contratual";
  if (pessoaLabel && isPessoaJuridica) return base + commonPessoaJuridica;
  if (pessoaLabel) return base + commonPessoal + (tipo === "certidao" ? certidaoPessoasHint : "");
  if (parte === "imovel")
    return (
      base +
      commonImovel(tipo === "matricula") +
      enderecoHint +
      (tipo === "matricula" ? matriculaDescricaoHint : "")
    );
  if (isPessoaJuridica) return base + commonPessoaJuridica;
  if (tipo === "rg" || tipo === "cpf" || tipo === "certidao" || tipo === "comprovante_endereco")
    return base + commonPessoal + (tipo === "certidao" ? certidaoPessoasHint : "");
  if (tipo === "matricula" || tipo === "iptu")
    return (
      base +
      commonImovel(tipo === "matricula") +
      enderecoHint +
      (tipo === "matricula" ? matriculaDescricaoHint : "")
    );
  return base + commonPessoal + commonImovel(false) + enderecoHint;
}
