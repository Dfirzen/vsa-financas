'use strict';
/* Kaguya animada: vídeos curtos em loop por estado (ociosa, pensando,
   respondendo), com imagem estática como fallback e respeito a
   prefers-reduced-motion. Decorativo: aria-hidden nos vídeos/imagens;
   quem anuncia estado é o texto do chat, não o avatar. */
(function (global) {
    const BASE = 'assets/kaguya/';
    const SOURCES = {
        idle: BASE + 'kaguya-idle.mp4',
        working: BASE + 'kaguya-working.mp4',
        making: BASE + 'kaguya-making.mp4',
        milestone: BASE + 'kaguya-milestone.mp4',
        waking: BASE + 'kaguya-waking.mp4'
    };
    const POSTER = BASE + 'kaguya-poster.webp';

    // Estado da interface -> vídeo. Erro (brava) volta à ociosa.
    function videoForState(state, emotion) {
        if (state === 'thinking') return SOURCES.working;
        if (state === 'speaking' && emotion === 'ideia') return SOURCES.milestone;
        if (state === 'speaking' && emotion !== 'brava') return SOURCES.making;
        if (state === 'waking') return SOURCES.waking;
        return SOURCES.idle;
    }

    function reducedMotion() {
        return typeof global.matchMedia === 'function'
            && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    const videos = new Set();
    let currentSrc = SOURCES.idle;

    function showFallback(video) {
        const box = video.closest('[data-kaguya-avatar]');
        if (box) box.classList.add('kaguya-video-failed');
        video.pause();
    }

    function play(video) {
        if (reducedMotion() || document.hidden) { video.pause(); return; }
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => showFallback(video));
    }

    function syncVideo(video) {
        if (!video.getAttribute('src')?.endsWith(currentSrc.split('/').pop())) {
            video.src = currentSrc;
        }
        const box = video.closest('[data-kaguya-avatar]');
        if (reducedMotion()) {
            if (box) box.classList.add('kaguya-reduced-motion');
            video.pause();
            return;
        }
        if (box) box.classList.remove('kaguya-reduced-motion');
        // Drawer fechado e tela de Análise oculta não gastam CPU.
        if (video.dataset.kaguyaWhenVisible === '1' && !video.offsetParent) {
            video.pause();
            return;
        }
        play(video);
    }

    function applyState(state, emotion) {
        currentSrc = videoForState(state, emotion);
        for (const video of videos) syncVideo(video);
    }

    function mount(root) {
        const scope = root || document;
        for (const video of scope.querySelectorAll('video.kaguya-video')) {
            if (videos.has(video)) continue;
            videos.add(video);
            video.muted = true;
            video.loop = true;
            video.playsInline = true;
            video.poster = POSTER;
            video.setAttribute('aria-hidden', 'true');
            video.addEventListener('error', () => showFallback(video), true);
            syncVideo(video);
        }
    }

    function refresh() { for (const video of videos) syncVideo(video); }

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', refresh);
        if (typeof global.matchMedia === 'function') {
            global.matchMedia('(prefers-reduced-motion: reduce)')
                .addEventListener?.('change', refresh);
        }
        // Reavalia vídeos condicionados à visibilidade (drawer/análise).
        setInterval(refresh, 1500);
    }

    const api = { SOURCES, POSTER, videoForState, applyState, mount, refresh };
    global.KaguyaAvatar = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
