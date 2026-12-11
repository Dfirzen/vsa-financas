(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.AssetClassifier = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const ETF_PREFIXES = [
        'BOVA', 'IVVB', 'HASH', 'SMAL', 'XINA', 'SPXI', 'BRAX',
        'WRLD', 'ACWI', 'NASD', 'EURP', 'QBTC', 'QETH', 'GOLD', 'DIVO', 'ECOO',
        'LFTS', 'NTNS', 'B5P2', 'IMAB', 'IRFM'
    ];
    // Units negociadas com sufixo 11. A lista cobre os casos comuns; o nome
    // contendo UNIT/UNITS também é tratado abaixo e overrides continuam valendo.
    const UNIT_TICKERS = new Set([
        'ALUP11', 'BPAC11', 'ENGI11', 'KLBN11', 'SANB11', 'SAPR11',
        'TAEE11'
    ]);
    // FIIs conhecidos usados quando o extrato traz nome abreviado. Não se
    // presume FII apenas pelo sufixo 11: units e outros papéis também o usam.
    const KNOWN_FII_TICKERS = new Set([
        'KNCR11', 'KNSC11', 'MXRF11', 'CPTS11', 'IRDM11', 'RECR11', 'VGIR11',
        'RBRR11', 'CVBI11', 'HGCR11', 'MCCI11', 'XPCI11', 'BCFF11', 'KFOF11',
        'RFOF11', 'HFOF11', 'MGFF11', 'OUFF11', 'RBFF11', 'HGLG11', 'KNRI11',
        'JSRE11', 'RBRP11', 'ALZR11', 'TGAR11', 'GARE11', 'GAME11', 'BTLG11',
        'HGRE11', 'HGRU11', 'TRXF11', 'VISC11', 'XPML11', 'HGBS11', 'HSML11',
        'MALL11', 'PVBI11', 'VILG11', 'XPLG11', 'BRCO11', 'LVBI11', 'GGRC11',
        'RECT11', 'RBRL11'
    ]);
    const normalize = value => String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();

    function classify(produtoStr, ticker, overrides = {}) {
        const cleanTicker = normalize(ticker);
        if (cleanTicker && overrides && overrides[cleanTicker]) return overrides[cleanTicker];

        const product = normalize(produtoStr);

        // ETF antes de Tesouro: um ETF de Tesouro Selic continua sendo ETF.
        const hasEtfName = /\b(FUNDO\s+DE\s+INDICE|FDO\.?\s+(?:DE\s+)?INDICE|ETF)\b/.test(product);
        if (hasEtfName || ETF_PREFIXES.some(prefix => cleanTicker.startsWith(prefix))) return 'ETFs';

        if (UNIT_TICKERS.has(cleanTicker) || /\bUNITS?\b/.test(product)) return 'Ações';

        if (/\b(TESOURO|CDB|CRA|CRI|LCI|LCA|LC|LF|DEBENTURE|DEBENTURES)\b/.test(product) ||
            /^(LCA|LCI|CDB|CRI|CRA)\b/.test(cleanTicker)) return 'Tesouro Direto';

        if (KNOWN_FII_TICKERS.has(cleanTicker) ||
            /\b(FUNDO\s+DE\s+INV(?:ESTIMENTO)?\s+IMOB(?:ILIARIO)?|FDO\.?\s+INV\.?\s+IMOB|IMOBILIARIO|FII)\b/.test(product) ||
            (/^[A-Z]{4}11[A-Z]?$/.test(cleanTicker) && /\b(FUNDO|FDO)\b/.test(product))) return 'FIIs';

        return 'Ações';
    }

    return { classify, ETF_PREFIXES, UNIT_TICKERS, KNOWN_FII_TICKERS };
});
