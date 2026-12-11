const {test} = require('node:test');
const assert = require('node:assert/strict');
const P = require('../renderer/portfolio-core');
const {classify} = require('../renderer/asset-classifier');
const {syntheticExtract} = require('./fixtures/b3-synthetic.cjs');
const normal = () => ({type: 'normal', label: 'Normal'});

test('synthetic B3 extract validates classification, same-day trade and post-liquidation income', () => {
    const ledger = P.account(syntheticExtract(), classify, normal);
    assert.equal(ledger.invalidHistory, false);
    assert.equal(ledger.categories.FIIs.ativos.TEST11.quant, 0);
    assert.equal(ledger.categories.ETFs.ativos.WRLD11.quant, 2);
    assert.equal(ledger.categories.Ações.ativos.TAEE11.quant, 5);
    assert.equal(ledger.categories['Tesouro Direto'].ativos.LCA.quant, 1);
    assert.equal(ledger.realizedGain, 100);
    assert.equal(ledger.income, 10);
    const returns = P.monthlyReturns(ledger.investTransactions,
        {TEST11: {'2026-02': 110}, WRLD11: {'2026-01': 150, '2026-02': 150, '2026-03': 150},
         TAEE11: {'2026-01': 40, '2026-02': 40, '2026-03': 40},
         LCA: {'2026-01': 1000, '2026-02': 1000, '2026-03': 1000}},
        ledger.allYields, new Date(2026, 2, 31));
    assert.ok(Object.values(returns).every(Number.isFinite));
});

test('synthetic B3 extract scales with varied quantities', () => {
    const ledger = P.account(syntheticExtract({fiiQuantity: 25, fiiPrice: 80}), classify, normal);
    assert.equal(ledger.realizedGain, 250);
    assert.equal(ledger.income, 25);
    assert.equal(ledger.categories.FIIs.ativos.TEST11.investedVal, 0);
});

test('portfolio primitives parse B3 numbers, dates, headers and movements', () => {
    assert.equal(P.number('R$ 1.234,56'), 1234.56);
    assert.equal(P.number('-'), NaN);
    assert.equal(P.date('01/02/2026'), '2026-02-01');
    assert.equal(P.date('2026-02-01'), '2026-02-01');
    assert.equal(P.date('31/02/2026'), null);
    assert.throws(() => P.sheetRows([['Produto']]), /cabeçalho/);
    assert.equal(P.movement({'Movimentação': 'Rendimento', 'Entrada/Saída': 'Credito'}), 'income');
    assert.equal(P.movement({'Movimentação': 'Rendimento', 'Entrada/Saída': 'Debito'}), 'income-reversal');
    assert.equal(P.movement({'Movimentação': 'Bonificação', 'Entrada/Saída': 'Credito'}), 'unknown');
});
