/**
 * Envio da fila de avisos de WhatsApp da Locação (servidor). Usado por:
 *  - enviarAvisosLocacao (tela, logo depois de cada ação), e
 *  - lembretesVistoriaRodada (t_c3ea1b18): rodada da rota /api/leads/reengajar, que o pg_cron já chama a cada 5 min.
 * Mesmo ZionTalk das vendas (ZIONTALK_API_KEY), no máximo 5 avisos por locação e por chamada, e a MESMA trava
 * LOCACAO_AVISOS_WHATSAPP (sem "on", nada é reservado nem enviado: a fila fica "pendente").
 */
import {
  APP_URL,
  ZIONTALK_TIMEOUT_MS,
  ZIONTALK_URL,
  erroSemDadosPessoais,
  normalizePhone,
  paraWhatsapp,
} from "@/lib/sale-notifications.functions";
import {
  MAX_AVISOS_POR_CHAMADA,
  TEXTO_VEZ_LOCACAO,
  avisosLocacaoLigados,
  eventoDeVez,
  motivoParaNaoEnviar,
  textoAvisoLocacao,
  type AvisoReservado,
} from "@/lib/locacao-avisos";

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

export type DepsFilaLocacao = {
  rpc: Rpc;
  env: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
};

export type ResultadoFila = {
  enviados: number;
  falhas: number;
  ignorados: number;
  desligado?: boolean;
};

/**
 * Opções do chamador. A ABA (enviarAvisosLocacao) passa `adiarVez`: os avisos de mudança de vez do ciclo P3
 * (`correcao_pre`/`reenvio_pre`) são só do consumidor interno (contrato F1, "não consumir por aba aberta").
 * `pendenteVez` confere antes de reservar (sem reservar nada se houver um, ou se a leitura falhar); se um
 * aviso de vez ainda entrar na reserva (corrida), ele volta para a fila pelo `retomar` do F1, sem transporte.
 */
export type OpcoesFila = {
  adiarVez?: boolean;
  pendenteVez?: (locacaoId: string) => Promise<boolean>;
  /** Correlação do consumidor interno: liga o log estruturado por ficha (sem dado pessoal). */
  correlacao?: string;
};

const ZERO = (): ResultadoFila => ({ enviados: 0, falhas: 0, ignorados: 0 });

/** Diagnóstico seguro dos avisos de vez: só código, nunca o corpo da resposta nem telefone. */
function diagnosticoVez(e: { status?: number; timeout?: boolean }): string {
  if (e.timeout) return "timeout";
  return typeof e.status === "number" ? `http_${e.status}` : "rede";
}

function logVez(campos: Record<string, unknown>) {
  console.info(JSON.stringify({ operacao: "locacao_avisos_vez", ...campos }));
}

/** Reserva e envia os avisos pendentes de UMA locação (o chamador já conferiu quem pediu). */
export async function enviarFilaLocacao(
  locacaoId: string,
  deps: DepsFilaLocacao,
  opcoes: OpcoesFila = {},
): Promise<ResultadoFila> {
  if (!avisosLocacaoLigados(deps.env.LOCACAO_AVISOS_WHATSAPP))
    return { enviados: 0, falhas: 0, ignorados: 0, desligado: true };
  const apiKey = deps.env.ZIONTALK_API_KEY;
  if (!apiKey) return ZERO();
  const fetchFn = deps.fetchFn ?? fetch;
  const inicio = Date.now();
  if (opcoes.adiarVez) {
    // Falha fechada: sem confirmar que não há aviso de vez, a aba não reserva (a rodada interna envia tudo).
    const pendente = opcoes.pendenteVez
      ? await opcoes.pendenteVez(locacaoId).catch(() => true)
      : true;
    if (pendente) return ZERO();
  }
  const { data: reservados, error } = await deps.rpc("locacao_avisos_reservar", {
    _id: locacaoId,
    _limite: MAX_AVISOS_POR_CHAMADA,
  });
  if (error || !Array.isArray(reservados)) {
    if (opcoes.correlacao)
      logVez({
        correlacao: opcoes.correlacao,
        ficha: locacaoId,
        resultado: "erro_reserva",
        ms: Date.now() - inicio,
      });
    return ZERO();
  }

  let enviados = 0;
  let falhas = 0;
  let ignorados = 0;
  let adiados = 0;
  let organizacao: string | null = null;
  for (const reservado of (reservados as AvisoReservado[]).slice(0, MAX_AVISOS_POR_CHAMADA)) {
    const vez = eventoDeVez(reservado.evento);
    organizacao ??= (reservado as { organization_id?: string }).organization_id ?? null;
    if (vez && opcoes.adiarVez) {
      // Corrida: a aba reservou um aviso de vez. Não transporta; devolve à fila pelo contrato F1 (o banco
      // revalida vez, ciclo e destinatário). Se já não for válido, fica fora da fila (obsoleto).
      adiados++;
      await deps.rpc("locacao_avisos_concluir", {
        _aviso: reservado.aviso_id,
        _status: "falhou",
        _erro: "adiado_consumidor",
      });
      await deps.rpc("locacao_ciclo_servico", {
        id: null,
        modo: "retomar",
        chave: reservado.aviso_id,
      });
      continue;
    }
    // Aviso de vez: texto fixo (sem motivo livre), mesmo que a fila traga outro.
    const a: AvisoReservado = vez
      ? { ...reservado, texto: TEXTO_VEZ_LOCACAO[reservado.evento as "correcao_pre"] }
      : reservado;
    // A reserva pode anteceder um reagendamento. Sem confirmação atual do banco, nunca envia uma data antiga.
    if (a.evento === "vistoria_vespera" || a.evento === "vistoria_2h") {
      const { data: atual, error: errAtual } = await deps.rpc("locacao_vistoria_aviso_atual", {
        _aviso: a.aviso_id,
      });
      if (errAtual || atual !== true) {
        ignorados++;
        await deps.rpc("locacao_avisos_concluir", {
          _aviso: a.aviso_id,
          _status: "ignorado",
          _erro: "vistoria alterada ou indisponivel",
        });
        continue;
      }
    }
    const phone = normalizePhone(a.telefone);
    const motivo = motivoParaNaoEnviar(a, phone);
    if (motivo) {
      ignorados++;
      await deps.rpc("locacao_avisos_concluir", {
        _aviso: a.aviso_id,
        _status: "ignorado",
        _erro: motivo,
      });
      continue;
    }
    const texto = textoAvisoLocacao(a, `${APP_URL}/locacoes/${a.locacao_id}`);
    try {
      const res = await fetchFn(ZIONTALK_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${apiKey}:`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          msg: paraWhatsapp(texto),
          mobile_phone: phone as string,
        }).toString(),
        signal: AbortSignal.timeout(ZIONTALK_TIMEOUT_MS),
      });
      if (res.status === 201) {
        enviados++;
        await deps.rpc("locacao_avisos_concluir", { _aviso: a.aviso_id, _status: "enviado" });
      } else {
        falhas++;
        const corpo = await res.text().catch(() => "");
        // Resposta 5xx pode ter sido enviada apesar da falha; não reenvia automaticamente.
        await deps.rpc("locacao_avisos_concluir", {
          _aviso: a.aviso_id,
          _status: res.status >= 500 ? "incerto" : "falhou",
          // Aviso de vez: só o código (diagnóstico seguro). Demais: regra anterior.
          _erro: vez
            ? diagnosticoVez({ status: res.status })
            : `${res.status} ${erroSemDadosPessoais(corpo)}`,
        });
        // Falha conhecida e passageira (não entregue): retoma SÓ este aviso pelo contrato F1, que revalida
        // vez, ciclo, destinatário e a janela de 24 h. A transição não se repete; incerto nunca é retomado.
        if (vez && (res.status === 408 || res.status === 429))
          await deps.rpc("locacao_ciclo_servico", { id: null, modo: "retomar", chave: a.aviso_id });
      }
    } catch (e) {
      // A rede pode falhar após a entrega. Todo erro sem resposta confirmada fica "incerto" (sem reenvio).
      const timeout = e instanceof Error && e.name === "TimeoutError";
      falhas++;
      await deps.rpc("locacao_avisos_concluir", {
        _aviso: a.aviso_id,
        _status: "incerto",
        _erro: vez
          ? diagnosticoVez({ timeout })
          : timeout
            ? `timeout ${ZIONTALK_TIMEOUT_MS / 1000}s`
            : erroSemDadosPessoais(e instanceof Error ? e.message : String(e)),
      });
    }
  }
  if (opcoes.correlacao)
    logVez({
      correlacao: opcoes.correlacao,
      ficha: locacaoId,
      organizacao,
      resultado: "ok",
      enviados,
      falhas,
      ignorados,
      adiados,
      ms: Date.now() - inicio,
    });
  return { enviados, falhas, ignorados };
}

/** Máximo de fichas com aviso de vez atendidas por rodada (o F1 devolve até 50; 5 avisos por ficha). */
export const MAX_FICHAS_VEZ_POR_RODADA = 10;

/**
 * F2A · consumidor interno dos avisos de mudança de vez (mesma rodada do pg_cron, sem agendador novo e sem
 * depender de aba aberta). Trava LOCACAO_AVISOS_WHATSAPP desligada: não lê nem reserva nada. Ligada: pede ao
 * F1 (`locacao_ciclo_servico` modo `fila`, só service_role) as fichas com aviso de vez VÁLIDO — porta `avisos`
 * da imobiliária, ficha ativa e não arquivada, mesma vez, mesmo ciclo/submissão e destinatário ativo — e envia
 * pela fila normal de cada uma. Avisos obsoletos (arquivo, outra vez, outro ciclo) nem entram na fila e a
 * reserva também os recusa.
 */
export async function avisosVezRodada(deps: DepsFilaLocacao): Promise<ResultadoFila> {
  const total: ResultadoFila = { enviados: 0, falhas: 0, ignorados: 0 };
  if (!avisosLocacaoLigados(deps.env.LOCACAO_AVISOS_WHATSAPP)) return { ...total, desligado: true };
  if (!deps.env.ZIONTALK_API_KEY) return total;
  const correlacao = crypto.randomUUID();
  const inicio = Date.now();
  const { data, error } = await deps.rpc("locacao_ciclo_servico", {
    id: null,
    modo: "fila",
    chave: null,
  });
  if (error || !Array.isArray(data)) {
    console.error(
      JSON.stringify({
        operacao: "locacao_avisos_vez.rodada",
        correlacao,
        resultado: "erro_fila",
        codigo: (error as { code?: string } | null)?.code ?? "formato",
        ms: Date.now() - inicio,
      }),
    );
    return total;
  }
  const ids = [...new Set((data as unknown[]).filter((x): x is string => typeof x === "string"))];
  for (const id of ids.slice(0, MAX_FICHAS_VEZ_POR_RODADA)) {
    const r = await enviarFilaLocacao(id, deps, { correlacao });
    total.enviados += r.enviados;
    total.falhas += r.falhas;
    total.ignorados += r.ignorados;
  }
  console.info(
    JSON.stringify({
      operacao: "locacao_avisos_vez.rodada",
      correlacao,
      resultado: "ok",
      fichas: Math.min(ids.length, MAX_FICHAS_VEZ_POR_RODADA),
      ...total,
      ms: Date.now() - inicio,
    }),
  );
  return total;
}

/** Máximo de locações com lembrete de vistoria atendidas por rodada (5 min). */
export const MAX_LOCACOES_LEMBRETE_POR_RODADA = 10;

/**
 * Lembretes da vistoria (véspera e ~2 h antes). Com a trava desligada não faz NADA (nem gera o aviso): assim, ao
 * religar, não há lembrete acumulado de vistoria antiga. Ligada: o banco grava os lembretes que venceram (chave com a
 * data agendada, então nunca duplica) e devolve as locações com aviso pendente; envia pela fila de cada uma.
 */
export async function lembretesVistoriaRodada(deps: DepsFilaLocacao): Promise<ResultadoFila> {
  const total: ResultadoFila = { enviados: 0, falhas: 0, ignorados: 0 };
  if (!avisosLocacaoLigados(deps.env.LOCACAO_AVISOS_WHATSAPP)) return { ...total, desligado: true };
  const { data, error } = await deps.rpc("locacao_vistoria_lembretes_gerar", {
    _limite: MAX_LOCACOES_LEMBRETE_POR_RODADA,
  });
  if (error || !Array.isArray(data)) return total;
  for (const id of (data as unknown[]).slice(0, MAX_LOCACOES_LEMBRETE_POR_RODADA)) {
    if (typeof id !== "string") continue;
    const r = await enviarFilaLocacao(id, deps);
    total.enviados += r.enviados;
    total.falhas += r.falhas;
    total.ignorados += r.ignorados;
  }
  return total;
}
