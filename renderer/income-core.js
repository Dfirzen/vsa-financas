/* Pure income and cash-flow helpers, shared by the renderer and node:test.
   All "last 12 months" figures use a real calendar window, including months
   with no payment, instead of the last 12 months that happened to pay. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.IncomeCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const pad = n => String(n).padStart(2, '0');
    const keyOf = (year, month) => `${year}${pad(month)}`; // YYYYMM
    const labelOf = key => `${key.slice(4)}/${key.slice(2, 4)}`;

    function monthKeyOf(tx) {
        if (tx && /^\d{6}$/.test(tx.monthKey || '')) return tx.monthKey;
        if (tx && /^\d{8}$/.test(tx.sortDate || '')) return tx.sortDate.slice(0, 6);
        return null;
    }

    function anchorKey(endDate) {
        const d = endDate instanceof Date ? endDate : new Date(endDate || Date.now());
        return keyOf(d.getFullYear(), d.getMonth() + 1);
    }

    function addMonths(key, delta) {
        const total = (+key.slice(0, 4)) * 12 + (+key.slice(4)) - 1 + delta;
        return keyOf(Math.floor(total / 12), (total % 12) + 1);
    }

    function calendarMonths(endDate, count = 12) {
        const end = anchorKey(endDate);
        return Array.from({length: count}, (_, i) => {
            const key = addMonths(end, i - (count - 1));
            return {key, label: labelOf(key)};
        });
    }

    function monthRange(startKey, endKey) {
        if (!startKey || !endKey || startKey > endKey) return [];
        const out = [];
        for (let key = startKey; key <= endKey; key = addMonths(key, 1)) {
            out.push({key, label: labelOf(key)});
        }
        return out;
    }

    function matches(tx, filters) {
        if (filters.ticker && tx.ticker !== filters.ticker) return false;
        if (filters.assetClass && tx.assetClass !== filters.assetClass) return false;
        return true;
    }

    // Total income in a calendar window, with explicit zero months.
    function summarizeIncome(transactions = [], options = {}) {
        const months = calendarMonths(options.endDate || new Date(), options.months || 12);
        const inWindow = new Set(months.map(m => m.key));
        const byMonth = Object.fromEntries(months.map(m => [m.key, 0]));
        const byTicker = {};
        let total = 0;
        for (const tx of transactions) {
            const key = monthKeyOf(tx);
            if (!key || !inWindow.has(key) || !matches(tx, options)) continue;
            const value = Number(tx.valTotal) || 0;
            byMonth[key] += value;
            total += value;
            if (tx.ticker) byTicker[tx.ticker] = (byTicker[tx.ticker] || 0) + value;
        }
        return {
            months: months.map(m => ({...m, total: byMonth[m.key]})),
            total,
            monthlyAverage: months.length ? total / months.length : 0,
            byTicker,
            windowStart: months[0]?.key || null,
            windowEnd: months.at(-1)?.key || null
        };
    }

    // Per-quota income over the same calendar window. Multiple payments in a
    // month are summed; non-monthly payers are divided by 12 calendar months.
    function perQuotaIncome(transactions = [], options = {}) {
        const months = calendarMonths(options.endDate || new Date(), options.months || 12);
        const inWindow = new Set(months.map(m => m.key));
        const byMonth = Object.fromEntries(months.map(m => [m.key, 0]));
        let totalPerQuota = 0;
        let payments = 0;
        for (const tx of transactions) {
            const key = monthKeyOf(tx);
            if (!key || !inWindow.has(key) || !matches(tx, options)) continue;
            const quant = Number(tx.quant);
            if (!(quant > 0) || !Number.isFinite(Number(tx.valTotal))) continue;
            const perQuota = Number(tx.valTotal) / quant;
            byMonth[key] += perQuota;
            totalPerQuota += perQuota;
            payments++;
        }
        const monthlyAveragePerQuota = months.length ? totalPerQuota / months.length : 0;
        const annualPerQuota = monthlyAveragePerQuota * 12;
        const price = Number(options.currentPrice) || 0;
        return {
            months: months.map(m => ({...m, totalPerQuota: byMonth[m.key]})),
            payments,
            totalPerQuota,
            monthlyAveragePerQuota,
            annualPerQuota,
            dividendYield: price > 0 ? annualPerQuota / price * 100 : 0,
            magicNumber: price > 0 && monthlyAveragePerQuota > 0
                ? Math.ceil(price / monthlyAveragePerQuota - 1e-9) : 0,
            windowStart: months[0]?.key || null,
            windowEnd: months.at(-1)?.key || null
        };
    }

    // Signed monthly purchases/sales/net over a filled calendar range.
    function monthlyFlows(transactions = [], options = {}) {
        const filtered = transactions.filter(tx =>
            (!options.assetClass || tx.assetClass === options.assetClass) &&
            (!options.ticker || tx.ticker === options.ticker) && monthKeyOf(tx));
        const endKey = options.endKey || anchorKey(options.endDate || new Date());
        const firstKey = filtered.map(monthKeyOf).sort()[0];
        const startKey = options.startKey || firstKey;
        const months = monthRange(startKey, endKey).map(m => ({
            ...m, purchases: 0, sales: 0, net: 0, cumulativeNet: 0
        }));
        const byKey = Object.fromEntries(months.map(m => [m.key, m]));
        for (const tx of filtered) {
            const month = byKey[monthKeyOf(tx)];
            if (!month) continue;
            const value = Number(tx.value) || 0;
            if (value >= 0) month.purchases += value; else month.sales += -value;
            month.net += value;
        }
        let cumulative = Number.isFinite(Number(options.openingCumulative)) && options.openingCumulative !== undefined
            ? Number(options.openingCumulative)
            : filtered.filter(tx => monthKeyOf(tx) < startKey).reduce((sum, tx) => sum + (Number(tx.value) || 0), 0);
        for (const month of months) {
            cumulative += month.net;
            month.cumulativeNet = cumulative;
        }
        const last12 = months.slice(-12);
        return {
            months,
            purchases: months.reduce((s, m) => s + m.purchases, 0),
            sales: months.reduce((s, m) => s + m.sales, 0),
            net: months.reduce((s, m) => s + m.net, 0),
            monthlyAverageNet12m: last12.length === 12
                ? last12.reduce((s, m) => s + m.net, 0) / 12 : null
        };
    }

    // Month-end wealth from historical positions x historical prices.
    // A month with any held ticker missing a price is null (unavailable),
    // never estimated from today's appreciation.
    function historicalWealth(transactions = [], monthlyPrices = {}, options = {}) {
        const filtered = transactions.filter(tx =>
            (!options.assetClass || tx.assetClass === options.assetClass) && monthKeyOf(tx));
        const endKey = options.endKey || anchorKey(options.endDate || new Date());
        const firstKey = filtered.map(monthKeyOf).sort()[0];
        const months = monthRange(options.startKey || firstKey, endKey);
        const holdings = {};
        const byMonth = {};
        for (const tx of [...filtered].sort((a, b) => String(a.sortDate).localeCompare(String(b.sortDate)))) {
            (byMonth[monthKeyOf(tx)] ||= []).push(tx);
        }
        for (const tx of filtered) {
            if (monthKeyOf(tx) < (options.startKey || firstKey)) {
                holdings[tx.ticker] = (holdings[tx.ticker] || 0) + (Number(tx.quant) || 0);
            }
        }
        return months.map(({key, label}) => {
            for (const tx of byMonth[key] || []) {
                holdings[tx.ticker] = (holdings[tx.ticker] || 0) + (Number(tx.quant) || 0);
            }
            const priceKey = `${key.slice(0, 4)}-${key.slice(4)}`;
            let value = 0;
            for (const [ticker, quant] of Object.entries(holdings)) {
                if (Math.abs(quant) < 1e-8) continue;
                if (quant < 0) return {key, label, value: null};
                const price = monthlyPrices[ticker]?.[priceKey];
                if (!Number.isFinite(price) || price < 0) return {key, label, value: null};
                value += quant * price;
            }
            return {key, label, value};
        });
    }

    return {calendarMonths, monthRange, summarizeIncome, perQuotaIncome, monthlyFlows, historicalWealth};
});
