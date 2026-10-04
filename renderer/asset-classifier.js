(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.AssetClassifier = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const ETF_PREFIXES = [
        'BOVA', 'IVVB', 'HASH', 'SMAL', 'XINA', 'SPXI', 'BRAX',
        'WRLD', 'ACWI', 'NASD', 'EURP', 'QBTC', 'QETH', 'GOLD', 'DIVO', 'ECOO'
    ];

    function classify(produtoStr, ticker, overrides = {}) {
        const cleanTicker = ticker ? String(ticker).toUpperCase().trim() : '';
        if (cleanTicker && overrides && overrides[cleanTicker]) return overrides[cleanTicker];

        const product = produtoStr ? String(produtoStr).toUpperCase().trim() : '';
        if (product.includes('TESOURO') || product.includes('CDB') || /\b(CRA|CRI|LCI)\b/.test(product)) return 'Tesouro Direto';

        const hasEtfName = /\b(FUNDO\s+DE\s+[ÍI]NDICE|FDO\.?\s+(?:DE\s+)?[ÍI]NDICE|ETF)\b/.test(product);
        if (hasEtfName || ETF_PREFIXES.some(prefix => cleanTicker.startsWith(prefix))) return 'ETFs';

        if (product.includes('FUNDO DE INV IMOB') || product.includes('FDO INV IMOB') ||
            product.includes('FDO. INV. IMOB') || product.includes('IMOBILIARIO') ||
            product.includes('IMOBILIÁRIO') || product.includes('FII ') || product.endsWith(' FII')) return 'FIIs';

        if (/^[A-Z]{4}11[A-Z]?$/.test(cleanTicker)) return 'FIIs';
        return 'Ações';
    }

    return { classify, ETF_PREFIXES };
});
