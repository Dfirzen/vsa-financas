const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('CI audit: tar e undici ficam nas linhas corrigidas dos advisories high', () => {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    assert.equal(pkg.overrides.tar, '^8.0.5');
    assert.equal(pkg.overrides.undici, '^7.30.1');
    const tar = lock.packages['node_modules/tar'].version;
    const undici = lock.packages['node_modules/undici'].version;
    assert.ok(tar.startsWith('8.'), `tar ${tar} deve ser 8.x (7.x tem advisories high sem backport)`);
    assert.ok(undici >= '7.30.1', `undici ${undici} deve ser >= 7.30.1`);
    assert.equal(lock.packages['node_modules/node-gyp/node_modules/undici'], undefined);
});

test('CI Windows: teste de janela mostra a janela real e aguarda o estado', () => {
    const fixture = read('tests/fixtures/electron-main.cjs');
    const windowCheck = read('scripts/check-window-controls.cjs');
    assert.match(fixture, /VSA_TEST_SHOW_WINDOW !== '1'/);
    assert.match(windowCheck, /VSA_TEST_SHOW_WINDOW: '1'/);
    assert.match(windowCheck, /page\.setDefaultTimeout\(20000\)/);
    assert.match(windowCheck, /!win\.isMaximized\(\)/);
    assert.match(windowCheck, /!win\.isMinimized\(\)/);
});
