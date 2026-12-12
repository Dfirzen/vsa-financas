'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_LIMITS = Object.freeze({
    maxFiles: 50,
    maxFileBytes: 25 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024
});

function isContained(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

/**
 * Reads B3 spreadsheets from the configured folder only. Symlinks/junctions,
 * directories named *.xlsx, oversized files and unreadable entries become
 * per-file warnings instead of aborting or escaping the configured folder.
 */
async function readExtractFolder(folderPath, limits = DEFAULT_LIMITS) {
    if (!folderPath) return {files: [], errors: []};
    let root;
    try { root = await fs.promises.realpath(folderPath); }
    catch (_) { throw new Error('A pasta de extratos configurada não foi encontrada.'); }
    const rootStat = await fs.promises.stat(root).catch(() => null);
    if (!rootStat?.isDirectory()) {
        throw new Error('O caminho configurado não é uma pasta válida.');
    }
    // The configured root itself may be a symlink/junction chosen by the
    // user (common on Bazzite). Children are still contained in its realpath
    // and child symlinks are rejected below.
    const entries = await fs.promises.readdir(root, {withFileTypes: true});
    const candidates = entries
        .filter(entry => !entry.name.startsWith('~$') && ['.xlsx', '.xls'].includes(path.extname(entry.name).toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name));
    const errors = [];
    if (candidates.length > limits.maxFiles) {
        errors.push(`A pasta contém ${candidates.length} extratos; apenas os primeiros ${limits.maxFiles} foram lidos.`);
    }
    const files = [];
    let totalBytes = 0;
    for (const entry of candidates.slice(0, limits.maxFiles)) {
        const filePath = path.join(root, entry.name);
        try {
            if (entry.isSymbolicLink()) throw new Error('link simbólico ignorado por segurança');
            if (!entry.isFile()) throw new Error('não é um arquivo regular');
            const real = await fs.promises.realpath(filePath);
            if (!isContained(root, real)) throw new Error('arquivo fora da pasta configurada');
            const stat = await fs.promises.stat(real);
            if (!stat.isFile()) throw new Error('não é um arquivo regular');
            if (stat.size > limits.maxFileBytes) throw new Error(`arquivo maior que ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB`);
            if (totalBytes + stat.size > limits.maxTotalBytes) throw new Error('limite total de leitura da pasta atingido');
            const buffer = await fs.promises.readFile(real);
            totalBytes += buffer.length;
            files.push({fileName: entry.name, buffer, size: buffer.length});
        } catch (error) {
            errors.push(`${entry.name}: ${error.message}`);
        }
    }
    return {files, errors};
}

module.exports = {readExtractFolder, isContained, DEFAULT_LIMITS};
