'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-lpk-'));
const secureStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'kwallet',
    encryptString: value => Buffer.from(`cipher:${value}`),
    decryptString: buffer => buffer.toString().replace(/^cipher:/, '')
};
const unavailableStorage = {isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text'};

const {AI_PROVIDERS, DEFAULT_AI_MODELS, OPENAI_COMPATIBLE_PROVIDERS, resolveAiModel} = require('../src/services/ai-models');
const {AIService} = require('../src/services/ai-service');
const {ConfigService} = require('../src/services/config-service');
const {SYSTEM_PROMPT} = require('../src/services/analysis-prompt');
const {validateExternalUrl} = require('../src/services/external-links');

// ---------- Melhoria 1: layout fixo (app shell) ----------

test('layout: janela não rola; só o conteúdo principal e o menu rolam', () => {
    const styles = read('renderer/styles.css');
    assert.match(styles, /body \{[^}]*height: 100dvh;[^}]*overflow: hidden;/);
    assert.match(styles, /\.app-container \{[^}]*height: 100dvh;[^}]*overflow: hidden;/);
    assert.match(styles, /\.app-main-wrapper \{[^}]*min-height: 0;[^}]*overflow: hidden;/);
    assert.match(styles, /\.main-content \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
    assert.match(styles, /\.app-sidebar \{[^}]*height: 100%;[^}]*min-height: 0;/);
    assert.match(styles, /\.sidebar-menu \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
    assert.match(styles, /\.sidebar-header, \.sidebar-footer \{ flex-shrink: 0; \}/);
    // Topbar fora da área rolável: sem sticky dependente de rolagem.
    const topbar = styles.slice(styles.indexOf('.app-topbar {'), styles.indexOf('.app-topbar {') + 500);
    assert.match(topbar, /position: relative;/);
    assert.match(topbar, /flex-shrink: 0;/);
    assert.doesNotMatch(topbar, /sticky/);
});

test('layout: Windows mantém offset de 38px sem sidebar fixa nem margem', () => {
    const css = read('renderer/window-controls.css');
    assert.match(css, /body\.windows-custom-frame \.app-container \{[^}]*margin-top: 38px;[^}]*height: calc\(100dvh - 38px\);/);
    assert.doesNotMatch(css, /app-sidebar/);
    assert.doesNotMatch(css, /margin-left/);
});

test('layout: Windows não aplica estilos inline que duplicam offset ou cobrem conteúdo', () => {
    // Regressão do CI Windows (run 48973946739): window-controls.js
    // forçava sidebar position:fixed (fora do fluxo, sobre o conteúdo,
    // interceptando cliques) e topbar top:38px sobre o margin-top:38px
    // do app shell, medindo topbarTop=76. O offset é só do CSS.
    const js = read('renderer/window-controls.js');
    assert.match(js, /classList\.add\('windows-custom-frame'\)/);
    assert.match(js, /bar\.hidden = false/);
    assert.doesNotMatch(js, /setProperty\('position', 'fixed'/);
    assert.doesNotMatch(js, /setProperty\('top', '38px'/);
    assert.doesNotMatch(js, /querySelector\('\.app-sidebar'\)/);
    assert.doesNotMatch(js, /querySelector\('\.app-topbar'\)/);
});

test('layout: trocar de tela volta ao topo da área rolável', () => {
    assert.match(read('renderer/script.js'), /getElementById\('main-content'\)\?\.scrollTo\(\{top: 0\}\)/);
});

// ---------- Melhoria 2: provedores Nvidia e Meta ----------

test('provedores: Nvidia e Meta com padrões e endpoints oficiais', () => {
    assert.deepEqual(AI_PROVIDERS, ['gemini', 'openai', 'anthropic', 'nvidia', 'meta']);
    assert.equal(DEFAULT_AI_MODELS.nvidia, 'nvidia/nemotron-3-super-120b-a12b');
    assert.equal(DEFAULT_AI_MODELS.meta, 'muse-spark-1.3');
    assert.equal(OPENAI_COMPATIBLE_PROVIDERS.nvidia.baseURL, 'https://integrate.api.nvidia.com/v1');
    assert.equal(OPENAI_COMPATIBLE_PROVIDERS.meta.baseURL, 'https://api.meta.ai/v1');
    assert.equal(OPENAI_COMPATIBLE_PROVIDERS.nvidia.maxTokensField, 'max_tokens');
    assert.equal(OPENAI_COMPATIBLE_PROVIDERS.meta.maxTokensField, 'max_tokens');
    assert.equal(OPENAI_COMPATIBLE_PROVIDERS.openai.maxTokensField, 'max_completion_tokens');
    assert.equal(resolveAiModel('nvidia', {nvidia: 'nvidia/nemotron-3-nano-30b-a3b'}), 'nvidia/nemotron-3-nano-30b-a3b');
    assert.equal(resolveAiModel('meta', null), 'muse-spark-1.3');
    assert.equal(validateExternalUrl('https://build.nvidia.com/settings/api-key'), 'https://build.nvidia.com/settings/api-key');
    assert.equal(validateExternalUrl('https://dev.meta.ai/docs/quickstart'), 'https://dev.meta.ai/docs/quickstart');
});

test('provedores: UI expõe Nvidia e Meta com modelo padrão sincronizado', () => {
    const html = read('renderer/index.html');
    const script = read('renderer/script.js');
    for (const provider of ['nvidia', 'meta']) {
        assert.match(html, new RegExp(`data-provider="${provider}"`));
        assert.ok(script.includes(`defaultModel: '${DEFAULT_AI_MODELS[provider]}'`), provider);
    }
});

test('provedores: requisição Chat Completions usa max_tokens e modelo do provedor', async () => {
    for (const provider of ['nvidia', 'meta']) {
        const calls = [];
        const ai = new AIService({clientFactory: (p, key, modelName) => {
            calls.push({factory: p, key, modelName});
            return {chat: {completions: {create: async params => {
                calls.push({params});
                return {choices: [{message: {content: `resposta ${provider}`}}]};
            }}}};
        }});
        await ai.configure(provider, 'chave-sintetica', 'Diego');
        assert.equal(ai.modelInfo().provider, provider);
        assert.equal(ai.modelInfo().model, DEFAULT_AI_MODELS[provider]);
        assert.equal((await ai.chat('s1', 'oi', {})).response, `resposta ${provider}`);
        const params = calls.find(c => c.params).params;
        assert.equal(params.model, DEFAULT_AI_MODELS[provider]);
        assert.equal(params.max_tokens, 4096);
        assert.equal(params.max_completion_tokens, undefined);
        assert.equal(params.messages[0].role, 'system');
        assert.match(params.messages[0].content, /Kaguya/);
        assert.equal((await ai.analyzePortfolio({})).analysis, `resposta ${provider}`);
    }
});

test('provedores: erro do provedor vira mensagem segura sem vazar detalhe', async () => {
    const ai = new AIService({clientFactory: () => ({chat: {completions: {create: async () => {
        throw new Error('401 invalid api key nvapi-segredo');
    }}}})});
    await ai.configure('nvidia', 'chave-sintetica', 'Diego');
    const result = await ai.chat('s1', 'oi', {});
    assert.ok(result.error);
    assert.ok(!result.error.includes('nvapi-segredo'));
});

test('chaves: uma por provedor, cifradas separadamente e sem mistura ao trocar', () => {
    const dir = tempDir();
    const service = new ConfigService({dataDir: dir, safeStorage: secureStorage, platform: 'linux'});
    service.saveConfig({is_configured: true, ai_provider: 'nvidia', ai_api_key: 'chave-nvidia-teste'});
    service.saveConfig({ai_provider: 'meta', ai_api_key: 'chave-meta-teste'});
    const raw = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert.ok(!raw.includes('chave-nvidia-teste'));
    assert.ok(!raw.includes('chave-meta-teste'));
    const stored = JSON.parse(raw);
    assert.ok(stored.ai_api_key_nvidia_encrypted);
    assert.ok(stored.ai_api_key_meta_encrypted);
    assert.equal(stored.ai_api_key, undefined);
    const reloaded = new ConfigService({dataDir: dir, safeStorage: secureStorage, platform: 'linux'});
    const cfg = reloaded.getConfig();
    assert.equal(cfg.ai_provider, 'meta');
    assert.equal(cfg.ai_api_key, 'chave-meta-teste');
    assert.equal(cfg.ai_api_keys.nvidia, 'chave-nvidia-teste');
    assert.equal(cfg.ai_api_keys.meta, 'chave-meta-teste');
    // Trocar de volta sem informar chave mantém a chave da Nvidia.
    reloaded.saveConfig({ai_provider: 'nvidia'});
    assert.equal(reloaded.getConfig().ai_api_key, 'chave-nvidia-teste');
    fs.rmSync(dir, {recursive: true, force: true});
});

test('chaves: sem chaveiro, novas chaves ficam só na sessão', () => {
    const dir = tempDir();
    const service = new ConfigService({dataDir: dir, safeStorage: unavailableStorage, platform: 'linux'});
    service.saveConfig({is_configured: true, ai_provider: 'meta', ai_api_key: 'chave-meta-teste'});
    const raw = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert.ok(!raw.includes('chave-meta-teste'));
    assert.deepEqual(service.getConfig().credential_protection.sessionOnlyFields, ['ai_api_key_meta']);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('chaves: migração da chave única legada para o provedor selecionado', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'config.json'),
        JSON.stringify({is_configured: true, ai_provider: 'anthropic', ai_api_key: 'chave-legada-teste'}));
    const service = new ConfigService({dataDir: dir, safeStorage: secureStorage, platform: 'linux'});
    const cfg = service.getConfig();
    assert.equal(cfg.ai_api_keys.anthropic, 'chave-legada-teste');
    assert.equal(cfg.ai_api_key, 'chave-legada-teste');
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    assert.ok(stored.ai_api_key_anthropic_encrypted);
    assert.equal(stored.ai_api_key, undefined);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('backup: nenhuma chave de provedor entra; cifradas atuais são preservadas', () => {
    const backup = read('src/services/backup-service.js');
    assert.match(backup, /key\.startsWith\('ai_api_key'\)/);
    assert.match(backup, /key === 'ai_api_keys'/);
    assert.match(backup, /endsWith\('_encrypted'\)/);
});

// ---------- Melhoria 3: Kaguya animada e persona ----------

test('persona: prompt traz a Soul da Kaguya e mantém limites financeiros', () => {
    for (const trecho of ['Princesa da Lua', 'parceira de confiança', 'Hime-Sama',
        'acolhedora, próxima, inteligente, paciente e natural', 'Nunca seja manipuladora',
        'Não invente números ausentes', 'Não forneça ordens de compra/venda']) {
        assert.ok(SYSTEM_PROMPT.includes(trecho), trecho);
    }
});

test('kaguya animada: estados, keyframes e movimento reduzido', () => {
    const styles = read('renderer/styles.css');
    for (const name of ['kaguyaFloat', 'kaguyaThinking', 'kaguyaSpeaking', 'kaguyaGlow']) {
        assert.ok(styles.includes(`@keyframes ${name}`), name);
    }
    assert.match(styles, /\.chat-fab\[data-kaguya-state="thinking"\]/);
    assert.match(styles, /\.chat-fab\[data-kaguya-state="speaking"\]/);
    assert.match(styles, /@media \(forced-colors: active\) \{\s*\.chat-fab, \.chat-drawer-avatar/);
    const a11y = read('renderer/accessibility.css');
    assert.match(a11y, /prefers-reduced-motion: reduce/);
    const html = read('renderer/index.html');
    assert.match(html, /id="btn-toggle-chat" data-kaguya-state="idle"/);
    assert.match(html, /id="chat-drawer-avatar" data-kaguya-state="idle" data-kaguya-avatar aria-hidden="true"/);
    // Avatar decorativo não polui leitor de tela; botão mantém rótulo.
    assert.match(html, /aria-label="Abrir chat com a Kaguya"/);
    const script = read('renderer/script.js');
    assert.match(script, /function setKaguyaState\(state, emotion\)/);
    assert.match(script, /setKaguyaState\('thinking', 'curiosa'\)/);
    assert.match(script, /setKaguyaState\('speaking', 'ideia'\)/);
    assert.match(script, /setKaguyaState\('speaking', 'brava'\)/);
});
