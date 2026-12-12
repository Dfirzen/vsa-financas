const {spawn} = require('node:child_process');
const path = require('node:path');

// Runs one Electron check script and, on failure, also emits a GitHub
// Actions ::error:: annotation with the tail of the output. The annotation
// is visible on the public run page even when the full job log is not, which
// is how the windows-latest failure stayed opaque. Exit code is preserved:
// this wrapper never turns a failing check into a passing one.
const ALLOWED = new Set([
    'check-app-flows.cjs',
    'check-responsive.cjs',
    'check-fii-categories.cjs',
    'check-etf-screen.cjs',
    'check-accessibility.cjs',
    'check-window-controls.cjs',
    'smoke-electron.cjs'
]);

function escapeAnnotation(text) {
    return String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function annotationFor(name, output) {
    const tail = String(output).trim().split('\n').slice(-25).join('\n').slice(-3000);
    return `::error title=Electron check failed (${name})::${escapeAnnotation(tail || 'no output captured')}`;
}

function run(scriptName, {spawnImpl = spawn, stdout = process.stdout, stderr = process.stderr} = {}) {
    if (!ALLOWED.has(scriptName)) {
        stderr.write(`Unknown Electron check: ${scriptName}\n`);
        return Promise.resolve(2);
    }
    return new Promise(resolve => {
        const child = spawnImpl(process.execPath, [path.join(__dirname, scriptName)], {
            env: process.env,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let captured = '';
        const tee = (stream, target) => stream.on('data', chunk => {
            captured += chunk;
            if (captured.length > 200000) captured = captured.slice(-200000);
            target.write(chunk);
        });
        tee(child.stdout, stdout);
        tee(child.stderr, stderr);
        child.on('error', error => {
            stdout.write(`${annotationFor(scriptName, error.stack || error.message)}\n`);
            resolve(1);
        });
        child.on('close', code => {
            const exitCode = typeof code === 'number' ? code : 1;
            if (exitCode !== 0) stdout.write(`${annotationFor(scriptName, captured)}\n`);
            resolve(exitCode);
        });
    });
}

if (require.main === module) {
    run(process.argv[2]).then(code => { process.exitCode = code; });
}

module.exports = {ALLOWED, escapeAnnotation, annotationFor, run};
