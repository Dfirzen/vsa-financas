/* Pure formatting helpers shared by the renderer screens and node:test.
   Extracted from renderer/script.js (Fase 2, frente A) without changing the
   rendered strings: every helper is a thin wrapper over the exact
   toLocaleString('pt-BR', ...) call it replaced. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.VsaFormat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);
    }

    /* Currency in BRL. Non-finite values keep the historical rendering
       (e.g. NaN -> "R$ NaN"); use formatCurrencyOrDash when a missing
       value must be shown as an em dash instead of a fabricated number. */
    function formatCurrency(value, options) {
        return Number(value).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL', ...(options || {})});
    }

    function formatCurrencyOrDash(value, fallback = '—') {
        return Number.isFinite(value) ? formatCurrency(value) : fallback;
    }

    function formatNumber(value, options) {
        return Number(value).toLocaleString('pt-BR', options);
    }

    function formatDecimal(value, minimumFractionDigits = 2, maximumFractionDigits = minimumFractionDigits) {
        return Number(value).toLocaleString('pt-BR', {minimumFractionDigits, maximumFractionDigits});
    }

    /* Signed/unsigned percent used for returns; missing data stays "—". */
    function formatReturn(value) {
        return Number.isFinite(value) ? formatDecimal(value, 2, 2) + '%' : '—';
    }

    function formatPercent(value, fractionDigits = 2) {
        return Number.isFinite(value) ? formatDecimal(value, fractionDigits, fractionDigits) + '%' : '—';
    }

    return {escapeHtml, formatCurrency, formatCurrencyOrDash, formatNumber, formatDecimal, formatReturn, formatPercent};
});
