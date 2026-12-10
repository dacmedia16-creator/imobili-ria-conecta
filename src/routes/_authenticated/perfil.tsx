import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, ROLE_LABEL, type AppRole } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { ShieldCheck, MessageCircle, KeyRound, MapPin, ExternalLink, Cake, X } from "lucide-react";
import { LOGIN_SO_GOOGLE } from "@/lib/login-so-google";
import { toast } from "sonner";
import { PageHeader } from "@/components/visual/base";
import { MuralCelebrationPreference } from "@/components/mural/MuralCelebrationPreference";
import { MeusDadosPagamento } from "@/components/vendas/DadosPagamento";
import {
  COMEMORA_PADRAO,
  DATA_NASCIMENTO_MIN,
  dataNascimentoMaxima,
  erroCampoDataNascimento,
} from "@/lib/data-nascimento";
import { minhaInfoNascimento, salvarMinhaDataNascimento } from "@/lib/data-nascimento-db";
import { ComemoraAniversarioCampo } from "@/components/ComemoraAniversarioCampo";
import { MinhaFichaColaborador } from "@/components/ficha/MinhaFichaColaborador";
import { agencyCity, loadAgencyProfile } from "@/lib/agency-profile";
import { profileRegistrations } from "@/lib/exclusive-captures-db";
import { storageOrganizationPath } from "@/lib/storage-org";
import { estadoCargaPerfil, podeSalvarPerfil, type EstadoCargaPerfil } from "@/lib/perfil-carga";
import {
  addPositioningRegion,
  groupRegions,
  MAX_POSITIONING_REGIONS,
  normalizeExternalUrl,
  normalizeInstagramUrl,
  pickSelectedRegions,
  regionTypeLabel,
  type PositioningRegion,
} from "@/lib/positioning";
import { listMyPositioningRegions } from "@/lib/positioning-db";
import { CRECI_SO_ZEROS_AVISO, creciReal, creciSoZeros } from "@/lib/exclusive-captures-ocr";
import { AvisosExclusividadePreferencias } from "@/components/perfil/AvisosExclusividadePreferencias";
import { mensagemErro } from "@/lib/errors";
import { idsValidos } from "@/lib/equipe-lider";
import { BloqueioComoOutro } from "@/components/BloqueioComoOutro";

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export const Route = createFileRoute("/_authenticated/perfil")({
  head: () => ({ meta: [{ title: "Meu acesso" }] }),
  component: MeuAcesso,
});

type TeamInfo = {
  nome: string;
  parentNome: string | null;
  lideres: { id: string; nome: string; email: string | null }[];
};

function MeuAcesso() {
  const { user, roles, hasAny, impersonation } = useAuth();
  // F6 (SPEC t_00bd5f3c §7): com sessão "como outro" (líder ou plataforma), senha, e-mail e telefone ficam
  // bloqueados com a saída "Voltar para minha conta". Só orienta: o banco (F2) e o servidor (F3) recusam.
  const comoOutro = impersonation;
  const userId = user?.id;
  const [platformAdmin, setPlatformAdmin] = useState(false);
  useEffect(() => {
    if (import.meta.env.VITE_HOMOLOG_ONLY !== "true" || !userId) return;
    let alive = true;
    supabase.rpc("is_platform_super_admin").then(({ data, error }) => {
      if (alive) setPlatformAdmin(!error && data === true);
    });
    return () => {
      alive = false;
    };
  }, [userId]);
  const canUsePositioning = roles.some((role) =>
    (["corretor", "gestor", "team_leader"] as AppRole[]).includes(role),
  );
  const [myTeam, setMyTeam] = useState<TeamInfo | null>(null);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  // Item 23 (FASE 2): um "Salvar" por seção. Guardamos o que veio do banco para saber o que
  // mudou e gravar só isso, com as mesmas chamadas e validações de antes.
  const [salvo, setSalvo] = useState({
    telefone: "",
    nascimento: null as string | null,
    comemora: COMEMORA_PADRAO,
    cpf: "",
    creci: "",
    remaxId: "",
  });
  const [nascimento, setNascimento] = useState("");
  const [nascimentoLido, setNascimentoLido] = useState(false);
  const [comemora, setComemora] = useState(COMEMORA_PADRAO);
  const [savingPessoais, setSavingPessoais] = useState(false);
  const [cpf, setCpf] = useState("");
  const [creci, setCreci] = useState("");
  const [remaxId, setRemaxId] = useState("");
  const [registrationLoaded, setRegistrationLoaded] = useState(false);
  const [cargaPerfil, setCargaPerfil] = useState<EstadoCargaPerfil>("carregando");
  const [cargaPosicionamento, setCargaPosicionamento] = useState<EstadoCargaPerfil>("carregando");
  const [tentativaCarga, setTentativaCarga] = useState(0);
  const perfilPronto = podeSalvarPerfil(cargaPerfil);
  const [savingCadastro, setSavingCadastro] = useState(false);
  const [paginaPessoal, setPaginaPessoal] = useState("");
  const [instagram, setInstagram] = useState("");
  const [savingPublicContacts, setSavingPublicContacts] = useState(false);
  const [positioningRegions, setPositioningRegions] = useState<PositioningRegion[]>([]);
  const [selectedRegionIds, setSelectedRegionIds] = useState<number[]>([]);
  const [positioningSearch, setPositioningSearch] = useState("");
  const [savingPositioning, setSavingPositioning] = useState(false);
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const [agencyLocation, setAgencyLocation] = useState<string | null>(null);
  const [agencySlug, setAgencySlug] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState({
    nome: "",
    cidade: agencyCity(null),
    zona: "",
    tipo: "bairro",
  });
  const [mySuggestions, setMySuggestions] = useState<
    { id: string; nome: string; cidade: string; status: string }[]
  >([]);
  const [savingSuggestion, setSavingSuggestion] = useState(false);
  const [notifPorPapel, setNotifPorPapel] = useState<Partial<Record<AppRole, boolean>>>({});
  const [notifAtualizacaoPorPapel, setNotifAtualizacaoPorPapel] = useState<
    Partial<Record<AppRole, boolean>>
  >({});
  const [savingNotif, setSavingNotif] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmarSenha, setConfirmarSenha] = useState("");
  const [trocandoSenha, setTrocandoSenha] = useState(false);

  useEffect(() => {
    if (!user) return;
    (async () => {
      setCargaPerfil("carregando");
      const resultado = await supabase
        .from("profiles")
        .select("nome, telefone, avatar_url, pagina_pessoal_url, instagram_url, remax_id")
        .eq("id", user.id)
        .maybeSingle();
      const { data } = resultado;
      // Se a leitura falhou, os botões Salvar ficam travados (item 6): nunca gravar vazio por cima.
      setCargaPerfil(estadoCargaPerfil(resultado));
      setNome(data?.nome ?? "");
      setTelefone(data?.telefone ?? "");
      setRemaxId(data?.remax_id ?? "");
      setSalvo((x) => ({ ...x, telefone: data?.telefone ?? "", remaxId: data?.remax_id ?? "" }));
      profileRegistrations()
        .then((rows) => {
          const mine = rows.find((row) => row.user_id === user.id);
          setCpf(mine?.cpf ?? "");
          setCreci(mine?.creci ?? "");
          setSalvo((x) => ({ ...x, cpf: mine?.cpf ?? "", creci: mine?.creci ?? "" }));
          setRegistrationLoaded(true);
        })
        .catch(() => setRegistrationLoaded(false));
      minhaInfoNascimento(user.id)
        .then(({ data: d, comemora: c }) => {
          setNascimento(d ?? "");
          setComemora(c);
          setSalvo((x) => ({ ...x, nascimento: d, comemora: c }));
          setNascimentoLido(true);
        })
        .catch(() => setNascimentoLido(false));
      setAvatarUrl(data?.avatar_url ?? null);
      setPaginaPessoal(data?.pagina_pessoal_url ?? "");
      setInstagram(data?.instagram_url ?? "");
    })();
    (async () => {
      const { data } = await supabase
        .from("user_roles")
        .select("role, notificar_whatsapp, notificar_toda_atualizacao")
        .eq("user_id", user.id);
      const map: Partial<Record<AppRole, boolean>> = {};
      const mapAtualizacao: Partial<Record<AppRole, boolean>> = {};
      for (const r of data ?? []) {
        map[r.role as AppRole] = r.notificar_whatsapp ?? true;
        mapAtualizacao[r.role as AppRole] =
          r.notificar_toda_atualizacao ??
          (r.role === "corretor" || r.role === "gestor" || r.role === "team_leader");
      }
      setNotifPorPapel(map);
      setNotifAtualizacaoPorPapel(mapAtualizacao);
    })();
  }, [user, tentativaCarga]);

  useEffect(() => {
    if (!user || !canUsePositioning) return;
    void loadAgencyProfile()
      .then((agency) => {
        setAgencyLocation(agency.cidade);
        setAgencySlug(agency.slug ?? null);
        setSuggestion((current) => ({ ...current, cidade: agencyCity(agency.cidade) }));
      })
      .catch(() => {});
  }, [user, canUsePositioning]);

  useEffect(() => {
    if (!user || !canUsePositioning) return;
    (async () => {
      // Regiões: só as ATIVAS para a imobiliária do corretor (catálogo compartilhado da cidade).
      const [regionsResult, { data: selected, error: selectedError }, { data: suggestions }] =
        await Promise.all([
          listMyPositioningRegions().then(
            (data) => ({ data, error: null }),
            (error: Error) => ({ data: null, error }),
          ),
          supabase
            .from("corretor_positioning_regions")
            .select("region_id")
            .eq("corretor_id", user.id),
          supabase
            .from("positioning_region_suggestions")
            .select("id, nome, cidade, status")
            .eq("suggested_by", user.id)
            .order("created_at", { ascending: false }),
        ]);
      if (regionsResult.error || selectedError) {
        toast.error("Não foi possível carregar seu posicionamento.");
        setCargaPosicionamento("erro");
        return;
      }
      setPositioningRegions(regionsResult.data ?? []);
      setSelectedRegionIds((selected ?? []).map((row) => row.region_id));
      setMySuggestions(suggestions ?? []);
      setCargaPosicionamento("ok");
    })();
  }, [canUsePositioning, user, tentativaCarga]);

  const alternarNotifCampo = async (
    r: AppRole,
    campo: "notificar_whatsapp" | "notificar_toda_atualizacao",
    valor: boolean,
  ) => {
    if (!user) return;
    setSavingNotif(`${r}:${campo}`);
    try {
      const patch: { notificar_whatsapp?: boolean; notificar_toda_atualizacao?: boolean } = {
        [campo]: valor,
      };
      const { error } = await supabase
        .from("user_roles")
        .update(patch)
        .eq("user_id", user.id)
        .eq("role", r);
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      if (campo === "notificar_whatsapp") setNotifPorPapel((m) => ({ ...m, [r]: valor }));
      else setNotifAtualizacaoPorPapel((m) => ({ ...m, [r]: valor }));
    } finally {
      setSavingNotif(null);
    }
  };

  const erroNascimento = nascimento ? erroCampoDataNascimento(nascimento, false) : null;
  // Com sessão "como outro" o telefone nunca entra no que é gravado (o campo também fica travado).
  const mudouTelefone = perfilPronto && !comoOutro && telefone !== salvo.telefone;
  // A escolha "comemora?" só conta quando há data (sem data a linha nem existe no banco).
  const mudouNascimento =
    nascimentoLido &&
    ((nascimento.trim() || null) !== salvo.nascimento ||
      (Boolean(nascimento.trim()) && comemora !== salvo.comemora));
  const pessoaisAlterados = mudouTelefone || mudouNascimento;
  const mudouRegistro = registrationLoaded && (cpf !== salvo.cpf || creci !== salvo.creci);
  const mudouRemaxId = perfilPronto && remaxId !== salvo.remaxId;
  const cadastroAlterado = mudouRegistro || mudouRemaxId;

  /** Seção "Contato e aniversário": telefone + data de nascimento, um só botão. */
  const salvarDadosPessoais = async () => {
    if (!user || !pessoaisAlterados) return;
    if (mudouNascimento && erroNascimento) {
      toast.error(erroNascimento);
      return;
    }
    setSavingPessoais(true);
    try {
      if (mudouTelefone) {
        const { error } = await supabase
          .from("profiles")
          .update({ telefone: telefone.trim() || null })
          .eq("id", user.id);
        if (error) {
          toast.error(mensagemErro(error));
          return;
        }
        setSalvo((x) => ({ ...x, telefone }));
      }
      if (mudouNascimento) {
        const nova = nascimento.trim() || null;
        try {
          await salvarMinhaDataNascimento(nova, comemora);
        } catch (e: unknown) {
          toast.error(mensagemErro(e, "Não foi possível salvar agora."));
          return;
        }
        // Sem data a linha some no banco: a escolha volta ao padrão.
        const c = nova ? comemora : COMEMORA_PADRAO;
        if (!nova) setComemora(COMEMORA_PADRAO);
        setSalvo((x) => ({ ...x, nascimento: nova, comemora: c }));
      }
      toast.success("Contato e aniversário salvos");
    } finally {
      setSavingPessoais(false);
    }
  };

  /** Seção "Cadastro profissional": CPF, CRECI e ID RE/MAX, um só botão (mesmas regras de antes). */
  const salvarCadastro = async () => {
    if (!user || !cadastroAlterado) return;
    const valorRemax = remaxId.replace(/\D/g, "");
    if (mudouRemaxId && valorRemax && !/^63\d{7}$/.test(valorRemax)) {
      toast.error("O ID RE/MAX tem 9 números e começa com 63 (ex.: 630601272).");
      return;
    }
    setSavingCadastro(true);
    try {
      if (mudouRegistro) {
        const { error } = await supabase
          .from("profiles")
          // Só zeros (ex.: 0000000000) não é CRECI: grava null (t_77132312).
          .update({ cpf: cpf.trim() || null, creci: creciReal(creci) })
          .eq("id", user.id);
        if (error) {
          toast.error(mensagemErro(error));
          return;
        }
        const creciGravado = creciReal(creci) ?? "";
        setCreci(creciGravado);
        setSalvo((x) => ({ ...x, cpf, creci: creciGravado }));
      }
      if (mudouRemaxId) {
        const { error } = await supabase
          .from("profiles")
          .update({ remax_id: valorRemax || null })
          .eq("id", user.id);
        if (error) {
          toast.error(
            /profiles_remax_id_(org_)?uniq|duplicate/i.test(error.message)
              ? "Esse ID RE/MAX já está em outro cadastro. Fale com o administrador."
              : /ID RE\/MAX invalido/i.test(error.message)
                ? "O ID RE/MAX tem 9 números e começa com 63 (ex.: 630601272)."
                : mensagemErro(error),
          );
          return;
        }
        setRemaxId(valorRemax);
        setSalvo((x) => ({ ...x, remaxId: valorRemax }));
      }
      toast.success("Cadastro profissional salvo");
    } finally {
      setSavingCadastro(false);
    }
  };

  const salvarContatosPublicos = async () => {
    if (!user || !perfilPronto) return;
    const paginaUrl = normalizeExternalUrl(paginaPessoal);
    const instagramUrl = normalizeInstagramUrl(instagram);
    if (paginaPessoal.trim() && !paginaUrl) {
      toast.error("Informe uma página pessoal válida.");
      return;
    }
    if (instagram.trim() && !instagramUrl) {
      toast.error("Informe um usuário ou link válido do Instagram.");
      return;
    }
    setSavingPublicContacts(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ pagina_pessoal_url: paginaUrl, instagram_url: instagramUrl })
        .eq("id", user.id);
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      setPaginaPessoal(paginaUrl ?? "");
      setInstagram(instagramUrl ?? "");
      toast.success("Links públicos salvos");
    } finally {
      setSavingPublicContacts(false);
    }
  };

  const alternarRegiao = (id: number, checked: boolean) => {
    setSelectedRegionIds((current) => {
      if (!checked) return current.filter((item) => item !== id);
      if (current.includes(id)) return current;
      const next = addPositioningRegion(current, id);
      if (next.limitReached)
        toast.error(`Você pode selecionar até ${MAX_POSITIONING_REGIONS} locais.`);
      return next.ids;
    });
  };

  const salvarPosicionamento = async () => {
    if (!user || cargaPosicionamento !== "ok") return;
    setSavingPositioning(true);
    try {
      const { error } = await supabase.rpc("save_my_positioning", {
        _region_ids: selectedRegionIds,
        _public_enabled: true,
      });
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      toast.success("Posicionamento salvo");
    } finally {
      setSavingPositioning(false);
    }
  };

  const enviarSugestao = async () => {
    if (!suggestion.nome.trim() || !suggestion.cidade.trim()) {
      toast.error("Preencha o nome e a cidade.");
      return;
    }
    setSavingSuggestion(true);
    try {
      const { data, error } = await supabase.rpc("submit_positioning_region_suggestion", {
        _nome: suggestion.nome.trim(),
        _cidade: suggestion.cidade.trim(),
        _zona: suggestion.zona.trim(),
        _tipo: suggestion.tipo,
      });
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      setMySuggestions((current) => [
        {
          id: data,
          nome: suggestion.nome.trim(),
          cidade: suggestion.cidade.trim(),
          status: "pendente",
        },
        ...current,
      ]);
      setSuggestion({ nome: "", cidade: agencyCity(agencyLocation), zona: "", tipo: "bairro" });
      setSuggestionOpen(false);
      toast.success("Sugestão enviada para análise");
    } finally {
      setSavingSuggestion(false);
    }
  };

  const trocarSenha = async () => {
    if (comoOutro) return; // F6: senha só na própria conta
    if (novaSenha.length < 8) {
      toast.error("A senha precisa ter pelo menos 8 caracteres");
      return;
    }
    if (novaSenha !== confirmarSenha) {
      toast.error("As senhas não coincidem");
      return;
    }
    setTrocandoSenha(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: novaSenha });
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      setNovaSenha("");
      setConfirmarSenha("");
      toast.success("Senha alterada");
    } finally {
      setTrocandoSenha(false);
    }
  };

  const selecionarAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Selecione um arquivo de imagem");
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error("Imagem muito grande (máx. 5MB)");
      return;
    }
    setAvatarPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setAvatarFile(file);
  };

  const salvarAvatar = async () => {
    if (!user || !avatarFile) return;
    setSavingAvatar(true);
    try {
      const path = await storageOrganizationPath(`${user.id}/avatar`);
      const { error: upErr } = await supabase.storage
        .from("avatars")
        .upload(path, avatarFile, { upsert: true, contentType: avatarFile.type });
      if (upErr) {
        toast.error(mensagemErro(upErr));
        return;
      }
      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      const url = `${data.publicUrl}?t=${Date.now()}`;
      const { error: dbErr } = await supabase
        .from("profiles")
        .update({ avatar_url: url })
        .eq("id", user.id);
      if (dbErr) {
        toast.error(mensagemErro(dbErr));
        return;
      }
      setAvatarUrl(url);
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarPreview(null);
      setAvatarFile(null);
      toast.success("Foto de perfil atualizada");
    } catch (err: unknown) {
      toast.error(mensagemErro(err, "Falha ao atualizar foto"));
    } finally {
      setSavingAvatar(false);
    }
  };

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    };
  }, [avatarPreview]);

  const loadTeam = useCallback(async () => {
    if (!user) return;
    const { data: tm } = await supabase
      .from("team_members")
      .select("team_id")
      .eq("membro_id", user.id)
      .maybeSingle();
    if (!tm) {
      setMyTeam(null);
      return;
    }
    const { data: team } = await supabase
      .from("teams")
      .select("nome, lider_id, parent_team_id")
      .eq("id", tm.team_id)
      .maybeSingle();
    if (!team) {
      setMyTeam(null);
      return;
    }

    const liderIds = [team.lider_id];
    let parentNome: string | null = null;
    const teamIdsForCoLideres = [tm.team_id];
    if (team.parent_team_id) {
      const { data: parent } = await supabase
        .from("teams")
        .select("nome, lider_id")
        .eq("id", team.parent_team_id)
        .maybeSingle();
      if (parent) {
        parentNome = parent.nome;
        liderIds.push(parent.lider_id);
        teamIdsForCoLideres.push(team.parent_team_id);
      }
    }
    // Líder auxiliar ("braço direito") aparece aqui igual ao líder principal.
    const { data: coLideres } = await supabase
      .from("team_co_leaders")
      .select("user_id")
      .in("team_id", teamIdsForCoLideres);
    (coLideres ?? []).forEach((c) => liderIds.push(c.user_id));
    // Equipe sem líder (t_182cb2f2): lider_id null não entra na busca de perfis.
    const uniqueIds = idsValidos(liderIds);
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, nome, email")
      .in("id", uniqueIds);
    setMyTeam({ nome: team.nome, parentNome, lideres: profs ?? [] });
  }, [user]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const explain = (r: AppRole): string => {
    switch (r) {
      case "corretor":
        return "Você vê apenas as vendas onde você é o corretor responsável, e só edita rascunhos ou vendas devolvidas para ajuste.";
      case "gestor":
        return "Você vê as vendas dos corretores vinculados à sua equipe e pode aprovar, devolver ou editar antes de enviar ao jurídico.";
      case "team_leader":
        return "Mesmas permissões do gestor: você vê as vendas dos corretores vinculados à sua equipe e pode aprovar, devolver ou editar antes de enviar ao jurídico.";
      case "juridico":
        return 'Você vê todas as vendas a partir de "aprovada pelo gestor" e conduz elaboração, assinatura e envio para o financeiro.';
      case "financeiro":
        return "Você vê todas as vendas e é quem trava/libera a edição via ocorrência.";
      case "admin":
        return "Você vê e edita tudo. Não pode conceder o papel Administrador nem Administrador principal — só o Administrador principal concede Administrador.";
      case "super_admin":
        return "Acesso total na imobiliária, incluindo conceder ou retirar o papel Administrador e acessar Configurações. O papel Administrador principal só é concedido pela plataforma.";
      default:
        return "Permissões definidas conforme o papel atribuído ao usuário.";
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ShieldCheck}
        title="Meu acesso"
        description="Seus dados de conta, foto, WhatsApp, senha e o que o seu papel permite fazer."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Conta</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {cargaPerfil === "erro" && (
            <div
              role="alert"
              data-testid="perfil-erro-carga"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3"
            >
              <span>
                Não foi possível carregar seus dados. Para não apagar nada, os botões “Salvar” ficam
                travados até carregar.
              </span>
              <Button size="sm" variant="outline" onClick={() => setTentativaCarga((n) => n + 1)}>
                Tentar de novo
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 border-b pb-4">
            <Avatar className="h-16 w-16 ring-2 ring-primary/20 ring-offset-2 ring-offset-background">
              <AvatarImage
                src={avatarPreview ?? avatarUrl ?? undefined}
                alt={nome || user?.email || "Foto de perfil"}
              />
              <AvatarFallback className="text-lg">
                {(nome || user?.email || "?")[0].toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-1.5">
              {nome && <div className="font-medium">{nome}</div>}
              <Label className="block text-xs text-muted-foreground">Foto de perfil</Label>
              <div className="flex items-center gap-2">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={selecionarAvatar}
                />
                <Button size="sm" variant="outline" onClick={() => avatarInputRef.current?.click()}>
                  Escolher foto
                </Button>
                {avatarFile && (
                  <Button size="sm" onClick={salvarAvatar} disabled={savingAvatar}>
                    {savingAvatar ? "Salvando…" : "Salvar foto"}
                  </Button>
                )}
              </div>
            </div>
          </div>
          <div className="mb-1">
            <span className="text-muted-foreground">Email:</span> <b>{user?.email}</b>
          </div>
          {comoOutro && (
            // F6: um aviso só para senha, e-mail e telefone, logo acima deles (maquete, celular).
            <BloqueioComoOutro entrada={comoOutro} id="perfil-bloqueio-como-outro" />
          )}
          <div>
            <span className="text-muted-foreground">
              {platformAdmin ? "Acesso à plataforma / papéis da agência:" : "Papéis:"}
            </span>{" "}
            <b>
              {platformAdmin && "Super-admin da plataforma"}
              {platformAdmin && roles.length > 0 ? " · " : ""}
              {roles.map((r) => ROLE_LABEL[r]).join(", ") || (platformAdmin ? "" : "Sem papel")}
            </b>
          </div>
          <section
            className="grid max-w-2xl gap-4 border-t pt-4 sm:grid-cols-2"
            aria-labelledby="perfil-secao-contato"
            data-testid="perfil-secao-contato"
          >
            <h3 id="perfil-secao-contato" className="font-medium sm:col-span-2">
              Contato e aniversário
            </h3>
            <div>
              <Label
                htmlFor="perfil-telefone"
                className="mb-1.5 block text-xs text-muted-foreground"
              >
                Telefone (WhatsApp)
              </Label>
              <Input
                id="perfil-telefone"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="(11) 91234-5678"
                value={comoOutro ? salvo.telefone : telefone}
                disabled={!perfilPronto || Boolean(comoOutro)}
                aria-describedby={comoOutro ? "perfil-bloqueio-como-outro" : undefined}
                onChange={(e) => setTelefone(e.target.value)}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                Usado pra avisar por WhatsApp quando uma venda estiver aguardando sua ação.
              </p>
            </div>
            <div
              className={
                nascimentoLido && !salvo.nascimento
                  ? "rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/30"
                  : undefined
              }
              data-testid="perfil-nascimento"
            >
              <Label
                htmlFor="perfil-nascimento"
                className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Cake className="h-3.5 w-3.5" aria-hidden /> Data de nascimento
              </Label>
              <Input
                id="perfil-nascimento"
                type="date"
                autoComplete="bday"
                min={DATA_NASCIMENTO_MIN}
                max={dataNascimentoMaxima()}
                value={nascimento}
                disabled={!nascimentoLido}
                aria-invalid={Boolean(erroNascimento)}
                onChange={(e) => setNascimento(e.target.value)}
              />
              {erroNascimento ? (
                <p className="mt-1.5 text-xs text-destructive">{erroNascimento}</p>
              ) : nascimentoLido && !salvo.nascimento ? (
                <p className="mt-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                  Preencha sua data de nascimento para a equipe lembrar do seu aniversário.
                </p>
              ) : null}
              <p className="mt-1.5 text-xs text-muted-foreground">
                Os colegas veem só o dia e o mês. O ano e a idade ficam só com você e a gestão da
                imobiliária.
              </p>
              {nascimento.trim() && (
                <div className="mt-3">
                  <ComemoraAniversarioCampo
                    id="perfil-comemora"
                    value={comemora}
                    onChange={setComemora}
                    disabled={!nascimentoLido}
                  />
                </div>
              )}
            </div>
            <BarraSalvarSecao
              testId="perfil-salvar-contato"
              rotulo="Salvar contato e aniversário"
              alterado={pessoaisAlterados}
              salvando={savingPessoais}
              onSalvar={salvarDadosPessoais}
            />
          </section>
          {canUsePositioning && (
            <section
              className="grid max-w-2xl gap-4 border-t pt-4 sm:grid-cols-2"
              aria-labelledby="perfil-secao-cadastro"
              data-testid="perfil-secao-cadastro"
            >
              <h3 id="perfil-secao-cadastro" className="font-medium sm:col-span-2">
                Cadastro profissional
              </h3>
              <div>
                <Label htmlFor="perfil-cpf" className="mb-1.5 block text-xs text-muted-foreground">
                  CPF
                </Label>
                <Input
                  id="perfil-cpf"
                  value={cpf}
                  maxLength={30}
                  disabled={!registrationLoaded}
                  onChange={(e) => setCpf(e.target.value)}
                />
              </div>
              <div>
                <Label
                  htmlFor="perfil-creci"
                  className="mb-1.5 block text-xs text-muted-foreground"
                >
                  CRECI (opcional)
                </Label>
                <Input
                  id="perfil-creci"
                  value={creci}
                  maxLength={50}
                  disabled={!registrationLoaded}
                  onChange={(e) => setCreci(e.target.value)}
                />
                {creciSoZeros(creci) && (
                  <p
                    className="mt-1.5 text-xs text-amber-700 dark:text-amber-400"
                    data-testid="perfil-creci-zeros"
                  >
                    {CRECI_SO_ZEROS_AVISO}. Ao salvar, fica em branco.
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <Label
                  htmlFor="perfil-remax-id"
                  className="mb-1.5 block text-xs text-muted-foreground"
                >
                  ID RE/MAX
                </Label>
                <Input
                  id="perfil-remax-id"
                  inputMode="numeric"
                  placeholder="Ex.: 630601272"
                  className="max-w-[220px]"
                  value={remaxId}
                  maxLength={9}
                  disabled={!perfilPronto}
                  onChange={(e) => setRemaxId(e.target.value.replace(/\D/g, ""))}
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  São os 9 números do início do código dos seus imóveis nos portais. Ex.: no imóvel
                  630601272-190, o seu ID é 630601272. Usado no Feedback ao Proprietário.
                </p>
              </div>
              {!registrationLoaded && cargaPerfil === "ok" && (
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  Não foi possível carregar CPF e CRECI agora; esses campos ficam travados.
                </p>
              )}
              <BarraSalvarSecao
                testId="perfil-salvar-cadastro"
                rotulo="Salvar cadastro"
                alterado={cadastroAlterado}
                salvando={savingCadastro}
                onSalvar={salvarCadastro}
              />
            </section>
          )}
          {canUsePositioning && (
            <section
              className="grid max-w-2xl gap-4 border-t pt-4 sm:grid-cols-2"
              aria-labelledby="perfil-secao-links"
              data-testid="perfil-secao-links"
            >
              <h3 id="perfil-secao-links" className="font-medium sm:col-span-2">
                Links públicos
              </h3>
              <div>
                <Label className="mb-1.5 block text-xs text-muted-foreground">
                  Página pessoal (opcional)
                </Label>
                <Input
                  aria-label="Página pessoal (opcional)"
                  placeholder="https://seusite.com.br"
                  value={paginaPessoal}
                  onChange={(e) => setPaginaPessoal(e.target.value)}
                />
              </div>
              <div>
                <Label className="mb-1.5 block text-xs text-muted-foreground">
                  Instagram (opcional)
                </Label>
                <Input
                  aria-label="Instagram (opcional)"
                  placeholder="@seuusuario"
                  value={instagram}
                  onChange={(e) => setInstagram(e.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Esses links só aparecem na vitrine se o perfil público estiver ativado.
              </p>
              <div className="sm:col-span-2">
                <Button
                  size="sm"
                  onClick={salvarContatosPublicos}
                  disabled={savingPublicContacts || !perfilPronto}
                  data-testid="perfil-salvar-links"
                >
                  {savingPublicContacts ? "Salvando…" : "Salvar links públicos"}
                </Button>
              </div>
            </section>
          )}
        </CardContent>
      </Card>

      <MinhaFichaColaborador />

      {canUsePositioning && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4" /> Meu posicionamento
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">
              Escolha até dois bairros, condomínios ou cidades em que você atua ou quer se
              posicionar. A lista é a da cidade da sua imobiliária. Todos os corretores ativos
              aparecem na página pública da imobiliária, quando ela estiver publicada.
            </p>
            {/* Locais já escolhidos em destaque, antes da busca (pedido de Denis, t_d1225a8e).
                O X chama o mesmo alternarRegiao da lista: remover aqui = desmarcar lá. */}
            {cargaPosicionamento === "ok" && (
              <section
                data-testid="posicionamento-escolhidos"
                aria-label="Seus locais escolhidos"
                className="space-y-2"
              >
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Seus locais escolhidos
                </div>
                {selectedRegionIds.length === 0 ? (
                  <p
                    data-testid="posicionamento-escolhidos-vazio"
                    className="rounded-md border border-dashed p-3 text-xs text-muted-foreground"
                  >
                    Nenhum local escolhido ainda. Marque até {MAX_POSITIONING_REGIONS} na lista
                    abaixo.
                  </p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {pickSelectedRegions(positioningRegions, selectedRegionIds).map(
                      ({ id, region }) => {
                        const nomeLocal = region?.nome ?? "Local indisponível";
                        return (
                          <li
                            key={id}
                            data-testid="posicionamento-escolhido"
                            className="flex min-w-0 items-start gap-2 rounded-md border border-primary/40 bg-primary/10 p-2.5"
                          >
                            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-medium text-primary">
                                {nomeLocal}
                              </span>
                              <span className="block break-words text-xs text-muted-foreground">
                                {region
                                  ? [
                                      regionTypeLabel(region.tipo),
                                      region.zona
                                        ? `${region.cidade} — ${region.zona}`
                                        : region.cidade,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")
                                  : "Não está mais na lista da imobiliária"}
                              </span>
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 shrink-0 text-primary hover:bg-primary/15 hover:text-primary"
                              aria-label={`Remover ${nomeLocal}`}
                              title="Remover"
                              data-testid="posicionamento-remover"
                              onClick={() => alternarRegiao(id, false)}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </li>
                        );
                      },
                    )}
                  </ul>
                )}
              </section>
            )}
            <Input
              aria-label="Buscar bairro, condomínio, cidade ou zona"
              value={positioningSearch}
              onChange={(event) => setPositioningSearch(event.target.value)}
              placeholder="Buscar bairro, condomínio, cidade ou zona"
              className="max-w-lg"
            />
            {/* Celular: altura pela tela (dvh evita a barra do Safari), rolagem presa na caixa e
                folga no fim para o último local não ficar colado/cortado. Computador: igual a antes. */}
            <div
              data-testid="lista-regioes"
              className="max-h-[60dvh] space-y-4 overflow-y-auto overscroll-contain rounded-md border p-3 pb-8 sm:max-h-80 sm:pb-3"
            >
              {groupRegions(
                positioningRegions.filter((region) => {
                  const query = positioningSearch.trim().toLocaleLowerCase("pt-BR");
                  if (!query) return true;
                  return [region.nome, region.cidade, region.zona ?? ""].some((value) =>
                    value.toLocaleLowerCase("pt-BR").includes(query),
                  );
                }),
              ).map((group) => (
                <div key={group.label}>
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {group.label}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.items.map((region) => {
                      const marcado = selectedRegionIds.includes(region.id);
                      return (
                        <label
                          key={region.id}
                          data-selected={marcado ? "true" : undefined}
                          className={
                            marcado
                              ? "flex cursor-pointer items-start gap-2 rounded-md border border-primary/40 bg-primary/10 p-2.5"
                              : "flex cursor-pointer items-start gap-2 rounded-md border p-2.5 hover:bg-muted/50"
                          }
                        >
                          <Checkbox
                            checked={marcado}
                            onCheckedChange={(checked) =>
                              alternarRegiao(region.id, checked === true)
                            }
                          />
                          <span>
                            <span
                              className={
                                marcado ? "block font-medium text-primary" : "block font-medium"
                              }
                            >
                              {region.nome}
                            </span>
                            <span className="text-xs capitalize text-muted-foreground">
                              {region.tipo}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
              {positioningRegions.length === 0 && (
                <p className="text-muted-foreground">Nenhuma região cadastrada.</p>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              {selectedRegionIds.length} de {MAX_POSITIONING_REGIONS} locais selecionados
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-3">
              <span className="text-xs text-muted-foreground">
                Não encontrou o bairro ou condomínio?
              </span>
              <Button size="sm" variant="outline" onClick={() => setSuggestionOpen(true)}>
                Sugerir nova região
              </Button>
            </div>
            {mySuggestions.length > 0 && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <b className="text-foreground">Minhas sugestões:</b>{" "}
                {mySuggestions.slice(0, 5).map((item, index) => (
                  <span key={item.id}>
                    {index > 0 ? " • " : ""}
                    {item.nome} ({item.status})
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={salvarPosicionamento}
                disabled={savingPositioning || cargaPosicionamento !== "ok"}
              >
                {savingPositioning ? "Salvando…" : "Salvar posicionamento"}
              </Button>
              {cargaPosicionamento === "erro" && (
                <Button
                  variant="outline"
                  data-testid="posicionamento-tentar-de-novo"
                  onClick={() => setTentativaCarga((n) => n + 1)}
                >
                  Tentar de novo
                </Button>
              )}
              <Button variant="outline" asChild>
                <Link
                  {...(agencySlug
                    ? { to: "/especialistas/$slug" as const, params: { slug: agencySlug } }
                    : { to: "/especialistas" as const })}
                  target="_blank"
                >
                  Ver página pública <ExternalLink className="ml-1 h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={suggestionOpen} onOpenChange={setSuggestionOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sugerir bairro ou condomínio</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div>
              <Label>Nome</Label>
              <Input
                aria-label="Nome"
                value={suggestion.nome}
                onChange={(e) => setSuggestion((s) => ({ ...s, nome: e.target.value }))}
                placeholder="Ex.: Alphaville Nova Esplanada"
              />
            </div>
            <div>
              <Label>Cidade</Label>
              <Input
                aria-label="Cidade"
                value={suggestion.cidade}
                onChange={(e) => setSuggestion((s) => ({ ...s, cidade: e.target.value }))}
              />
            </div>
            <div>
              <Label>Zona (opcional)</Label>
              <Input
                aria-label="Zona (opcional)"
                value={suggestion.zona}
                onChange={(e) => setSuggestion((s) => ({ ...s, zona: e.target.value }))}
                placeholder="Ex.: Sul"
              />
            </div>
            <div>
              <Label>Tipo</Label>
              <Select
                value={suggestion.tipo}
                onValueChange={(tipo) => setSuggestion((s) => ({ ...s, tipo }))}
              >
                <SelectTrigger aria-label="Tipo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bairro">Bairro</SelectItem>
                  <SelectItem value="condominio">Condomínio</SelectItem>
                  <SelectItem value="cidade">Cidade</SelectItem>
                  <SelectItem value="grupo">Grupo de condomínios</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuggestionOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={enviarSugestao} disabled={savingSuggestion}>
              {savingSuggestion ? "Enviando…" : "Enviar sugestão"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Login só com Google (t_93e80346): troca de senha saiu da tela. */}
      {!LOGIN_SO_GOOGLE && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4" /> Segurança
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {comoOutro ? (
              <BloqueioComoOutro entrada={comoOutro} />
            ) : (
              <div className="grid max-w-sm gap-3">
                <div>
                  <Label className="mb-1.5 block text-xs text-muted-foreground">Nova senha</Label>
                  <Input
                    aria-label="Nova senha"
                    autoComplete="new-password"
                    type="password"
                    minLength={8}
                    value={novaSenha}
                    onChange={(e) => setNovaSenha(e.target.value)}
                    placeholder="Mínimo de 8 caracteres"
                  />
                </div>
                <div>
                  <Label className="mb-1.5 block text-xs text-muted-foreground">
                    Confirmar nova senha
                  </Label>
                  <Input
                    aria-label="Confirmar nova senha"
                    autoComplete="new-password"
                    type="password"
                    minLength={8}
                    value={confirmarSenha}
                    onChange={(e) => setConfirmarSenha(e.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  className="w-fit"
                  onClick={trocarSenha}
                  disabled={trocandoSenha || !novaSenha || !confirmarSenha}
                >
                  {trocandoSenha ? "Salvando…" : "Alterar senha"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {roles.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageCircle className="h-4 w-4" /> Notificações
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="mb-2 text-xs text-muted-foreground">
              Escolha por qual papel você quer receber aviso. Vale só pra você — não afeta os outros
              usuários com o mesmo papel.
            </p>
            {roles.map((r) => {
              const todaAtualizacaoLabel =
                r === "corretor"
                  ? "A cada atualização das suas vendas"
                  : r === "gestor"
                    ? "A cada atualização das vendas da sua equipe"
                    : r === "team_leader"
                      ? "A cada atualização das vendas da sua equipe"
                      : r === "juridico"
                        ? "A cada atualização das vendas que já chegaram até você"
                        : r === "financeiro"
                          ? "A cada atualização de todas as vendas"
                          : null;
              return (
                <div key={r} className="rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{ROLE_LABEL[r]}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        Quando for sua vez de agir (WhatsApp)
                      </span>
                      <Switch
                        aria-label={`${ROLE_LABEL[r]}: quando for sua vez de agir (WhatsApp)`}
                        checked={notifPorPapel[r] ?? true}
                        disabled={savingNotif === `${r}:notificar_whatsapp`}
                        onCheckedChange={(v) => alternarNotifCampo(r, "notificar_whatsapp", v)}
                      />
                    </div>
                  </div>
                  {todaAtualizacaoLabel && (
                    <div className="mt-2 flex items-center justify-between border-t pt-2">
                      <span className="text-xs text-muted-foreground">
                        {todaAtualizacaoLabel} (sino e WhatsApp)
                      </span>
                      <Switch
                        aria-label={`${ROLE_LABEL[r]}: ${todaAtualizacaoLabel} (sino e WhatsApp)`}
                        checked={
                          notifAtualizacaoPorPapel[r] ??
                          (r === "corretor" || r === "gestor" || r === "team_leader")
                        }
                        disabled={savingNotif === `${r}:notificar_toda_atualizacao`}
                        onCheckedChange={(v) =>
                          alternarNotifCampo(r, "notificar_toda_atualizacao", v)
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <AvisosExclusividadePreferencias userId={userId ?? null} />

      {userId && <MeusDadosPagamento userId={userId} />}

      <MuralCelebrationPreference userId={userId} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">O que você pode ver e fazer</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {roles.length === 0 && (
            <p className="text-muted-foreground">
              Nenhum papel atribuído. Solicite acesso ao administrador.
            </p>
          )}
          {roles.map((r) => (
            <div key={r} className="rounded-md border p-3">
              <div className="mb-1 font-medium">{ROLE_LABEL[r]}</div>
              <div className="text-muted-foreground">{explain(r)}</div>
            </div>
          ))}
          <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            🔒 Regra geral: quando o financeiro aceita a ocorrência, a venda fica travada para
            edição de corretor, gestor e jurídico até que o financeiro (ou administrador ou
            administrador principal) libere.
          </div>
        </CardContent>
      </Card>

      {hasAny(["corretor", "gestor", "team_leader"]) && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Minha equipe</CardTitle>
            {hasAny(["gestor", "team_leader", "admin", "super_admin"]) && (
              <Link to="/equipe" className="text-xs text-primary hover:underline">
                Gerenciar equipes →
              </Link>
            )}
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {!myTeam ? (
              <p className="text-muted-foreground">
                Você ainda não está vinculado a nenhuma equipe.
              </p>
            ) : (
              <>
                <div>
                  Equipe: <b>{myTeam.nome}</b>
                  {myTeam.parentNome && (
                    <span className="text-muted-foreground">
                      {" "}
                      (sub-equipe de {myTeam.parentNome})
                    </span>
                  )}
                </div>
                <div className="mb-1 mt-2 text-xs uppercase tracking-wide text-muted-foreground">
                  Líder(es) — gestores que enxergam suas vendas
                </div>
                {myTeam.lideres.map((l) => (
                  <div key={l.id} className="rounded border p-2">
                    {l.nome || l.email}
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Rodapé de cada seção de Meu acesso: um único "Salvar" e o aviso de alteração não salva. */
function BarraSalvarSecao({
  testId,
  rotulo,
  alterado,
  salvando,
  onSalvar,
}: {
  testId: string;
  rotulo: string;
  alterado: boolean;
  salvando: boolean;
  onSalvar: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
      <Button size="sm" data-testid={testId} disabled={!alterado || salvando} onClick={onSalvar}>
        {salvando ? "Salvando…" : rotulo}
      </Button>
      {alterado && !salvando && (
        <span className="text-xs text-amber-700 dark:text-amber-400" role="status">
          Alterações não salvas
        </span>
      )}
    </div>
  );
}
