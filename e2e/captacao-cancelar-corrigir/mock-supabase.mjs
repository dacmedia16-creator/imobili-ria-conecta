// Mock local de Supabase para a jornada "Cancelar envio e corrigir" (t_56fe674e), derivado de
// e2e/captacao-testemunhas-extras. Captação EM ASSINATURA com envio running na Clicksign (simulada aqui:
// nenhuma chamada à Clicksign real nem a WhatsApp). Dados 100% fictícios (@example.com).
// Estado: cancelar (edge clicksign-manage) -> devolvida + histórico; enviar ao gestor -> enviada;
// gerar PDF -> gerado; enviar pela Clicksign (edge clicksign-send) -> envio NOVO running.
// /__mock/reset?scenario=running (padrão) | assinado-parcial | sending
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";

// O contrato-base fica fora do git (.gitignore: assets/exclusividade/*.pdf). Numa worktree limpa, aponte
// TEMPLATE para a cópia do repositório principal (ex.: <repo>/assets/exclusividade/remax-padrao.pdf).
const TEMPLATE = process.env.TEMPLATE || "assets/exclusividade/remax-padrao.pdf";
if (!existsSync(TEMPLATE)) {
  console.error(
    `TEMPLATE ausente: ${TEMPLATE} (defina TEMPLATE=<repo>/assets/exclusividade/remax-padrao.pdf)`,
  );
  process.exit(2);
}
let lastUpload = null;
let geradoCalls = 0;

const PORT = Number(process.env.MOCK_PORT || 54399);
const ORG = "11111111-1111-4111-8111-111111111111";
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GESTOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const CAPTURE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const UNIT = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const users = {
  "tok-corretor": { id: CORRETOR, email: "corretor@example.com", nome: "Corretor Fictício" },
  "tok-gestor": { id: GESTOR, email: "gestor@example.com", nome: "Gestor Fictício" },
};

const owner = (nome, endereco = "") => ({
  nome_completo: nome,
  rg: "",
  cpf: "",
  nacionalidade: "",
  estado_civil: "",
  endereco_completo: endereco,
  email: "",
  telefone_1: "",
  telefone_2: "",
});
let docSeq = 0;
const docRow = (kind, owner_index, file_name) => ({
  id: `99999999-9999-4999-8999-${String(++docSeq).padStart(12, "0")}`,
  capture_id: CAPTURE,
  kind,
  owner_index,
  file_name,
  storage_path: `${ORG}/${CAPTURE}/${crypto.randomUUID()}.pdf`,
  created_at: new Date(Date.UTC(2026, 9, 19, 12, docSeq)).toISOString(),
});
function fresh(scenario = "sem-pdf") {
  const t = {
    user_roles: [
      { organization_id: ORG, user_id: CORRETOR, role: "corretor" },
      { organization_id: ORG, user_id: GESTOR, role: "gestor" },
    ],
    organization_members: [
      { organization_id: ORG, user_id: CORRETOR, ativo: true },
      { organization_id: ORG, user_id: GESTOR, ativo: true },
    ],
    organizations: [
      {
        id: ORG,
        slug: "ficticia",
        nome: "Imobiliária Fictícia",
        status: "ativa",
        legacy_default: true,
      },
    ],
    profiles: [
      { id: CORRETOR, nome: "Corretor Fictício", organization_id: ORG, ativo: true },
      { id: GESTOR, nome: "Gestor Fictício", organization_id: ORG, ativo: true },
    ],
    // Catálogo do Plano de Marketing: vazio (sem Plano obrigatório), ou 1 ação no cenário "falha"
    // (a captação não tem ação marcada → gerarPdfAssinatura recusa, igual à produção).
    owner_feedback_actions:
      scenario === "falha"
        ? [
            {
              id: "a1",
              list: "marketing",
              category: "Divulgação",
              label: "Fotos profissionais",
              weight: 1,
              sort: 1,
              active: true,
            },
          ]
        : [],
    exclusive_captures: [
      {
        id: CAPTURE,
        organization_id: ORG,
        unit_id: UNIT,
        captor_id: CORRETOR,
        broker_name: "Corretor Fictício",
        broker_cpf: "111.444.777-35",
        broker_creci: "",
        template: "remax-padrao",
        status: "em_assinatura",
        manual: false,
        archived_at: null,
        signed_on: null,
        created_on_sp: "2026-10-19",
        created_at: "2026-10-19T12:00:00Z",
        updated_at: "2026-10-19T12:00:00Z",
        form_data: {
          // 1 proprietário fictício com o cadastro completo (o "Enviar ao gestor" exige tudo preenchido).
          proprietario_1: {
            ...owner("Ana Proprietária Fictícia", "Rua Fictícia A, 1"),
            rg: "12.345.678-9",
            cpf: "529.982.247-25",
            nacionalidade: "brasileira",
            estado_civil: "solteira",
            email: "ana.prop@example.com",
            telefone_1: "(15) 90000-0000",
          },
          imovel: {
            tipo_imovel: "Casa",
            endereco: "Rua do Imóvel Fictício, 200",
            bairro: "Centro",
            municipio: "Sorocaba",
            estado: "São Paulo",
            classificacao_fiscal_iptu: "00.00.000.0000",
            numero_matricula: "12345",
            cartorio_registro: "1º Cartório Fictício",
            valor_imovel: "500.000,00",
          },
          condicoes: {
            prazo_dias_numero: "180",
            prazo_dias_extenso: "cento e oitenta",
            prazo_dias_uteis_numero: "5",
            prazo_dias_uteis_extenso: "cinco",
            comissao_percentual_numero: "6",
            comissao_percentual_extenso: "seis",
            foro_comarca: "Sorocaba",
            foro_estado: "São Paulo",
          },
        },
      },
    ],
    exclusive_documents: [
      docRow("cnh", 1, "cnh-ficticia-1.pdf"),
      docRow("iptu", 0, "iptu-ficticio.pdf"),
      docRow("matricula", 0, "matricula-ficticia.pdf"),
      docRow("gerado", 0, "contrato-para-assinatura.pdf"),
    ],
    exclusive_units: [
      {
        id: UNIT,
        organization_id: ORG,
        nome: "Unidade Fictícia",
        creci: "99999-J",
        razao_social: "FICTICIA LTDA",
        endereco: "Rua Exemplo, 100",
        cidade: "Sorocaba",
        estado: "São Paulo",
        cnpj: "11.222.333/0001-81",
        nome_comercial: "RE/MAX FICTÍCIA",
        legacy_template: null,
        contrato_antigo: false,
        ativo: true,
      },
    ],
  };
  return t;
}
let tables = fresh();
const log = [];

// Estado do contrato sem CRECI. Cenários: lider (padrão) | sem-gestor (nenhum gestor/TL com CRECI).
const GINA_C = {
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  nome: "Gina Gestora Fictícia",
  creci: "12345-F",
  ok: true,
  falta: null,
  da_equipe: true,
};
const HUGO_C = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  nome: "Hugo Gestor Fictício",
  creci: "67890-F",
  ok: true,
  falta: null,
  da_equipe: false,
};
const TITO = {
  id: "abababab-abab-4bab-8bab-abababababab",
  nome: "Tito TL Fictício",
  creci: null,
  ok: false,
  falta: "CRECI",
  da_equipe: false,
};
const CPFS = { [GINA_C.id]: "52998224725", [HUGO_C.id]: "39053344705" };
let semCreci = { contratoId: null, manual: null, semGestor: false };
const ELISA = {
  id: "a1212121-2121-4212-8212-121212121212",
  nome: "Elisa Exemplo",
  ok: true,
  falta: null,
};
let extras = [];
let adds = 0;

function contratoAtual() {
  if (semCreci.semGestor) return null;
  const p = semCreci.contratoId ? HUGO_C : GINA_C;
  return {
    id: p.id,
    nome: p.nome,
    cpf: CPFS[p.id],
    creci: p.creci,
    ok: true,
    falta: [],
    origem: semCreci.contratoId ? "escolhido" : "equipe",
  };
}
function telaSemCreci() {
  const ctr = contratoAtual();
  const m = semCreci.manual;
  const probs = [];
  if (!ctr)
    probs.push(
      "Corretor do contrato: o captador não tem CRECI e nenhum gestor ou team leader desta imobiliária tem CRECI e CPF válidos no cadastro. O contrato não pode ser gerado sem CRECI: cadastre o CRECI de um gestor/TL (ou do captador)",
    );
  if (!m)
    probs.push(
      "Testemunha 2: o captador não tem CRECI, então a testemunha 2 é digitada. Informe nome, CPF e e-mail",
    );
  return {
    modo: "sem_creci",
    aplica: true,
    corretor: { id: CORRETOR, nome: "Corretor Fictício", cpf: "11144477735", ok: true, falta: [] },
    gestor: m
      ? { id: null, nome: m.nome, cpf: m.cpf, ok: true, falta: [], origem: "manual" }
      : null,
    contrato: ctr,
    contrato_escolhido: !!semCreci.contratoId,
    manual: m,
    gestor_equipe: semCreci.semGestor ? null : { id: GINA_C.id, nome: GINA_C.nome },
    motivo: null,
    escolhido: false,
    problemas: probs,
    ok: probs.length === 0,
    // Como no servidor: com o PDF "gerado" atual (feito com estas testemunhas), pdf_ok = true.
    pdf_gerado: tables.exclusive_documents.some((d) => d.kind === "gerado"),
    pdf_ok: tables.exclusive_documents.some((d) => d.kind === "gerado"),
    extras,
    extras_max: 10,
    envelope_ativo: false,
    pode_gerir: true,
    dados: "mock",
  };
}

// ===== Clicksign simulada (t_56fe674e) =====
let cs;
function csFresh(scenario) {
  cs = {
    scenario,
    envelope: {
      id: "e0000000-0000-4000-8000-000000000001",
      status: scenario === "sending" ? "sending" : "running",
      is_test: true,
      created_at: "2026-12-08T10:00:00.123456+00:00",
      updated_at: "2026-12-08T10:00:00.123456+00:00",
      error_code: null,
      signed: false,
      last_notified_at: null,
      notify_available_at: null,
    },
    signedRemote: scenario === "assinado-parcial",
    history: [
      {
        id: 1,
        actor_id: CORRETOR,
        actor_nome: "Corretor Fictício",
        action: "enviar",
        detail: null,
        created_at: "2026-12-07T12:00:00Z",
      },
      {
        id: 2,
        actor_id: GESTOR,
        actor_nome: "Gestor Fictício",
        action: "assinatura",
        detail: null,
        created_at: "2026-12-08T10:00:00Z",
      },
    ],
    cancels: 0, // PATCH na Clicksign simulada
    marks: 0, // gravações (clicksign_capture_canceled_corrigir)
    fila: [], // avisos ao gestor (sino + fila), chave única por envio
    sends: 0,
    staleTried: 0,
  };
}
csFresh("running");
const capt = () => tables.exclusive_captures[0];
const hist = (actor, action, detail) =>
  cs.history.unshift({
    id: cs.history.length + 1,
    actor_id: actor.id,
    actor_nome: actor.nome,
    action,
    detail,
    created_at: new Date().toISOString(),
  });
function csConfig(u) {
  return {
    enabled: true,
    test_mode: true,
    can_send: u?.id === GESTOR,
    witnesses: 2,
    deadline_days: 30,
    imobiliaria: [{ id: GESTOR, nome: "Gestor Fictício" }],
    corretor_email_ok: true,
    pdf_size: 1000,
    envelope: cs.envelope,
  };
}
const signersList = () => [
  {
    idx: 0,
    papel: "proprietario_1",
    label: "Proprietário 1",
    nome: "Ana Proprietária Fictícia",
    email: "an***@example.com",
    signed: cs.signedRemote,
    found: true,
    editable: false,
  },
  {
    idx: 1,
    papel: "corretor",
    label: "Corretor",
    nome: "Corretor Fictício",
    email: "co***@example.com",
    signed: false,
    found: true,
    editable: false,
  },
];
function edge(fn, body, u) {
  if (fn === "clicksign-manage") {
    if (body.action === "status") return [200, { ok: true, signers: signersList() }];
    if (body.action === "cancel_corrigir") {
      // Mesmas regras do servidor: identidade do envio exibido, ninguém assinou, motivo, papel.
      if (u?.id !== GESTOR && u?.id !== capt().captor_id)
        return [403, { error: "Ação não autorizada" }];
      if (capt().status === "devolvida" && cs.envelope.status === "canceled")
        return [200, { ok: true, result: "already", already: true }];
      if (Date.parse(body.envio) !== Date.parse(cs.envelope.created_at)) {
        cs.staleTried++;
        return [409, { error: "Este envio mudou. Atualize a página antes de continuar." }];
      }
      if (cs.signedRemote)
        return [
          409,
          {
            error:
              "Já há assinatura neste contrato; não dá para cancelar o envio. Fale com o gestor.",
          },
        ];
      cs.cancels++;
      cs.marks++;
      cs.envelope = { ...cs.envelope, status: "canceled", updated_at: new Date().toISOString() };
      capt().status = "devolvida";
      tables.exclusive_documents = tables.exclusive_documents.filter((d) => d.kind !== "gerado");
      hist(
        u,
        "clicksign_cancelado",
        `Cancelado para correção: ${String(body.motivo).trim()} (TESTE)`,
      );
      if (u.id === capt().captor_id && !cs.fila.some((f) => f.envelope === cs.envelope.id))
        cs.fila.push({ envelope: cs.envelope.id, evento: "corrigir", user_id: GESTOR });
      return [200, { ok: true, result: "canceled" }];
    }
    return [200, { ok: true }];
  }
  if (fn === "clicksign-send") {
    if (u?.id !== GESTOR || capt().status !== "enviada")
      return [400, { error: "Não pode enviar agora" }];
    if (!tables.exclusive_documents.some((d) => d.kind === "gerado"))
      return [400, { error: "Gere o PDF" }];
    cs.sends++;
    // Foto do que foi para a Clicksign simulada: o valor gravado na captação e o PDF gerado (último upload).
    cs.envioValor = capt().form_data?.imovel?.valor_imovel ?? null;
    cs.envioPdf = lastUpload;
    const now = new Date().toISOString();
    cs.envelope = {
      ...cs.envelope,
      id: `e0000000-0000-4000-8000-00000000000${cs.sends + 1}`,
      status: "running",
      created_at: now,
      updated_at: now,
    };
    capt().status = "em_assinatura";
    hist(u, "assinatura", null);
    return [200, { ok: true, is_test: true, signers: 4 }];
  }
  return [404, { error: "not found" }];
}

function send(res, status, body, extra = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "access-control-expose-headers": "content-range",
    ...extra,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
const userFrom = (req) => {
  const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  for (const [k, u] of Object.entries(users)) if (tok.includes(k)) return u;
  return null;
};
function filterRows(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (v.startsWith("eq.")) out = out.filter((r) => String(r[k]) === v.slice(3));
  }
  return out;
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const raw = Buffer.concat(chunks);
    const json = (() => {
      try {
        return JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        return {};
      }
    })();
    const u = userFrom(req);
    log.push(`${req.method} ${url.pathname}${url.search}`);

    if (url.pathname === "/__mock/reset") {
      tables = fresh("sem-pdf");
      csFresh(url.searchParams.get("scenario") || "running");
      // Testemunhas já resolvidas (o foco aqui é cancelar/corrigir/reenviar, não as testemunhas).
      semCreci = {
        contratoId: null,
        manual: {
          nome: "Tânia Testemunha Fictícia",
          cpf: "39053344705",
          email: "tania@example.com",
        },
        semGestor: url.searchParams.get("scenario") === "sem-gestor",
      };
      geradoCalls = 0;
      extras = [];
      adds = 0;
      lastUpload = null;
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/__mock/extras") return send(res, 200, { extras, adds });
    if (url.pathname === "/__mock/clicksign")
      return send(res, 200, {
        cancels: cs.cancels,
        marks: cs.marks,
        fila: cs.fila.length,
        sends: cs.sends,
        staleTried: cs.staleTried,
        status: capt().status,
        envelope: cs.envelope.status,
        envio: cs.envelope.created_at,
        form_ok: !!capt().form_data?.proprietario_1?.nome_completo,
        gerado: tables.exclusive_documents.filter((d) => d.kind === "gerado").length,
        valor: capt().form_data?.imovel?.valor_imovel ?? null,
        envio_valor: cs.envioValor ?? null,
        envio_pdf_bytes: cs.envioPdf ? cs.envioPdf.length : 0,
      });
    // PDF que o envio simulado mandou para a Clicksign (para conferir o dado corrigido dentro dele).
    if (url.pathname === "/__mock/envio-pdf") {
      res.writeHead(200, { "content-type": "application/pdf" });
      return res.end(cs.envioPdf ?? Buffer.alloc(0));
    }
    // Outra aba: o envio exibido foi cancelado, corrigido e reenviado (identidade nova, ainda running).
    if (url.pathname === "/__mock/trocar-envio") {
      const now = new Date(Date.now() + 1000).toISOString();
      cs.envelope = {
        ...cs.envelope,
        id: "e0000000-0000-4000-8000-000000000099",
        created_at: now,
        updated_at: now,
      };
      return send(res, 200, { ok: true });
    }
    if (url.pathname.startsWith("/functions/v1/")) {
      const [st, b] = edge(url.pathname.slice("/functions/v1/".length), json, u);
      return send(res, st, b);
    }
    if (url.pathname === "/__mock/gerado") return send(res, 200, { calls: geradoCalls });
    if (url.pathname === "/__mock/log") return send(res, 200, log.splice(0));
    if (url.pathname === "/__mock/state")
      return send(res, 200, tables.exclusive_captures[0].form_data);
    if (url.pathname === "/__mock/upload") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(lastUpload ?? Buffer.alloc(0));
    }
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!u) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, {
        id: u.id,
        aud: "authenticated",
        role: "authenticated",
        email: u.email,
        app_metadata: {},
        user_metadata: { nome: u.nome },
      });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});

    // Modelo-base: o PDF do repositório (assets/), igual ao do bucket exclusive-templates/base.
    if (
      url.pathname.includes("/exclusive-templates/") &&
      url.pathname.endsWith("remax-padrao.pdf")
    ) {
      res.writeHead(200, { "content-type": "application/pdf", "access-control-allow-origin": "*" });
      return res.end(readFileSync(TEMPLATE));
    }
    // Storage: upload guarda o último PDF enviado (o gerado); download devolve um PDF mínimo fictício.
    if (url.pathname.startsWith("/storage/v1/object/exclusive-captures/")) {
      const key = url.pathname.slice("/storage/v1/object/exclusive-captures/".length);
      if (req.method === "POST" || req.method === "PUT") {
        lastUpload = raw;
        return send(res, 200, { Key: `exclusive-captures/${key}` });
      }
      res.writeHead(200, { "content-type": "application/pdf", "access-control-allow-origin": "*" });
      return res.end(Buffer.from("%PDF-1.4\n% comprovante ficticio\n%%EOF\n"));
    }
    if (url.pathname.startsWith("/storage/v1/")) return send(res, 200, {});

    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "exclusive_capture_enabled") return send(res, 200, true);
      if (fn === "exclusive_history_view") return send(res, 200, cs.history);
      if (fn === "clicksign_capture_config") return send(res, 200, csConfig(u));
      if (fn === "exclusive_transition") {
        const c = capt();
        if (json._action === "devolver") {
          if (cs.envelope.status === "running")
            return send(res, 400, {
              message:
                "Há um envio em andamento na Clicksign. Para devolver, use “Cancelar envio e corrigir”.",
              code: "P0001",
            });
          c.status = "devolvida";
        } else if (json._action === "enviar") {
          if (c.status !== "devolvida" && c.status !== "rascunho")
            return send(res, 400, {
              message: "Só dá para enviar rascunho ou devolvida",
              code: "P0001",
            });
          c.status = "enviada";
        } else return send(res, 400, { message: "Ação inválida", code: "P0001" });
        hist(u, json._action, json._detail ?? null);
        return send(res, 200, null);
      }
      if (fn === "exclusive_profile_registration") return send(res, 200, []);
      if (fn === "exclusive_address_conflicts") return send(res, 200, []);
      if (fn === "exclusive_venda_da_captacao")
        return send(res, 200, { pode_virar: false, venda: null });
      if (fn === "exclusive_register_document") {
        // Mesma regra da migration nova (t_58effd65): proprietário 1..60; residência 0..60.
        const ok =
          (["rg", "cpf", "cnh"].includes(json._kind) && json._owner >= 1 && json._owner <= 60) ||
          (json._kind === "residencia" && json._owner >= 0 && json._owner <= 60) ||
          (["iptu", "matricula", "gerado", "assinado"].includes(json._kind) && json._owner === 0);
        if (!ok) return send(res, 400, { message: "Documento inválido", code: "P0001" });
        if (json._kind === "gerado") {
          // Mesma trava do banco: só gestor/TL/ADM e só com a captação em 'enviada'.
          if (u?.id !== GESTOR || tables.exclusive_captures[0].status !== "enviada")
            return send(res, 400, {
              message: "Apenas gestor, team leader ou ADM gera o contrato",
              code: "P0001",
            });
          geradoCalls++;
        }
        const docs = tables.exclusive_documents.filter(
          (d) => !(d.kind === json._kind && d.owner_index === json._owner),
        );
        docs.push({
          ...docRow(json._kind, json._owner, json._file_name),
          storage_path: json._path,
        });
        tables.exclusive_documents = docs;
        return send(res, 200, null);
      }
      // ===== Captador SEM CRECI (t_e75b58c5): mesmo formato e mesmas mensagens do banco =====
      if (fn === "exclusive_testemunhas") return send(res, 200, telaSemCreci());
      if (fn === "exclusive_testemunha_candidatos_extra")
        return send(res, 200, [
          ELISA,
          {
            id: "b1313131-3131-4313-8313-131313131313",
            nome: "Sem Cadastro",
            ok: false,
            falta: "e-mail no cadastro",
          },
        ]);
      if (fn === "exclusive_testemunha_extra_adicionar") {
        if (json._id !== CAPTURE || json._user !== ELISA.id || json._nome || json._email)
          return send(res, 400, { message: "Candidato inválido", code: "P0001" });
        if (extras.length)
          return send(res, 400, { message: "Esta pessoa já assina este contrato", code: "P0001" });
        adds++;
        extras.push({
          id: "d1414141-4141-4414-8414-141414141414",
          nome: ELISA.nome,
          origem: "usuario",
          ok: true,
          falta: [],
        });
        return send(res, 200, telaSemCreci());
      }
      if (fn === "exclusive_contrato_candidatos")
        return send(res, 200, semCreci.semGestor ? [TITO] : [GINA_C, HUGO_C, TITO]);
      if (fn === "exclusive_contrato_corretor_escolher") {
        const p = [GINA_C, HUGO_C].find((x) => x.id === json._user);
        if (json._user && !p)
          return send(res, 400, {
            message: "Escolha um gestor ou team leader desta imobiliária com CRECI e CPF válidos",
            code: "P0001",
          });
        semCreci.contratoId = json._user || null;
        return send(res, 200, telaSemCreci());
      }
      if (fn === "exclusive_testemunha_2_manual_salvar") {
        const cpf = String(json._cpf || "").replace(/\D/g, "");
        if (cpf === "11144477735")
          return send(res, 400, {
            message: "Testemunha 2: precisa ser outra pessoa (o captador já é a testemunha 1)",
            code: "P0001",
          });
        if (cpf === contratoAtual()?.cpf)
          return send(res, 400, {
            message: "Testemunha 2: não pode ser o corretor do contrato",
            code: "P0001",
          });
        semCreci.manual = { nome: json._nome, cpf, email: json._email };
        return send(res, 200, telaSemCreci());
      }
      if (fn === "exclusive_save") {
        tables.exclusive_captures[0].form_data = json._form;
        return send(res, 200, null);
      }
      return send(res, 200, null);
    }

    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = tables[table] ?? [];
      if (req.method === "GET" || req.method === "HEAD") {
        rows = filterRows(rows, url.searchParams);
        if ((req.headers.accept || "").includes("vnd.pgrst.object")) {
          if (rows.length > 1) return send(res, 406, { code: "PGRST116", message: "many rows" });
          if (rows.length === 0) {
            // maybeSingle: o cliente trata 406 sem linhas como null.
            return send(res, 406, {
              code: "PGRST116",
              message: "no rows",
              details: "The result contains 0 rows",
            });
          }
          return send(res, 200, rows[0]);
        }
        return send(res, 200, rows, {
          "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`,
        });
      }
      return send(res, 201, []);
    }
    return send(res, 404, { message: "not found" });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT}`));
