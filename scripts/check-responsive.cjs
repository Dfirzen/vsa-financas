/* Responsive check (Fase 2, frente A): every screen at large, reference
   (1024x700) and small viewports. Smaller CSS viewports are also the
   equivalent of Windows display scaling / browser zoom (e.g. 1280px at
   125% ≈ 1024 CSS px; 1024px at 150% ≈ 683 CSS px), so they are covered
   by the same sizes. Asserts: no page-level horizontal scroll, no visible
   element cut off at the right edge (wide tables may scroll inside their
   own region), topbar/sidebar actions reachable, and dialogs + chat
   drawer fit the viewport with their actions reachable. */
const {_electron: electron} = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('node:assert/strict');

const VIEWPORTS = [
    {width: 1600, height: 900},
    {width: 1400, height: 800},
    {width: 1280, height: 720},
    {width: 1024, height: 700},
    {width: 900, height: 650},
    {width: 800, height: 600},
    {width: 683, height: 520},
    {width: 640, height: 560}
];
const SCREENS = ['visao-executiva', 'saude-carteira', 'visao-geral', 'proventos',
    'patrimonio', 'rentabilidade', 'metas', 'analise', 'simulador', 'ir-control',
    'screen-acoes', 'screen-etfs', 'screen-renda-fixa', 'screen-cripto'];

async function gotoScreen(page, screen) {
    await page.evaluate(target => {
        const nav = document.querySelector(`.nav-item[data-target="${target}"]`);
        if (nav) { nav.click(); return; }
        document.querySelector('.nav-item[data-target="visao-geral"]')?.click();
        document.querySelector(`.screen.active .fii-tab-btn[data-fii-tab="${target}"]`)?.click();
    }, screen);
    await page.waitForFunction(target =>
        document.getElementById(target)?.classList.contains('active'), screen);
    await page.evaluate(() => {
        if (window.gsap) gsap.globalTimeline.getChildren().forEach(t => t.progress(1));
    });
}

async function layoutProblems(page) {
    return page.evaluate(() => {
        const problems = [];
        if (document.documentElement.scrollWidth > innerWidth + 2) {
            problems.push(`page horizontal scroll ${document.documentElement.scrollWidth} > ${innerWidth}`);
        }
        const scrollable = el => {
            for (let node = el.parentElement; node; node = node.parentElement) {
                const overflowX = getComputedStyle(node).overflowX;
                if (overflowX === 'auto' || overflowX === 'scroll') return true;
                if (node.classList?.contains('screen')) break;
            }
            return false;
        };
        for (const el of document.querySelectorAll('.screen.active *')) {
            const rect = el.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            if ((rect.right > innerWidth + 2 || rect.left < -2) && !scrollable(el)) {
                problems.push(`${el.tagName.toLowerCase()}#${el.id || ''}.${String(el.className).split(' ')[0]} ` +
                    `left=${Math.round(rect.left)} right=${Math.round(rect.right)} vw=${innerWidth}`);
                if (problems.length >= 6) break;
            }
        }
        for (const selector of ['#btn-open-config', '#btn-refresh-quotes', '#btn-sidebar-profile', '#btn-toggle-chat']) {
            const el = document.querySelector(selector);
            const rect = el?.getBoundingClientRect();
            if (!rect || rect.right > innerWidth + 2 || rect.left < -2) {
                problems.push(`action ${selector} cut off`);
            }
        }
        const circle = document.querySelector('.health-score-circle')?.getBoundingClientRect();
        return {problems, circle: circle ? [circle.width, circle.height] : null};
    });
}

async function assertDialogFits(page, selector, actionSelector, label) {
    const fit = await page.evaluate(({selector, actionSelector}) => {
        const dialog = document.querySelector(selector);
        const content = dialog.querySelector('.modal-content, .raiox-modal') || dialog;
        const rect = content.getBoundingClientRect();
        const action = actionSelector ? dialog.querySelector(actionSelector) : null;
        action?.scrollIntoView({block: 'nearest'});
        const actionRect = action?.getBoundingClientRect();
        return {
            rect: [rect.left, rect.top, rect.right, rect.bottom],
            action: actionRect ? [actionRect.left, actionRect.top, actionRect.right, actionRect.bottom] : null,
            vw: innerWidth, vh: innerHeight
        };
    }, {selector, actionSelector});
    assert.ok(fit.rect[0] >= -2 && fit.rect[2] <= fit.vw + 2 && fit.rect[1] >= -2 && fit.rect[3] <= fit.vh + 2,
        `${label} fora da viewport: ${JSON.stringify(fit)}`);
    if (fit.action) {
        assert.ok(fit.action[0] >= -2 && fit.action[2] <= fit.vw + 2 &&
            fit.action[1] >= -2 && fit.action[3] <= fit.vh + 2,
            `${label}: ação cortada ${JSON.stringify(fit)}`);
    }
}

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-layout-'));
    const env = {...process.env, VSA_TEST_PROFILE: profile};
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({args: [path.resolve(__dirname, '../tests/fixtures/electron-main.cjs')], env});
    try {
        const page = await app.firstWindow();
        page.setDefaultTimeout(20000);
        await page.waitForFunction(() => window.dashboardState?.categories?.Ações?.ativos?.TEST3);
        fs.mkdirSync(path.resolve(__dirname, '../test-results'), {recursive: true});

        for (const viewport of VIEWPORTS) {
            await page.setViewportSize(viewport);
            for (const screen of SCREENS) {
                await gotoScreen(page, screen);
                const {problems, circle} = await layoutProblems(page);
                assert.deepEqual(problems, [],
                    `${screen} ${viewport.width}x${viewport.height}: ${problems.join(' | ')}`);
                if (screen === 'visao-executiva') assert.equal(circle[0], circle[1], 'health circle square');
                if (viewport.width === 1024 && screen === 'visao-executiva') {
                    await page.screenshot({path: path.resolve(__dirname, '../test-results/responsive-1024.png')});
                }
            }
        }

        // Dialogs + drawer at the reference size and small/zoomed sizes.
        for (const viewport of [{width: 1024, height: 700}, {width: 800, height: 600}, {width: 640, height: 560}]) {
            await page.setViewportSize(viewport);
            await gotoScreen(page, 'visao-executiva');
            await page.locator('#btn-open-config').click();
            await page.waitForSelector('#config-modal:not(.hidden)');
            await assertDialogFits(page, '#config-modal', '#btn-save-config', `config ${viewport.width}`);
            if (viewport.width === 1024) {
                await page.waitForTimeout(450); // let the dialog fade-in finish
                await page.screenshot({path: path.resolve(__dirname, '../test-results/responsive-config-1024.png')});
            }
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.getElementById('config-modal').classList.contains('hidden'));

            await gotoScreen(page, 'metas');
            await page.locator('#btn-create-meta').click();
            await page.waitForSelector('#meta-modal:not(.hidden)');
            await assertDialogFits(page, '#meta-modal', '#btn-save-meta', `meta ${viewport.width}`);
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.getElementById('meta-modal').classList.contains('hidden'));

            await gotoScreen(page, 'screen-acoes');
            await page.locator('#btn-add-acao').click();
            await page.waitForSelector('#modal-add-manual-asset:not(.hidden)');
            await assertDialogFits(page, '#modal-add-manual-asset', '#btn-save-manual-asset', `manual ${viewport.width}`);
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.getElementById('modal-add-manual-asset').classList.contains('hidden'));

            for (const [screen, button, modal, action] of [
                ['ir-control', '#btn-ir-add', '#ir-modal', '#btn-ir-save'],
                ['screen-renda-fixa', '#btn-add-rf', '#modal-add-rf', '#btn-save-rf'],
                ['screen-cripto', '#btn-add-cripto', '#modal-add-cripto', '#btn-save-cripto']
            ]) {
                await gotoScreen(page, screen);
                await page.locator(button).click();
                await page.waitForSelector(`${modal}:not(.hidden)`);
                await assertDialogFits(page, modal, action, `${modal} ${viewport.width}`);
                await page.keyboard.press('Escape');
                await page.waitForFunction(id =>
                    document.getElementById(id).classList.contains('hidden'), modal.slice(1));
            }

            await page.locator('#btn-toggle-chat').click();
            await page.waitForSelector('#chat-drawer.open');
            await page.waitForFunction(() => {
                const rect = document.getElementById('chat-drawer').getBoundingClientRect();
                return rect.right <= innerWidth + 2 && rect.left >= -2;
            });
            const drawer = await page.evaluate(() => {
                const rect = document.getElementById('chat-drawer').getBoundingClientRect();
                const input = document.getElementById('ai-chat-input').getBoundingClientRect();
                return {left: rect.left, right: rect.right, inputRight: input.right, vw: innerWidth};
            });
            assert.ok(drawer.left >= -2 && drawer.right <= drawer.vw + 2 && drawer.inputRight <= drawer.vw + 2,
                `chat ${viewport.width}: ${JSON.stringify(drawer)}`);
            if (viewport.width === 1024) {
                await page.screenshot({path: path.resolve(__dirname, '../test-results/responsive-chat-1024.png')});
            }
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.getElementById('chat-drawer').classList.contains('open'));
        }
        console.log(`Layout OK: ${SCREENS.length} telas em ${VIEWPORTS.map(v => `${v.width}x${v.height}`).join(', ')}; ` +
            'sem rolagem horizontal da página, ações alcançáveis, diálogos e chat dentro da viewport.');
    } finally { await app.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
