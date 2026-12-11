'use strict';

const MAX_AI_PAYLOAD_BYTES = 256 * 1024;
const MAX_AI_MESSAGE_LENGTH = 30000;
const ANALYSIS_TYPES = new Set(['geral', 'income', 'goals', 'allocation', 'performance', 'risk']);
const PORTFOLIO_KEYS = new Set([
    'snapshot', 'categories', 'performance', 'rentabilidade', 'metas', 'aportes',
    'analysisType', 'totals', 'positions', 'monthlyIncome', 'goals', 'monthly',
    'invalidHistory', 'realizedGain', 'income', 'totalCost'
]);

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function assertJsonSize(value, maxBytes = MAX_AI_PAYLOAD_BYTES) {
    let json;
    try { json = JSON.stringify(value); }
    catch (_) { throw new Error('Dados da IA inválidos.'); }
    if (json === undefined || Buffer.byteLength(json, 'utf8') > maxBytes) {
        throw new Error('Dados da IA muito grandes. Reduza o período ou a quantidade de informações enviadas.');
    }
    return json;
}

function validatePortfolioData(value, {allowEmpty = true} = {}) {
    if (value === null || value === undefined) {
        if (allowEmpty) return {};
        throw new Error('Dados da carteira ausentes.');
    }
    if (!isPlainObject(value)) throw new Error('Dados da carteira inválidos.');
    for (const key of Object.keys(value)) {
        if (!PORTFOLIO_KEYS.has(key)) throw new Error(`Campo de dados da IA não permitido: ${key}`);
    }
    if (value.analysisType !== undefined && !ANALYSIS_TYPES.has(value.analysisType)) {
        throw new Error('Tipo de análise inválido.');
    }
    if (value.metas !== undefined && (!Array.isArray(value.metas) || value.metas.length > 100)) {
        throw new Error('Metas inválidas para análise.');
    }
    if (value.snapshot !== undefined && !isPlainObject(value.snapshot)) {
        throw new Error('Snapshot da carteira inválido.');
    }
    assertJsonSize(value);
    return value;
}

function validateSessionId(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
        throw new Error('Sessão de conversa inválida.');
    }
    return value;
}

function validateChatRequest(data) {
    if (!isPlainObject(data)) throw new Error('Pedido de chat inválido.');
    const allowed = new Set(['session_id', 'conversation_id', 'message', 'portfolio_data']);
    for (const key of Object.keys(data)) if (!allowed.has(key)) throw new Error(`Campo de chat não permitido: ${key}`);
    const sessionId = validateSessionId(data.session_id || data.conversation_id || 'default');
    const conversationId = data.conversation_id ? validateSessionId(data.conversation_id) : null;
    if (conversationId && sessionId !== conversationId) throw new Error('Sessão não corresponde à conversa.');
    if (typeof data.message !== 'string' || !data.message.trim() || data.message.length > MAX_AI_MESSAGE_LENGTH) {
        throw new Error('Mensagem inválida ou muito longa.');
    }
    const portfolioData = validatePortfolioData(data.portfolio_data || {});
    assertJsonSize({message: data.message, portfolioData});
    return {sessionId, conversationId, message: data.message, portfolioData};
}

function withTimeout(promiseFactory, timeoutMs = 60000) {
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new Error('A IA demorou demais para responder. Tente novamente.'));
        }, timeoutMs);
    });
    return Promise.race([
        Promise.resolve().then(() => promiseFactory(controller.signal)),
        timeout
    ]).finally(() => clearTimeout(timer));
}

module.exports = {
    MAX_AI_PAYLOAD_BYTES,
    MAX_AI_MESSAGE_LENGTH,
    ANALYSIS_TYPES,
    assertJsonSize,
    validatePortfolioData,
    validateSessionId,
    validateChatRequest,
    withTimeout
};
