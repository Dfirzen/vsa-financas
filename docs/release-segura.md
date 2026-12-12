# Release segura

Nenhuma release é publicada da máquina local. Os antigos scripts
`release:*` (bump + publish direto) foram desativados
(`scripts/release-guard.cjs`); a publicação é só pelo workflow
`.github/workflows/release.yml`.

## Fluxo

1. Atualize a versão em commit revisado (ex.: `node scripts/bump-version.js
   patch`), com CI verde.
2. Crie e envie a tag `v<versão>` idêntica ao `package.json` — o workflow
   reprova tag divergente nos três jobs.
3. Builds Windows e Linux rodam separados: `npm ci`, `npm run audit`
   (high/critical reprova), testes do `prebuild` e empacotamento sem
   publicar.
4. O job Linux gera o **SBOM** CycloneDX (`sbom.cdx.json`, via
   `npm sbom`) das dependências instaladas.
5. O job `publish` confere artefatos e `latest.yml`/`latest-linux.yml`
   contra a tag, gera **`SHA256SUMS.txt`** (`scripts/release-artifacts.cjs`)
   e verifica os checksums antes de publicar.
6. A publicação só acontece após **aprovação manual** no environment
   `release` (passo único de configuração abaixo).

Quem baixa pode conferir a integridade com
`sha256sum -c SHA256SUMS.txt` na pasta dos arquivos da release.

## Configuração única no GitHub (manual, fora do código)

- **Environment de aprovação:** Settings > Environments > `release` >
  Required reviewers (o próprio mantenedor). Sem isso o job publica sem
  pausa; com isso, ele espera aprovação explícita a cada tag.
- **Proteção da tag/branch:** recomendável restringir quem cria tags `v*`
  e exigir CI verde na branch principal.

## Assinatura Windows

O código já está preparado; falta o certificado (identidade real do
publicador), que não deve ser inventado nem commitado:

- `build.win.signtoolOptions.signingHashAlgorithms: ["sha256"]` e
  `build.win.verifyUpdateCodeSignature: true` no `package.json`;
- no workflow, se os secrets `CSC_LINK` (certificado `.pfx` em base64 ou
  URL) e `CSC_KEY_PASSWORD` existirem, o build roda com
  `--config.win.forceCodeSigning=true` — sem assinatura válida, falha;
- sem os secrets, o build sai **sem assinatura** e o workflow emite aviso
  explícito (o SmartScreen pode alertar na instalação);
- ao contratar certificado (ex.: Azure Trusted Signing ou OV/EV), cadastre
  os secrets e, se o nome do publicador for conhecido, fixe também
  `build.win.publisherName` com o nome exato do certificado para o
  atualizador verificar o publisher nas próximas versões.

## Assinatura Linux (AppImage)

AppImage não tem assinatura embutida no electron-builder. Se os secrets
`LINUX_GPG_PRIVATE_KEY` (chave privada ASCII-armored) e
`LINUX_GPG_PASSPHRASE` existirem, o workflow publica também
`VSA-v<versão>-linux.AppImage.asc` (assinatura GPG destacada, verificável
com `gpg --verify`). Sem a chave, valem os checksums SHA-256 publicados.

## Provenance

Hoje a cadeia é: actions fixadas por SHA, `npm ci` pelo lockfile, audit
como gate, SBOM CycloneDX e checksums conferidos no job de publicação,
aprovação manual. Attestation de provenance do GitHub
(`actions/attest-build-provenance`) fica como próximo passo quando for
possível fixar a action por um SHA verificado no repositório oficial —
não foi adicionada sem essa verificação, para não trocar um risco por
outro. Ao adicioná-la, o job `publish` precisará de
`id-token: write` e `attestations: write`.

## O que nunca fazer

- Publicar instalador gerado localmente ou por script `release:*`.
- Commitar certificado, chave GPG ou senha (`.gitignore` já cobre
  `*.pfx`, `*.p12`, `*.pem`, `*.key`).
- Reaproveitar tag de versão já publicada; corrija com nova versão.
