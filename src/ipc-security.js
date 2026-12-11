'use strict';
const path = require('path');
const {pathToFileURL} = require('url');

function trustedRendererUrl(baseDir = __dirname) {
    return pathToFileURL(path.join(baseDir, '..', 'renderer', 'index.html')).href;
}

function isTrustedSender(event, trustedUrl = trustedRendererUrl()) {
    return !!event?.senderFrame &&
        event.senderFrame.url === trustedUrl &&
        event.senderFrame === event.sender?.mainFrame;
}

function assertTrustedSender(event, trustedUrl) {
    if (!isTrustedSender(event, trustedUrl)) throw new Error('Origem IPC não autorizada.');
}

function validateThemeSource(source) {
    if (!['light', 'dark', 'system'].includes(source)) throw new Error('Tema inválido.');
    return source;
}

module.exports = {trustedRendererUrl, isTrustedSender, assertTrustedSender, validateThemeSource};
