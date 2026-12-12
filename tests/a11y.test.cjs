const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Format = require('../renderer/format-utils');
const Navigation = require('../renderer/navigation-core');
const A11y = require('../renderer/a11y-core');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('renderer/index.html');
const script = read('renderer/script.js');
const styles = read('renderer/styles.css');
const a11yCss = read('renderer/accessibility.css');
const responsiveCss = read('renderer/responsive.css');

/* ---- format-utils (extracted from script.js, same rendered strings) ---- */

test('escapeHtml escapes markup-significant characters', () => {
    assert.equal(Format.escapeHtml('<b>"x" & \'y\'</b>'),
        '&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
    assert.equal(Format.escapeHtml(null), '');
    assert.equal(Format.escapeHtml(42), '42');
});

test('currency/number/decimal formatting matches the pt-BR calls it replaced', () => {
    assert.equal(Format.formatCurrency(1234.5),
        (1234.5).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'}));
    assert.equal(Format.formatCurrency(1234.5, {maximumFractionDigits: 0}),
        (1234.5).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL', maximumFractionDigits: 0}));
    assert.equal(Format.formatNumber(1234567), (1234567).toLocaleString('pt-BR'));
    assert.equal(Format.formatDecimal(1.23456, 2, 4),
        (1.23456).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 4}));
    assert.equal(Format.formatDecimal(0.123456, 2, 2), '0,12');
});

test('missing values render as a dash, never as a fabricated number', () => {
    assert.equal(Format.formatCurrencyOrDash(NaN), '—');
    assert.equal(Format.formatCurrencyOrDash(Infinity), '—');
    assert.equal(Format.formatCurrencyOrDash(undefined, 'Indisponível'), 'Indisponível');
    assert.equal(Format.formatReturn(NaN), '—');
    assert.equal(Format.formatReturn(-3.456), '-3,46%');
    assert.equal(Format.formatPercent(12.34, 1), '12,3%');
    assert.equal(Format.formatPercent(null), '—');
});

/* ---- navigation-core ---- */

test('every screen resolves with a title and an exact aria-current target', () => {
    assert.equal(Navigation.SCREEN_IDS.length, 14);
    for (const id of Navigation.SCREEN_IDS) {
        const nav = Navigation.resolveNavigation(id);
        assert.equal(nav.currentNav, id, id);
        assert.ok(nav.title && nav.subtitle && nav.announce, id);
        assert.match(html, new RegExp(`<section id="${id}" class="screen`), id);
    }
});

test('FII sub-screens highlight the group entry but keep their own current page', () => {
    for (const id of Navigation.FII_SCREENS) {
        const nav = Navigation.resolveNavigation(id);
        assert.equal(nav.isFiiScreen, true, id);
        assert.equal(nav.activeNav, 'visao-geral', id);
        assert.equal(nav.openInvestmentsGroup, true, id);
        assert.equal(nav.title, 'Fundos Imobiliários', id);
    }
    assert.equal(Navigation.resolveNavigation('proventos').subtitle,
        'Proventos Recebidos, Calendário e Histórico de Rendimentos');
    const exec = Navigation.resolveNavigation('visao-executiva');
    assert.equal(exec.activeNav, 'visao-executiva');
    assert.equal(exec.openInvestmentsGroup, false);
});

test('unknown navigation targets are rejected instead of blanking the app', () => {
    assert.equal(Navigation.resolveNavigation(''), null);
    assert.equal(Navigation.resolveNavigation(null), null);
    assert.equal(Navigation.resolveNavigation('nao-existe'), null);
});

/* ---- a11y-core: focus trap ---- */

test('focus trap wraps at both ends and enters from outside', () => {
    assert.equal(A11y.nextFocusIndex(3, 0, false), 1);
    assert.equal(A11y.nextFocusIndex(3, 2, false), 0);
    assert.equal(A11y.nextFocusIndex(3, 0, true), 2);
    assert.equal(A11y.nextFocusIndex(3, 2, true), 1);
    assert.equal(A11y.nextFocusIndex(3, -1, false), 0);
    assert.equal(A11y.nextFocusIndex(3, -1, true), 2);
    assert.equal(A11y.nextFocusIndex(1, 0, false), 0);
    assert.equal(A11y.nextFocusIndex(0, -1, false), -1);
});

test('arrow keys move inside a tablist with Home/End', () => {
    assert.equal(A11y.arrowKeyIndex(4, 3, 'ArrowRight'), 0);
    assert.equal(A11y.arrowKeyIndex(4, 0, 'ArrowLeft'), 3);
    assert.equal(A11y.arrowKeyIndex(4, 2, 'Home'), 0);
    assert.equal(A11y.arrowKeyIndex(4, 2, 'End'), 3);
    assert.equal(A11y.arrowKeyIndex(4, 2, 'Tab'), -1);
    assert.equal(A11y.arrowKeyIndex(0, 0, 'ArrowRight'), -1);
});

test('focusable selector excludes disabled, hidden and programmatic-only items', () => {
    assert.match(A11y.FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/);
    assert.match(A11y.FOCUSABLE_SELECTOR, /input:not\(\[disabled\]\):not\(\[type="hidden"\]\)/);
    assert.match(A11y.FOCUSABLE_SELECTOR, /\[tabindex\]:not\(\[tabindex="-1"\]\)/);
});

/* ---- a11y-core: contrast / motion / names ---- */

test('contrast math follows WCAG and rejects invalid colors', () => {
    assert.ok(Math.abs(A11y.contrastRatio('#000000', '#ffffff') - 21) < 0.01);
    assert.equal(A11y.contrastRatio('#fff', '#ffffff'), 1);
    assert.ok(Number.isNaN(A11y.contrastRatio('blue', '#ffffff')));
    assert.equal(A11y.meetsContrast('#000', '#fff'), true);
    assert.equal(A11y.meetsContrast('#64748B', '#0F1216'), false); // old tertiary: 3.95:1
});

test('text tokens meet AA contrast on app and modal backgrounds in both themes', () => {
    const tokens = [...styles.matchAll(/--text-(primary|secondary|tertiary):\s*(#[0-9A-Fa-f]{6});/g)]
        .map(m => m[2]);
    assert.equal(tokens.length, 6); // dark + light, three levels each
    const [darkPrimary, darkSecondary, darkTertiary, lightPrimary, lightSecondary, lightTertiary] = tokens;
    for (const fg of [darkPrimary, darkSecondary, darkTertiary]) {
        assert.ok(A11y.meetsContrast(fg, '#0F1216'), `${fg} on dark app`);
        assert.ok(A11y.meetsContrast(fg, '#1e2435'), `${fg} on dark modal`);
    }
    for (const fg of [lightPrimary, lightSecondary, lightTertiary]) {
        assert.ok(A11y.meetsContrast(fg, '#F8FAFC'), `${fg} on light app`);
        assert.ok(A11y.meetsContrast(fg, '#ffffff'), `${fg} on light modal`);
    }
    assert.ok(A11y.meetsContrast(A11y.chartTextColor(false), '#0F1216'));
    assert.ok(A11y.meetsContrast(A11y.chartTextColor(true), '#F8FAFC'));
});

test('reduced-motion preference is read defensively', () => {
    assert.equal(A11y.prefersReducedMotion(true), true);
    assert.equal(A11y.prefersReducedMotion(q => ({matches: q.includes('reduce')})), true);
    assert.equal(A11y.prefersReducedMotion(() => { throw new Error('nope'); }), false);
    assert.equal(A11y.prefersReducedMotion(undefined), false);
});

test('accessible names prefer real text over emoji-only content', () => {
    assert.equal(A11y.accessibleName({text: '✏️', title: 'Editar'}), 'Editar');
    assert.equal(A11y.accessibleName({text: 'Salvar', title: 'Ignorar'}), 'Salvar');
    assert.equal(A11y.accessibleName({ariaLabel: 'Fechar diálogo', text: ''}), 'Fechar diálogo');
    assert.equal(A11y.accessibleName({text: '＋', fallback: 'Nova conversa'}), 'Nova conversa');
});

/* ---- static guarantees in the markup/styles ---- */

test('every modal and the Raio-X are labelled modal dialogs', () => {
    const dialogs = [...html.matchAll(/<div id="([\w-]+)" class="[^"]*(?:modal-overlay|raiox-overlay)[^"]*"([^>]*)>/g)];
    assert.equal(dialogs.length, 7);
    for (const [, id, attrs] of dialogs) {
        assert.match(attrs, /role="dialog"/, id);
        assert.match(attrs, /aria-modal="true"/, id);
        const labelledby = /aria-labelledby="([\w-]+)"/.exec(attrs);
        assert.ok(labelledby, id);
        assert.match(html, new RegExp(`id="${labelledby[1]}"`), `${id} title exists`);
    }
});

test('chat drawer starts inert/hidden and its toggle advertises the dialog', () => {
    assert.match(html, /id="chat-drawer" role="dialog" aria-modal="true" aria-labelledby="chat-drawer-title" aria-hidden="true" inert/);
    assert.match(html, /id="btn-toggle-chat"[^>]*aria-haspopup="dialog"[^>]*aria-controls="chat-drawer"[^>]*aria-expanded="false"/);
    assert.match(html, /id="ai-chat-messages" role="log" aria-live="polite"/);
    assert.match(a11yCss, /\.chat-drawer \{ visibility: hidden;/);
    assert.match(a11yCss, /\.chat-drawer\.open \{ visibility: visible;/);
});

test('every form control has a programmatic label', () => {
    const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)]
        .map(m => m[0]).filter(tag => !tag.includes('type="hidden"'));
    assert.ok(controls.length >= 50);
    for (const tag of controls) {
        const id = /id="([\w-]+)"/.exec(tag)?.[1];
        const labelled = tag.includes('aria-label=') ||
            (id && html.includes(`for="${id}"`)) ||
            // health rule inputs are wrapped by their <label>
            (id && new RegExp(`<label>[^<]*<input[^>]*id="${id}"`).test(html));
        assert.ok(labelled, tag);
    }
});

test('every canvas has an image role, label and text fallback', () => {
    const canvases = [...html.matchAll(/<canvas\b[^>]*>([^<]*)<\/canvas>/g)];
    assert.equal(canvases.length, 11);
    for (const [tag, fallback] of canvases) {
        assert.match(tag, /role="img"/, tag);
        assert.match(tag, /aria-label="[^"]+"/, tag);
        assert.ok(fallback.trim().length > 10, tag);
    }
});

test('navigation, tabs and toggles expose state semantics', () => {
    assert.match(html, /<nav class="sidebar-menu" aria-label="Navegação principal">/);
    assert.match(html, /id="nav-btn-executiva" aria-current="page"/);
    assert.match(html, /id="btn-toggle-investimentos" type="button" aria-expanded="true" aria-controls="sidebar-investimentos-submenu"/);
    assert.match(html, /role="tablist" aria-label="Seções das configurações"/);
    assert.equal([...html.matchAll(/role="tab" id="config-tab-/g)].length, 5);
    assert.equal([...html.matchAll(/role="tabpanel" aria-labelledby="config-tab-/g)].length, 5);
    assert.ok([...html.matchAll(/aria-pressed=/g)].length >= 15);
    assert.match(html, /<button type="button" class="user-profile-widget" id="btn-sidebar-profile"/);
    assert.match(html, /class="skip-link" href="#main-content"/);
    assert.match(html, /<main class="main-content" id="main-content" tabindex="-1">/);
});

test('clickable tickers and accordion headers are keyboard-operable', () => {
    assert.doesNotMatch(script, /<span class="raiox-ticker-link"/);
    assert.doesNotMatch(script, /<span class="construction-ticker"/);
    assert.match(script, /<button type="button" class="raiox-ticker-link"[^>]*aria-label="Abrir Raio-X de/);
    assert.match(html, /<div class="asset-group-header" role="button" tabindex="0" aria-expanded="false">/);
    assert.match(script, /header\.setAttribute\('aria-expanded', String\(!isExpanded\)\)/);
});

test('focus is visible and reduced motion disables animation', () => {
    assert.match(a11yCss, /:focus-visible \{\s*outline: 3px solid/);
    assert.match(a11yCss, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(a11yCss, /animation-duration: 0\.01ms !important/);
    assert.match(a11yCss, /@media \(forced-colors: active\)/);
    assert.match(script, /!reducedMotion\(\)/);
});

test('responsive layer prevents page-level horizontal scroll and fluid dialogs', () => {
    assert.match(responsiveCss, /html, body \{max-width:100%;overflow-x:hidden;overflow-x:clip;\}/);
    assert.match(responsiveCss, /\.modal-content \{width:min\(400px,100%\);\}/);
    assert.match(responsiveCss, /\.config-modal-content \{width:min\(580px,100%\);\}/);
    assert.match(responsiveCss, /\.chat-drawer \{width:min\(580px,100vw\)/);
    assert.match(responsiveCss, /@container \(max-width:900px\)/);
    assert.match(responsiveCss, /\.proventos-layout, \.rentab-layout, \.simulador-grid/);
});

test('extracted modules load before the screens that use them', () => {
    const order = ['format-utils.js', 'navigation-core.js', 'a11y-core.js', 'a11y-ui.js',
        'goals-ui.js', 'health-ui.js', 'analysis-ui.js', 'script.js'];
    const positions = order.map(file => html.indexOf(`src="${file}"`));
    assert.ok(positions.every(pos => pos >= 0), order.join(','));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
    assert.match(html, /href="accessibility\.css"/);
});

test('first-run config cannot be dismissed by the dialog close dot', () => {
    assert.match(script, /if \(modalId === 'config-modal' && isFirstRun\) return;/);
});
