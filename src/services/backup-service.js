'use strict';
/**
 * Backup/restauração do perfil do VS&A (Fase 2, frente B).
 *
 * O que entra no backup:
 *   - userData/data/config.json      (sem credenciais: ver abaixo)
 *   - userData/data/metas.json
 *   - userData/data/conversations.json
 *   - userData/data/strategy.json
 *   - chaves allowlist do localStorage do renderer (RENDERER_KEYS):
 *     tema, visão de ativos, última sincronização, alerta de direitos
 *     dispensado, última análise da Kaguya, regras de saúde, registros
 *     manuais de IR e cadastros manuais (renda fixa/cripto/manuais).
 *
 * O que NÃO entra, de propósito:
 *   - credenciais (ai_api_key, brapi_token e os campos *_encrypted do
 *     safeStorage): nunca são exportadas, nem em texto puro nem cifradas
 *     pela senha do backup. Ao restaurar no mesmo computador, o texto
 *     cifrado já existente é preservado; em outro computador/sistema as
 *     chaves precisam ser reconfiguradas.
 *   - caches regeneráveis (quotes_cache.json, next_dividends_cache.json);
 *   - extratos XLSX/XLS da B3 (a pasta configurada vai no config.json,
 *     os arquivos continuam sendo backup separado do usuário);
 *   - arquivos em quarentena (.corrompido-*), .before-redesign.json e o
 *     armazenamento bruto do Electron (LevelDB/sessão): o localStorage é
 *     exportado logicamente, chave a chave.
 *
 * Formato: envelope JSON versionado. Sem senha, a integridade é um
 * SHA-256 do payload canônico. Com senha, o payload é cifrado com
 * AES-256-GCM e a chave é derivada por scrypt (salt aleatório por
 * backup); a senha nunca é armazenada nem registrada. A restauração
 * valida tudo antes de tocar o disco, grava com temporário+rename e
 * mantém cópias de rollback até concluir; uma restauração interrompida
 * por queda do processo é desfeita na próxima abertura
 * (recoverInterruptedRestore).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {isPlainObject} = require('./json-store');

const BACKUP_FORMAT = 'vsa-profile-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const MAX_RENDERER_VALUE_BYTES = 4 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 1024;
// scrypt N=2^16, r=8, p=1 usa ~64 MiB e leva fração de segundo em
// hardware comum; os parâmetros vão no envelope para evolução futura.
const SCRYPT_PARAMS = Object.freeze({N: 65536, r: 8, p: 1, keyLength: 32});
const PROFILE_FILES = Object.freeze(['config.json', 'metas.json', 'conversations.json', 'strategy.json']);
// Qualquer campo de credencial: chave única legada, uma chave por
// provedor (ai_api_key_<provedor>), token Brapi e variantes cifradas.
const isSecretField = key => key === 'brapi_token' || key === 'brapi_token_encrypted'
    || key === 'ai_api_keys' || key.startsWith('ai_api_key');
const RENDERER_KEYS = Object.freeze([
    'theme', 'assetsView', 'lastSync', 'dismissed_rights_alert',
    'vsa-analysis-v1', 'vsa-health-rules-v1', 'vsa_ir_operacoes', 'vsa_multi_assets'
]);
// Chaves cujo valor precisa ser JSON de um tipo específico; restaurar um
// valor quebrado aqui travaria a tela correspondente depois do reload.
const RENDERER_JSON_SHAPES = Object.freeze({
    'vsa-analysis-v1': 'object',
    'vsa-health-rules-v1': 'object',
    'vsa_ir_operacoes': 'array',
    'vsa_multi_assets': 'object'
});
const ROLLBACK_PREFIX = '.vsa-restore-rollback-';

class BackupError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'BackupError';
        this.code = code;
    }
}
const invalid = message => new BackupError('BACKUP_INVALID', message);

function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    return '{' + Object.keys(value).sort()
        .map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function stripSecrets(value) {
    if (Array.isArray(value)) return value.map(stripSecrets);
    if (!isPlainObject(value)) return value;
    const clean = {};
    for (const [key, entry] of Object.entries(value)) {
        if (isSecretField(key)) continue;
        clean[key] = stripSecrets(entry);
    }
    return clean;
}

function validateRendererData(renderer) {
    if (renderer === undefined || renderer === null) return {};
    if (!isPlainObject(renderer)) throw invalid('Dados da interface do backup são inválidos.');
    const clean = {};
    for (const [key, value] of Object.entries(renderer)) {
        if (!RENDERER_KEYS.includes(key)) throw invalid(`Chave de interface não permitida no backup: ${key}`);
        if (value === null || value === undefined) continue;
        if (typeof value !== 'string') throw invalid(`Valor inválido para ${key} no backup.`);
        if (Buffer.byteLength(value, 'utf8') > MAX_RENDERER_VALUE_BYTES) {
            throw invalid(`Valor de ${key} é grande demais para o backup.`);
        }
        const shape = RENDERER_JSON_SHAPES[key];
        if (shape) {
            let parsed;
            try { parsed = JSON.parse(value); } catch (_) { throw invalid(`Valor de ${key} no backup não é JSON válido.`); }
            if (shape === 'array' ? !Array.isArray(parsed) : !isPlainObject(parsed)) {
                throw invalid(`Formato inválido para ${key} no backup.`);
            }
        }
        if (key === 'theme' && !['light', 'dark', 'system'].includes(value)) {
            throw invalid('Tema inválido no backup.');
        }
        clean[key] = value;
    }
    return clean;
}

function validateProfileFile(name, data) {
    switch (name) {
        case 'config.json':
            if (!isPlainObject(data)) throw invalid('config.json do backup é inválido.');
            break;
        case 'metas.json':
            if (!Array.isArray(data) || data.length > 200 ||
                !data.every(m => isPlainObject(m) && typeof m.id === 'string' && m.id.length <= 128)) {
                throw invalid('metas.json do backup é inválido.');
            }
            break;
        case 'conversations.json':
            if (!isPlainObject(data) || !Array.isArray(data.conversations) ||
                !(data.active_id === null || data.active_id === undefined || typeof data.active_id === 'string')) {
                throw invalid('conversations.json do backup é inválido.');
            }
            break;
        case 'strategy.json':
            if (!isPlainObject(data) || !('current' in data) ||
                !(data.current === null || isPlainObject(data.current)) ||
                (data.history !== undefined && !Array.isArray(data.history))) {
                throw invalid('strategy.json do backup é inválido.');
            }
            break;
        default:
            throw invalid(`Arquivo não permitido no backup: ${name}`);
    }
}

function validatePayload(payload) {
    if (!isPlainObject(payload) || !isPlainObject(payload.files)) {
        throw invalid('Conteúdo do backup é inválido.');
    }
    const files = {};
    for (const [name, data] of Object.entries(payload.files)) {
        if (!PROFILE_FILES.includes(name)) throw invalid(`Arquivo não permitido no backup: ${name}`);
        validateProfileFile(name, data);
        files[name] = stripSecrets(data);
    }
    return {files, renderer: validateRendererData(payload.renderer)};
}

function validatePassword(password, {required = false} = {}) {
    if (password === undefined || password === null || password === '') {
        if (required) throw new BackupError('BACKUP_PASSWORD_REQUIRED', 'Este backup é protegido por senha. Informe a senha para restaurar.');
        return null;
    }
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        throw invalid(`A senha do backup deve ter entre ${MIN_PASSWORD_LENGTH} e ${MAX_PASSWORD_LENGTH} caracteres.`);
    }
    return password;
}

function deriveKey(password, salt, params) {
    return crypto.scryptSync(password, salt, params.keyLength, {
        N: params.N, r: params.r, p: params.p,
        // 128 * N * r bytes é a memória do scrypt; folga para o OpenSSL.
        maxmem: 128 * params.N * params.r * params.p + 64 * 1024 * 1024
    });
}

function readProfileFiles(dataDir, fsImpl) {
    const files = {};
    for (const name of PROFILE_FILES) {
        const file = path.join(dataDir, name);
        if (!fsImpl.existsSync(file)) continue;
        let parsed;
        try { parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8')); }
        catch (_) { throw invalid(`Não foi possível ler ${name} para o backup; o arquivo local está corrompido ou ilegível.`); }
        validateProfileFile(name, parsed);
        files[name] = stripSecrets(parsed);
    }
    return files;
}

function summarize(payload, extra = {}) {
    return {
        files: Object.keys(payload.files).sort(),
        rendererKeys: Object.keys(payload.renderer).sort(),
        ...extra
    };
}

/**
 * Monta o envelope do backup a partir do diretório de dados e das
 * chaves do renderer. Retorna o texto JSON pronto para gravar.
 */
function createBackup({dataDir, renderer = {}, password = null, appVersion = null, now = new Date(), fsImpl = fs} = {}) {
    if (!dataDir) throw invalid('Diretório de dados não informado.');
    const secret = validatePassword(password);
    const payload = validatePayload({files: readProfileFiles(dataDir, fsImpl), renderer});
    const createdAt = now.toISOString();
    const header = {format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt, appVersion};
    let envelope;
    if (secret) {
        const salt = crypto.randomBytes(16);
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret, salt, SCRYPT_PARAMS), iv);
        cipher.setAAD(Buffer.from(`${BACKUP_FORMAT}:${BACKUP_VERSION}:${createdAt}`, 'utf8'));
        const ciphertext = Buffer.concat([cipher.update(stableStringify(payload), 'utf8'), cipher.final()]);
        envelope = {
            ...header,
            encrypted: true,
            kdf: {name: 'scrypt', salt: salt.toString('base64'), ...SCRYPT_PARAMS},
            cipher: {name: 'aes-256-gcm', iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64')},
            ciphertext: ciphertext.toString('base64')
        };
    } else {
        envelope = {
            ...header,
            encrypted: false,
            integrity: {algorithm: 'sha256', digest: crypto.createHash('sha256').update(stableStringify(payload)).digest('hex')},
            payload
        };
    }
    const text = JSON.stringify(envelope, null, 2);
    if (Buffer.byteLength(text, 'utf8') > MAX_BACKUP_BYTES) throw invalid('O perfil é grande demais para um único arquivo de backup.');
    return {text, encrypted: !!secret, createdAt, summary: summarize(payload, {encrypted: !!secret, createdAt})};
}

function parseEnvelope(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes ?? ''), 'utf8');
    if (!buffer.length || buffer.length > MAX_BACKUP_BYTES) throw invalid('Arquivo de backup vazio ou grande demais.');
    let envelope;
    try { envelope = JSON.parse(buffer.toString('utf8')); }
    catch (_) { throw invalid('O arquivo selecionado não é um backup válido do VS&A.'); }
    if (!isPlainObject(envelope) || envelope.format !== BACKUP_FORMAT) {
        throw invalid('O arquivo selecionado não é um backup do VS&A.');
    }
    if (envelope.version !== BACKUP_VERSION) {
        throw new BackupError('BACKUP_VERSION_UNSUPPORTED',
            `Versão de backup não suportada (${envelope.version}). Atualize o VS&A para restaurar este arquivo.`);
    }
    if (typeof envelope.createdAt !== 'string' || Number.isNaN(Date.parse(envelope.createdAt))) {
        throw invalid('Data de criação inválida no backup.');
    }
    return envelope;
}

function decryptPayload(envelope, password) {
    const kdf = envelope.kdf, cipherInfo = envelope.cipher;
    if (!isPlainObject(kdf) || kdf.name !== 'scrypt' || !isPlainObject(cipherInfo) || cipherInfo.name !== 'aes-256-gcm' ||
        typeof envelope.ciphertext !== 'string') {
        throw invalid('Backup criptografado com formato inválido.');
    }
    const {N, r, p, keyLength} = kdf;
    const validParams = Number.isInteger(N) && N >= 16384 && N <= 262144 && (N & (N - 1)) === 0 &&
        r === 8 && Number.isInteger(p) && p >= 1 && p <= 4 && keyLength === 32;
    if (!validParams) throw invalid('Parâmetros de criptografia do backup são inválidos.');
    const salt = Buffer.from(String(kdf.salt || ''), 'base64');
    const iv = Buffer.from(String(cipherInfo.iv || ''), 'base64');
    const authTag = Buffer.from(String(cipherInfo.authTag || ''), 'base64');
    if (salt.length < 16 || salt.length > 64 || iv.length !== 12 || authTag.length !== 16) {
        throw invalid('Backup criptografado com formato inválido.');
    }
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt, {N, r, p, keyLength}), iv);
        decipher.setAAD(Buffer.from(`${BACKUP_FORMAT}:${BACKUP_VERSION}:${envelope.createdAt}`, 'utf8'));
        decipher.setAuthTag(authTag);
        const plain = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]);
        return JSON.parse(plain.toString('utf8'));
    } catch (_) {
        throw new BackupError('BACKUP_DECRYPT_FAILED',
            'Não foi possível abrir o backup: senha incorreta ou arquivo alterado/corrompido.');
    }
}

/** Valida (e descriptografa, se preciso) sem tocar o perfil atual. */
function parseBackup(bytes, password = null) {
    const envelope = parseEnvelope(bytes);
    let payload;
    if (envelope.encrypted) {
        payload = decryptPayload(envelope, validatePassword(password, {required: true}));
    } else if (envelope.encrypted === false) {
        const digest = envelope.integrity?.algorithm === 'sha256' ? envelope.integrity.digest : null;
        const actual = crypto.createHash('sha256').update(stableStringify(envelope.payload ?? null)).digest('hex');
        if (!digest || digest !== actual) {
            throw new BackupError('BACKUP_INTEGRITY', 'O backup falhou na verificação de integridade e não será restaurado.');
        }
        payload = envelope.payload;
    } else {
        throw invalid('Backup sem indicação de criptografia.');
    }
    const clean = validatePayload(payload);
    return {
        payload: clean,
        summary: summarize(clean, {encrypted: !!envelope.encrypted, createdAt: envelope.createdAt, appVersion: envelope.appVersion ?? null})
    };
}

function writeFileAtomic(file, text, fsImpl) {
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    try {
        fsImpl.writeFileSync(temporary, text, {encoding: 'utf8', mode: 0o600});
        fsImpl.renameSync(temporary, file);
    } finally {
        if (fsImpl.existsSync(temporary)) fsImpl.unlinkSync(temporary);
    }
}

function rollbackFrom(rollbackDir, manifest, fsImpl) {
    for (const entry of manifest.files) {
        const target = path.join(path.dirname(rollbackDir), entry.name);
        if (entry.existed) {
            writeFileAtomic(target, fsImpl.readFileSync(path.join(rollbackDir, entry.name), 'utf8'), fsImpl);
        } else if (fsImpl.existsSync(target)) {
            fsImpl.unlinkSync(target);
        }
    }
}

/**
 * Se um processo anterior caiu no meio de uma restauração, o diretório
 * de rollback ficou para trás sem o marcador de conclusão: desfaz para
 * o perfil anterior. Com o marcador, a restauração tinha concluído e
 * só resta limpar. Retorna quantos diretórios foram tratados.
 */
function recoverInterruptedRestore(dataDir, fsImpl = fs) {
    if (!dataDir || !fsImpl.existsSync(dataDir)) return 0;
    let handled = 0;
    for (const name of fsImpl.readdirSync(dataDir)) {
        if (!name.startsWith(ROLLBACK_PREFIX)) continue;
        const rollbackDir = path.join(dataDir, name);
        try {
            if (!fsImpl.statSync(rollbackDir).isDirectory()) continue;
            if (!fsImpl.existsSync(path.join(rollbackDir, 'committed'))) {
                const manifest = JSON.parse(fsImpl.readFileSync(path.join(rollbackDir, 'manifest.json'), 'utf8'));
                if (Array.isArray(manifest.files)) rollbackFrom(rollbackDir, manifest, fsImpl);
            }
            fsImpl.rmSync(rollbackDir, {recursive: true, force: true});
            handled++;
        } catch (_) { /* mantém o diretório para inspeção manual */ }
    }
    return handled;
}

/**
 * Grava os arquivos do payload de forma atômica por arquivo, com
 * rollback completo se qualquer etapa falhar. Arquivos do perfil que
 * não estão no backup são removidos (o backup representa o perfil
 * inteiro), exceto as credenciais cifradas atuais, preservadas.
 */
function restoreProfileFiles({dataDir, payload, fsImpl = fs} = {}) {
    const clean = validatePayload(payload);
    fsImpl.mkdirSync(dataDir, {recursive: true});

    // Preserva somente o texto cifrado do safeStorage deste computador;
    // segredo legado em texto puro nunca é regravado.
    let credentialsPreserved = false;
    if (clean.files['config.json']) {
        try {
            const current = JSON.parse(fsImpl.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
            for (const field of Object.keys(current).filter(k => k.endsWith('_encrypted') && isSecretField(k))) {
                if (typeof current[field] === 'string' && current[field]) {
                    clean.files['config.json'][field] = current[field];
                    credentialsPreserved = true;
                }
            }
        } catch (_) { /* sem config atual legível: nada a preservar */ }
    }

    const rollbackDir = path.join(dataDir, ROLLBACK_PREFIX + crypto.randomUUID());
    fsImpl.mkdirSync(rollbackDir, {recursive: true});
    const manifest = {files: PROFILE_FILES.map(name => ({name, existed: fsImpl.existsSync(path.join(dataDir, name))}))};
    try {
        for (const entry of manifest.files) {
            if (entry.existed) fsImpl.copyFileSync(path.join(dataDir, entry.name), path.join(rollbackDir, entry.name));
        }
        fsImpl.writeFileSync(path.join(rollbackDir, 'manifest.json'), JSON.stringify(manifest), {encoding: 'utf8', mode: 0o600});
        for (const name of PROFILE_FILES) {
            const target = path.join(dataDir, name);
            if (clean.files[name] !== undefined) {
                writeFileAtomic(target, JSON.stringify(clean.files[name], null, 2), fsImpl);
            } else if (fsImpl.existsSync(target)) {
                fsImpl.unlinkSync(target);
            }
        }
        fsImpl.writeFileSync(path.join(rollbackDir, 'committed'), '', {mode: 0o600});
    } catch (error) {
        try { rollbackFrom(rollbackDir, manifest, fsImpl); } catch (_) { /* erro original prevalece */ }
        fsImpl.rmSync(rollbackDir, {recursive: true, force: true});
        throw new BackupError('BACKUP_RESTORE_FAILED',
            'A restauração falhou e o perfil anterior foi mantido. ' + (error.message || ''));
    }
    fsImpl.rmSync(rollbackDir, {recursive: true, force: true});
    return summarize(clean, {credentialsPreserved});
}

/**
 * Fachada com estado para o fluxo em duas fases do IPC: preparar
 * (validar/descriptografar e devolver os dados do renderer para ele
 * aplicar com snapshot próprio) e só então confirmar a gravação dos
 * arquivos. Assim localStorage e userData não ficam dessincronizados
 * se um dos lados falhar.
 */
class BackupService {
    constructor({dataDir = null, appVersion = null, fsImpl = fs, now = () => new Date()} = {}) {
        this._dataDir = dataDir;
        this._appVersion = appVersion;
        this._fs = fsImpl;
        this._now = now;
        this._pending = new Map();
    }

    _dir() {
        if (!this._dataDir) {
            const {app} = require('electron');
            this._dataDir = path.join(app.getPath('userData'), 'data');
        }
        return this._dataDir;
    }

    setAppVersion(version) { this._appVersion = version || null; }

    create({renderer, password} = {}) {
        return createBackup({dataDir: this._dir(), renderer, password, appVersion: this._appVersion, now: this._now(), fsImpl: this._fs});
    }

    prepareRestore(bytes, password = null) {
        const {payload, summary} = parseBackup(bytes, password);
        const id = crypto.randomUUID();
        this._pending.set(id, {payload, expiresAt: Date.now() + 10 * 60 * 1000});
        return {id, summary, renderer: payload.renderer};
    }

    commitRestore(id) {
        const pending = this._pending.get(id);
        this._pending.delete(id);
        if (!pending || pending.expiresAt < Date.now()) {
            throw invalid('A restauração preparada expirou. Selecione o arquivo novamente.');
        }
        return restoreProfileFiles({dataDir: this._dir(), payload: pending.payload, fsImpl: this._fs});
    }

    cancelRestore(id) {
        return this._pending.delete(id);
    }

    recoverInterrupted() {
        return recoverInterruptedRestore(this._dir(), this._fs);
    }
}

const backupService = new BackupService();
module.exports = {
    BackupService, BackupError, backupService,
    createBackup, parseBackup, restoreProfileFiles, recoverInterruptedRestore,
    validateRendererData, stripSecrets, stableStringify,
    BACKUP_FORMAT, BACKUP_VERSION, PROFILE_FILES, RENDERER_KEYS, MAX_BACKUP_BYTES
};
