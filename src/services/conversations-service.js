/**
 * Conversations Service
 * Manages persistent multi-conversation history for the VSA bot.
 * Stores in userData/data/conversations.json
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeJson, readJson, quarantineFile, isPlainObject } = require('./json-store');

const MAX_MESSAGES_PER_CONVERSATION = 60;
const MAX_CONVERSATIONS = 100;
const MAX_TITLE_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 30000;
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const validConversation = c => isPlainObject(c) && validId(c.id) && typeof c.title === 'string' && c.title.length <= MAX_TITLE_LENGTH && Array.isArray(c.messages) && c.messages.length <= MAX_MESSAGES_PER_CONVERSATION && c.messages.every(m => isPlainObject(m) && ['user','bot'].includes(m.role) && typeof m.content === 'string' && m.content.length <= MAX_MESSAGE_LENGTH);
const validStore = d => isPlainObject(d) && (d.active_id === null || validId(d.active_id)) && Array.isArray(d.conversations) && d.conversations.length <= MAX_CONVERSATIONS && d.conversations.every(validConversation);

function normalizeStore(data) {
    if (!isPlainObject(data) || !Array.isArray(data.conversations)) return null;
    const seen = new Set();
    const conversations = [];
    for (const c of data.conversations) {
        if (!isPlainObject(c) || !validId(c.id) || seen.has(c.id) || !Array.isArray(c.messages)) continue;
        seen.add(c.id);
        const messages = c.messages
            .filter(m => isPlainObject(m) && ['user', 'bot'].includes(m.role) && typeof m.content === 'string')
            .slice(-MAX_MESSAGES_PER_CONVERSATION)
            .map(m => ({...m, content: m.content.slice(0, MAX_MESSAGE_LENGTH)}));
        conversations.push({
            ...c,
            title: typeof c.title === 'string' && c.title ? c.title.slice(0, MAX_TITLE_LENGTH) : 'Conversa',
            messages
        });
        if (conversations.length >= MAX_CONVERSATIONS) break;
    }
    return {
        active_id: conversations.some(c => c.id === data.active_id) ? data.active_id : (conversations[0]?.id ?? null),
        conversations
    };
}

class ConversationsService {
    constructor(dataDir = null) {
        this._dataDir = dataDir;
        this._conversationsFile = dataDir ? path.join(dataDir, 'conversations.json') : null;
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
        this._conversationsFile = path.join(this._dataDir, 'conversations.json');
    }

    _load() {
        this._initPaths();
        const result = readJson(this._conversationsFile, {
            fallback: { active_id: null, conversations: [] },
            validate: isPlainObject,
            label: 'histórico de conversas'
        });
        this.lastRecovery = result.recovered ? result : null;
        if (result.recovered) return result.data;
        const normalized = normalizeStore(result.data);
        if (!normalized) {
            const quarantinePath = quarantineFile(this._conversationsFile);
            this.lastRecovery = {recovered: true, quarantinePath, error: 'Histórico de conversas inválido preservado em quarentena.'};
            return { active_id: null, conversations: [] };
        }
        if (!validStore(result.data)) this._save(normalized);
        return normalized;
    }

    _save(data) {
        this._initPaths();
        writeJson(this._conversationsFile, data);
    }

    /**
     * Create a new conversation.
     * Returns the new conversation object.
     */
    createConversation(title = null) {
        const data = this._load();
        const id = crypto.randomUUID ? crypto.randomUUID() : `conv_${Date.now()}`;
        const conv = {
            id,
            title: String(title || `Conversa ${new Date().toLocaleDateString('pt-BR')}`).slice(0, MAX_TITLE_LENGTH),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            messages: []
        };
        data.conversations.unshift(conv); // newest first
        data.conversations = data.conversations.slice(0, MAX_CONVERSATIONS);
        data.active_id = id;
        this._save(data);
        return conv;
    }

    /**
     * Returns the active conversation, or creates one if none exists.
     */
    getOrCreateActiveConversation() {
        const data = this._load();
        if (data.active_id) {
            const found = data.conversations.find(c => c.id === data.active_id);
            if (found) return found;
        }
        // None found — create first conversation
        return this.createConversation('Primeira conversa');
    }

    /**
     * List all conversations (without messages, for sidebar display).
     */
    getAllConversations() {
        const data = this._load();
        return data.conversations.map(c => ({
            id: c.id,
            title: c.title,
            created_at: c.created_at,
            updated_at: c.updated_at,
            message_count: c.messages.length,
            preview: c.messages.length > 0
                ? (c.messages[c.messages.length - 1].content || '').substring(0, 60)
                : ''
        }));
    }

    getActiveId() {
        return this._load().active_id;
    }

    setActiveConversation(conversationId) {
        const data = this._load();
        const found = data.conversations.find(c => c.id === conversationId);
        if (!found) return false;
        data.active_id = conversationId;
        this._save(data);
        return true;
    }

    /**
     * Returns ALL messages for a conversation (for display).
     */
    getMessages(conversationId) {
        const data = this._load();
        const conv = data.conversations.find(c => c.id === conversationId);
        if (!conv) return [];
        return conv.messages;
    }

    /**
     * Appends a message to a conversation.
     * Auto-truncates old messages beyond MAX_MESSAGES_PER_CONVERSATION.
     * Returns the updated message list.
     */
    appendMessage(conversationId, role, content) {
        if (!validId(conversationId) || !['user', 'bot'].includes(role) || typeof content !== 'string' || !content || content.length > MAX_MESSAGE_LENGTH) return [];
        const data = this._load();
        const conv = data.conversations.find(c => c.id === conversationId);
        if (!conv) return [];

        conv.messages.push({
            id: `msg_${Date.now()}`,
            role, // 'user' | 'bot'
            content,
            timestamp: new Date().toISOString()
        });

        // Auto-truncate: keep last MAX_MESSAGES messages
        if (conv.messages.length > MAX_MESSAGES_PER_CONVERSATION) {
            conv.messages = conv.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
        }

        conv.updated_at = new Date().toISOString();
        // Update title from first user message if default
        if (conv.messages.filter(m => m.role === 'user').length === 1 && role === 'user') {
            conv.title = content.substring(0, 40) + (content.length > 40 ? '…' : '');
        }

        this._save(data);
        return conv.messages;
    }

    /**
     * Delete a conversation. If it was active, sets active to the next available.
     */
    deleteConversation(conversationId) {
        const data = this._load();
        const idx = data.conversations.findIndex(c => c.id === conversationId);
        if (idx === -1) return false;

        data.conversations.splice(idx, 1);

        if (data.active_id === conversationId) {
            data.active_id = data.conversations.length > 0 ? data.conversations[0].id : null;
        }

        this._save(data);
        return true;
    }

    /**
     * Rename a conversation.
     */
    renameConversation(conversationId, newTitle) {
        const data = this._load();
        const conv = data.conversations.find(c => c.id === conversationId);
        if (!conv) return false;
        if (typeof newTitle !== 'string' || !newTitle.trim() || newTitle.length > MAX_TITLE_LENGTH) return false;
        conv.title = newTitle.trim();
        conv.updated_at = new Date().toISOString();
        this._save(data);
        return true;
    }
}

const conversationsService = new ConversationsService();
module.exports = { conversationsService, ConversationsService };
