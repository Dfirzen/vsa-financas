/* Accessibility check (Fase 2, frente A) with synthetic data only:
   dialog focus trap/Escape/focus-return/inert background, closed chat
   drawer out of the tab order, keyboard-operable accordion + ticker,
   config tab arrow keys, labels/names, visible focus, contrast tokens
   in both themes and prefers-reduced-motion. */
const {_electron: electron} = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('node:assert/strict');

const activeId = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.className || '');
const focusInside = (page, selector) => page.evaluate(sel =>
    document.querySelector(sel)?.contains(document.activeElement), selector);

async function tabStaysInside(page, selector, presses = 14) {
    for (let i = 0; i < presses; i++) {
        await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
        assert.equal(await focusInside(page, selector), true,
            `Tab ${i} escapou de ${selector} (foco em ${await activeId(page)})`);
    }
}

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-a11y-'));
    const env = {...process.env, VSA_TEST_PROFILE: profile};
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({args: [path.resolve(__dirname, '../tests/fixtures/electron-main.cjs')], env});
    try {
        const page = await app.firstWindow();
        page.setDefaultTimeout(20000);
        await page.waitForFunction(() => window.dashboardState?.categories?.Ações?.ativos?.TEST3);
        await page.setViewportSize({width: 1024, height: 700});
        await page.evaluate(() => gsap.globalTimeline.getChildren().forEach(t => t.progress(1)));

        // Closed drawer: inert, hidden from AT, cannot take focus.
        const closedDrawer = await page.evaluate(() => {
            const drawer = document.getElementById('chat-drawer');
            document.getElementById('ai-chat-input').focus();
            return {
                inert: drawer.inert, ariaHidden: drawer.getAttribute('aria-hidden'),
                visibility: getComputedStyle(drawer).visibility,
                focusStuck: drawer.contains(document.activeElement),
                expanded: document.getElementById('btn-toggle-chat').getAttribute('aria-expanded')
            };
        });
        assert.deepEqual(closedDrawer, {inert: true, ariaHidden: 'true', visibility: 'hidden',
            focusStuck: false, expanded: 'false'});

        // Labels, names and canvas fallbacks across the whole document.
        const naming = await page.evaluate(() => {
            const unlabelled = Array.from(document.querySelectorAll('input, select, textarea'))
                .filter(el => el.type !== 'hidden' && !el.getAttribute('aria-label') &&
                    !(el.labels && el.labels.length))
                .map(el => el.id);
            const unnamedButtons = Array.from(document.querySelectorAll('button'))
                .filter(el => !el.getAttribute('aria-label') &&
                    !/[\p{L}\p{N}]/u.test(el.textContent || ''))
                .map(el => el.id || el.className);
            const canvases = Array.from(document.querySelectorAll('canvas'))
                .filter(el => el.getAttribute('role') !== 'img' || !el.getAttribute('aria-label'))
                .map(el => el.id);
            return {unlabelled, unnamedButtons, canvases};
        });
        assert.deepEqual(naming, {unlabelled: [], unnamedButtons: [], canvases: []});

        // Skip link is the first Tab stop and focus is visible.
        await page.evaluate(() => document.body.focus());
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('skip-link')), true,
            'primeiro Tab deve ser o skip link');
        const focusRing = await page.evaluate(() => {
            const el = document.activeElement;
            const style = getComputedStyle(el);
            return {visible: el.matches(':focus-visible'), width: style.outlineWidth, style: style.outlineStyle};
        });
        assert.equal(focusRing.visible, true);
        assert.equal(focusRing.width, '3px');
        assert.equal(focusRing.style, 'solid');
        await page.keyboard.press('Enter');
        assert.equal(await activeId(page), 'main-content');

        // Config dialog by keyboard: focus in, trap, inert background,
        // tab arrow keys, Escape returns focus to the opener.
        await page.locator('#btn-open-config').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('#config-modal:not(.hidden)');
        await page.waitForFunction(() =>
            document.getElementById('config-modal').contains(document.activeElement));
        const configState = await page.evaluate(() => ({
            role: document.getElementById('config-modal').getAttribute('role'),
            modal: document.getElementById('config-modal').getAttribute('aria-modal'),
            labelledby: document.getElementById(
                document.getElementById('config-modal').getAttribute('aria-labelledby'))?.textContent.trim(),
            backgroundInert: document.querySelector('.app-container').inert
        }));
        assert.equal(configState.role, 'dialog');
        assert.equal(configState.modal, 'true');
        assert.match(configState.labelledby, /Configurações/);
        assert.equal(configState.backgroundInert, true);
        await tabStaysInside(page, '#config-modal');
        await page.locator('#config-tab-perfil').focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() =>
            document.getElementById('config-panel-extrato').classList.contains('active'));
        assert.equal(await page.evaluate(() =>
            document.getElementById('config-tab-extrato').getAttribute('aria-selected')), 'true');
        assert.equal(await activeId(page), 'config-tab-extrato');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('config-modal').classList.contains('hidden'));
        await page.waitForFunction(() => document.activeElement?.id === 'btn-open-config');
        assert.equal(await page.evaluate(() => document.querySelector('.app-container').inert), false);

        // Navigation aria-current + investments group aria-expanded.
        await page.locator('.nav-item[data-target="metas"]').click();
        assert.equal(await page.evaluate(() =>
            document.querySelector('.nav-item[data-target="metas"]').getAttribute('aria-current')), 'page');
        assert.equal(await page.evaluate(() =>
            document.querySelectorAll('.nav-item[aria-current="page"]').length), 1);
        await page.locator('#btn-toggle-investimentos').click();
        assert.equal(await page.evaluate(() =>
            document.getElementById('btn-toggle-investimentos').getAttribute('aria-expanded')), 'false');
        await page.locator('#btn-toggle-investimentos').click();
        assert.equal(await page.evaluate(() =>
            document.getElementById('btn-toggle-investimentos').getAttribute('aria-expanded')), 'true');

        // Meta dialog: focus in, trap, Escape returns to the create button.
        await page.locator('#btn-create-meta').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('#meta-modal:not(.hidden)');
        await page.waitForFunction(() =>
            document.getElementById('meta-modal').contains(document.activeElement));
        await tabStaysInside(page, '#meta-modal', 10);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'btn-create-meta');

        // Chat drawer: focus in, trap, Escape closes and returns to the FAB.
        await page.locator('#btn-toggle-chat').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('#chat-drawer.open');
        await page.waitForFunction(() =>
            document.getElementById('chat-drawer').contains(document.activeElement));
        assert.equal(await page.evaluate(() =>
            document.getElementById('btn-toggle-chat').getAttribute('aria-expanded')), 'true');
        await tabStaysInside(page, '#chat-drawer', 10);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('chat-drawer').classList.contains('open'));
        await page.waitForFunction(() => document.activeElement?.id === 'btn-toggle-chat');
        assert.equal(await page.evaluate(() => document.getElementById('chat-drawer').inert), true);

        // Accordion + ticker by keyboard open the Raio-X dialog.
        await page.locator('.nav-item[data-target="visao-geral"]').click();
        await page.locator('#visao-geral .fii-tab-btn[data-fii-tab="rentabilidade"]').click();
        await page.waitForSelector('#rentabilidade .asset-group-header');
        const header = page.locator('#rentabilidade .asset-group-header').first();
        await header.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
            document.querySelector('#rentabilidade .asset-group-header')?.getAttribute('aria-expanded') === 'true');
        const ticker = page.locator('#rentabilidade button.raiox-ticker-link').first();
        await ticker.focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('#raiox-overlay:not(.hidden)');
        await page.waitForFunction(() =>
            document.getElementById('raiox-overlay').contains(document.activeElement));
        assert.match(await page.evaluate(() =>
            document.getElementById('raiox-title').textContent), /Raio-X/);
        await tabStaysInside(page, '#raiox-overlay', 8);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('raiox-overlay').classList.contains('hidden'));
        await page.waitForTimeout(500);
        const returned = await page.evaluate(() => ({
            active: document.activeElement?.id || document.activeElement?.className,
            tickerConnected: !!document.querySelector('#rentabilidade button.raiox-ticker-link'),
            sameTicker: document.activeElement ===
                document.querySelector('#rentabilidade button.raiox-ticker-link')
        }));
        assert.equal(returned.sameTicker, true, `foco deveria voltar ao ticker: ${JSON.stringify(returned)}`);

        // Contrast tokens in both themes, computed in the real renderer.
        for (const light of [false, true]) {
            const ratios = await page.evaluate(isLight => {
                document.body.classList.toggle('light-mode', isLight);
                const root = getComputedStyle(document.documentElement);
                const body = getComputedStyle(document.body);
                const tertiary = (isLight ? body : root).getPropertyValue('--text-tertiary').trim();
                const secondary = (isLight ? body : root).getPropertyValue('--text-secondary').trim();
                const bg = isLight ? '#F8FAFC' : '#0F1216';
                return {
                    tertiary: window.VsaA11yCore.contrastRatio(tertiary, bg),
                    secondary: window.VsaA11yCore.contrastRatio(secondary, bg)
                };
            }, light);
            assert.ok(ratios.tertiary >= 4.5, `tertiary ${light ? 'light' : 'dark'}: ${ratios.tertiary}`);
            assert.ok(ratios.secondary >= 4.5, `secondary ${light ? 'light' : 'dark'}: ${ratios.secondary}`);
        }
        await page.evaluate(() => document.body.classList.remove('light-mode'));

        // Reduced motion: preference is honored by JS and CSS transitions.
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.waitForFunction(() =>
            document.documentElement.classList.contains('reduced-motion'));
        const motion = await page.evaluate(() => ({
            js: window.VsaA11y.reducedMotion(),
            htmlClass: document.documentElement.classList.contains('reduced-motion'),
            drawerTransition: getComputedStyle(document.getElementById('chat-drawer')).transitionDuration
        }));
        assert.equal(motion.js, true);
        assert.equal(motion.htmlClass, true);
        assert.ok(parseFloat(motion.drawerTransition) < 0.01, motion.drawerTransition);
        await page.emulateMedia({reducedMotion: 'no-preference'});

        console.log('Acessibilidade OK: diálogos com foco preso/Escape/retorno/inert, chat fechado fora do Tab, ' +
            'acordeão e ticker por teclado, abas com setas, labels/nomes, foco visível, contraste AA e movimento reduzido.');
    } finally { await app.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
