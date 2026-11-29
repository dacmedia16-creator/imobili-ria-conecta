/* eslint-disable @typescript-eslint/no-explicit-any -- banco e satélite falsos do teste */
import { describe, expect, it } from "vitest";
import { hmacHex, type Mapa } from "../../supabase/functions/sync-satelites/core.ts";
import {
  mapasComVisitas,
  processarVisitas,
  sincronizarVisitasOrg,
} from "../../supabase/functions/sync-satelites/visitas.ts";

// Dados 100% fictícios.
const S = "s".repeat(40);
const ADM = "00000000-0000-4000-8000-000000000001";
const VIS = "11111111-1111-4111-8111-111111111111";
const F1 = "22222222-2222-4222-8222-222222222222";
const mapa = (o: Partial<Mapa & { visita_visitas: boolean }> = {}) =>
  ({
    adm_org_id: ADM,
    estudo_org_id: null,
    visita_imobiliaria_id: VIS,
    mode: "live",
    estudo_enabled: false,
    visita_enabled: true,
    visita_visitas: true,
    ...o,
  }) as Mapa & { visita_visitas: boolean };

function visitaFalso(lote: unknown[], confirmados = 1) {
  const pedidos: any[] = [];
  return {
    pedidos,
    amb: {
      segredos: { visita: S },
      enviar: async (sat: string, corpo: string, assinatura: string) => {
        expect(sat).toBe("visita");
        // mesma assinatura que o adm-sync-apply confere
        expect(assinatura).toBe(`v1=${await hmacHex(S, corpo)}`);
        const p = JSON.parse(corpo);
        pedidos.push(p);
        if (p.acao === "visitas_lote")
          return { status: 200, json: { resultado: "ok", itens: lote } };
        if (p.acao === "captacoes")
          return { status: 200, json: { resultado: "ok", recebidas: p.itens.length } };
        return { status: 200, json: { resultado: "ok", confirmados } };
      },
    },
  };
}

function bancoFalso(
  gravar: { data?: any; error?: any } = {},
  lista: { data?: any; error?: any } = { data: [] },
) {
  const rpcs: any[] = [];
  const logs: any[] = [];
  return {
    rpcs,
    logs,
    rpc: async (nome: string, args: any) => {
      if (nome === "visita_captacoes_lista") {
        rpcs.push([nome, args]);
        return { data: lista.data ?? null, error: lista.error ?? null };
      }
      rpcs.push([nome, args]);
      return { data: gravar.data ?? null, error: gravar.error ?? null };
    },
    from: (t: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { mode: "live" }, error: null }) }),
        then: (ok: any) =>
          ok({
            data:
              t === "sync_org_map"
                ? [mapa(), mapa({ adm_org_id: "outra", visita_visitas: false })]
                : [],
            error: null,
          }),
      }),
      insert: async (row: any) => {
        logs.push(row);
        return { error: null };
      },
    }),
  };
}

describe("visitas do Visita MAX -> ADM (sync-satelites)", () => {
  it("só imobiliárias com a chave visita_visitas, Visita ligado e modo != off", () => {
    const ms = [
      mapa(),
      mapa({ adm_org_id: "a", visita_visitas: false }),
      mapa({ adm_org_id: "b", visita_enabled: false }),
      mapa({ adm_org_id: "c", visita_imobiliaria_id: null }),
      mapa({ adm_org_id: "d", mode: "off" }),
    ];
    expect(mapasComVisitas(ms, "live").map((m) => m.adm_org_id)).toEqual([ADM]);
    expect(mapasComVisitas(ms, "off")).toEqual([]);
  });

  it("live: busca o lote, grava no ADM e confirma ao Visita só o que o banco devolveu", async () => {
    const item = {
      ficha_id: F1,
      versao: 3,
      remax_codigo: "630591004-289",
      data_visita: "2026-11-20T15:00:00Z",
    };
    const v = visitaFalso([item]);
    const db = bancoFalso({
      data: {
        gravadas: 1,
        removidas: 0,
        sem_ligacao: 0,
        repetidas: 0,
        invalidas: 0,
        confirmar: [{ ficha_id: F1, versao: 3 }],
      },
    });
    const r = await sincronizarVisitasOrg(db, v.amb as any, mapa(), "live");
    expect(r).toMatchObject({
      recebidas: 1,
      gravadas: 1,
      confirmadas: 1,
      erro: null,
      captacoes: 0,
    });
    expect(db.rpcs[0]).toEqual(["visita_captacoes_lista", { _org: ADM }]);
    expect(db.rpcs[1]).toEqual(["visita_visitas_gravar", { _org: ADM, _itens: [item] }]);
    expect(v.pedidos.map((p) => [p.acao, p.org_id])).toEqual([
      ["captacoes", VIS],
      ["visitas_lote", VIS],
      ["visitas_confirmar", VIS],
    ]);
    expect(v.pedidos[2].itens).toEqual([{ ficha_id: F1, versao: 3 }]);
  });

  it("dry_run: só conta o que chegou; não grava, não confirma e não manda captações", async () => {
    const v = visitaFalso([{ ficha_id: F1, versao: 1 }]);
    const db = bancoFalso();
    const r = await sincronizarVisitasOrg(db, v.amb as any, mapa(), "dry_run");
    expect(r.recebidas).toBe(1);
    expect(r.captacoes).toBeNull();
    expect(db.rpcs.map((x) => x[0])).toEqual(["visita_captacoes_lista"]);
    expect(v.pedidos.map((p) => p.acao)).toEqual(["visitas_lote"]);
  });

  it("erro ao gravar: não confirma (o Visita manda o mesmo lote na próxima rodada)", async () => {
    const v = visitaFalso([{ ficha_id: F1, versao: 1 }]);
    const db = bancoFalso({ error: { message: "boom" } });
    const r = await sincronizarVisitasOrg(db, v.amb as any, mapa(), "live");
    expect(r.erro).toContain("gravar: boom");
    expect(v.pedidos.map((p) => p.acao)).toEqual(["captacoes", "visitas_lote"]);
  });

  it("captações: manda SÓ os campos permitidos (nunca proprietário, CPF, telefone ou valor)", async () => {
    const C1 = "33333333-3333-4333-8333-333333333333";
    const v = visitaFalso([]);
    const db = bancoFalso(
      {},
      {
        data: [
          {
            captacao_id: C1,
            adm_captor_id: ADM,
            codigo: "630591004-289",
            tipo: "Casa",
            endereco: "Rua A, 10",
            bairro: "Centro",
            cidade: "Sorocaba",
            proprietario: "Fulano",
            cpf: "123",
            telefone: "15999990000",
            valor_imovel: "500000",
          },
          { captacao_id: "x", tipo: "Casa" },
        ],
      },
    );
    const r = await sincronizarVisitasOrg(db, v.amb as any, mapa(), "live");
    expect(r.captacoes).toBe(1);
    const env = v.pedidos.find((p) => p.acao === "captacoes");
    expect(env.org_id).toBe(VIS);
    expect(env.itens).toEqual([
      {
        captacao_id: C1,
        adm_captor_id: ADM,
        codigo: "630591004-289",
        tipo: "Casa",
        endereco: "Rua A, 10",
        bairro: "Centro",
        cidade: "Sorocaba",
      },
    ]);
    expect(JSON.stringify(env)).not.toMatch(/Fulano|15999990000|500000|cpf|proprietario/i);
  });

  it("captações: lista vazia também é enviada (o Visita limpa e a ficha cai no modo manual)", async () => {
    const v = visitaFalso([]);
    const r = await sincronizarVisitasOrg(bancoFalso(), v.amb as any, mapa(), "live");
    expect(r.captacoes).toBe(0);
    expect(v.pedidos[0]).toMatchObject({ acao: "captacoes", itens: [] });
  });

  it("captações: erro na lista não impede as visitas", async () => {
    const v = visitaFalso([{ ficha_id: F1, versao: 1 }]);
    const db = bancoFalso(
      { data: { gravadas: 1, confirmar: [{ ficha_id: F1, versao: 1 }] } },
      { error: { message: "sem lista" } },
    );
    const r = await sincronizarVisitasOrg(db, v.amb as any, mapa(), "live");
    expect(r.erro_captacoes).toContain("lista: sem lista");
    expect(r).toMatchObject({ gravadas: 1, confirmadas: 1, erro: null });
    expect(v.pedidos.map((p) => p.acao)).toEqual(["visitas_lote", "visitas_confirmar"]);
  });

  it("Visita fora do ar ou sem segredo: erro no resumo, sem lançar", async () => {
    const fora = {
      segredos: { visita: S },
      enviar: async () => ({ status: 503, json: { error: "fora" } }),
    };
    const r = await sincronizarVisitasOrg(bancoFalso(), fora as any, mapa(), "live");
    expect(r.erro).toContain("http_503_fora");
    const semSegredo = await sincronizarVisitasOrg(
      bancoFalso(),
      { segredos: {}, enviar: fora.enviar } as any,
      mapa(),
      "live",
    );
    expect(semSegredo.erro).toContain("segredo_nao_configurado");
  });

  it("rodada completa: só a imobiliária ligada e 1 linha no sync_log quando algo chegou", async () => {
    const v = visitaFalso([{ ficha_id: F1, versao: 1 }]);
    const db = bancoFalso({
      data: { gravadas: 0, sem_ligacao: 1, confirmar: [{ ficha_id: F1, versao: 1 }] },
    });
    const r = await processarVisitas(db, v.amb as any);
    expect(r.visitas.map((x) => x.adm_org_id)).toEqual([ADM]);
    expect(db.logs).toHaveLength(1);
    expect(db.logs[0]).toMatchObject({
      satelite: "visita",
      acao: "visitas",
      resultado: "ok",
      adm_org_id: ADM,
    });
    expect(JSON.stringify(db.logs[0])).not.toMatch(/nome|telefone|cpf|email/i);
  });
});
