'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const size = rel => Buffer.from(fs.readFileSync(path.join(root, 'assets-src/kaguya', path.basename(rel) + '.b64'), 'utf8'), 'base64').length;
const {SOURCES, POSTER, videoForState} = require('../renderer/kaguya-avatar.js');

test('ícones: opção 4 substitui o robô no menu e opção 2 é o emblema', () => {
    const html = read('renderer/index.html');
    assert.doesNotMatch(html, /🤖/);
    assert.match(html, /kaguya-menu-icon\.webp" class="sidebar-kaguya-icon"/);
    assert.match(html, /kaguya-emblem\.webp" class="kaguya-emblem"/);
    assert.match(html, /Análise · Kaguya/);
    for (const asset of ['kaguya-menu-icon.webp', 'kaguya-emblem.webp']) {
        assert.ok(size(`renderer/assets/kaguya/${asset}`) < 40 * 1024, asset);
    }
});

test('animação: cada estado mapeia para o vídeo certo, erro volta à ociosa', () => {
    assert.equal(videoForState('idle', 'curiosa'), SOURCES.idle);
    assert.equal(videoForState('thinking', 'curiosa'), SOURCES.working);
    assert.equal(videoForState('speaking', 'ideia'), SOURCES.milestone);
    assert.equal(videoForState('speaking', 'surpresa'), SOURCES.making);
    assert.equal(videoForState('speaking', 'brava'), SOURCES.idle);
    assert.equal(videoForState('waking', 'curiosa'), SOURCES.waking);
});

test('animação: vídeos otimizados existem e cabem no instalador', () => {
    let total = 0;
    for (const src of Object.values(SOURCES)) {
        const bytes = size(`renderer/${src}`);
        assert.ok(bytes > 10 * 1024 && bytes < 150 * 1024, `${src}: ${bytes}`);
        total += bytes;
    }
    assert.ok(total < 500 * 1024, `total ${total}`);
    assert.ok(size(`renderer/${POSTER}`) < 20 * 1024);
});

test('animação: fab, drawer e análise usam vídeo mudo em loop com fallback', () => {
    const html = read('renderer/index.html');
    assert.equal((html.match(/<video class="kaguya-video/g) || []).length, 2);
    assert.match(html, /autoplay muted loop playsinline aria-hidden="true" tabindex="-1"/);
    assert.match(html, /kaguya-fallback-img/);
    assert.match(html, /<script src="kaguya-avatar\.js"><\/script>/);
    const analysis = read('renderer/analysis-ui.js');
    assert.match(analysis, /<video class="kaguya-video"/);
    assert.match(analysis, /KaguyaAvatar\?\.mount\(content\)/);
    const script = read('renderer/script.js');
    assert.match(script, /KaguyaAvatar\?\.applyState\(state, emotion\)/);
    assert.match(script, /KaguyaAvatar\?\.mount\(document\)/);
});

test('animação: movimento reduzido e falha de vídeo mostram imagem estática', () => {
    const js = read('renderer/kaguya-avatar.js');
    assert.match(js, /prefers-reduced-motion: reduce/);
    assert.match(js, /kaguya-reduced-motion/);
    assert.match(js, /kaguya-video-failed/);
    assert.match(js, /addEventListener\('error'/);
    assert.match(js, /visibilitychange/);
    const styles = read('renderer/styles.css');
    assert.match(styles, /\.kaguya-video-failed \.kaguya-video/);
    assert.match(styles, /\.kaguya-reduced-motion \.kaguya-fallback-img/);
    assert.match(styles, /@media \(forced-colors: active\)[\s\S]*\.sidebar-kaguya-icon/);
});
