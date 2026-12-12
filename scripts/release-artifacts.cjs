'use strict';

/**
 * Checksums SHA-256 dos artefatos de release (SHA256SUMS.txt).
 *
 * Uso:
 *   node scripts/release-artifacts.cjs create <diretório>
 *   node scripts/release-artifacts.cjs verify <diretório>
 *
 * O formato é o mesmo do `sha256sum` do Linux ("<hash>  <arquivo>"),
 * então quem baixa a release pode conferir com `sha256sum -c
 * SHA256SUMS.txt` sem depender deste script. Somente arquivos regulares
 * do diretório entram; o próprio SHA256SUMS.txt é excluído.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CHECKSUM_FILE = 'SHA256SUMS.txt';

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function listArtifacts(dir) {
    return fs.readdirSync(dir, {withFileTypes: true})
        .filter(entry => entry.isFile() && entry.name !== CHECKSUM_FILE)
        .map(entry => entry.name)
        .sort();
}

function createChecksums(dir) {
    const names = listArtifacts(dir);
    if (!names.length) throw new Error(`Nenhum artefato encontrado em ${dir}.`);
    const lines = names.map(name => `${sha256File(path.join(dir, name))}  ${name}`);
    fs.writeFileSync(path.join(dir, CHECKSUM_FILE), lines.join('\n') + '\n');
    return names;
}

function verifyChecksums(dir) {
    const checksumPath = path.join(dir, CHECKSUM_FILE);
    if (!fs.existsSync(checksumPath)) throw new Error(`${CHECKSUM_FILE} não encontrado em ${dir}.`);
    const entries = fs.readFileSync(checksumPath, 'utf8').split('\n').filter(Boolean).map(line => {
        const match = line.match(/^([0-9a-f]{64})  (.+)$/);
        if (!match) throw new Error(`Linha inválida em ${CHECKSUM_FILE}: ${line}`);
        return {hash: match[1], name: match[2]};
    });
    if (!entries.length) throw new Error(`${CHECKSUM_FILE} está vazio.`);
    const listed = new Set(entries.map(entry => entry.name));
    for (const name of listArtifacts(dir)) {
        if (!listed.has(name)) throw new Error(`Artefato sem checksum: ${name}`);
    }
    for (const {hash, name} of entries) {
        if (name.includes('/') || name.includes('\\') || name === '..') {
            throw new Error(`Nome de artefato inválido em ${CHECKSUM_FILE}: ${name}`);
        }
        const filePath = path.join(dir, name);
        if (!fs.existsSync(filePath)) throw new Error(`Artefato listado não existe: ${name}`);
        if (sha256File(filePath) !== hash) throw new Error(`Checksum não confere: ${name}`);
    }
    return entries.map(entry => entry.name);
}

if (require.main === module) {
    const [command, dir] = process.argv.slice(2);
    try {
        if (!dir || !['create', 'verify'].includes(command)) {
            console.error('Uso: node scripts/release-artifacts.cjs <create|verify> <diretório>');
            process.exit(2);
        }
        const names = command === 'create' ? createChecksums(dir) : verifyChecksums(dir);
        console.log(`${command === 'create' ? 'Checksums criados' : 'Checksums conferidos'}: ${names.join(', ')}`);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}

module.exports = {CHECKSUM_FILE, sha256File, listArtifacts, createChecksums, verifyChecksums};
