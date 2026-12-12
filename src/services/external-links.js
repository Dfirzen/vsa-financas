'use strict';

// Exact HTTPS destinations the renderer is allowed to ask the OS to open.
// Keeping this list in the main process prevents a compromised renderer or
// Markdown link from turning the bridge into an arbitrary URL opener.
const ALLOWED_EXTERNAL_URLS = new Set([
    'https://aistudio.google.com/apikey',
    'https://platform.openai.com/api-keys',
    'https://console.anthropic.com/settings/keys',
    'https://build.nvidia.com/settings/api-key',
    'https://dev.meta.ai/docs/quickstart',
    'https://brapi.dev/',
    'https://brapi.dev/faq/quais-as-limitacoes'
]);

function validateExternalUrl(value) {
    if (typeof value !== 'string' || value.length > 512) throw new Error('Link externo inválido.');
    let url;
    try { url = new URL(value); } catch (_) { throw new Error('Link externo inválido.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error('Link externo não permitido.');
    }
    const normalized = url.href;
    if (!ALLOWED_EXTERNAL_URLS.has(normalized)) throw new Error('Link externo não permitido.');
    return normalized;
}

async function openExternalLink(value, shell) {
    const url = validateExternalUrl(value);
    if (!shell?.openExternal) throw new Error('Abertura de links indisponível neste sistema.');
    await shell.openExternal(url);
    return {status: 'success', url};
}

module.exports = {ALLOWED_EXTERNAL_URLS, validateExternalUrl, openExternalLink};
