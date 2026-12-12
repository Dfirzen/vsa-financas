# Dependências e modelos de IA

## Política de dependências

- Versões **fixas** no `package.json` (sem `^`/`~`): o que é testado é o
  que é instalado; `package-lock.json` continua sendo a fonte do `npm ci`.
  Exceção: `xlsx`, distribuído pelo SheetJS como tarball com versão na URL.
- Node suportado: **>= 22.12** (`engines` + `.nvmrc`), igual ao CI.
- `npm run audit` (`npm audit --audit-level=high`) roda no CI e antes de
  cada build de release. Vulnerabilidade high/critical reprova.
- Dependabot abre PRs semanais (npm + GitHub Actions); nada entra sem CI
  verde e revisão. Actions continuam fixadas por SHA de 40 caracteres.
- Atualização manual: `npm outdated`, subir uma dependência por vez,
  adaptar breaking changes e rodar `npm test` + testes Electron (Xvfb no
  Linux) antes de commitar. Major sem adaptação/teste não entra.

## Mudanças da Fase 2 (frente C)

| Pacote | Antes | Depois | Observação |
|---|---|---|---|
| `@google/generative-ai` | ^0.21.0 | removido | SDK legado; substituído por `@google/genai` |
| `@google/genai` | — | 3.9.0 | `models.generateContent` / `chats.create`, `abortSignal` no config |
| `openai` | ^4.78.0 | 7.72.0 | `chat.completions.create` mantido; `max_tokens` → `max_completion_tokens` |
| `@anthropic-ai/sdk` | 0.127.0 | 1.20.0 | `messages.create` mantido; resposta lê blocos `text` |
| `marked` | 15.0.12 | 18.4.1 | `marked.parse` e UMD no mesmo caminho |
| `chart.js` | 4.5.1 | 4.6.3 | |
| `dompurify` | 3.4.15 | 3.5.1 | |
| `gsap` | 3.13.0 | 3.15.1 | |
| `electron-updater` | ^6.8.9 | 6.8.11 | |
| `node-fetch` | ^2.7.0 | removido | fetch nativo do Node/Electron via `src/services/http-fetch.js` (timeout → `AbortSignal`) |
| `electron` | 44.4.3 | 45.7.0 | validado pelos testes Electron sob Xvfb |
| `electron-builder` | 26.15.3 | 26.18.0 | |
| `@playwright/test` | 1.63.0 | 1.66.0 | só testes |
| `chartjs-plugin-datalabels` | 2.2.0 | 2.2.0 | já era a mais recente |
| `xlsx` | 0.20.3 (CDN) | 0.20.3 (CDN) | sem versão nova verificável no canal oficial |

`npm outdated` após a atualização: vazio. `npm audit` não pôde ser
executado no ambiente de desenvolvimento desta rodada (o registry local
bloqueia o endpoint de auditoria com 403); por isso ele é gate obrigatório
no CI/release, onde o registry é o público. Nenhuma vulnerabilidade é
afirmada ou negada a partir do ambiente local.

## Modelos de IA configuráveis

Antes, os modelos eram fixos no código (`gemini-2.0-flash`, `gpt-4o-mini`,
`claude-3-5-sonnet-latest`): se o provedor aposentasse um deles, a IA
quebrava até sair nova versão do app.

Agora (`src/services/ai-models.js` + Configurações > Inteligência
Artificial > **Modelo de IA**):

- cada provedor guarda seu próprio modelo em `ai_models`
  (`{gemini, openai, anthropic, nvidia, meta}`) no `config.json`;
- campo vazio = modelo padrão do provedor (os mesmos de antes, por
  compatibilidade com chaves/contas existentes);
- identificador validado (letras, números e `. _ - / :`, até 128
  caracteres, sem espaços); inválido é recusado ao salvar, com mensagem;
- config antiga sem `ai_models` continua abrindo com os padrões;
- se o provedor recusar o modelo (ex.: aposentado), o erro na tela diz
  qual modelo foi recusado e aponta para as Configurações;
- trocar de provedor não apaga o modelo dos outros.

Para atualizar um modelo aposentado: copie o identificador atual da
documentação/console do provedor, cole no campo do provedor selecionado e
salve. Não é preciso atualizar o VS&A nem trocar a chave.

## Provedores Nvidia e Meta

Além de Gemini, OpenAI e Anthropic, o VS&A aceita:

- **Nvidia NIM** (`nvidia`): API compatível com OpenAI Chat Completions
  em `https://integrate.api.nvidia.com/v1`, chave Bearer criada em
  build.nvidia.com. Padrão: `nvidia/nemotron-3-super-120b-a12b`
  (Nemotron 3 Super). Fonte oficial: documentação NIM em
  docs.api.nvidia.com.
- **Meta Model API** (`meta`): API compatível com OpenAI Chat
  Completions em `https://api.meta.ai/v1`, chave Bearer (`MODEL_API_KEY`)
  criada no painel da Model API. Padrão: `muse-spark-1.3`. Fonte
  oficial: dev.meta.ai/docs. Modelos `-contributor` têm condições de
  uso de dados diferentes; o padrão é o modo Standard.

Cada provedor guarda **sua própria chave** (`ai_api_key_<provedor>`,
cifrada pelo `safeStorage`: DPAPI no Windows, GNOME Keyring/KWallet no
Linux, sessão com aviso sem chaveiro) e seu próprio modelo. A chave
única de versões anteriores migra para o provedor então selecionado.
Nenhuma chave entra no backup do perfil. Trocar de provedor não apaga
chave nem modelo dos outros; campo de chave vazio ao salvar mantém a
chave já salva daquele provedor.
