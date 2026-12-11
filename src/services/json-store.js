const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function writeJson(file, data) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    try {
        fs.writeFileSync(temporary, JSON.stringify(data, null, 2), {encoding: 'utf8', mode: 0o600});
        fs.renameSync(temporary, file);
    } finally {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
}

function quarantineFile(file, now = new Date()) {
    if (!fs.existsSync(file)) return null;
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    let candidate = `${file}.corrompido-${stamp}`;
    if (fs.existsSync(candidate)) candidate = `${candidate}-${crypto.randomUUID()}`;
    fs.renameSync(file, candidate);
    return candidate;
}

/**
 * Reads a JSON store without letting a corrupt or wrongly-shaped file crash
 * startup or be silently overwritten. The original bytes are quarantined and
 * the caller receives a validated fallback plus recovery metadata.
 */
function readJson(file, {fallback, validate, label = 'dados locais', now} = {}) {
    if (!fs.existsSync(file)) return {data: structuredClone(fallback), recovered: false, quarantinePath: null};
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (validate && !validate(parsed)) throw new Error(`Formato inválido em ${label}.`);
        return {data: parsed, recovered: false, quarantinePath: null};
    } catch (error) {
        const quarantinePath = quarantineFile(file, now);
        return {
            data: structuredClone(fallback),
            recovered: true,
            quarantinePath,
            error: `Não foi possível ler ${label}. O arquivo original foi preservado em quarentena.`
        };
    }
}

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

module.exports = {writeJson, readJson, quarantineFile, isPlainObject};
