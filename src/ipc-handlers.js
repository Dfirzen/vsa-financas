/**
 * IPC Handlers - Replaces Flask routes.
 * Each handler maps to a former API endpoint.
 */
const { ipcMain, dialog, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { writeJson, readJson, isPlainObject } = require('./services/json-store');
const {readExtractFolder} = require('./services/extract-files');
const {openExternalLink} = require('./services/external-links');
const {validatePortfolioData, validateChatRequest, validateSessionId} = require('./services/ai-validation');
const {trustedRendererUrl, assertTrustedSender} = require('./ipc-security');
const GoalsCore = require('../renderer/goals-core');
const { configService } = require('./services/config-service');
const { marketDataService } = require('./services/market-data-service');
const { aiService } = require('./services/ai-service');
const { dividendsService } = require('./services/dividends-service');
const { strategyService } = require('./services/strategy-service');
const { conversationsService } = require('./services/conversations-service');
const { backupService, MAX_BACKUP_BYTES } = require('./services/backup-service');

const DEFAULT_METAS = [
    {
        id: 'renda_mensal',
        title: 'Renda Passiva Mensal',
        icon: '💰',
        value_current: 0,
        value_target: 500,
        status: 'in_progress',
        type: 'currency'
    },
    {
        id: 'aporte_mensal',
        title: 'Aporte Mensal',
        icon: '📈',
        value_current: 0,
        value_target: 500,
        status: 'in_progress',
        type: 'currency'
    },
    {
        id: 'aporte_anual',
        title: 'Aporte no Ano',
        icon: '📅',
        value_current: 0,
        value_target: 12000,
        status: 'in_progress',
        type: 'currency'
    },
    {
        id: 'patrimonio',
        title: 'Patrimônio Acumulado',
        icon: '🏦',
        value_current: 0,
        value_target: 100000,
        status: 'in_progress',
        type: 'currency'
    }
];

function getMetasPath() {
    const { app } = require('electron');
    const userDataPath = app ? app.getPath('userData') : path.join(require('os').homedir(), 'InvestAI');
    const dataDir = path.join(userDataPath, 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    return path.join(dataDir, 'metas.json');
}

function loadMetas() {
    const metasFile = getMetasPath();
    if (!fs.existsSync(metasFile)) {
        const defaults = DEFAULT_METAS.map(m => GoalsCore.normalize(m));
        writeJson(metasFile, defaults);
        return defaults;
    }
    const result = readJson(metasFile, {
        fallback: DEFAULT_METAS.map(m => GoalsCore.normalize(m)),
        validate: data => Array.isArray(data) && data.length <= 200 && data.every(m => isPlainObject(m) && typeof m.id === 'string' && m.id.length <= 128),
        label: 'metas'
    });
    if (result.recovered) {
        writeJson(metasFile, result.data);
        return result.data;
    }
    const original = result.data;
    const normalized = original.map(m => GoalsCore.normalize(m));
    if (JSON.stringify(original) !== JSON.stringify(normalized)) {
        const backup = metasFile + '.before-redesign.json';
        if (!fs.existsSync(backup)) fs.copyFileSync(metasFile, backup);
        writeJson(metasFile, normalized);
    }
    return normalized;
}

function saveMetas(metas) {
    const { app } = require('electron');
    const userDataPath = app ? app.getPath('userData') : path.join(require('os').homedir(), 'InvestAI');
    const dataDir = path.join(userDataPath, 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    const metasFile = path.join(dataDir, 'metas.json');
    writeJson(metasFile, metas);
}

// Initialize AI from saved config
function initAiFromConfig() {
    const cfg = configService.getConfig();
    if (cfg.is_configured && cfg.ai_api_key) {
        aiService.configure(
            cfg.ai_provider || 'gemini',
            cfg.ai_api_key || '',
            cfg.user_name || '',
            cfg.ai_models || null
        );
    }
}

function registerIpcHandlers() {
    const trustedURL = trustedRendererUrl(__dirname);
    const handle = (channel, callback) => ipcMain.handle(channel, (event, ...args) => {
        assertTrustedSender(event, trustedURL);
        return callback(event, ...args);
    });
    const validateMeta = data => {
        GoalsCore.validate(data || {});
        if (!data || typeof data !== 'object') throw new Error('Meta inválida.');
        if (data.title !== undefined && (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 200)) throw new Error('Título inválido.');
        for (const field of ['value_target', 'value_current']) {
            if (data[field] !== undefined && (!Number.isFinite(Number(data[field])) || Number(data[field]) < 0 || (field === 'value_target' && Number(data[field]) === 0))) throw new Error('Valor da meta inválido.');
        }
        if (data.icon !== undefined && (typeof data.icon !== 'string' || data.icon.length > 20)) throw new Error('Ícone inválido.');
    };
    // Desfaz uma restauração de backup interrompida por queda anterior.
    try { backupService.recoverInterrupted(); } catch (_) { /* perfil preservado; segue a abertura */ }
    // Initialize AI on startup
    initAiFromConfig();

    // ==========================================
    // CONFIG
    // ==========================================
    handle('get-config', () => {
        const cfg = configService.getConfig();
        const safeCfg = { ...cfg };
        for (const field of ['ai_api_key', 'brapi_token']) {
            if (safeCfg[field]) safeCfg[`${field}_masked`] = '••••' + safeCfg[field].slice(-4);
            safeCfg[field] = '';
        }
        // Estado mascarado de cada provedor, sem expor chave alguma.
        safeCfg.ai_api_keys_masked = {};
        for (const [provider, key] of Object.entries(cfg.ai_api_keys || {})) {
            if (key) safeCfg.ai_api_keys_masked[provider] = '••••' + key.slice(-4);
        }
        delete safeCfg.ai_api_keys;
        return safeCfg;
    });

    handle('save-config', async (_event, data) => {
        if (!data || typeof data !== 'object') throw new Error('Configuração inválida.');
        // Chave vazia mantém a já salva DO PROVEDOR SELECIONADO;
        // as chaves dos outros provedores nunca são tocadas aqui.
        const currentCfg = configService.getConfig();
        if (!data.ai_api_key && currentCfg.ai_api_keys?.[data.ai_provider || currentCfg.ai_provider]) {
            data.ai_api_key = currentCfg.ai_api_keys[data.ai_provider || currentCfg.ai_provider];
        }
        if (!data.brapi_token && currentCfg.brapi_token) data.brapi_token = currentCfg.brapi_token;
        data.is_configured = true;

        const success = configService.saveConfig(data);

        if (success) {
            // Reconfigure AI service with new settings
            const savedCfg = configService.getConfig();
            await aiService.configure(savedCfg.ai_provider, savedCfg.ai_api_key, savedCfg.user_name, savedCfg.ai_models);
        }

        const protection = configService.credentialStatus();
        return { status: success ? 'success' : 'error', credential_protection: protection, warning: protection.warning };
    });

    // ==========================================
    // METAS
    // ==========================================
    handle('get-metas', () => {
        return loadMetas();
    });

    handle('update-meta', (_event, metaId, data) => {
        validateMeta(data);
        const metas = loadMetas();
        let updatedMeta = null;

        for (const meta of metas) {
            if (meta.id === metaId) {
                if (data.title !== undefined) meta.title = data.title;
                if (data.value_target !== undefined) meta.value_target = parseFloat(data.value_target);
                if (data.value_current !== undefined) meta.value_current = parseFloat(data.value_current);
                if (data.icon !== undefined) meta.icon = data.icon;
                GoalsCore.validate({...meta,...data});
                for (const key of ['kind','metric','year','start_month']) if (data[key] !== undefined) meta[key] = data[key];
                updatedMeta = meta;
                break;
            }
        }

        if (!updatedMeta) throw new Error('Meta não encontrada.');
        saveMetas(metas);
        return { status: 'success', meta: updatedMeta };
    });

    handle('create-meta', (_event, data) => {
        validateMeta(data);
        const metas = loadMetas();
        const newMeta = {
            id: `custom_${require('crypto').randomUUID()}`,
            title: data.title || 'Nova Meta',
            icon: data.icon || '🎯',
            value_current: parseFloat(data.value_current || 0),
            value_target: parseFloat(data.value_target || 1000),
            status: 'in_progress',
            type: data.type || 'currency'
        };
        Object.assign(newMeta, GoalsCore.normalize({...newMeta, ...Object.fromEntries(['kind','metric','year','start_month'].filter(k=>data[k]!==undefined).map(k=>[k,data[k]]))}));
        GoalsCore.validate(newMeta);
        metas.push(newMeta);
        saveMetas(metas);
        return { status: 'success', meta: newMeta };
    });

    handle('delete-meta', (_event, metaId) => {
        let metas = loadMetas();
        metas = metas.filter(m => m.id !== metaId);
        saveMetas(metas);
        return { status: 'success' };
    });

    // ==========================================
    // EXTRATO FILES
    // ==========================================
    handle('get-extrato-files', async () => {
        const cfg = configService.getConfig();
        return readExtractFolder(cfg.excel_folder_path || '');
    });

    handle('open-external', async (_event, url) => openExternalLink(url, shell));

    // ==========================================
    // MARKET DATA
    // ==========================================
    handle('get-quotes', async (_event, tickers, forceRefresh) => {
        if (!tickers || tickers.length === 0) return {};
        return await marketDataService.getPrices(tickers, forceRefresh);
    });

    handle('get-indices', async (_event, period, force) => {
        return await marketDataService.getIndicesHistory(period || '2y', !!force);
    });

    handle('get-quote-status', (_event, tickers) => {
        return marketDataService.getQuoteStatus(tickers);
    });

    handle('get-monthly-prices', async (_event, tickers, period, force) => {
        if (!tickers || tickers.length === 0) return {};
        return await marketDataService.getMonthlyPrices(tickers, period || '2y', !!force);
    });

    handle('get-next-dividends', async (_event, tickers) => {
        if (!tickers || tickers.length === 0) return {};
        try {
            return await dividendsService.getNextPaymentDates(tickers);
        } catch (e) {
            console.error('[IPC] get-next-dividends error:', e.message);
            return {};
        }
    });

    // ==========================================
    // AI
    // ==========================================
    handle('ai-status', () => {
        return { configured: aiService.isConfigured(), ...aiService.modelInfo() };
    });

    handle('ai-analyze', async (_event, data) => {
        const portfolioData = validatePortfolioData(data || {});
        const strategyText = strategyService.getCurrentStrategySummary();
        return aiService.analyzePortfolio(portfolioData, strategyText);
    });

    handle('ai-chat', async (_event, data) => {
        const {sessionId, conversationId, message, portfolioData} = validateChatRequest(data);
        if (conversationId && !conversationsService.getAllConversations().some(c => c.id === conversationId)) throw new Error('Conversa não encontrada.');
        if (conversationId) aiService.restoreSession(sessionId, conversationsService.getMessages(conversationId));
        const strategyText = strategyService.getCurrentStrategySummary();
        const result = await aiService.chat(sessionId, message, portfolioData, strategyText);
        if (conversationId && result.response) {
            conversationsService.appendMessage(conversationId, 'user', message);
            conversationsService.appendMessage(conversationId, 'bot', result.response);
        }
        return result;
    });

    // ==========================================
    // CONVERSATIONS
    // ==========================================
    handle('get-conversations', () => {
        return conversationsService.getAllConversations();
    });

    handle('get-active-conversation', () => {
        return conversationsService.getOrCreateActiveConversation();
    });

    handle('get-conversation-messages', (_event, conversationId) => conversationsService.getMessages(validateSessionId(conversationId)));

    handle('create-conversation', (_event, title) => conversationsService.createConversation(typeof title === 'string' ? title.slice(0, 200) : null));

    handle('set-active-conversation', (_event, conversationId) => conversationsService.setActiveConversation(validateSessionId(conversationId)));

    handle('delete-conversation', (_event, conversationId) => {
        const id = validateSessionId(conversationId);
        const deleted = conversationsService.deleteConversation(id);
        if (deleted) aiService.clearSession(id);
        return deleted;
    });

    handle('rename-conversation', (_event, conversationId, newTitle) => conversationsService.renameConversation(validateSessionId(conversationId), newTitle));

    // ==========================================
    // BACKUP / RESTAURAÇÃO DO PERFIL
    // Inclui config (sem credenciais), metas, conversas, estratégia e
    // chaves allowlist do localStorage. Não inclui chaves de API/token,
    // caches nem extratos B3. Ver docs/backup-privacidade.md.
    // ==========================================
    try { backupService.setAppVersion(require('electron').app.getVersion()); } catch (_) { /* testes sem Electron */ }
    const backupPassword = data => {
        if (!data || typeof data !== 'object') throw new Error('Dados de backup inválidos.');
        if (data.password !== undefined && data.password !== null && typeof data.password !== 'string') {
            throw new Error('Senha de backup inválida.');
        }
        return data.password || null;
    };

    handle('backup-export', async (event, data) => {
        const password = backupPassword(data);
        const backup = backupService.create({renderer: data.renderer, password});
        const parent = BrowserWindow.fromWebContents(event.sender);
        const stamp = backup.createdAt.slice(0, 10);
        const result = await dialog.showSaveDialog(parent, {
            title: 'Exportar backup do perfil',
            defaultPath: `vsa-backup-${stamp}.vsa-backup.json`,
            filters: [{name: 'Backup do VS&A', extensions: ['json']}]
        });
        if (result.canceled || !result.filePath) return {canceled: true};
        fs.writeFileSync(result.filePath, backup.text, {encoding: 'utf8', mode: 0o600});
        return {canceled: false, fileName: path.basename(result.filePath), encrypted: backup.encrypted, summary: backup.summary};
    });

    handle('backup-restore-prepare', async (event, data) => {
        const password = backupPassword(data);
        const parent = BrowserWindow.fromWebContents(event.sender);
        const result = await dialog.showOpenDialog(parent, {
            title: 'Restaurar backup do perfil',
            properties: ['openFile'],
            filters: [{name: 'Backup do VS&A', extensions: ['json']}]
        });
        if (result.canceled || !result.filePaths.length) return {canceled: true};
        const file = result.filePaths[0];
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_BACKUP_BYTES) throw new Error('Arquivo de backup inválido ou grande demais.');
        const prepared = backupService.prepareRestore(fs.readFileSync(file), password);
        return {canceled: false, fileName: path.basename(file), ...prepared};
    });

    handle('backup-restore-commit', async (_event, id) => {
        if (typeof id !== 'string') throw new Error('Restauração inválida.');
        const summary = backupService.commitRestore(id);
        // Config/conversas em memória precisam refletir o perfil restaurado.
        configService.reload();
        const cfg = configService.getConfig();
        await aiService.configure(cfg.ai_provider || 'gemini', cfg.ai_api_key || '', cfg.user_name || '');
        return {status: 'success', summary};
    });

    handle('backup-restore-cancel', (_event, id) => {
        if (typeof id === 'string') backupService.cancelRestore(id);
        return {status: 'success'};
    });

    // ==========================================
    // NATIVE DIALOGS
    // ==========================================
    handle('select-folder', async (event) => {
        const parent = BrowserWindow.fromWebContents(event.sender);
        const current = configService.getConfig().excel_folder_path;
        const result = await dialog.showOpenDialog(parent, {
            properties: ['openDirectory'],
            defaultPath: current && fs.existsSync(current) ? current : undefined
        });
        if (result.canceled || result.filePaths.length === 0) return null;
        return result.filePaths[0];
    });
}

module.exports = { registerIpcHandlers };
