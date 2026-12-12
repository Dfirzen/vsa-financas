/**
 * AI Service - Port of ai_service.py
 * Integration with Google Gemini, OpenAI, Anthropic, Nvidia NIM and Meta Model API for portfolio analysis.
 */

const { SYSTEM_PROMPT, analysisPrompt } = require('./analysis-prompt');
const {validatePortfolioData, validateSessionId, withTimeout, MAX_AI_MESSAGE_LENGTH} = require('./ai-validation');
const {resolveAiModel, OPENAI_COMPATIBLE_PROVIDERS} = require('./ai-models');

class AIService {
    constructor({timeoutMs = 60000, clientFactory = null} = {}) {
        this._provider = null;
        this._apiKey = null;
        this._model = null;
        this._modelName = null;
        this._clientFactory = clientFactory;
        this._userName = '';
        this._timeoutMs = timeoutMs;
        this._inflight = null;
        this.chatSessions = new Map();
        this.restoredMessages = new Map();
    }

    async _singleFlight(operation) {
        if (this._inflight) return {error: 'Já existe uma chamada de IA em andamento. Aguarde a resposta anterior.'};
        const promise = withTimeout(operation, this._timeoutMs);
        this._inflight = promise;
        try { return await promise; }
        finally { if (this._inflight === promise) this._inflight = null; }
    }

    _errorResult(error, rateMessage) {
        const err = String(error?.message || error || '');
        if (err.includes('429') || err.includes('Quota') || err.toLowerCase().includes('rate')) return {error: rateMessage};
        if (err.includes('demorou demais')) return {error: err};
        if (err.includes('404') || /model/i.test(err) && /(not found|não encontrado|does not exist|invalid)/i.test(err)) {
            return {error: `O modelo de IA configurado (${this._modelName || 'padrão'}) não foi aceito pelo provedor; ele pode ter sido aposentado. Confira o modelo em Configurações > Inteligência Artificial.`};
        }
        return {error: 'Não foi possível concluir a chamada de IA. Confira provedor, chave e conexão e tente novamente.'};
    }

    async configure(provider, apiKey, userName = '', models = null) {
        this._provider = provider;
        this._apiKey = apiKey;
        this._userName = userName;
        this._model = null;
        this._modelName = resolveAiModel(provider, models);
        this.chatSessions.clear();
        this.restoredMessages.clear();

        if (!apiKey) return;

        try {
            if (this._clientFactory) {
                this._model = this._clientFactory(provider, apiKey, this._modelName);
            } else if (provider === 'gemini') {
                const { GoogleGenAI } = require('@google/genai');
                this._model = new GoogleGenAI({ apiKey });
            } else if (OPENAI_COMPATIBLE_PROVIDERS[provider]) {
                // OpenAI, Nvidia NIM e Meta Model API falam Chat
                // Completions; muda só a baseURL (e a chave/modelo).
                const OpenAI = require('openai');
                const {baseURL} = OPENAI_COMPATIBLE_PROVIDERS[provider];
                this._model = new OpenAI({ apiKey, baseURL, timeout: this._timeoutMs, maxRetries: 1 });
            } else if (provider === 'anthropic') {
                const Anthropic = require('@anthropic-ai/sdk');
                this._model = new Anthropic({ apiKey, timeout: this._timeoutMs, maxRetries: 1 });
            }
        } catch (e) {
            console.error(`Error configuring AI (${provider}): ${e}`);
            this._model = null;
        }
    }

    modelInfo() {
        return {provider: this._provider, model: this._modelName, configured: this.isConfigured()};
    }

    isConfigured() {
        return !!(this._apiKey && this._model);
    }

    _buildSystemPrompt(strategyText = '') {
        let prompt = SYSTEM_PROMPT;
        if (this._userName) {
            prompt += `\n\nO nome do investidor é **${this._userName}**. Chame-o pelo nome.`;
        }
        if (strategyText) {
            prompt += `\n\n## ESTRATÉGIA ATUAL DO INVESTIDOR (memória persistente):\n${strategyText}\n\nEsta memória foi inferida e pode estar desatualizada. Use como hipótese contextual; priorize os dados e pedidos atuais.`;
        }
        return prompt;
    }

    _buildPortfolioContext(portfolioData) {
        if (!portfolioData) return 'Nenhum dado de portfólio disponível.';
        if (portfolioData.snapshot?.schema === 'vsa-analysis-v1') return JSON.stringify(portfolioData.snapshot, null, 2);

        const lines = ['## DADOS DO PORTFÓLIO DO INVESTIDOR\n'];

        // Assets summary
        if (portfolioData.categories) {
            lines.push('### Ativos por Categoria:');
            for (const [catName, catData] of Object.entries(portfolioData.categories)) {
                const total = Number(catData.total) || 0;
                const ativos = catData.ativos || {};
                lines.push(`\n**${catName}** (Total: R$ ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}):`)
                for (const [ticker, info] of Object.entries(ativos)) {
                    const quant = Number(info.quant) || 0;
                    if (quant > 0) {
                        const avgPrice = Number(info.avgPrice ?? (quant > 0 ? Number(info.investedVal || 0) / quant : 0)) || 0;
                        const currentPrice = Number(info.currentPrice) || 0;
                        const totalVal = Number(info.totalValue) || quant * currentPrice;
                        lines.push(`  - ${ticker}: ${quant} cotas | PM: R$ ${avgPrice.toFixed(2)} | Preço Atual: R$ ${currentPrice.toFixed(2)} | Total: R$ ${totalVal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
                    }
                }
            }
        }

        // Performance
        if (portfolioData.performance) {
            const perf = portfolioData.performance;
            lines.push('\n### Performance:');
            if (perf.patrimonio !== undefined) lines.push(`- Patrimônio Total: R$ ${(Number(perf.patrimonio) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
            if (perf.investido !== undefined) lines.push(`- Valor Investido: R$ ${(Number(perf.investido) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
            if (perf.lucro !== undefined) lines.push(`- Lucro/Prejuízo: R$ ${(Number(perf.lucro) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
            if (perf.proventos !== undefined) lines.push(`- Proventos Recebidos (período informado): R$ ${(Number(perf.proventos) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
            if (perf.proventos_media !== undefined) lines.push(`- Média Mensal de Proventos: R$ ${(Number(perf.proventos_media) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
        }

        // Rentabilidade
        if (portfolioData.rentabilidade) {
            const rent = portfolioData.rentabilidade;
            lines.push('\n### Rentabilidade estimada (Modified Dietz mensal):');
            if (rent.total !== undefined) lines.push(`- Total Acumulada: ${(Number(rent.total) || 0).toFixed(2)}%`);
            if (rent['12m'] !== undefined) lines.push(`- Últimos 12 Meses: ${(Number(rent['12m']) || 0).toFixed(2)}%`);
            if (rent['1m'] !== undefined) lines.push(`- Último Mês: ${(Number(rent['1m']) || 0).toFixed(2)}%`);
            if (rent.vs_cdi) lines.push(`- vs CDI: ${rent.vs_cdi}`);
        }

        // Metas
        if (portfolioData.metas) {
            lines.push('\n### Metas do Investidor:');
            for (const meta of portfolioData.metas) {
                const perc = Number(meta.value_target) > 0 ? (Number(meta.value_current) / Number(meta.value_target) * 100) : 0;
                const status = meta.kind === 'recurring' || meta.id === 'aporte_mensal' ? 'Compromisso recorrente ativo; não concluído' : perc >= 100 ? 'Objetivo atingido' : `${perc.toFixed(1)}%`;
                lines.push(`  - ${meta.title}: Atual R$ ${(Number(meta.value_current) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} / Objetivo R$ ${(Number(meta.value_target) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} (${status})`);
            }
        }

        // Monthly investments
        if (portfolioData.aportes) {
            const ap = portfolioData.aportes;
            lines.push('\n### Aportes:');
            lines.push(`- Aporte médio mensal: R$ ${(Number(ap.media_mensal) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
            lines.push(`- Total aportado no ano: R$ ${(Number(ap.total_ano) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
        }

        return lines.join('\n');
    }

    // ==========================================
    // GEMINI
    // ==========================================
    async _geminiAnalyze(context, strategyText = '', analysisType = 'geral', signal) {
        const prompt = analysisPrompt(context, analysisType);
        const response = await this._model.models.generateContent({
            model: this._modelName,
            contents: prompt,
            config: {
                systemInstruction: this._buildSystemPrompt(strategyText),
                maxOutputTokens: 4096,
                abortSignal: signal
            }
        });
        return response.text;
    }

    async _geminiChat(sessionId, message, portfolioData = null, strategyText = '', signal) {
        if (!this.chatSessions.has(sessionId)) {
            const context = portfolioData ? this._buildPortfolioContext(portfolioData) : '';
            const history = [];
            if (context) {
                history.push(
                    { role: 'user', parts: [{ text: `Aqui estão os dados do meu portfólio para contexto:\n\n${context}\n\nPor favor, leve esses dados em consideração em todas as respostas.` }] },
                    { role: 'model', parts: [{ text: 'Entendido! Analisei os dados do seu portfólio e conheço sua estratégia. Estou aqui com você para ajudar com sugestões personalizadas. 🌙' }] }
                );
            }
            history.push(...(this.restoredMessages.get(sessionId) || []).map(m => ({role: m.role === 'user' ? 'user' : 'model', parts: [{text: m.content}]})));
            const systemInstruction = this._buildSystemPrompt(strategyText);
            const chat = this._model.chats.create({
                model: this._modelName,
                config: {systemInstruction, maxOutputTokens: 4096},
                history
            });
            this.chatSessions.set(sessionId, {chat, systemInstruction});
        }

        const session = this.chatSessions.get(sessionId);
        // O config por requisição do @google/genai não herda o da sessão:
        // systemInstruction/maxOutputTokens precisam ser repetidos aqui.
        const response = await session.chat.sendMessage({
            message,
            config: {systemInstruction: session.systemInstruction, maxOutputTokens: 4096, abortSignal: signal}
        });
        return response.text;
    }


    // ==========================================
    // OPENAI-COMPATÍVEIS (ChatGPT, Nvidia NIM/Nemotron, Meta/Muse Spark)
    // ==========================================
    async _chatCompletionsAnalyze(context, strategyText = '', analysisType = 'geral', signal) {
        const prompt = analysisPrompt(context, analysisType);
        const response = await this._model.chat.completions.create({
            model: this._modelName,
            messages: [
                { role: 'system', content: this._buildSystemPrompt(strategyText) },
                { role: 'user', content: prompt }
            ],
            temperature: 0.7,
            [OPENAI_COMPATIBLE_PROVIDERS[this._provider].maxTokensField]: 4096
        }, {signal});
        return response.choices[0].message.content;
    }

    async _chatCompletionsChat(sessionId, message, portfolioData = null, strategyText = '', signal) {
        if (!this.chatSessions.has(sessionId)) {
            const context = portfolioData ? this._buildPortfolioContext(portfolioData) : '';
            const history = [{ role: 'system', content: this._buildSystemPrompt(strategyText) }];
            if (context) {
                history.push(
                    { role: 'user', content: `Aqui estão os dados do meu portfólio para contexto:\n\n${context}\n\nPor favor, leve esses dados em consideração em todas as respostas.` },
                    { role: 'assistant', content: 'Entendido! Analisei os dados do seu portfólio e conheço sua estratégia. Estou aqui com você. 🌙' }
                );
            }
            history.push(...(this.restoredMessages.get(sessionId) || []).map(m => ({role: m.role === 'user' ? 'user' : 'assistant', content: m.content})));
            this.chatSessions.set(sessionId, history);
        }

        const history = this.chatSessions.get(sessionId);
        history.push({ role: 'user', content: message });

        const response = await this._model.chat.completions.create({
            model: this._modelName,
            messages: history,
            temperature: 0.7,
            [OPENAI_COMPATIBLE_PROVIDERS[this._provider].maxTokensField]: 4096
        }, {signal});

        const reply = response.choices[0].message.content;
        history.push({ role: 'assistant', content: reply });
        this._trimHistory(history);
        return reply;
    }


    // ==========================================
    // ANTHROPIC (Claude)
    // ==========================================
    async _anthropicAnalyze(context, strategyText = '', analysisType = 'geral', signal) {
        const prompt = analysisPrompt(context, analysisType);
        const response = await this._model.messages.create({
            model: this._modelName,
            max_tokens: 4096,
            system: this._buildSystemPrompt(strategyText),
            messages: [{ role: 'user', content: prompt }]
        }, {signal});
        return this._anthropicText(response);
    }

    async _anthropicChat(sessionId, message, portfolioData = null, strategyText = '', signal) {
        if (!this.chatSessions.has(sessionId)) {
            const context = portfolioData ? this._buildPortfolioContext(portfolioData) : '';
            const history = [];
            if (context) {
                history.push(
                    { role: 'user', content: `Aqui estão os dados do meu portfólio para contexto:\n\n${context}\n\nPor favor, leve esses dados em consideração em todas as respostas.` },
                    { role: 'assistant', content: 'Entendido! Analisei os dados do seu portfólio e conheço sua estratégia. Estou aqui com você. 🌙' }
                );
            }
            history.push(...(this.restoredMessages.get(sessionId) || []).map(m => ({role: m.role === 'user' ? 'user' : 'assistant', content: m.content})));
            this.chatSessions.set(sessionId, history);
        }

        const history = this.chatSessions.get(sessionId);
        history.push({ role: 'user', content: message });

        const response = await this._model.messages.create({
            model: this._modelName,
            max_tokens: 4096,
            system: this._buildSystemPrompt(strategyText),
            messages: history
        }, {signal});

        const reply = this._anthropicText(response);
        history.push({ role: 'assistant', content: reply });
        this._trimHistory(history);
        return reply;
    }


    _anthropicText(response) {
        return (response?.content || []).filter(block => block?.type === 'text').map(block => block.text).join('');
    }

    _trimHistory(history) {
        const max = 82;
        if (history.length <= max) return;
        const head = history[0]?.role === 'system' ? history.slice(0, 1) : [];
        const tail = history.slice(-(max - head.length));
        history.splice(0, history.length, ...head, ...tail);
    }

    // ==========================================
    // PUBLIC API
    // ==========================================
    async analyzePortfolio(portfolioData, strategyText = '') {
        if (!this.isConfigured()) {
            return { error: 'API key not configured. Acesse as Configurações (⚙️) para configurar.' };
        }
        let data;
        try { data = validatePortfolioData(portfolioData || {}); }
        catch (error) { return {error: error.message}; }
        const context = this._buildPortfolioContext(data);
        const analysisType = data.analysisType || 'geral';
        return this._singleFlight(async signal => {
            try {
                let text;
                if (this._provider === 'gemini') text = await this._geminiAnalyze(context, strategyText, analysisType, signal);
                else if (OPENAI_COMPATIBLE_PROVIDERS[this._provider]) text = await this._chatCompletionsAnalyze(context, strategyText, analysisType, signal);
                else if (this._provider === 'anthropic') text = await this._anthropicAnalyze(context, strategyText, analysisType, signal);
                else return { error: `Provedor '${this._provider}' não suportado.` };
                return { analysis: String(text || '').slice(0, 100000) };
            } catch (error) {
                return this._errorResult(error, 'Sem pressa! Aguarde um minuto. Você atingiu o limite de velocidade da API (Anti-Spam).');
            }
        });
    }

    async chat(sessionId, message, portfolioData = null, strategyText = '') {
        if (!this.isConfigured()) {
            return { error: 'API key not configured. Acesse as Configurações (⚙️) para configurar.' };
        }
        let data;
        try {
            validateSessionId(sessionId);
            if (typeof message !== 'string' || !message.trim() || message.length > MAX_AI_MESSAGE_LENGTH) throw new Error('Mensagem inválida ou muito longa.');
            data = validatePortfolioData(portfolioData || {});
        } catch (error) { return {error: error.message}; }
        return this._singleFlight(async signal => {
            try {
                let text;
                if (this._provider === 'gemini') text = await this._geminiChat(sessionId, message, data, strategyText, signal);
                else if (OPENAI_COMPATIBLE_PROVIDERS[this._provider]) text = await this._chatCompletionsChat(sessionId, message, data, strategyText, signal);
                else if (this._provider === 'anthropic') text = await this._anthropicChat(sessionId, message, data, strategyText, signal);
                else return { error: `Provedor '${this._provider}' não suportado.` };
                return { response: String(text || '').slice(0, 100000) };
            } catch (error) {
                // A failed turn must not be replayed as if it had succeeded.
                this.chatSessions.delete(sessionId);
                return this._errorResult(error, 'Aguarde um minuto! O limite da API pediu uma pausa rápida.');
            }
        });
    }

    restoreSession(sessionId, messages) {
        validateSessionId(sessionId);
        this.chatSessions.delete(sessionId);
        const recent = (Array.isArray(messages) ? messages : []).slice(-40)
            .filter(m => ['user', 'bot'].includes(m?.role) && typeof m.content === 'string' && m.content.length <= MAX_AI_MESSAGE_LENGTH);
        while (recent.length && recent[0].role !== 'user') recent.shift();
        this.restoredMessages.set(sessionId, recent);
    }

    clearSession(sessionId) {
        if (typeof sessionId !== 'string') return;
        this.restoredMessages.delete(sessionId);
        this.chatSessions.delete(sessionId);
    }
}

// Singleton
const aiService = new AIService();
module.exports = { aiService, AIService };
