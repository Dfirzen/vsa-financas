'use strict';

function usesCustomWindowFrame(platform = process.platform) {
    return platform === 'win32';
}

function updaterSupport({platform = process.platform, isPackaged = false, env = process.env} = {}) {
    if (!isPackaged) return {supported: false, reason: 'Disponível apenas na versão final compilada.'};
    if (platform === 'win32') return {supported: true, reason: null};
    if (platform === 'linux' && env.APPIMAGE) return {supported: true, reason: null};
    if (platform === 'linux') {
        return {supported: false, reason: 'Nesta instalação Linux, atualize manualmente baixando o novo AppImage.'};
    }
    return {supported: false, reason: 'Atualização automática indisponível nesta plataforma.'};
}

module.exports = {usesCustomWindowFrame, updaterSupport};
