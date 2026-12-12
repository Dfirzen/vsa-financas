/**
 * Strategy Service
 * Manages persistent strategic memory for the VSA bot.
 * - Reads a previously saved strategy as optional AI context
 * - Persists strategy locally with versioning for compatibility
 * - Inference is not exposed to the renderer; saved text may be stale
 */

const fs = require('fs');
const { writeJson, readJson, quarantineFile, isPlainObject } = require('./json-store');
const path = require('path');
const crypto = require('crypto');

const validEntry = e => isPlainObject(e) && typeof e.summary === 'string' && e.summary.length <= 10000 && typeof e.portfolio_hash === 'string' && e.portfolio_hash.length <= 128;
const validStore = d => isPlainObject(d) && validEntry(d.current) && Array.isArray(d.history) && d.history.length <= 10 && d.history.every(validEntry);

function normalizeEntry(entry) {
    if (!isPlainObject(entry) || typeof entry.summary !== 'string' || typeof entry.portfolio_hash !== 'string') return null;
    return {...entry, summary: entry.summary.slice(0, 10000), portfolio_hash: entry.portfolio_hash.slice(0, 128)};
}

function normalizeStore(data) {
    if (!isPlainObject(data)) return null;
    const current = data.current === null ? null : normalizeEntry(data.current);
    if (data.current !== null && data.current !== undefined && !current) return null;
    const history = (Array.isArray(data.history) ? data.history : [])
        .map(normalizeEntry).filter(Boolean).slice(0, 10);
    return {current, history};
}

class StrategyService {
    constructor(dataDir = null) {
        this._dataDir = dataDir;
        this._strategyFile = dataDir ? path.join(dataDir, 'strategy.json') : null;
        if (dataDir) fs.mkdirSync(dataDir, {recursive: true});
    }

    _initPaths() {
        if (this._dataDir) return;
        try {
            const { app } = require('electron');
            const userDataPath = app.getPath('userData');
            this._dataDir = path.join(userDataPath, 'data');
        } catch (_) {
            this._dataDir = path.join(require('os').homedir(), 'VSA', 'data');
        }
        if (!fs.existsSync(this._dataDir)) {
            fs.mkdirSync(this._dataDir, { recursive: true });
        }
        this._strategyFile = path.join(this._dataDir, 'strategy.json');
    }

    /**
     * Creates a deterministic hash of the portfolio state to detect changes.
     * Only hashes the meaningful parts: ticker quantities and goal targets.
     */
    _buildPortfolioHash(portfolioData, metas) {
        const fingerprint = {
            ativos: {},
            metas: {}
        };

        if (portfolioData && portfolioData.categories) {
            for (const [cat, catData] of Object.entries(portfolioData.categories)) {
                fingerprint.ativos[cat] = {};
                const ativos = catData.ativos || {};
                for (const [ticker, info] of Object.entries(ativos)) {
                    if ((info.quant || 0) > 0) {
                        fingerprint.ativos[cat][ticker] = Math.round(info.quant || 0);
                    }
                }
            }
        }

        if (Array.isArray(metas)) {
            for (const m of metas) {
                fingerprint.metas[m.id] = {
                    target: m.value_target,
                    current: Math.floor(m.value_current || 0)
                };
            }
        }

        return crypto
            .createHash('sha256')
            .update(JSON.stringify(fingerprint))
            .digest('hex')
            .substring(0, 12);
    }

    /**
     * Load the current strategy from disk.
     * Returns null if no strategy has been inferred yet.
     */
    loadStrategy() {
        this._initPaths();
        if (!fs.existsSync(this._strategyFile)) return null;
        const result = readJson(this._strategyFile, {fallback: null, validate: isPlainObject, label: 'estratégia salva'});
        this.lastRecovery = result.recovered ? result : null;
        if (result.recovered) return null;
        const normalized = normalizeStore(result.data);
        if (!normalized) {
            const quarantinePath = quarantineFile(this._strategyFile);
            this.lastRecovery = {recovered: true, quarantinePath, error: 'Estratégia salva inválida preservada em quarentena.'};
            return null;
        }
        if (normalized.current && !validStore(result.data)) writeJson(this._strategyFile, normalized);
        return normalized.current ? normalized : null;
    }

    /**
     * Save a new strategy entry, archiving the previous one (history, max 10).
     */
    saveStrategy({ summary, portfolioHash }) {
        if (typeof summary !== 'string' || !summary.trim() || summary.length > 10000 || typeof portfolioHash !== 'string' || !portfolioHash || portfolioHash.length > 128) throw new Error('Estratégia inválida.');
        this._initPaths();
        const existing = this.loadStrategy() || {};
        const history = existing.history || [];

        // Archive current if it exists
        if (existing.current) {
            history.unshift(existing.current);
            if (history.length > 10) history.pop();
        }

        const newCurrent = {
            summary,
            inferred_at: new Date().toISOString(),
            portfolio_hash: portfolioHash,
            version: (history.length + 1)
        };

        const toWrite = { current: newCurrent, history };
        writeJson(this._strategyFile, toWrite);
        return newCurrent;
    }

    /**
     * Returns true if the portfolio has changed since the last inference.
     * Used to decide whether to call the AI again.
     */
    needsReInference(portfolioData, metas) {
        const newHash = this._buildPortfolioHash(portfolioData, metas);
        const stored = this.loadStrategy();
        if (!stored || !stored.current) return true;
        return stored.current.portfolio_hash !== newHash;
    }

    /**
     * Returns the current hash for the given portfolio state.
     */
    getPortfolioHash(portfolioData, metas) {
        return this._buildPortfolioHash(portfolioData, metas);
    }

    /**
     * Returns the existing strategy summary (or empty string if none).
     */
    getCurrentStrategySummary() {
        const stored = this.loadStrategy();
        if (!stored || !stored.current) return '';
        return stored.current.summary || '';
    }

    getStrategyHistory() {
        const stored = this.loadStrategy();
        if (!stored) return [];
        return stored.history || [];
    }

    /**
     * Check which metas have been newly completed vs the last saved state.
     * Returns array of completed meta objects.
     */
    checkCompletedGoals(metas) {
        if (!Array.isArray(metas)) return [];
        return metas.filter(m => {
            if (m.kind === 'recurring' || m.id === 'aporte_mensal') return false;
            const pct = m.value_target > 0 ? (m.value_current / m.value_target) * 100 : 0;
            return pct >= 100;
        });
    }
}

const strategyService = new StrategyService();
module.exports = { strategyService, StrategyService };
