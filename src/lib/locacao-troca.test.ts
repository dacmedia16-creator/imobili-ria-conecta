// t_4110c949 — troca de garantia/modelo + pedido do corretor + avisos (spec §8.1 itens 1–9, 32, 33, 38/39 lado do front).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  ETAPAS_PEDIDO,
  ETAPAS_TROCA,
  MSG_ENVIO_REGISTRADO,
  MSG_SEM_MODELO,
  MSG_TIPO_ADAPTADO,
  anexoVale,
  camposAposTroca,
  camposDaGarantia,
  chaveModeloDaCombinacao,
  checklistDaGarantia,
  dadosTroca,
  etiquetaMinutaAnterior,
  impactoDaTroca,
  lerPrevia,
  lerTrocas,
  linhasImpacto,
  motivoDevolucaoTroca,
  motivoValido,
  pedidoSemMudanca,
  podePedirTroca,
  podeTrocar,
  rotuloCombinacao,
  taxaDepois,
  trocaSemMudanca,
  type Combinacao,
  type EntradaImpacto,
} from "./locacao-troca";
import {
  chaveModeloLocacao,
  modeloDaMontagem,
  type LocacaoBase,
  type Montagem,
} from "./locacao-montagem";
import { TITULO_AVISO_LOCACAO, type EventoAvisoLocacao } from "./locacao-avisos";
import { enviarFilaLocacao } from "./locacao-avisos.server";
import { lerDetalhe } from "./locacao";

const MIG = readFileSync("supabase/migrations/20270210120000_locacao_troca_garantia.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270210120000_locacao_troca_garantia.rollback.sql",
  "utf8",
);

// Lista padrão (espelho de public.locacao_docs_padrao, migration 20261129120000).
const DOCS: Record<string, string[]> = {
  locatario: [
    "RG/CNH do locatário",
    "CPF do locatário",
    "Comprovante de renda do locatário",
    "Comprovante de residência do locatário",
    "Comprovante de estado civil do locatário",
  ],
  fiador: [
    "RG/CNH do fiador",
    "Comprovante de renda do fiador",
    "Matrícula do imóvel do fiador (quitado)",
    // t_23222cf1: o comprovante (obrigatório, nascimento ou casamento) substituiu "(se casado)".
    "Comprovante de estado civil do fiador",
  ],
  // t_1700b91e: caução não tem documento na Documentação (comprovante do depósito e termo vão ao Pós-assinatura).
  caucao: [],
  proprietario: [
    "RG/CNH do proprietário",
    "Matrícula atualizada do imóvel",
    "Formulário do proprietário (dados bancários p/ repasse)",
    "Último IPTU / conta de consumo",
    "Comprovante de estado civil do proprietário",
  ],
};

const seguroPorto: Combinacao & { taxaAdm: number } = {
  garantia: "seguro_fianca",
  seguradora: "porto",
  tipo: "residencial",
  semAdministracao: false,
  taxaAdm: 10,
};
const fiador: Combinacao & { taxaAdm: number } = {
  garantia: "fiador",
  tipo: "residencial",
  semAdministracao: false,
  taxaAdm: 10,
};
const entregue = (itens: string[], arquivado = false) => itens.map((item) => ({ item, arquivado }));
const base = (o: Partial<EntradaImpacto>): EntradaImpacto => ({
  de: seguroPorto,
  para: fiador,
  etapa: "minuta",
  documentos: DOCS,
  entregues: entregue([...DOCS.locatario, ...DOCS.proprietario]),
  anexos: [],
  linksAtivos: [],
  minutas: [],
  campos: {},
  ...o,
});
const sit = (etapa: string, o: Partial<{ situacao: string; envioRegistrado: boolean }> = {}) => ({
  etapa: etapa as never,
  situacao: o.situacao ?? "ativa",
  envioRegistrado: o.envioRegistrado ?? false,
});
const contratos = { papeis: ["contratos"], admin: false };

describe("1) podeTrocar", () => {
  it("contratos em conferência e minuta → pode", () => {
    expect(podeTrocar(sit("conferencia"), contratos).ok).toBe(true);
    expect(podeTrocar(sit("minuta"), contratos).ok).toBe(true);
    expect(podeTrocar(sit("minuta"), { papeis: [], admin: true }).ok).toBe(true);
  });
  it("assinatura: sem envio pode; com envio registrado bloqueia com a mensagem", () => {
    expect(podeTrocar(sit("assinatura"), contratos).ok).toBe(true);
    const r = podeTrocar(sit("assinatura", { envioRegistrado: true }), contratos);
    expect(r).toEqual({ ok: false, motivo: MSG_ENVIO_REGISTRADO });
  });
  it("corretor, gestora e vistoria não trocam", () => {
    for (const papeis of [[], ["gestora"], ["vistoria"]]) {
      const r = podeTrocar(sit("minuta"), { papeis, admin: false });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.motivo).toMatch(/Só o setor de contratos troca/);
    }
  });
  it("pós-assinatura, chaves, comissão, documentação e encerrada → não", () => {
    for (const e of ["pos_assinatura", "chaves", "comissao", "documentacao", "pre_analise"])
      expect(podeTrocar(sit(e), contratos).ok).toBe(false);
    expect(podeTrocar(sit("minuta", { situacao: "encerrada" }), contratos).ok).toBe(false);
  });
  it("etapas espelham o banco (locacao_troca_exige)", () => {
    expect(ETAPAS_TROCA).toEqual(["conferencia", "minuta", "assinatura"]);
    expect(MIG).toContain("_l.etapa NOT IN ('conferencia', 'minuta', 'assinatura')");
    expect(MIG).toContain(MSG_ENVIO_REGISTRADO);
  });
});

describe("2) trocaSemMudanca", () => {
  it("mesma garantia+modelo+tipo+administração → sem mudança", () => {
    expect(trocaSemMudanca(seguroPorto, { ...seguroPorto })).toBe(true);
    // seguradora de quem não é seguro é ignorada
    expect(trocaSemMudanca(fiador, { ...fiador, seguradora: "porto" })).toBe(true);
  });
  it("qualquer diferença → muda", () => {
    expect(trocaSemMudanca(seguroPorto, fiador)).toBe(false);
    expect(trocaSemMudanca(seguroPorto, { ...seguroPorto, seguradora: "pottencial" })).toBe(false);
    expect(trocaSemMudanca(seguroPorto, { ...seguroPorto, tipo: "comercial" })).toBe(false);
    expect(trocaSemMudanca(seguroPorto, { ...seguroPorto, semAdministracao: true })).toBe(false);
    const cd = {
      garantia: "caucao",
      cauTipo: "dinheiro",
      tipo: "residencial",
      semAdministracao: false,
    } as const;
    expect(trocaSemMudanca(cd, { ...cd, cauTipo: "imovel" })).toBe(false);
  });
});

describe("3) impacto seguro-fiança → fiador", () => {
  const i = impactoDaTroca(
    base({ minutas: [1], campos: { d_seg_seguradora: "porto", d_prop_nome: "X" } }),
  );
  it("faltam os documentos obrigatórios do fiador (inclui o comprovante de estado civil)", () => {
    expect(i.faltam).toEqual([
      "RG/CNH do fiador",
      "Comprovante de renda do fiador",
      "Matrícula do imóvel do fiador (quitado)",
      "Comprovante de estado civil do fiador",
    ]);
  });
  it("links: nenhum a invalidar; oferece o do fiador (não envia sozinho)", () => {
    expect(i.linksInvalidar).toEqual([]);
    expect(i.linksOferecer).toEqual(["fiador"]);
  });
  it("etapa destino = Documentação devolvida; corretor recebe o aviso de devolução", () => {
    expect(i.etapaDepois).toBe("documentacao");
    expect(i.devolvida).toBe(true);
    expect(i.quemAvisado).toMatch(/documentação devolvida/);
    expect(motivoDevolucaoTroca(i)).toBe(
      "Garantia trocada de Seguro-fiança (Porto) para Fiador; faltam: RG/CNH do fiador; Comprovante de renda do fiador; Matrícula do imóvel do fiador (quitado); Comprovante de estado civil do fiador",
    );
  });
  it("resumo cita minuta v1 no histórico e v2 a gerar", () => {
    expect(linhasImpacto(i).join("\n")).toMatch(/v1 ficam no histórico .*gere e envie a v2/);
  });
});

describe("4) impacto fiador → seguro-fiança", () => {
  const i = impactoDaTroca(
    base({
      de: fiador,
      para: seguroPorto,
      etapa: "conferencia",
      entregues: entregue([...DOCS.locatario, ...DOCS.fiador, ...DOCS.proprietario]),
      linksAtivos: ["locatario", "fiador"],
    }),
  );
  it("docs do fiador arquivados, link do fiador invalidado", () => {
    expect(i.docsArquivar).toEqual(DOCS.fiador);
    expect(i.linksInvalidar).toEqual(["fiador"]);
    expect(i.linksOferecer).toEqual([]);
  });
  it("apólice pendente e fica na etapa atual (sem documento novo)", () => {
    expect(i.apolicePendente).toBe(true);
    expect(i.faltam).toEqual([]);
    expect(i.etapaDepois).toBe("conferencia");
    expect(i.devolvida).toBe(false);
    expect(i.quemAvisado).toMatch(/Ninguém por WhatsApp/);
  });
});

describe("5) trocas de modelo dentro da garantia, tipo e administração", () => {
  it("caução dinheiro → imóvel: sem documento novo, campos do dinheiro arquivados", () => {
    const de = {
      garantia: "caucao",
      cauTipo: "dinheiro",
      tipo: "residencial",
      semAdministracao: false,
      taxaAdm: 10,
    } as const;
    const i = impactoDaTroca(
      base({
        de,
        para: { ...de, cauTipo: "imovel" },
        entregues: entregue([...DOCS.locatario, ...DOCS.caucao, ...DOCS.proprietario]),
        campos: { d_cau_tipo: "dinheiro", d_cau_valor: "6000", d_prop_nome: "X" },
      }),
    );
    expect(i.faltam).toEqual([]);
    expect(i.etapaDepois).toBe("minuta");
    // Modelo mudou (dinheiro → imóvel): todo o grupo do dinheiro sai; o tipo novo é gravado pela troca.
    expect(i.camposArquivar).toEqual(["d_cau_tipo", "d_cau_valor"]);
    expect(i.modeloPara).toBe("caucao_imovel");
  });
  it("Porto → Pottencial: nada muda nos documentos; v1 vira histórico", () => {
    const i = impactoDaTroca(
      base({ para: { ...seguroPorto, seguradora: "pottencial" }, minutas: [1] }),
    );
    expect(i.faltam).toEqual([]);
    expect(i.docsArquivar).toEqual([]);
    expect(i.modeloPara).toBe("seguro_pottencial");
    expect(i.minutasHistorico).toEqual([1]);
  });
  it("Porto → Pottencial: apólice Porto arquivada e apólice pendente (devolução 1, regressão)", () => {
    const i = impactoDaTroca(
      base({
        para: { ...seguroPorto, seguradora: "pottencial" },
        anexos: [{ tipo: "apolice", arquivado: false }],
        campos: { d_seg_seguradora: "porto", d_seg_apolice: "AP-1" },
      }),
    );
    expect(i.anexosArquivar).toEqual(["apolice"]);
    expect(i.apolicePendente).toBe(true);
    expect(i.camposArquivar).toEqual(["d_seg_apolice", "d_seg_seguradora"]);
    expect(linhasImpacto(i)).toContain("Apólice pendente: anexe a apólice do seguro-fiança.");
  });
  it("voltando Pottencial → Porto: a apólice Porto reativa; a Pottencial é arquivada", () => {
    const pot = { ...seguroPorto, seguradora: "pottencial" as const };
    const i = impactoDaTroca(
      base({
        de: pot,
        para: seguroPorto,
        anexos: [
          { tipo: "apolice", arquivado: true, modelo: "seguro_porto" },
          { tipo: "apolice", arquivado: false },
        ],
      }),
    );
    expect(i.anexosReativar).toEqual(["apolice"]);
    expect(i.anexosArquivar).toEqual(["apolice"]);
    expect(i.apolicePendente).toBe(false);
    // Apólice arquivada de OUTRA seguradora não volta a valer.
    const j = impactoDaTroca(
      base({
        de: pot,
        para: { ...seguroPorto, seguradora: "tokio" },
        anexos: [{ tipo: "apolice", arquivado: true, modelo: "seguro_porto" }],
      }),
    );
    expect(j.anexosReativar).toEqual([]);
    expect(j.apolicePendente).toBe(true);
  });
  it("anexoVale espelha locacao_troca_anexo_vale", () => {
    expect(anexoVale("apolice", "seguro_porto", seguroPorto)).toBe(true);
    expect(anexoVale("apolice", "seguro_porto", { ...seguroPorto, seguradora: "pottencial" })).toBe(
      false,
    );
    expect(anexoVale("apolice", "seguro_porto", fiador)).toBe(false);
    expect(anexoVale("loft_termos", null, { garantia: "loft" })).toBe(true);
    expect(MIG).toMatch(/_modelo_do_anexo IS NOT DISTINCT FROM _modelo/);
  });
  it("residencial → comercial: aviso de texto residencial adaptado", () => {
    const i = impactoDaTroca(base({ para: { ...seguroPorto, tipo: "comercial" } }));
    expect(i.avisos).toContain(MSG_TIPO_ADAPTADO);
  });
  it("com → sem administração: taxa 0 e chave _intermediacao", () => {
    const i = impactoDaTroca(base({ para: { ...seguroPorto, semAdministracao: true } }));
    expect(i.taxaAdm).toBe(0);
    expect(i.modeloPara).toBe("seguro_porto_intermediacao");
    expect(taxaDepois({ semAdministracao: true, taxaAdm: 0 }, false)).toBe(10);
    expect(taxaDepois({ semAdministracao: false, taxaAdm: 8 }, false)).toBe(8);
  });
  it("garantia sem modelo (título de capitalização): troca permitida com aviso de anexar minuta", () => {
    const i = impactoDaTroca(base({ para: { ...fiador, garantia: "titulo_capitalizacao" } }));
    expect(i.modeloPara).toBeNull();
    expect(i.avisos).toContain(MSG_SEM_MODELO);
  });
  it("assinatura sem envio e sem documento novo: volta para Minuta", () => {
    const i = impactoDaTroca(
      base({ etapa: "assinatura", para: { ...seguroPorto, seguradora: "tokio" } }),
    );
    expect(i.etapaDepois).toBe("minuta");
    expect(i.voltaParaMinuta).toBe(true);
  });
});

describe("6) campos arquivados", () => {
  it("só os d_* do grupo da garantia antiga saem; comuns ficam", () => {
    const campos = {
      d_seg_seguradora: "porto",
      d_seg_apolice: "AP-1",
      d_prop_nome: "Locador",
      aluguel: "2000.00",
      prazo_meses: "30",
      d_loc_nome: "Locatário",
    };
    const r = camposAposTroca(campos, seguroPorto, fiador);
    expect(r.arquivados).toEqual({ d_seg_seguradora: "porto", d_seg_apolice: "AP-1" });
    expect(r.campos).toEqual({
      d_prop_nome: "Locador",
      aluguel: "2000.00",
      prazo_meses: "30",
      d_loc_nome: "Locatário",
    });
  });
  it("trocar só a seguradora arquiva o nº da apólice antiga e grava a seguradora nova (devolução 1)", () => {
    const r = camposAposTroca(
      { d_seg_seguradora: "porto", d_seg_apolice: "AP", d_prop_nome: "L" },
      seguroPorto,
      { ...seguroPorto, seguradora: "almada" },
    );
    expect(r.arquivados).toEqual({ d_seg_seguradora: "porto", d_seg_apolice: "AP" });
    expect(r.campos).toEqual({ d_seg_seguradora: "almada", d_prop_nome: "L" });
  });
  it("voltar à seguradora anterior traz o nº da apólice dela da cópia", () => {
    const r = camposAposTroca(
      { d_seg_seguradora: "pottencial" },
      { ...seguroPorto, seguradora: "pottencial" },
      seguroPorto,
      { d_seg_seguradora: "porto", d_seg_apolice: "AP-1" },
    );
    expect(r.campos).toEqual({ d_seg_seguradora: "porto", d_seg_apolice: "AP-1" });
  });
  it("grupos espelham CAMPOS_GARANTIA e o SQL (locacao_troca_campos_grupo)", () => {
    expect(camposDaGarantia(fiador)).toContain("d_fia_matricula");
    expect(camposDaGarantia(seguroPorto)).toEqual(["d_seg_apolice", "d_seg_seguradora"]);
    for (const k of [...camposDaGarantia(fiador), ...camposDaGarantia({ garantia: "caucao" })])
      expect(MIG).toContain(`'${k.slice(2)}'`);
  });
});

describe("7) voltar à garantia original reativa os arquivados", () => {
  it("docs e apólice arquivados voltam a valer; campos voltam da cópia", () => {
    const i = impactoDaTroca(
      base({
        de: fiador,
        para: seguroPorto,
        entregues: [...entregue(DOCS.locatario), ...entregue(DOCS.fiador)],
        anexos: [{ tipo: "apolice", arquivado: true, modelo: "seguro_porto" }],
      }),
    );
    expect(i.anexosReativar).toEqual(["apolice"]);
    expect(i.apolicePendente).toBe(false);
    const j = impactoDaTroca(
      base({
        entregues: [
          ...entregue([...DOCS.locatario, ...DOCS.proprietario]),
          ...entregue(DOCS.fiador, true),
        ],
      }),
    );
    expect(j.docsReativar).toEqual(DOCS.fiador);
    expect(j.faltam).toEqual([]);
    expect(j.devolvida).toBe(false);
    const r = camposAposTroca({ d_prop_nome: "L" }, fiador, seguroPorto, {
      d_seg_seguradora: "porto",
      d_seg_apolice: "AP-1",
    });
    expect(r.campos).toEqual({
      d_prop_nome: "L",
      d_seg_seguradora: "porto",
      d_seg_apolice: "AP-1",
    });
  });
});

describe("8) modelo após a troca aponta para o novo", () => {
  const b = (garantia: string, semAdministracao = false): LocacaoBase => ({
    codigo: "LOC-0001",
    endereco: "Rua Ficticia",
    aluguel: 2000,
    taxaAdm: 10,
    semAdministracao,
    tipo: "residencial",
    garantia,
    ficha: { imovelId: "" },
  });
  it("chaveModeloLocacao/modeloDaMontagem com os campos depois da troca", () => {
    const { campos } = camposAposTroca({ d_seg_seguradora: "porto" }, seguroPorto, fiador);
    const m: Montagem = {
      campos,
      contrato: { seg_seguradora: "porto" },
      administradora: { nome: "", cnpj: "", creci: "", cidade: "", uf: "" },
      modelos: {},
    };
    expect(chaveModeloLocacao(b("fiador"), campos)).toBe("fiador");
    expect(chaveModeloDaCombinacao(fiador)).toBe("fiador");
    // sem modelo carregado para a chave nova, nunca usa o antigo
    expect(modeloDaMontagem(b("fiador"), m, campos)).toBeNull();
    const seg = camposAposTroca({}, fiador, { ...seguroPorto, seguradora: "tokio" }).campos;
    expect(chaveModeloLocacao(b("seguro_fianca"), { seg_seguradora: seg.d_seg_seguradora })).toBe(
      "seguro_tokio",
    );
  });
});

describe("9) motivo obrigatório", () => {
  it("<5 caracteres → inválido; 5–500 → ok; >500 → inválido", () => {
    expect(motivoValido("abcd")).toBe(false);
    expect(motivoValido("   abcd   ")).toBe(false);
    expect(motivoValido("abcde")).toBe(true);
    expect(motivoValido("x".repeat(501))).toBe(false);
  });
  it("dadosTroca manda o motivo aparado e a confirmação", () => {
    expect(dadosTroca({ ...seguroPorto, seguradora: "almada" }, "  mudou  ", true)).toEqual({
      garantia: "seguro_fianca",
      seguradora: "almada",
      tipo: "residencial",
      sem_administracao: false,
      motivo: "mudou",
      entendi: true,
    });
  });
});

describe("32) podePedirTroca", () => {
  it("corretor da locação em documentação/conferência/minuta/assinatura sem envio → pode", () => {
    for (const e of ["documentacao", "conferencia", "minuta", "assinatura"])
      expect(podePedirTroca(sit(e), { souCorretorDaLocacao: true }).ok).toBe(true);
    expect(ETAPAS_PEDIDO).toEqual(["documentacao", "conferencia", "minuta", "assinatura"]);
  });
  it("gestora/vistoria/contratos (não corretor da locação) → não", () => {
    expect(podePedirTroca(sit("minuta"), { souCorretorDaLocacao: false }).ok).toBe(false);
  });
  it("encerrada, pós-assinatura e assinatura com envio → não", () => {
    expect(
      podePedirTroca(sit("minuta", { situacao: "encerrada" }), { souCorretorDaLocacao: true }).ok,
    ).toBe(false);
    expect(podePedirTroca(sit("pos_assinatura"), { souCorretorDaLocacao: true }).ok).toBe(false);
    expect(
      podePedirTroca(sit("assinatura", { envioRegistrado: true }), { souCorretorDaLocacao: true })
        .ok,
    ).toBe(false);
  });
});

describe("33) pedido sem motivo ou igual ao atual", () => {
  it("garantia igual (sem modelo, ou mesmo modelo) → recusa; outra → ok", () => {
    expect(pedidoSemMudanca(seguroPorto, { garantia: "seguro_fianca" })).toBe(true);
    expect(pedidoSemMudanca(seguroPorto, { garantia: "seguro_fianca", seguradora: "porto" })).toBe(
      true,
    );
    expect(pedidoSemMudanca(seguroPorto, { garantia: "seguro_fianca", seguradora: "tokio" })).toBe(
      false,
    );
    expect(pedidoSemMudanca(seguroPorto, { garantia: "fiador" })).toBe(false);
    expect(motivoValido("abc")).toBe(false);
  });
  it("banco: um pedido aberto por locação e mensagem de pedido aberto", () => {
    expect(MIG).toContain("CREATE UNIQUE INDEX locacao_garantia_pedidos_aberto_uidx");
    expect(MIG).toContain("WHERE estado = 'aberto'");
    expect(MIG).toContain(
      "Já existe um pedido aberto (de % para %). Aguarde o setor de contratos ou cancele o pedido.",
    );
  });
});

describe("34–38) avisos: destinatários, chaves e reserva (contrato do banco)", () => {
  it("locacao_aviso_contratos: só contratos da mesma imobiliária, máx. 3, sem quem disparou nem o corretor", () => {
    const f = MIG.slice(MIG.indexOf("CREATE FUNCTION public.locacao_aviso_contratos"));
    expect(f).toMatch(
      /p\.organization_id = _l\.organization_id AND p\.papel = 'contratos' AND pr\.ativo/,
    );
    expect(f).toMatch(
      /p\.user_id IS DISTINCT FROM auth\.uid\(\) AND p\.user_id <> _l\.corretor_id/,
    );
    expect(f).toMatch(/LIMIT 3/);
    expect(f).toMatch(/ON CONFLICT \(chave\) DO NOTHING/);
  });
  it("chaves de idempotência de cada evento", () => {
    expect(MIG).toContain("_l.id::text || ':troca_pedida:' || _pid::text");
    expect(MIG).toContain("_chave_base || ':' || u");
    expect(MIG).toContain("_l.id::text || ':troca_recusada:' || _p.id::text");
    expect(MIG).toContain("':devolvida:troca:' || _tr::text");
  });
  it("reservar: ativo também para contratos SÓ no troca_pedida", () => {
    expect(MIG).toMatch(
      /OR \(u\.evento = 'troca_pedida' AND EXISTS \(SELECT 1 FROM public\.locacao_papeis lp[\s\S]*?lp\.papel = 'contratos'\)\)\)/,
    );
    // rollback devolve a regra antiga (só o corretor)
    expect(RB).toContain("coalesce(p.ativo, false) AND l.corretor_id = u.destinatario_id,");
  });
});

describe("39) trava LOCACAO_AVISOS_WHATSAPP e títulos dos eventos novos", () => {
  it("trava desligada: nada é reservado nem enviado", async () => {
    const rpc = vi.fn();
    const fetchFn = vi.fn();
    for (const v of [undefined, "", "off", "ON", "true"]) {
      const r = await enviarFilaLocacao("loc", {
        rpc,
        env: { LOCACAO_AVISOS_WHATSAPP: v, ZIONTALK_API_KEY: "k" },
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      expect(r.desligado).toBe(true);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("TITULO_AVISO_LOCACAO tem os 2 eventos novos e o CHECK do banco tem os 10", () => {
    expect(TITULO_AVISO_LOCACAO.troca_pedida).toBe("Pedido de troca de garantia");
    expect(TITULO_AVISO_LOCACAO.troca_recusada).toBe("Pedido de troca recusado");
    const chk = MIG.slice(MIG.indexOf("ADD CONSTRAINT locacao_avisos_evento_check"));
    const eventos = Object.keys(TITULO_AVISO_LOCACAO) as EventoAvisoLocacao[];
    expect(eventos).toHaveLength(10);
    for (const e of eventos) expect(chk.slice(0, 400)).toContain(`'${e}'`);
  });
  it("trava ligada: aviso de pedido de troca vai com o título e o link da locação", async () => {
    const enviados: string[] = [];
    const rpc = vi.fn(async (fn: string) => {
      if (fn === "locacao_avisos_reservar")
        return {
          data: [
            {
              aviso_id: "a1",
              evento: "troca_pedida",
              texto: "Pedido de troca de garantia: Seguro-fiança (Porto) → Fiador. Motivo: mudou",
              codigo: "LOC-0001",
              endereco: null,
              telefone: "15999990000",
              ativo: true,
              quer_whatsapp: true,
              locacao_id: "loc-1",
            },
          ],
          error: null,
        };
      return { data: null, error: null };
    });
    const fetchFn = vi.fn(async (_u: string, init: { body: string }) => {
      enviados.push(decodeURIComponent(init.body.replace(/\+/g, " ")));
      return new Response("", { status: 201 });
    });
    const r = await enviarFilaLocacao("loc-1", {
      rpc,
      env: { LOCACAO_AVISOS_WHATSAPP: "on", ZIONTALK_API_KEY: "k" },
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(r.enviados).toBe(1);
    expect(enviados[0]).toMatch(/Pedido de troca de garantia/);
    expect(enviados[0]).toMatch(/\/locacoes\/loc-1/);
  });
});

describe("leitura das RPCs e etiqueta da minuta", () => {
  it("lerPrevia monta o impacto do banco", () => {
    const i = lerPrevia({
      de: {
        garantia: "seguro_fianca",
        tipo: "residencial",
        sem_administracao: false,
        seguradora: "porto",
        rotulo: "Seguro-fiança (Porto)",
      },
      para: {
        garantia: "fiador",
        tipo: "residencial",
        sem_administracao: false,
        taxa_adm: 10,
        rotulo: "Fiador",
      },
      etapa: "minuta",
      etapa_depois: "documentacao",
      devolvida: true,
      checklist_atual: DOCS.locatario,
      checklist_novo: [...DOCS.locatario, ...DOCS.fiador],
      faltam: ["RG/CNH do fiador"],
      entregues: [{ item: "RG/CNH do locatário", arquivado: false }],
      anexos: [{ tipo: "apolice", arquivado: false }],
      links_ativos: [],
      minutas: [1],
      campos_arquivar: ["d_seg_seguradora"],
    });
    expect(i.rotuloDe).toBe("Seguro-fiança (Porto)");
    expect(i.anexosArquivar).toEqual(["apolice"]);
    expect(i.linksOferecer).toEqual(["fiador"]);
    expect(i.devolvida).toBe(true);
    expect(i.camposArquivar).toEqual(["d_seg_seguradora"]);
  });
  it("lerTrocas lê pedido aberto, arquivados e garantia de cada minuta (formato fechado)", () => {
    const e = lerTrocas({
      atual: { garantia: "seguro_fianca", seguradora: "porto", tipo: "residencial" },
      pedido_aberto: {
        id: "p1",
        para_garantia: "fiador",
        para_modelo: {},
        motivo: "mudou",
        rotulo: "Seguro-fiança → Fiador",
        meu: false,
      },
      docs_arquivados: [{ id: "d1", item: "RG/CNH do fiador", nome_arquivo: "rg.pdf" }],
      anexos_arquivados: [{ id: "a1", tipo: "apolice", numero: "AP-1", nome_arquivo: "a.pdf" }],
      minutas: [{ versao: 1, garantia_na_geracao: "seguro_fianca" }],
      trocas: "lixo",
    });
    expect(e.pedidoAberto?.paraGarantia).toBe("fiador");
    expect(e.arquivados.map((a) => a.detalhe)).toEqual(["RG/CNH do fiador", "Apólice nº AP-1"]);
    expect(e.garantiaDaMinuta[1]).toBe("seguro_fianca");
    expect(e.trocas).toEqual([]);
    expect(lerTrocas(null).pedidoAberto).toBeNull();
  });
  it("etiqueta 'gerada com a garantia anterior': garantia diferente (reserva)", () => {
    expect(etiquetaMinutaAnterior({ garantiaNaGeracao: "seguro_fianca" }, "fiador")).toBe(
      "gerada com a garantia anterior (Seguro-fiança)",
    );
    expect(etiquetaMinutaAnterior({ garantiaNaGeracao: "fiador" }, "fiador")).toBeNull();
    expect(etiquetaMinutaAnterior({ garantiaNaGeracao: null }, "fiador")).toBeNull();
    const d = lerDetalhe({ minutas: [{ id: "m", versao: 1, garantia_na_geracao: "caucao" }] });
    expect(d.minutas[0].garantiaNaGeracao).toBe("caucao");
  });
  it("etiqueta também na troca só de modelo, mesma garantia (devolução 2, regressão)", () => {
    // Porto → Pottencial: garantia continua seguro_fianca; a etiqueta vem da combinação gravada na troca.
    expect(
      etiquetaMinutaAnterior(
        { garantiaNaGeracao: "seguro_fianca", combinacaoAnterior: "Seguro-fiança (Porto)" },
        "seguro_fianca",
      ),
    ).toBe("gerada com a garantia anterior (Seguro-fiança (Porto))");
    // Caução dinheiro → imóvel.
    expect(
      etiquetaMinutaAnterior(
        { garantiaNaGeracao: "caucao", combinacaoAnterior: "Caução (dinheiro)" },
        "caucao",
      ),
    ).toBe("gerada com a garantia anterior (Caução (dinheiro))");
    const d = lerDetalhe({
      minutas: [
        { id: "m2", versao: 2, garantia_na_geracao: "caucao", combinacao_anterior: null },
        {
          id: "m1",
          versao: 1,
          garantia_na_geracao: "caucao",
          combinacao_anterior: "Caução (dinheiro)",
        },
      ],
    });
    expect(d.minutas.map((v) => etiquetaMinutaAnterior(v, "caucao"))).toEqual([
      null,
      "gerada com a garantia anterior (Caução (dinheiro))",
    ]);
    expect(MIG).toMatch(
      /'combinacao_anterior', public\.locacao_troca_minuta_combinacao\(_l\.id, v\.versao\)/,
    );
  });
  it("rótulos e checklist espelham o banco", () => {
    expect(rotuloCombinacao({ garantia: "caucao", cauTipo: "imovel" })).toBe("Caução (imóvel)");
    expect(checklistDaGarantia(DOCS, "seguro_fianca")).toEqual([
      ...DOCS.locatario,
      ...DOCS.proprietario,
    ]);
  });
});

describe("30/R4) nada é apagado e o rollback desfaz tudo (texto da migration)", () => {
  it("migration não tem DELETE em documentos/anexos/links/minutas", () => {
    expect(MIG).not.toMatch(
      /DELETE\s+FROM\s+public\.locacao_(documentos|anexos|links|pre_links|minutas)/i,
    );
    expect(MIG).toMatch(/SET expira_em = now\(\)/);
  });
  it("rollback restaura o CHECK de 8 eventos e solta o que a migration criou", () => {
    expect(RB).toMatch(/'vistoria_concluida'\)\);/);
    expect(RB).not.toMatch(/troca_pedida', 'troca_recusada'\)\)/);
    for (const f of [
      "locacao_trocar_garantia(uuid, jsonb, uuid)",
      "locacao_troca_pedir(uuid, jsonb)",
      "locacao_troca_pedido_recusar(uuid, text)",
      "locacao_aviso_contratos(public.locacoes, text, text, text)",
    ])
      expect(RB).toContain(f);
  });
});
