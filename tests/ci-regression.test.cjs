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
    // Topbar wraps at narrow widths; bottom alignment with the sidebar
    // header is not a layout invariant and must not be asserted.
    assert.doesNotMatch(windowCheck, /sidebarHeaderBottom - alignedHeaders\.topbarBottom/);
});

test('CI Windows: app shell sem rolagem da janela preserva topbar após rolar o conteúdo', () => {
    const responsive = read('renderer/responsive.css');
    assert.match(responsive, /html, body \{max-width:100%;overflow-x:hidden;overflow-x:clip;\}/);
    const styles = read('renderer/styles.css');
    // A janela nunca rola; só .main-content (e o menu, se não couber).
    assert.match(styles, /body \{[^}]*overflow: hidden;/);
    assert.match(styles, /\.main-content \{[^}]*overflow-y: auto;/);
    const windowCheck = read('scripts/check-window-controls.cjs');
    assert.match(windowCheck, /mainScrollTop/);
    assert.match(windowCheck, /windowScrollY/);
});

test('CI diagnóstico: runner Electron preserva falha e emite anotação', async () => {
    const {EventEmitter} = require('node:events');
    const {Readable} = require('node:stream');
    const runner = require('../scripts/run-electron-check.cjs');
    assert.equal(runner.escapeAnnotation('a%b\nc'), 'a%25b%0Ac');
    const pkg = JSON.parse(read('package.json'));
    for (const name of ['test:flows', 'test:responsive', 'test:fii-categories', 'test:etfs', 'test:electron', 'test:window']) {
        assert.match(pkg.scripts[name], /^node scripts\/run-electron-check\.cjs /, name);
    }
    let written = '';
    const fakeSpawn = () => {
        const child = new EventEmitter();
        child.stdout = Readable.from(['linha ok\n']);
        child.stderr = Readable.from(['AssertionError: boom\n']);
        setImmediate(() => child.emit('close', 1));
        return child;
    };
    const code = await runner.run('check-window-controls.cjs', {
        spawnImpl: fakeSpawn,
        stdout: {write: chunk => { written += chunk; }},
        stderr: {write: chunk => { written += chunk; }}
    });
    assert.equal(code, 1);
    assert.match(written, /::error title=Electron check failed \(check-window-controls\.cjs\)::/);
    assert.match(written, /AssertionError: boom/);
    assert.equal(await runner.run('not-allowed.cjs', {stderr: {write: () => {}}}), 2);
});
