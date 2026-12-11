const {test} = require('node:test');
const assert = require('node:assert/strict');
const I = require('../renderer/income-core');

const income = (monthKey, valTotal, quant = 1, ticker = 'TEST11') =>
    ({ticker, assetClass: 'FIIs', monthKey, sortDate: `${monthKey}15`, valTotal, quant});

test('12-month income uses a calendar window with zero months', () => {
    const txs = [];
    for (let year = 2015; year <= 2026; year++) txs.push(income(`${year}06`, 100));
    const summary = I.summarizeIncome(txs, {endDate: new Date(2026, 11, 31)});
    assert.equal(summary.months.length, 12);
    assert.equal(summary.total, 100);
    assert.equal(summary.monthlyAverage, 100 / 12);
    assert.equal(summary.months.filter(m => m.total === 0).length, 11);
});

test('annual payer magic number uses monthly-equivalent income', () => {
    const result = I.perQuotaIncome(
        [income('202606', 1.20, 1)],
        {ticker: 'TEST11', endDate: new Date(2026, 11, 31), currentPrice: 100}
    );
    assert.equal(result.totalPerQuota, 1.20);
    assert.ok(Math.abs(result.monthlyAveragePerQuota - 0.10) < 1e-12);
    assert.equal(result.dividendYield, 1.2);
    assert.equal(result.magicNumber, 1000);
});

test('multiple payments in one month are summed, not averaged', () => {
    const txs = Array.from({length: 12}, (_, i) => {
        const key = `2026${String(i + 1).padStart(2, '0')}`;
        return [income(key, 0.50, 1), income(key, 0.50, 1)];
    }).flat();
    const result = I.perQuotaIncome(txs, {endDate: new Date(2026, 11, 31), currentPrice: 100});
    assert.equal(result.monthlyAveragePerQuota, 1);
    assert.equal(result.magicNumber, 100);
});

test('per-quota income uses quantity at payment, not current quantity', () => {
    const result = I.perQuotaIncome(
        [income('202601', 100, 100), income('202607', 100, 50)],
        {endDate: new Date(2026, 11, 31), currentPrice: 10}
    );
    assert.equal(result.totalPerQuota, 3);
    assert.equal(result.monthlyAveragePerQuota, 0.25);
});

test('monthly flows keep sales signed and fill calendar gaps', () => {
    const txs = [
        {ticker: 'TEST3', assetClass: 'Ações', monthKey: '202601', sortDate: '20260110', quant: 10, value: 1000, type: 'buy'},
        {ticker: 'TEST3', assetClass: 'Ações', monthKey: '202603', sortDate: '20260310', quant: -10, value: -1200, type: 'sell'}
    ];
    const flows = I.monthlyFlows(txs, {endDate: new Date(2026, 2, 31)});
    assert.deepEqual(flows.months.map(m => m.net), [1000, 0, -1200]);
    assert.deepEqual(flows.months.map(m => m.cumulativeNet), [1000, 1000, -200]);
    assert.equal(flows.purchases, 1000);
    assert.equal(flows.sales, 1200);
    assert.equal(flows.net, -200);
});

test('historical wealth uses month-end prices and marks missing prices unavailable', () => {
    const txs = [
        {ticker: 'TEST3', assetClass: 'Ações', monthKey: '202601', sortDate: '20260110', quant: 10, value: 1000, type: 'buy'},
        {ticker: 'TEST3', assetClass: 'Ações', monthKey: '202603', sortDate: '20260310', quant: -10, value: -1200, type: 'sell'}
    ];
    const wealth = I.historicalWealth(txs, {TEST3: {'2026-01': 110}}, {endDate: new Date(2026, 2, 31)});
    assert.deepEqual(wealth.map(m => m.value), [1100, null, 0]);
});

test('windowed wealth and flows include positions/flows before the window', () => {
    const txs = [{ticker:'TEST3',assetClass:'Ações',monthKey:'202501',sortDate:'20250110',quant:10,value:1000,type:'buy'}];
    const wealth = I.historicalWealth(txs, {TEST3:{'2026-01':120}}, {startKey:'202601', endKey:'202601'});
    assert.equal(wealth[0].value, 1200);
    const flows = I.monthlyFlows(txs, {startKey:'202601', endKey:'202601'});
    assert.equal(flows.months[0].cumulativeNet, 1000);
});
