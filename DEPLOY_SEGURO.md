# Deploy Seguro ADM MAX

Toda publicação em produção deve partir exclusivamente da raiz deste repositório e usar:

```bash
npm run deploy:safe
```

Para validar sem publicar:

```bash
npm run deploy:check
```

O processo faz uma única instalação reproduzível, executa os testes, gera o build uma vez e publica exatamente o artefato aprovado, sem recompilar.

O processo bloqueia a publicação quando:

- o projeto está em `/tmp` ou não corresponde ao repositório oficial;
- a branch não é `main`;
- existem mudanças locais sem commit;
- o código local não é exatamente o mesmo commit de `origin/main`;
- testes, build ou verificações críticas falham.

Depois do deploy, o script primeiro espera o domínio entregar o `index-*.js` do build recém-publicado em 5 leituras seguidas (limite de 3 min; se estourar, faz rollback), porque a Cloudflare alterna entre a versão nova e a antiga por cerca de 50 s. Se a conferência abaixo reprovar, ela é repetida uma única vez após 60 s antes do rollback (`scripts/lib/deploy-validacao.sh`). Depois, as páginas pública inicial e de especialistas são verificadas. Em seguida, se existir `/root/.config/max/deploy-smoke.env`, as telas principais (Início, Vendas, Captações, Metas, Locação, Financeiro) são abertas logado com a conta de teste (`scripts/smoke-telas-logado.mjs`, só leitura). Se qualquer validação falhar e a versão anterior puder ser identificada, o Worker é revertido automaticamente. Detalhes e como desligar numa emergência (`SMOKE_LOGADO=pular`): `docs/QUALIDADE.md`.

Não use `npm run deploy`, `npm run deploy:prebuilt`, `nitro deploy` ou `wrangler deploy` diretamente em produção. O comando `deploy:prebuilt` é interno do fluxo seguro e pressupõe que os gates anteriores já passaram.
