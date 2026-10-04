const test = require('node:test');
const assert = require('node:assert/strict');
const {classify} = require('../renderer/asset-classifier');

test('classifica o nome oficial do WRLD11 da B3 como ETF', () => {
    assert.equal(classify('WRLD11 - INVESTO FTSE GLOBAL EQUITIES ETF FDO INDICE - IE', 'WRLD11'), 'ETFs');
});

test('classifica WRLD11 como ETF mesmo com nome abreviado', () => {
    assert.equal(classify('WRLD11 - INVESTO', 'WRLD11'), 'ETFs');
});

test('preserva a classificação de fundos imobiliários', () => {
    assert.equal(classify('KNCR11 - KINEA RENDIMENTOS IMOBILIÁRIOS FII', 'KNCR11'), 'FIIs');
});

test('aceita variações de descrição de fundo de índice usadas pela B3', () => {
    assert.equal(classify('EXEMPLO FDO DE INDICE', 'ABCD11'), 'ETFs');
    assert.equal(classify('EXEMPLO FUNDO DE ÍNDICE', 'ABCD11'), 'ETFs');
});
