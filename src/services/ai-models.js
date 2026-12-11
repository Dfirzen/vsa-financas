'use strict';

/**
 * Modelos de IA configuráveis por provedor.
 *
 * Os padrões abaixo são apenas o ponto de partida compatível com as
 * versões anteriores do VS&A. Provedores aposentam modelos com o tempo;
 * quando isso acontecer, o usuário troca o identificador em
 * Configurações > Inteligência Artificial, sem precisar de nova versão
 * do aplicativo. Campo vazio sempre significa "usar o padrão".
 */

const AI_PROVIDERS = ['gemini', 'openai', 'anthropic'];

const DEFAULT_AI_MODELS = Object.freeze({
    gemini: 'gemini-2.0-flash',
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-sonnet-latest'
});

// Identificadores de modelo dos três provedores: letras, números e
// . _ - / : (ex.: "models/gemini-...", "claude-3-5-sonnet-20241022").
// Sem espaços nem caracteres de controle, para nunca virar injeção em
// URL/header nem quebrar o JSON de configuração.
const AI_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/:]{0,127}$/;

function isValidAiModel(value) {
    return typeof value === 'string' && AI_MODEL_PATTERN.test(value.trim());
}

/**
 * Normaliza um valor qualquer (config legada, ausente ou parcial) para
 * um objeto completo {gemini, openai, anthropic}. Valores vazios ou
 * inválidos caem para o padrão do provedor; provedores desconhecidos
 * são descartados.
 */
function normalizeAiModels(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const normalized = {};
    for (const provider of AI_PROVIDERS) {
        const candidate = typeof source[provider] === 'string' ? source[provider].trim() : '';
        normalized[provider] = isValidAiModel(candidate) ? candidate : DEFAULT_AI_MODELS[provider];
    }
    return normalized;
}

/**
 * Valida a entrada do usuário ao salvar configurações. Diferente de
 * normalizeAiModels (que recupera config legada em silêncio), aqui um
 * identificador inválido é erro explícito, para o usuário corrigir em
 * vez de o app trocar o modelo sem avisar. Vazio = padrão.
 */
function validateAiModels(value) {
    if (value === undefined) return normalizeAiModels(null);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Configuração inválida: ai_models');
    }
    for (const [provider, model] of Object.entries(value)) {
        if (!AI_PROVIDERS.includes(provider)) {
            throw new Error(`Configuração inválida: provedor de IA desconhecido (${provider})`);
        }
        if (typeof model !== 'string' || (model.trim() && !isValidAiModel(model))) {
            throw new Error(`Modelo de IA inválido para ${provider}. Use apenas letras, números e . _ - / : (sem espaços), ou deixe vazio para o padrão.`);
        }
    }
    return normalizeAiModels(value);
}

/**
 * Resolve o modelo efetivo de um provedor. Aceita o objeto completo,
 * um identificador único (compatibilidade) ou nada (padrão).
 */
function resolveAiModel(provider, models) {
    if (!AI_PROVIDERS.includes(provider)) return null;
    if (typeof models === 'string' && isValidAiModel(models)) return models.trim();
    return normalizeAiModels(models)[provider];
}

module.exports = {AI_PROVIDERS, DEFAULT_AI_MODELS, AI_MODEL_PATTERN, isValidAiModel, normalizeAiModels, validateAiModels, resolveAiModel};
