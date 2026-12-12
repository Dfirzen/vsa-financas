const {_electron: electron} = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-window-'));
    const env = {...process.env, VSA_TEST_PROFILE: profile, ...(process.platform === 'win32' ? {VSA_TEST_SHOW_WINDOW: '1'} : {})};
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({args: [path.resolve(__dirname, '../tests/fixtures/electron-main.cjs')], env});
    try {
        const page = await app.firstWindow(); page.setDefaultTimeout(20000);
        await page.waitForFunction(() => !!window.api && !!document.body && !!window.dashboardState);
        if (process.platform !== 'win32') {
            assert.equal(await page.evaluate(() => window.api.customWindowFrame), false);
            assert.equal(await page.locator('#app-window-bar').isHidden(), true);
            assert.equal(await page.evaluate(() => document.body.classList.contains('windows-custom-frame')), false);
            const state = await page.evaluate(() => window.api.windowAction('state'));
            assert.equal(typeof state.maximized, 'boolean');
            // Xvfb has no window manager, so native maximize is not observable
            // here. The IPC round-trip is covered above; real maximize/restore
            // remains covered by the Windows branch and manual Bazzite test.
            const toggled = await page.evaluate(() => window.api.windowAction('toggle-maximize'));
            assert.equal(typeof toggled.maximized, 'boolean');
            // The topbar is position:sticky; overflow-x:hidden on html/body
            // silently broke that (Windows CI caught it after scrolling).
            // Keep runtime coverage here so Linux catches a regression too.
            const stickyTop = await page.evaluate(() => {
                const spacer = document.createElement('div');
                spacer.style.height = '1800px';
                document.querySelector('.app-main-wrapper').appendChild(spacer);
                window.scrollTo(0, 900);
                return new Promise(resolve => requestAnimationFrame(() => {
                    const top = document.querySelector('.app-topbar').getBoundingClientRect().top;
                    spacer.remove();
                    window.scrollTo(0, 0);
                    resolve(top);
                }));
            });
            assert.ok(Math.abs(stickyTop) <= 1, `topbar sticky top=${stickyTop}`);
            console.log('Controles da janela OK no Linux: moldura nativa, barra customizada oculta e IPC de janela.');
            return;
        }
        await page.waitForSelector('#app-window-bar:not([hidden])');
        assert.equal(await page.locator('#app-window-bar').isVisible(), true);
        await page.evaluate(() => { const spacer=document.createElement('div');spacer.style.height='1800px';document.querySelector('.app-main-wrapper').appendChild(spacer);window.scrollTo(0,900); });
        assert.equal(Math.round(await page.locator('#app-window-bar').evaluate(el=>el.getBoundingClientRect().top)),0);
        const alignedHeaders = await page.evaluate(() => {
            const windowBar = document.querySelector('#app-window-bar').getBoundingClientRect();
            const sidebar = document.querySelector('.app-sidebar').getBoundingClientRect();
            const sidebarHeader = document.querySelector('.sidebar-header').getBoundingClientRect();
            const topbar = document.querySelector('.app-topbar').getBoundingClientRect();
            return {windowBottom: windowBar.bottom, sidebarTop: sidebar.top, sidebarHeaderTop: sidebarHeader.top, topbarTop: topbar.top, sidebarHeaderBottom: sidebarHeader.bottom, topbarBottom: topbar.bottom, sidebarCssTop:getComputedStyle(document.querySelector('.app-sidebar')).top, sidebarPosition:getComputedStyle(document.querySelector('.app-sidebar')).position, sidebarStyle:document.querySelector('.app-sidebar').getAttribute('style'), viewport:[innerWidth,innerHeight],scrollY,appContainer:Array.from(Object.values(document.querySelector('.app-container').getBoundingClientRect())).slice(0,8), sidebarHeight:sidebar.height, bodyClass:document.body.className, matches:document.querySelector('.app-sidebar').matches('body.windows-custom-frame .app-sidebar'), rules:Array.from(document.styleSheets).flatMap(sheet=>Array.from(sheet.cssRules||[]).filter(rule=>rule.selectorText?.includes('windows-custom-frame .app-sidebar')).map(rule=>rule.cssText))};
        });
        assert.ok(Math.abs(alignedHeaders.sidebarTop - alignedHeaders.windowBottom) <= 1, JSON.stringify(alignedHeaders));
        assert.ok(Math.abs(alignedHeaders.topbarTop - alignedHeaders.windowBottom) <= 1, JSON.stringify(alignedHeaders));
        assert.ok(Math.abs(alignedHeaders.sidebarHeaderTop - alignedHeaders.windowBottom) <= 1, JSON.stringify(alignedHeaders));
        // Bottoms are not an invariant: the topbar wraps to multiple rows at
        // narrow widths (168px tall at 1024px in CI) while the sidebar header
        // stays 70px. The aligned tops above are the layout contract.
        assert.ok(alignedHeaders.topbarBottom > alignedHeaders.topbarTop, JSON.stringify(alignedHeaders));
        await page.evaluate(()=>window.scrollTo(0,0));
        await page.setViewportSize({width: 1280, height: 800});
        fs.mkdirSync(path.resolve(__dirname, '../test-results'), {recursive: true});
        await page.screenshot({path: path.resolve(__dirname, '../test-results/window-controls.png')});
        await page.locator('#app-window-bar [data-window-action="toggle-maximize"]').click();
        await page.waitForFunction(() => document.querySelector('#app-window-bar [data-window-action="toggle-maximize"]').getAttribute('aria-label') === 'Restaurar janela');
        await app.evaluate(async ({BrowserWindow}) => { const win = BrowserWindow.getAllWindows()[0]; for (let i=0;i<50 && !win.isMaximized();i++) await new Promise(r=>setTimeout(r,100)); }); assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMaximized()), true);
        await page.locator('#app-window-bar [data-window-action="toggle-maximize"]').click();
        await app.evaluate(async ({BrowserWindow}) => { const win = BrowserWindow.getAllWindows()[0]; for (let i=0;i<50 && win.isMaximized();i++) await new Promise(r=>setTimeout(r,100)); }); assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMaximized()), false);
        await page.locator('#btn-open-config').click();
        await page.locator('#config-modal [data-window-action="toggle-maximize"]').click();
        await app.evaluate(async ({BrowserWindow}) => { const win = BrowserWindow.getAllWindows()[0]; for (let i=0;i<50 && !win.isMaximized();i++) await new Promise(r=>setTimeout(r,100)); }); assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMaximized()), true);
        await page.locator('#config-modal [data-modal-close="config-modal"]').click();
        assert.equal(await page.locator('#config-modal').isVisible(), false);
        await page.locator('#app-window-bar [data-window-action="minimize"]').click();
        await app.evaluate(async ({BrowserWindow}) => { const win = BrowserWindow.getAllWindows()[0]; for (let i=0;i<50 && !win.isMinimized();i++) await new Promise(r=>setTimeout(r,100)); }); assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMinimized()), true);
        await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].restore());
        await Promise.all([
            page.waitForEvent('close'),
            page.locator('#app-window-bar [data-window-action="close"]').click()
        ]);
        console.log('Controles da janela OK: maximizar, restaurar, minimizar, fechar e fechar modal.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
