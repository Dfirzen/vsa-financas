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

test('não classifica units como FIIs', () => {
    assert.equal(classify('TAEE11 - TAESA UNIT', 'TAEE11'), 'Ações');
    assert.equal(classify('SANB11 - BANCO SANTANDER BRASIL UNIT', 'SANB11'), 'Ações');
    assert.equal(classify('SANB11 - BANCO SANTANDER', 'SANB11'), 'Ações');
});

test('classifica LCA como renda fixa e ETF de Tesouro como ETF', () => {
    assert.equal(classify('LCA - BANCO EXEMPLO', 'LCA'), 'Tesouro Direto');
    assert.equal(classify('LFTS11 - ETF TESOURO SELIC FDO INDICE', 'LFTS11'), 'ETFs');
});

test('não presume FII apenas pelo sufixo 11 sem nome compatível', () => {
    assert.equal(classify('ABCD11 - EMPRESA EXEMPLO', 'ABCD11'), 'Ações');
    assert.equal(classify('BTLG11 - FUNDO', 'BTLG11'), 'FIIs');
});
