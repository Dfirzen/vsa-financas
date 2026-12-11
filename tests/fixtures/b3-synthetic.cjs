'use strict';
/* Synthetic B3 movement extract in the same shape as the real export.
   Quantities/prices are invented; vary them to validate updated extracts
   in the same format without ever using personal data in tests. */
const columns = ['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição',
    'Quantidade', 'Preço unitário', 'Valor da Operação'];

function row({direction = 'Credito', date, movement, product, quantity, price}) {
    return [direction, date, movement, product, 'Corretora Sintética',
        quantity, price, Math.round(quantity * price * 100) / 100];
}

// Newest-first, like a typical B3 export, with a same-day buy/sale, income
// paid after liquidation, an ETF, a unit and fixed income.
function syntheticExtract({fiiQuantity = 10, fiiPrice = 100} = {}) {
    return [columns,
        row({date: '15/03/2026', movement: 'Rendimento',
             product: 'TEST11 - FUNDO DE INVESTIMENTO IMOBILIÁRIO FII',
             quantity: fiiQuantity, price: 1}),
        row({direction: 'Debito', date: '28/02/2026', movement: 'Transferência - Liquidação',
             product: 'TEST11 - FUNDO DE INVESTIMENTO IMOBILIÁRIO FII',
             quantity: fiiQuantity, price: fiiPrice + 10}),
        row({date: '28/02/2026', movement: 'Transferência - Liquidação',
             product: 'TEST11 - FUNDO DE INVESTIMENTO IMOBILIÁRIO FII',
             quantity: fiiQuantity, price: fiiPrice}),
        row({date: '10/01/2026', movement: 'Transferência - Liquidação',
             product: 'WRLD11 - INVESTO FTSE GLOBAL EQUITIES ETF FDO INDICE - IE',
             quantity: 2, price: 150}),
        row({date: '09/01/2026', movement: 'Transferência - Liquidação',
             product: 'TAEE11 - TAESA UNIT', quantity: 5, price: 40}),
        row({date: '08/01/2026', movement: 'Transferência - Liquidação',
             product: 'LCA - BANCO SINTÉTICO', quantity: 1, price: 1000})
    ];
}

module.exports = {columns, row, syntheticExtract};
