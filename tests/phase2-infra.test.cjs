const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {DEFAULT_AI_MODELS, isValidAiModel, normalizeAiModels, validateAiModels, resolveAiModel} = require('../src/services/ai-models');
const {ConfigService} = require('../src/services/config-service');
const {AIService} = require('../src/services/ai-service');
const {fetchWithTimeout} = require('../src/services/http-fetch');
const {createChecksums, verifyChecksums} = require('../scripts/release-artifacts.cjs');

const root = path.join(__dirname, '..');
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase2-'));
const unavailableStorage = {isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text'};

test('ai-models: padrões, normalização de legado e resolução por provedor', () => {
    assert.deepEqual(normalizeAiModels(null), {...DEFAULT_AI_MODELS});
    assert.deepEqual(normalizeAiModels({openai: 'modelo-novo-1'}), {...DEFAULT_AI_MODELS, openai: 'modelo-novo-1'});
    assert.equal(normalizeAiModels({gemini: '  models/gemini-x  '}).gemini, 'models/gemini-x');
    assert.equal(normalizeAiModels({gemini: 'com espaço'}).gemini, DEFAULT_AI_MODELS.gemini);
    assert.deepEqual(Object.keys(normalizeAiModels({desconhecido: 'x'})).sort(), ['anthropic', 'gemini', 'meta', 'nvidia', 'openai']);
    assert.equal(resolveAiModel('anthropic', {anthropic: 'claude-x'}), 'claude-x');
    assert.equal(resolveAiModel('anthropic', 'claude-y'), 'claude-y');
    assert.equal(resolveAiModel('anthropic', null), DEFAULT_AI_MODELS.anthropic);
    assert.equal(resolveAiModel('outro', null), null);
    assert.equal(isValidAiModel('a'.repeat(129)), false);
    assert.equal(isValidAiModel('-comeca-com-hifen'), false);
});

test('ai-models: validação de entrada rejeita inválido e aceita vazio como padrão', () => {
    assert.deepEqual(validateAiModels({gemini: '', openai: 'gpt-x'}), {...DEFAULT_AI_MODELS, openai: 'gpt-x'});
    assert.throws(() => validateAiModels({gemini: 'modelo com espaço'}), /Modelo de IA inválido/);
    assert.throws(() => validateAiModels({gemini: 42}), /Modelo de IA inválido/);
    assert.throws(() => validateAiModels({outro: 'x'}), /provedor de IA desconhecido/);
    assert.throws(() => validateAiModels('gpt-x'), /ai_models/);
});

test('config: legado sem ai_models usa padrões; salvar persiste por provedor e rejeita inválido', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({is_configured: true, ai_provider: 'openai'}));
    const service = new ConfigService({dataDir: dir, safeStorage: unavailableStorage, platform: 'linux'});
    assert.deepEqual(service.getConfig().ai_models, {...DEFAULT_AI_MODELS});
    service.saveConfig({ai_models: {gemini: 'gemini-novo', openai: '', anthropic: 'claude-novo'}});
    const reloaded = new ConfigService({dataDir: dir, safeStorage: unavailableStorage, platform: 'linux'});
    assert.deepEqual(reloaded.getConfig().ai_models, {...DEFAULT_AI_MODELS, gemini: 'gemini-novo', anthropic: 'claude-novo'});
    assert.throws(() => service.saveConfig({ai_models: {openai: 'inválido!'}}), /Modelo de IA inválido/);
    fs.rmSync(dir, {recursive: true, force: true});
});

function fakeClients(calls) {
    return (provider, apiKey, modelName) => {
        calls.push({provider, apiKey, modelName});
        if (provider === 'gemini') return {
            models: {generateContent: async params => { calls.push({geminiAnalyze: params}); return {text: 'análise gemini'}; }},
            chats: {create: params => { calls.push({geminiChatCreate: params}); return {
                sendMessage: async params => { calls.push({geminiSend: params}); return {text: 'chat gemini'}; }
            }; }}
        };
        if (provider === 'openai') return {chat: {completions: {create: async params => {
            calls.push({openai: params});
            return {choices: [{message: {content: 'resposta openai'}}]};
        }}}};
        return {messages: {create: async params => {
            calls.push({anthropic: params});
            return {content: [{type: 'thinking', thinking: 'x'}, {type: 'text', text: 'resposta '}, {type: 'text', text: 'anthropic'}]};
        }}};
    };
}

test('ai-service: modelo configurado é usado nos três provedores (análise e chat, sem rede)', async () => {
    const models = {gemini: 'gemini-custom', openai: 'gpt-custom', anthropic: 'claude-custom'};

    let calls = [];
    let ai = new AIService({clientFactory: fakeClients(calls)});
    await ai.configure('gemini', 'chave-sintetica', 'Teste', models);
    assert.equal(ai.modelInfo().model, 'gemini-custom');
    assert.equal((await ai.analyzePortfolio({})).analysis, 'análise gemini');
    assert.equal(calls.find(c => c.geminiAnalyze).geminiAnalyze.model, 'gemini-custom');
    assert.ok(calls.find(c => c.geminiAnalyze).geminiAnalyze.config.abortSignal instanceof AbortSignal);
    assert.equal((await ai.chat('s1', 'oi', {})).response, 'chat gemini');
    assert.equal(calls.find(c => c.geminiChatCreate).geminiChatCreate.model, 'gemini-custom');
    const send = calls.find(c => c.geminiSend).geminiSend;
    assert.equal(send.message, 'oi');
    assert.ok(send.config.systemInstruction.includes('Teste'));
    assert.ok(send.config.abortSignal instanceof AbortSignal);

    calls = [];
    ai = new AIService({clientFactory: fakeClients(calls)});
    await ai.configure('openai', 'chave-sintetica', 'Teste', models);
    assert.equal((await ai.analyzePortfolio({})).analysis, 'resposta openai');
    const openaiParams = calls.find(c => c.openai).openai;
    assert.equal(openaiParams.model, 'gpt-custom');
    assert.equal(openaiParams.max_completion_tokens, 4096);
    assert.equal(openaiParams.max_tokens, undefined);

    calls = [];
    ai = new AIService({clientFactory: fakeClients(calls)});
    await ai.configure('anthropic', 'chave-sintetica', 'Teste', models);
    assert.equal((await ai.chat('s2', 'oi', {})).response, 'resposta anthropic');
    assert.equal(calls.find(c => c.anthropic).anthropic.model, 'claude-custom');
});

test('ai-service: sem modelo configurado usa padrão; modelo aposentado gera erro acionável', async () => {
    const calls = [];
    const ai = new AIService({clientFactory: fakeClients(calls)});
    await ai.configure('openai', 'chave-sintetica', 'Teste');
    assert.equal(ai.modelInfo().model, DEFAULT_AI_MODELS.openai);

    const failingClient = {chat: {completions: {create: async () => { throw new Error('404 model not found'); }}}};
    const failing = new AIService({clientFactory: () => failingClient});
    await failing.configure('openai', 'chave-sintetica', 'Teste', {openai: 'modelo-aposentado'});
    const result = await failing.analyzePortfolio({});
    assert.match(result.error, /modelo-aposentado/);
    assert.match(result.error, /Configurações/);
});

test('http-fetch: timeout vira AbortSignal e combina com signal externo', async () => {
    let seen;
    const fake = async (url, options) => { seen = {url, options}; return {ok: true}; };
    await fetchWithTimeout('https://example.invalid', {timeout: 5000, headers: {'X-Test': '1'}}, fake);
    assert.equal(seen.options.timeout, undefined);
    assert.ok(seen.options.signal instanceof AbortSignal);
    assert.equal(seen.options.headers['X-Test'], '1');

    const external = new AbortController();
    await fetchWithTimeout('https://example.invalid', {timeout: 5000, signal: external.signal}, fake);
    external.abort();
    assert.equal(seen.options.signal.aborted, true);

    await fetchWithTimeout('https://example.invalid', {}, fake);
    assert.equal(seen.options.signal, undefined);
});

test('release-artifacts: cria e confere checksums; detecta adulteração, falta e sobra', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'VSA-v0.0.0-setup.exe'), 'instalador sintético');
    fs.writeFileSync(path.join(dir, 'latest.yml'), 'version: 0.0.0\n');
    assert.deepEqual(createChecksums(dir), ['VSA-v0.0.0-setup.exe', 'latest.yml']);
    assert.deepEqual(verifyChecksums(dir), ['VSA-v0.0.0-setup.exe', 'latest.yml']);
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8');
    assert.match(sums, /^[0-9a-f]{64}  VSA-v0\.0\.0-setup\.exe$/m);

    fs.writeFileSync(path.join(dir, 'latest.yml'), 'version: 9.9.9\n');
    assert.throws(() => verifyChecksums(dir), /Checksum não confere: latest\.yml/);

    createChecksums(dir);
    fs.writeFileSync(path.join(dir, 'extra.bin'), 'x');
    assert.throws(() => verifyChecksums(dir), /sem checksum: extra\.bin/);
    fs.rmSync(path.join(dir, 'extra.bin'));
    fs.rmSync(path.join(dir, 'latest.yml'));
    assert.throws(() => verifyChecksums(dir), /não existe: latest\.yml/);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('dependências: versões fixas, sem pacotes legados e Node declarado', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    for (const [name, version] of Object.entries({...pkg.dependencies, ...pkg.devDependencies})) {
        if (name === 'xlsx') continue; // tarball oficial do SheetJS, fixo pela URL
        assert.match(version, /^\d+\.\d+\.\d+$/, `${name} deve estar fixo, não ${version}`);
    }
    assert.equal(pkg.dependencies['node-fetch'], undefined);
    assert.equal(pkg.dependencies['@google/generative-ai'], undefined);
    assert.ok(pkg.dependencies['@google/genai']);
    assert.match(pkg.engines.node, />=22/);
    assert.equal(pkg.scripts.audit, 'npm audit --audit-level=high');
    assert.match(pkg.scripts.sbom, /npm sbom --sbom-format cyclonedx/);
    assert.match(pkg.scripts['release:patch'], /release-guard/);
    assert.ok(!JSON.stringify(pkg.scripts).includes('--publish always'));
    assert.deepEqual(pkg.build.win.signtoolOptions.signingHashAlgorithms, ['sha256']);
    assert.equal(pkg.build.win.verifyUpdateCodeSignature, true);
});

test('CI/release: audit, SBOM, aprovação manual, assinatura condicional e actions por SHA', () => {
    const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    const release = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    const dependabot = fs.readFileSync(path.join(root, '.github/dependabot.yml'), 'utf8');
    assert.match(ci, /npm run audit/);
    assert.match(ci, /npm run sbom/);
    assert.match(release, /npm run audit/);
    assert.match(release, /environment: release/);
    assert.match(release, /secrets\.CSC_LINK/);
    assert.match(release, /forceCodeSigning=true/);
    assert.match(release, /LINUX_GPG_PRIVATE_KEY/);
    assert.match(release, /sbom\.cdx\.json/);
    assert.match(release, /release-artifacts\.cjs create/);
    assert.match(release, /release-artifacts\.cjs verify/);
    assert.match(dependabot, /package-ecosystem: npm/);
    assert.match(dependabot, /package-ecosystem: github-actions/);
    for (const workflow of [ci, release]) {
        for (const line of workflow.split('\n').filter(l => l.includes('uses:'))) {
            assert.match(line, /@[0-9a-f]{40}\b/, line);
        }
    }
});

test('UI de configurações expõe modelo por provedor com padrões sincronizados', () => {
    const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
    const script = fs.readFileSync(path.join(root, 'renderer/script.js'), 'utf8');
    assert.match(html, /id="config-ai-model"/);
    assert.match(script, /ai_models: collectAiModels\(aiProvider\)/);
    for (const [provider, model] of Object.entries(DEFAULT_AI_MODELS)) {
        assert.ok(script.includes(`defaultModel: '${model}'`), `${provider} padrão ${model} na UI`);
    }
    assert.ok(fs.existsSync(path.join(root, 'docs/release-segura.md')));
    assert.ok(fs.existsSync(path.join(root, 'docs/dependencias-ia.md')));
});
