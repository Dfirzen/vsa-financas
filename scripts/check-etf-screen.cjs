const {_electron: electron} = require('@playwright/test');
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('node:assert/strict');

const compact = value => String(value || '').replace(/\s/g, '');

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-etf-'));
    const fixture = path.join(profile, 'wrld11.xlsx');
    const rows = [
        ['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição', 'Quantidade', 'Preço unitário', 'Valor da Operação'],
        ['Credito', '01/10/2026', 'Transferência - Liquidação', 'WRLD11 - INVESTO FTSE GLOBAL EQUITIES ETF FDO INDICE - IE', 'Teste', 26, 153.846153846, 4000]
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Movimentação');
    XLSX.writeFile(workbook, fixture);

    const env = {...process.env, VSA_TEST_PROFILE: profile, VSA_TEST_QUOTES: JSON.stringify({WRLD11: 149.05})};
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({args: [path.resolve(__dirname, '../tests/fixtures/electron-main.cjs')], env});
    try {
        const page = await app.firstWindow();
        page.setDefaultTimeout(20000);
        await page.waitForFunction(() => window.dashboardState?.categories?.Ações?.ativos?.TEST3);
        await page.locator('#excel-upload').setInputFiles(fixture);
        await page.waitForFunction(() => window.dashboardState?.categories?.ETFs?.ativos?.WRLD11);

        assert.equal(await page.evaluate(() => Boolean(window.dashboardState.categories.FIIs?.ativos?.WRLD11)), false);
        await page.locator('[data-target="screen-etfs"]').click();
        await page.waitForFunction(() => document.querySelector('#etfs-table-tbody')?.textContent.includes('WRLD11'));

        assert.equal(compact(await page.locator('#val-etfs-investido').textContent()), 'R$4.000,00');
        assert.equal(compact(await page.locator('#val-etfs-patrimonio').textContent()), 'R$3.875,30');
        assert.equal(compact(await page.locator('#val-etfs-lucro').textContent()), '-R$124,70');
        assert.equal(compact(await page.locator('#val-etfs-var-pct').textContent()), '-3.12%');
        assert.equal(compact(await page.locator('#val-etfs-global').textContent()), '100.0%');
        assert.equal(compact(await page.locator('#val-etfs-qtd').textContent()), '1');

        const row = compact(await page.locator('#etfs-table-tbody tr').textContent());
        for (const expected of ['WRLD11', '26', 'R$153,85', 'R$149,05', 'R$3.875,30', '-R$124,70', '-3.12%', '100.0%']) {
            assert.ok(row.includes(expected), `A linha do WRLD11 deveria conter ${expected}: ${row}`);
        }

        fs.mkdirSync(path.resolve(__dirname, '../test-results'), {recursive: true});
        await page.screenshot({path: path.resolve(__dirname, '../test-results/etf-wrld11.png'), fullPage: true});
        console.log('ETF OK: WRLD11 classificado corretamente e simulação de R$ 4.000 validada.');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
