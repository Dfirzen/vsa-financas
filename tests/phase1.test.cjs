const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const P = require('../renderer/portfolio-core');
const {readJson, writeJson} = require('../src/services/json-store');
const {ConfigService, encryptionAvailable} = require('../src/services/config-service');
const {validateExternalUrl, openExternalLink} = require('../src/services/external-links');
const {readExtractFolder} = require('../src/services/extract-files');
const {isTrustedSender, validateThemeSource, trustedRendererUrl} = require('../src/ipc-security');
const {usesCustomWindowFrame, updaterSupport} = require('../src/platform');
const {validatePortfolioData, validateChatRequest, withTimeout} = require('../src/services/ai-validation');
const {AIService} = require('../src/services/ai-service');
const {DividendsService} = require('../src/services/dividends-service');
const {ConversationsService} = require('../src/services/conversations-service');
const {StrategyService} = require('../src/services/strategy-service');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase1-'));
const row = (overrides = {}) => ({
    'Entrada/Saída': 'Credito', Data: '01/01/2026', Movimentação: 'Compra',
    Produto: 'TEST11 - FUNDO TESTE', Instituição: 'Corretora A', Quantidade: 10,
    'Preço unitário': 100, 'Valor da Operação': 1000, ...overrides
});
const rows = (...data) => [P.columns, ...data.map(r => P.columns.map(c => r[c]))];
const classifyAsset = () => 'FIIs';
const classifyTicker = ticker => ticker.endsWith('12')
    ? {type: 'subscricao', label: 'Direito de Subscrição'}
    : ticker.endsWith('13') ? {type: 'recibo', label: 'Recibo de Subscrição'} : {type: 'normal', label: 'Normal'};
const account = (...data) => P.account(rows(...data), classifyAsset, classifyTicker);

test('B3 sheet requires every critical column', () => {
    const headers = P.columns.filter(c => c !== 'Instituição');
    assert.throws(() => P.sheetRows([headers]), /Coluna obrigatória ausente: Instituição/);
});

test('B3 reconciliation ignores product rename and sub-cent rounding, but not institution or direction', () => {
    const original = row();
    const renamed = row({Produto: 'TEST11 - NOME NOVO DO FUNDO', 'Valor da Operação': 1000.004});
    assert.equal(P.mergeExtracts([[original], [renamed]]).length, 2); // header + one movement
    assert.equal(P.mergeExtracts([[original], [row({Instituição: 'Corretora B'})]]).length, 3);
    assert.equal(P.mergeExtracts([[original], [row({'Entrada/Saída': 'Debito'})]]).length, 3);
    assert.equal(P.mergeExtracts([[original, original], [renamed]]).length, 3); // legitimate repetition preserved
});

test('subscription rights enter cost and realized gain when bought and sold', () => {
    const ledger = account(
        row({Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Preço unitário': 0.5, 'Valor da Operação': 5}),
        row({Data: '02/01/2026', Movimentação: 'Venda', 'Entrada/Saída': 'Debito', Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Preço unitário': 0.8, 'Valor da Operação': 8})
    );
    assert.equal(ledger.realizedGain, 3);
    assert.equal(ledger.totalCost, 0);
    assert.equal(ledger.categories.FIIs.specialAtivos.TEST12.quant, 0);
});

test('exercising a paid right transfers its basis to subscribed shares', () => {
    const ledger = account(
        row({Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Preço unitário': 0.5, 'Valor da Operação': 5}),
        row({Data: '02/01/2026', Movimentação: 'Subscrição', Produto: 'TEST11 - FUNDO TESTE', Quantidade: 10, 'Preço unitário': 95, 'Valor da Operação': 950})
    );
    const asset = ledger.categories.FIIs.ativos.TEST11;
    assert.equal(asset.quant, 10);
    assert.equal(asset.investedVal, 955);
    assert.equal(asset.avgPrice, 95.5);
    assert.equal(ledger.categories.FIIs.specialAtivos.TEST12.quant, 0);
    assert.equal(ledger.totalCost, 955);
});

test('free right sale is gain and expired paid right is realized loss', () => {
    const free = account(
        row({Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Preço unitário': 0, 'Valor da Operação': 0}),
        row({Data: '02/01/2026', Movimentação: 'Venda', 'Entrada/Saída': 'Debito', Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Valor da Operação': 8})
    );
    assert.equal(free.realizedGain, 8);
    const expired = account(
        row({Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Preço unitário': 0.5, 'Valor da Operação': 5}),
        row({Data: '02/01/2026', Movimentação: 'Vencimento', 'Entrada/Saída': 'Debito', Produto: 'TEST12 - DIREITO', Quantidade: 10, 'Valor da Operação': 0})
    );
    assert.equal(expired.realizedGain, -5);
    assert.equal(expired.categories.FIIs.specialAtivos.TEST12.quant, 0);
    assert.equal(expired.totalCost, 0);
});

test('amortization returns capital, reduces basis and is not recurring income', () => {
    const ledger = account(
        row(),
        row({Data: '28/02/2026', Movimentação: 'Amortização', Quantidade: 10, 'Preço unitário': 10, 'Valor da Operação': 100})
    );
    const asset = ledger.categories.FIIs.ativos.TEST11;
    assert.equal(asset.investedVal, 900);
    assert.equal(asset.avgPrice, 90);
    assert.equal(ledger.income, 0);
    assert.equal(ledger.allYields.length, 0);
    assert.equal(ledger.capitalReturnTransactions[0].valTotal, 100);
    assert.equal(ledger.monthlyYields['202602'].total, 0);
    const returns = P.monthlyReturns(
        ledger.investTransactions,
        {TEST11: {'2026-01': 100, '2026-02': 90}},
        [...ledger.allYields, ...ledger.capitalReturnTransactions],
        new Date(2026, 1, 28)
    );
    assert.equal(returns['2026-02'], 0);
});

test('amortization above basis becomes realized gain', () => {
    const ledger = account(
        row(),
        row({Data: '28/02/2026', Movimentação: 'Amortização', Quantidade: 10, 'Valor da Operação': 1200})
    );
    assert.equal(ledger.categories.FIIs.ativos.TEST11.investedVal, 0);
    assert.equal(ledger.realizedGain, 200);
});

test('JSON store quarantines corrupt and wrongly shaped files without overwriting bytes', () => {
    const dir = tempDir();
    const file = path.join(dir, 'store.json');
    fs.writeFileSync(file, '{quebrado');
    const corrupt = readJson(file, {fallback: {ok: true}, validate: v => !!v && typeof v === 'object'});
    assert.equal(corrupt.recovered, true);
    assert.deepEqual(corrupt.data, {ok: true});
    assert.equal(fs.readFileSync(corrupt.quarantinePath, 'utf8'), '{quebrado');
    writeJson(file, ['forma errada']);
    const wrong = readJson(file, {fallback: {}, validate: v => !!v && typeof v === 'object' && !Array.isArray(v)});
    assert.equal(wrong.recovered, true);
    assert.ok(fs.existsSync(wrong.quarantinePath));
    fs.rmSync(dir, {recursive: true, force: true});
});

const unavailableStorage = {isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text'};
const secureStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'kwallet',
    encryptString: value => Buffer.from(`cipher:${value}`),
    decryptString: buffer => buffer.toString().replace(/^cipher:/, '')
};

test('Linux without a real keyring keeps legacy secrets session-only and removes plaintext', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ai_api_key: 'synthetic-secret', user_name: 'Teste'}));
    const service = new ConfigService({dataDir: dir, safeStorage: unavailableStorage, platform: 'linux'});
    const config = service.getConfig();
    assert.equal(config.ai_api_key, 'synthetic-secret');
    assert.equal(config.credential_protection.available, false);
    assert.deepEqual(config.credential_protection.sessionOnlyFields, ['ai_api_key_openai']);
    assert.match(config.credential_protection.warning, /chaveiro do Linux/);
    assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('synthetic-secret'));
    service.saveConfig({user_name: 'Outro nome'});
    assert.equal(service.getConfig().user_name, 'Outro nome');
    assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('synthetic-secret'));
    fs.rmSync(dir, {recursive: true, force: true});
});

test('basic_text is not encryption and undecryptable ciphertext is preserved', () => {
    assert.equal(encryptionAvailable(unavailableStorage), false);
    const dir = tempDir();
    const ciphertext = Buffer.from('cipher-from-other-system').toString('base64');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ai_api_key_encrypted: ciphertext}));
    const service = new ConfigService({dataDir: dir, safeStorage: unavailableStorage, platform: 'linux'});
    assert.equal(service.getConfig().ai_api_key, '');
    service.saveConfig({user_name: 'Teste'});
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).ai_api_key_openai_encrypted, ciphertext);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('secure safeStorage persists encrypted secrets and reloads them', () => {
    const dir = tempDir();
    const service = new ConfigService({dataDir: dir, safeStorage: secureStorage, platform: 'linux'});
    service.saveConfig({ai_api_key: 'synthetic-secret', is_configured: true});
    const raw = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert.ok(!raw.includes('synthetic-secret'));
    assert.ok(JSON.parse(raw).ai_api_key_openai_encrypted);
    const reloaded = new ConfigService({dataDir: dir, safeStorage: secureStorage, platform: 'linux'});
    assert.equal(reloaded.getConfig().ai_api_key, 'synthetic-secret');
    fs.rmSync(dir, {recursive: true, force: true});
});

test('external links use an exact HTTPS allowlist', async () => {
    assert.equal(validateExternalUrl('https://brapi.dev/'), 'https://brapi.dev/');
    for (const url of [
        'http://brapi.dev/', 'https://brapi.dev.evil.example/', 'https://brapi.dev/?x=1',
        'https://user:pass@brapi.dev/', 'https://example.com/', 'not a url'
    ]) assert.throws(() => validateExternalUrl(url), /Link externo/);
    const opened = [];
    await openExternalLink('https://platform.openai.com/api-keys', {openExternal: async url => opened.push(url)});
    assert.deepEqual(opened, ['https://platform.openai.com/api-keys']);
});

test('extract folder contains children, reports bad entries and enforces limits', async () => {
    const dir = tempDir();
    const outside = tempDir();
    fs.writeFileSync(path.join(dir, 'a.xlsx'), '1234');
    fs.writeFileSync(path.join(dir, 'big.xlsx'), '123456');
    fs.mkdirSync(path.join(dir, 'folder.xlsx'));
    fs.writeFileSync(path.join(outside, 'outside.xlsx'), 'outside');
    let symlinkCreated = true;
    try { fs.symlinkSync(path.join(outside, 'outside.xlsx'), path.join(dir, 'link.xlsx')); }
    catch (_) { symlinkCreated = false; }
    const result = await readExtractFolder(dir, {maxFiles: 10, maxFileBytes: 5, maxTotalBytes: 100});
    assert.deepEqual(result.files.map(f => f.fileName), ['a.xlsx']);
    assert.ok(result.errors.some(e => e.includes('big.xlsx')));
    assert.ok(result.errors.some(e => e.includes('folder.xlsx')));
    if (symlinkCreated) assert.ok(result.errors.some(e => e.includes('link.xlsx')));
    const limited = await readExtractFolder(dir, {maxFiles: 1, maxFileBytes: 100, maxTotalBytes: 100});
    assert.ok(limited.errors.some(e => e.includes('apenas os primeiros 1')));
    fs.rmSync(dir, {recursive: true, force: true});
    fs.rmSync(outside, {recursive: true, force: true});
});

test('configured extract root may be a symlink while child containment still applies', async t => {
    const real = tempDir();
    const parent = tempDir();
    fs.writeFileSync(path.join(real, 'a.xlsx'), 'synthetic');
    const link = path.join(parent, 'extratos');
    try { fs.symlinkSync(real, link, 'junction'); }
    catch (_) { t.skip('symlink creation unavailable'); return; }
    const result = await readExtractFolder(link);
    assert.deepEqual(result.files.map(f => f.fileName), ['a.xlsx']);
    fs.rmSync(real, {recursive: true, force: true});
    fs.rmSync(parent, {recursive: true, force: true});
});

test('IPC sender, theme and platform updater decisions are explicit', () => {
    const url = trustedRendererUrl(path.join(__dirname, '..', 'src'));
    const frame = {url};
    assert.equal(isTrustedSender({senderFrame: frame, sender: {mainFrame: frame}}, url), true);
    assert.equal(isTrustedSender({senderFrame: {url: 'https://example.com/'}, sender: {mainFrame: frame}}, url), false);
    assert.equal(validateThemeSource('dark'), 'dark');
    assert.throws(() => validateThemeSource('blue'), /Tema inválido/);
    assert.equal(usesCustomWindowFrame('win32'), true);
    assert.equal(usesCustomWindowFrame('linux'), false);
    assert.equal(updaterSupport({platform: 'win32', isPackaged: true, env: {}}).supported, true);
    assert.equal(updaterSupport({platform: 'linux', isPackaged: true, env: {APPIMAGE: '/tmp/VSA.AppImage'}}).supported, true);
    assert.equal(updaterSupport({platform: 'linux', isPackaged: true, env: {}}).supported, false);
    assert.equal(updaterSupport({platform: 'linux', isPackaged: false, env: {APPIMAGE: '/tmp/VSA.AppImage'}}).supported, false);
});

test('AI validation caps payload, fields, analysis type, message and session mismatch', () => {
    assert.throws(() => validatePortfolioData({snapshot: {text: 'x'.repeat(300000)}}), /muito grandes/);
    assert.throws(() => validatePortfolioData({unknown: true}), /não permitido/);
    assert.throws(() => validatePortfolioData({analysisType: 'unknown'}), /Tipo de análise/);
    assert.throws(() => validateChatRequest({session_id: 'a', conversation_id: 'b', message: 'oi'}), /não corresponde/);
    assert.throws(() => validateChatRequest({session_id: 'a', message: 'x'.repeat(30001)}), /muito longa/);
    assert.equal(validateChatRequest({session_id: '__proto__', message: 'oi'}).sessionId, '__proto__');
});

test('AI timeout aborts the provider signal', async () => {
    let aborted = false;
    await assert.rejects(withTimeout(signal => new Promise(() => {
        signal.addEventListener('abort', () => { aborted = true; });
    }), 10), /demorou demais/);
    assert.equal(aborted, true);
});

function fakeAi(timeoutMs = 1000) {
    const service = new AIService({timeoutMs});
    service._provider = 'openai';
    service._apiKey = 'synthetic';
    return service;
}

test('AI single-flight rejects a concurrent call without a second provider request', async () => {
    const service = fakeAi();
    let calls = 0;
    let release;
    service._model = {chat: {completions: {create: async () => {
        calls++;
        await new Promise(resolve => { release = resolve; });
        return {choices: [{message: {content: 'ok'}}]};
    }}}};
    const first = service.analyzePortfolio({});
    const second = await service.chat('session-1', 'oi', {});
    assert.match(second.error, /já existe|Já existe/);
    release();
    assert.equal((await first).analysis, 'ok');
    assert.equal(calls, 1);
});

test('AI failed chat clears session and reconfigure clears restored history', async () => {
    const service = fakeAi();
    service.restoreSession('__proto__', [{role: 'user', content: 'oi'}]);
    assert.equal(service.restoredMessages.get('__proto__').length, 1);
    service._model = {chat: {completions: {create: async () => { throw new Error('provider detail'); }}}};
    const result = await service.chat('__proto__', 'oi', {});
    assert.ok(result.error);
    assert.ok(!result.error.includes('provider detail'));
    assert.equal(service.chatSessions.has('__proto__'), false);
    service.restoreSession('session-2', [{role: 'user', content: 'oi'}]);
    await service.configure('openai', '', 'Teste');
    assert.equal(service.restoredMessages.size, 0);
    assert.equal(service.chatSessions.size, 0);
});

test('dividends rejects invalid tickers, coalesces calls and never returns past dates', async () => {
    const dir = tempDir();
    let calls = 0;
    const future = new Date(Date.now() + 86400000);
    const dd = String(future.getDate()).padStart(2, '0');
    const mm = String(future.getMonth() + 1).padStart(2, '0');
    const service = new DividendsService({basePath: dir, fetchImpl: async () => {
        calls++;
        await new Promise(resolve => setTimeout(resolve, 10));
        return {ok: true, text: async () => JSON.stringify([{pd: `${dd}/${mm}/${future.getFullYear()}`}])};
    }});
    assert.deepEqual(await service.getNextPaymentDates(['../secret']), {});
    assert.equal(calls, 0);
    const [a, b] = await Promise.all([
        service.getNextPaymentDates(['TEST11']),
        service.getNextPaymentDates(['test11.sa'])
    ]);
    assert.deepEqual(a, b);
    assert.equal(calls, 1);
    assert.equal(service._bestPaymentDateFromEntries([{pd: '01/01/2020'}], 'TEST11', 'test'), null);
    assert.equal(service._parseDateString('31/02/2026'), null);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('dividends corrupt cache is quarantined and stale date survives transient null', async () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'data'), {recursive: true});
    fs.writeFileSync(path.join(dir, 'data', 'next_dividends_cache.json'), '{quebrado');
    const service = new DividendsService({basePath: dir, fetchImpl: async () => ({ok: false, text: async () => ''})});
    assert.ok(fs.readdirSync(path.join(dir, 'data')).some(name => name.includes('.corrompido-')));
    service._cache.TEST11 = {value: '15/12', timestamp: Date.now() / 1000 - 90000};
    assert.deepEqual(await service.getNextPaymentDates(['TEST11']), {TEST11: '15/12'});
    assert.equal(service._cache.TEST11.value, '15/12');
    fs.rmSync(dir, {recursive: true, force: true});
});

test('legacy conversations are normalized instead of quarantined for size alone', () => {
    const dir = tempDir();
    const messages = Array.from({length: 70}, (_, i) => ({role: i % 2 ? 'bot' : 'user', content: `m${i}`}));
    fs.writeFileSync(path.join(dir, 'conversations.json'), JSON.stringify({
        active_id: 'missing',
        conversations: [{id: 'conv-1', title: 'x'.repeat(300), messages}]
    }));
    const service = new ConversationsService(dir);
    const loaded = service.getAllConversations();
    assert.equal(loaded[0].title.length, 200);
    assert.equal(loaded[0].message_count, 60);
    assert.equal(service.getActiveId(), 'conv-1');
    assert.ok(!fs.readdirSync(dir).some(name => name.includes('.corrompido-')));
    fs.rmSync(dir, {recursive: true, force: true});
});

test('corrupt conversations and legacy null strategy recover safely', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'conversations.json'), '{quebrado');
    const conversations = new ConversationsService(dir);
    assert.deepEqual(conversations.getAllConversations(), []);
    assert.ok(fs.readdirSync(dir).some(name => name.includes('conversations.json.corrompido-')));
    fs.writeFileSync(path.join(dir, 'strategy.json'), JSON.stringify({current: null, history: []}));
    const strategy = new StrategyService(dir);
    assert.equal(strategy.loadStrategy(), null);
    assert.equal(strategy.getCurrentStrategySummary(), '');
    assert.ok(!fs.readdirSync(dir).some(name => name.includes('strategy.json.corrompido-')));
    fs.rmSync(dir, {recursive: true, force: true});
});

test('build, CI and release configuration cover Windows and Linux without mutable actions', () => {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.build.appId, 'com.investai.desktop');
    assert.equal(pkg.build.productName, 'VSA');
    assert.equal(pkg.build.win.artifactName, 'VSA-v${version}-setup.${ext}');
    assert.deepEqual(pkg.build.linux.target, ['AppImage']);
    assert.equal(pkg.build.linux.artifactName, 'VSA-v${version}-linux.${ext}');
    assert.equal(pkg.desktopName, 'com.investai.desktop.desktop');
    assert.equal(pkg.build.linux.syncDesktopName, true);
    const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    const release = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    assert.match(ci, /windows-latest/);
    assert.match(ci, /ubuntu-latest/);
    assert.match(ci, /pull_request/);
    assert.match(release, /build-windows/);
    assert.match(release, /build-linux/);
    assert.match(release, /latest-linux\.yml/);
    assert.match(release, /GITHUB_REF_NAME/);
    for (const workflow of [ci, release]) {
        for (const line of workflow.split('\n').filter(l => l.includes('uses:'))) {
            assert.match(line, /@[0-9a-f]{40}\b/);
        }
    }
});

test('manual import and formerly dead controls are wired or removed', () => {
    const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
    const script = fs.readFileSync(path.join(root, 'renderer/script.js'), 'utf8');
    const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
    assert.match(html, /id="excel-upload" accept="\.xlsx,\.xls" multiple/);
    assert.match(html, /id="import-mode"/);
    assert.match(html, /<option value="replace" selected>Substituir dados<\/option>/);
    assert.match(script, /e\.target\.value = ''/);
    assert.match(script, /getElementById\('evol_time'\)\?\.addEventListener/);
    assert.match(script, /getElementById\('rentab-period-filter'\)\?\.addEventListener/);
    assert.match(script, /getElementById\('rentab-type-filter'\)\?\.addEventListener/);
    assert.match(script, /btn-dismiss-rights/);
    for (const dead of ['chat-fab-badge', 'chat-resize-handle', 'chat-strategy-badge']) assert.ok(!html.includes(dead));
    assert.ok(!preload.includes('inferStrategy'));
    assert.ok(!preload.includes('getStrategy'));
    assert.ok(!preload.includes('selectFile'));
});
