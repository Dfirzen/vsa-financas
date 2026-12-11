const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {ConversationsService} = require('../src/services/conversations-service');
const {StrategyService} = require('../src/services/strategy-service');
const {DividendsService} = require('../src/services/dividends-service');
const {ConfigService} = require('../src/services/config-service');
const {monthlyClosesFromChart, monthlyReturnsFromCloses} = require('../src/services/market-series');
const {analysisPrompt, SYSTEM_PROMPT} = require('../src/services/analysis-prompt');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-service-'));

test('conversations persist, rename, truncate and delete in an injected directory', () => {
    const dir = tempDir();
    const service = new ConversationsService(dir);
    const conv = service.getOrCreateActiveConversation();
    service.appendMessage(conv.id, 'user', 'Primeira pergunta sintética');
    service.appendMessage(conv.id, 'bot', 'Resposta sintética');
    assert.equal(service.getMessages(conv.id).length, 2);
    assert.equal(service.getAllConversations()[0].message_count, 2);
    assert.equal(service.renameConversation(conv.id, 'Renomeada'), true);
    assert.equal(service.getAllConversations()[0].title, 'Renomeada');
    assert.equal(service.setActiveConversation('inexistente'), false);
    assert.equal(service.deleteConversation(conv.id), true);
    assert.equal(service.getActiveId(), null);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('strategy hash, history and completed goals are deterministic', () => {
    const dir = tempDir();
    const service = new StrategyService(dir);
    const portfolio = {categories: {FIIs: {ativos: {TEST11: {quant: 10}}}}};
    const metas = [{id: 'meta1', value_target: 100, value_current: 100}];
    assert.equal(service.needsReInference(portfolio, metas), true);
    const hash = service.getPortfolioHash(portfolio, metas);
    service.saveStrategy({summary: 'Estratégia sintética', portfolioHash: hash, portfolioData: portfolio, metas});
    assert.equal(service.needsReInference(portfolio, metas), false);
    assert.equal(service.getCurrentStrategySummary(), 'Estratégia sintética');
    assert.deepEqual(service.checkCompletedGoals(metas), metas);
    assert.deepEqual(service.checkCompletedGoals([{id: 'aporte_mensal', kind: 'recurring', value_target: 1, value_current: 2}]), []);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('dividends service uses cache and injected fetch without network', async () => {
    const dir = tempDir();
    const future = new Date(Date.now() + 86400000);
    const dd = String(future.getDate()).padStart(2, '0');
    const mm = String(future.getMonth() + 1).padStart(2, '0');
    let calls = 0;
    const service = new DividendsService({
        basePath: dir,
        fetchImpl: async () => {
            calls++;
            return {ok: true, text: async () => JSON.stringify([{pd: `${dd}/${mm}/${future.getFullYear()}`}])};
        }
    });
    assert.deepEqual(await service.getNextPaymentDates([]), {});
    assert.deepEqual(await service.getNextPaymentDates(['TEST11']), {TEST11: `${dd}/${mm}`});
    assert.deepEqual(await service.getNextPaymentDates(['TEST11']), {TEST11: `${dd}/${mm}`});
    assert.equal(calls, 1);
    assert.equal(service._parseDateString('31/12/2026').getFullYear(), 2026);
    assert.equal(service._parseDateString('inválida'), null);
    fs.rmSync(dir, {recursive: true, force: true});
});

test('config validation rejects invalid provider and overrides before persisting', () => {
    const service = new ConfigService();
    service.config = {...service.defaultConfig};
    service.configFile = path.join(tempDir(), 'config.json');
    assert.throws(() => service.saveConfig({ai_provider: 'outro'}), /Provedor de IA inválido/);
    assert.throws(() => service.saveConfig({asset_class_overrides: {TEST11: 'Outra'}}), /Classificação/);
});

test('market series and analysis prompt keep missing data explicit', () => {
    const stamp = Date.UTC(2026, 0, 31) / 1000;
    const prices = monthlyClosesFromChart({chart: {result: [{
        timestamp: [stamp, stamp + 86400],
        indicators: {quote: [{close: [100, 110]}]}
    }]}});
    assert.deepEqual(prices, {'2026-01': 100, '2026-02': 110});
    assert.ok(Math.abs(monthlyReturnsFromCloses(prices)['2026-02'] - 10) < 1e-9);
    assert.deepEqual(monthlyReturnsFromCloses({'2026-01': 100, '2026-03': 110}), {});
    assert.ok(analysisPrompt('{}', 'income').includes('proventos por mês'));
    assert.ok(SYSTEM_PROMPT.includes('null significa indisponível'));
});
