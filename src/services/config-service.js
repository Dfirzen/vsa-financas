const fs = require('fs');
const path = require('path');
const {writeJson, readJson, isPlainObject} = require('./json-store');
const {AI_PROVIDERS, DEFAULT_AI_MODELS, normalizeAiModels, validateAiModels} = require('./ai-models');

const SECRET_FIELDS = ['ai_api_key', 'brapi_token'];

function storageBackend(safeStorage) {
    try { return safeStorage?.getSelectedStorageBackend?.() || null; } catch (_) { return null; }
}

function encryptionAvailable(safeStorage) {
    if (!safeStorage?.isEncryptionAvailable?.()) return false;
    // Electron's Linux basic_text backend is obfuscation with a hardcoded
    // password, not an OS keyring. Treat it as unavailable for secrets.
    return storageBackend(safeStorage) !== 'basic_text';
}

class ConfigService {
    constructor({dataDir = null, safeStorage = null, platform = process.platform} = {}) {
        this.config = null;
        this.configFile = dataDir ? path.join(dataDir, 'config.json') : null;
        this._injectedSafeStorage = safeStorage;
        this._platform = platform;
        this._preservedEncrypted = {};
        this._sessionOnlyFields = new Set();
        this._unavailableEncryptedFields = new Set();
        this._recoveryWarning = null;
        this.defaultConfig = {is_configured: false, user_name: '', excel_folder_path: '', ai_provider: 'openai', ai_api_key: '', ai_models: {...DEFAULT_AI_MODELS}, brapi_token: '', asset_class_overrides: {}};
    }

    _safeStorage() {
        if (this._injectedSafeStorage) return this._injectedSafeStorage;
        return require('electron').safeStorage;
    }

    credentialStatus() {
        const safeStorage = this._safeStorage();
        const available = encryptionAvailable(safeStorage);
        const backend = storageBackend(safeStorage);
        const sessionOnly = [...this._sessionOnlyFields];
        const unavailable = [...this._unavailableEncryptedFields];
        let warning = this._recoveryWarning;
        if (!available && (sessionOnly.length || unavailable.length)) {
            warning = this._platform === 'linux'
                ? 'O chaveiro do Linux não está disponível. As chaves não serão gravadas em texto puro: elas valem só nesta sessão. Instale/ative GNOME Keyring ou KWallet e reinicie o VS&A para persistir com segurança.'
                : 'A proteção de credenciais do sistema não está disponível. As chaves não serão gravadas em texto puro e valem só nesta sessão.';
        }
        return {available, backend, sessionOnlyFields: sessionOnly, unavailableEncryptedFields: unavailable, warning};
    }

    _load() {
        if (this.config) return;
        if (!this.configFile) {
            const {app} = require('electron');
            this.configFile = path.join(app.getPath('userData'), 'data', 'config.json');
        }
        const result = readJson(this.configFile, {
            fallback: {},
            validate: isPlainObject,
            label: 'configurações'
        });
        if (result.recovered) this._recoveryWarning = result.error;
        const stored = result.data;
        const parsed = {...this.defaultConfig, ...stored};
        // Config legada sem ai_models (ou com modelo inválido) usa os padrões.
        parsed.ai_models = normalizeAiModels(stored.ai_models);
        if (parsed.excel_path && !parsed.excel_folder_path) parsed.excel_folder_path = path.dirname(parsed.excel_path);
        delete parsed.excel_path;

        const safeStorage = this._safeStorage();
        const available = encryptionAvailable(safeStorage);
        let mustRewrite = result.recovered || !!stored.excel_path;
        for (const field of SECRET_FIELDS) {
            const encrypted = stored[`${field}_encrypted`];
            const plaintext = typeof stored[field] === 'string' ? stored[field] : '';
            delete parsed[`${field}_encrypted`];
            parsed[field] = '';
            if (encrypted && typeof encrypted === 'string') {
                if (available) {
                    try {
                        parsed[field] = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
                    } catch (_) {
                        this._preservedEncrypted[field] = encrypted;
                        this._unavailableEncryptedFields.add(field);
                        this._recoveryWarning = 'Uma credencial salva não pôde ser descriptografada neste usuário/sistema. Ela foi preservada; informe a chave novamente para substituí-la.';
                    }
                } else {
                    // Preserve ciphertext for a future session with a keyring;
                    // never replace it with plaintext or silently discard it.
                    this._preservedEncrypted[field] = encrypted;
                    this._unavailableEncryptedFields.add(field);
                }
            } else if (plaintext) {
                parsed[field] = plaintext;
                mustRewrite = true;
                if (!available) this._sessionOnlyFields.add(field);
            }
        }
        this.config = parsed;
        if (mustRewrite) this._persist(parsed);
    }

    _persist(config) {
        const safeStorage = this._safeStorage();
        const available = encryptionAvailable(safeStorage);
        const stored = {...config};
        for (const field of SECRET_FIELDS) {
            const value = stored[field];
            delete stored[field];
            delete stored[`${field}_encrypted`];
            if (value) {
                if (available) {
                    stored[`${field}_encrypted`] = safeStorage.encryptString(value).toString('base64');
                    delete this._preservedEncrypted[field];
                    this._sessionOnlyFields.delete(field);
                    this._unavailableEncryptedFields.delete(field);
                } else {
                    // Session-only: keep the value in memory (this.config),
                    // write no secret at all, and preserve any older
                    // ciphertext that this session could not decrypt.
                    this._sessionOnlyFields.add(field);
                    if (this._preservedEncrypted[field]) stored[`${field}_encrypted`] = this._preservedEncrypted[field];
                }
            } else if (this._preservedEncrypted[field]) {
                stored[`${field}_encrypted`] = this._preservedEncrypted[field];
            }
        }
        writeJson(this.configFile, stored);
    }

    getConfig() {
        this._load();
        return {...structuredClone(this.config), credential_protection: this.credentialStatus()};
    }

    // Depois de restaurar um backup, o config.json em disco mudou:
    // descarta o cache para reler (inclusive credenciais preservadas).
    reload() {
        this.config = null;
        this._preservedEncrypted = {};
        this._sessionOnlyFields = new Set();
        this._unavailableEncryptedFields = new Set();
        this._recoveryWarning = null;
    }

    saveConfig(data) {
        this._load();
        if (!isPlainObject(data)) throw new Error('Configuração inválida.');
        const next = {...this.config};
        for (const field of Object.keys(this.defaultConfig)) if (data[field] !== undefined) next[field] = data[field];
        if (!AI_PROVIDERS.includes(next.ai_provider)) throw new Error('Provedor de IA inválido.');
        next.ai_models = validateAiModels(next.ai_models);
        if (typeof next.is_configured !== 'boolean') throw new Error('Configuração inválida: is_configured');
        for (const field of ['user_name', 'excel_folder_path', 'ai_api_key', 'brapi_token']) {
            if (typeof next[field] !== 'string' || next[field].length > 4096) throw new Error(`Configuração inválida: ${field}`);
        }
        const overrides = next.asset_class_overrides;
        if (!isPlainObject(overrides) || Object.entries(overrides).some(([ticker, c]) => !/^[A-Z0-9.\-]{1,20}$/.test(ticker) || !['FIIs', 'Ações', 'ETFs', 'Tesouro Direto'].includes(c))) throw new Error('Classificação de ativos inválida.');
        this._persist(next);
        this.config = next;
        return true;
    }
}
const configService = new ConfigService();
module.exports = {configService, ConfigService, encryptionAvailable, SECRET_FIELDS};
