/* Conciliação com extrato de posição (puro, compartilhado renderer/testes).
 *
 * Lê linhas de planilha (arrays, como o SheetJS entrega com header:1) ou
 * texto CSV/TSV de uma posição custodiada e compara as quantidades com a
 * posição calculada das movimentações. Nada é alterado: o resultado é só
 * um relatório de divergências para conferência manual.
 *
 * Cabeçalhos aceitos (sem diferenciar acentos/caixa; a linha de cabeçalho
 * pode vir depois de linhas de título):
 *   produto:    Produto | Ativo | Código de Negociação | Código | Ticker |
 *               Papel | Instrumento | Nome do Ativo
 *   quantidade: Quantidade | Quantidade Total | Qtd | Qtd. | Saldo |
 *               Posição | Quantidade Disponível (última opção, porque pode
 *               excluir quantidades bloqueadas)
 *   instituição (opcional): Instituição | Corretora | Banco | Custodiante
 * Colunas extras (ISIN, preço de fechamento, valor atualizado, conta...)
 * são ignoradas. Linhas de total/rodapé sem produto válido viram aviso.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.PositionCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const text = value => String(value ?? '').trim();
    const normalized = value => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ');

    const PRODUCT_HEADERS = ['PRODUTO', 'ATIVO', 'CODIGO DE NEGOCIACAO', 'CODIGO', 'TICKER', 'PAPEL', 'INSTRUMENTO', 'NOME DO ATIVO'];
    // Ordem = prioridade: "Quantidade" (total) antes de "disponível".
    const QUANTITY_HEADERS = ['QUANTIDADE', 'QUANTIDADE TOTAL', 'QTD', 'QTD.', 'SALDO', 'POSICAO', 'QUANTIDADE DISPONIVEL'];
    const INSTITUTION_HEADERS = ['INSTITUICAO', 'CORRETORA', 'BANCO', 'CUSTODIANTE'];
    const ACCEPTED_HEADERS = Object.freeze({
        produto: ['Produto', 'Ativo', 'Código de Negociação', 'Código', 'Ticker', 'Papel', 'Instrumento', 'Nome do Ativo'],
        quantidade: ['Quantidade', 'Quantidade Total', 'Qtd', 'Saldo', 'Posição', 'Quantidade Disponível'],
        instituicao: ['Instituição', 'Corretora', 'Banco', 'Custodiante']
    });

    function number(value) {
        if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
        let s = text(value).replace(/R\$|\s/g, '');
        if (!s || s === '-') return NaN;
        const negative = /^\(.*\)$/.test(s);
        if (negative) s = s.slice(1, -1);
        if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
        const parsed = Number(s);
        return negative ? -parsed : parsed;
    }

    // Chave de comparação: ticker quando o produto começa com um código
    // negociado (fracionário consolidado), senão o nome normalizado
    // (Tesouro Direto, CDB/LCA e afins, como a posição calculada os nomeia).
    function productKey(product) {
        const raw = text(product);
        const first = raw.split(/\s+-\s+|\s+/)[0].toUpperCase();
        if (/^[A-Z]{4}\d{1,2}F?$/.test(first)) return first.replace(/^([A-Z]{4}\d{1,2})F$/, '$1');
        if (/^(LCA|LCI|CDB|CRI|CRA|LF|LC)$/.test(first)) return first;
        return normalized(raw.split(/\s+-\s+/)[0]);
    }

    function findColumn(headers, aliases) {
        for (const alias of aliases) {
            const index = headers.indexOf(alias);
            if (index >= 0) return index;
        }
        return -1;
    }

    function parsePositionRows(rows) {
        if (!Array.isArray(rows)) throw new Error('Planilha de posição inválida.');
        let headerIndex = -1, columns = null;
        for (let i = 0; i < Math.min(rows.length, 25); i++) {
            if (!Array.isArray(rows[i])) continue;
            const headers = rows[i].map(normalized);
            const product = findColumn(headers, PRODUCT_HEADERS);
            const quantity = findColumn(headers, QUANTITY_HEADERS);
            if (product >= 0 && quantity >= 0) {
                headerIndex = i;
                columns = {product, quantity, institution: findColumn(headers, INSTITUTION_HEADERS),
                    productHeader: text(rows[i][product]), quantityHeader: text(rows[i][quantity])};
                break;
            }
        }
        if (headerIndex < 0) {
            throw new Error('Não encontrei as colunas de produto e quantidade. Cabeçalhos aceitos: ' +
                ACCEPTED_HEADERS.produto.join(', ') + ' + ' + ACCEPTED_HEADERS.quantidade.join(', ') + '.');
        }
        const positions = [], warnings = [];
        for (const row of rows.slice(headerIndex + 1)) {
            if (!Array.isArray(row) || !row.some(cell => text(cell))) continue;
            const product = text(row[columns.product]);
            const quantity = number(row[columns.quantity]);
            if (!product || /^(TOTAL|SUBTOTAL)\b/i.test(normalized(product))) continue;
            if (!Number.isFinite(quantity)) {
                warnings.push(`Quantidade ilegível para "${product}"; linha ignorada.`);
                continue;
            }
            if (quantity < 0) {
                warnings.push(`Quantidade negativa para "${product}"; linha ignorada.`);
                continue;
            }
            positions.push({
                key: productKey(product),
                product,
                quantity,
                institution: columns.institution >= 0 ? text(row[columns.institution]) : ''
            });
        }
        if (!positions.length) throw new Error('Nenhuma posição válida foi encontrada na planilha.');
        return {positions, warnings, headersUsed: {produto: columns.productHeader, quantidade: columns.quantityHeader}};
    }

    function splitDelimitedLine(line, delimiter) {
        const cells = [];
        let current = '', quoted = false;
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (quoted) {
                if (char === '"' && line[i + 1] === '"') { current += '"'; i++; }
                else if (char === '"') quoted = false;
                else current += char;
            } else if (char === '"') quoted = true;
            else if (char === delimiter) { cells.push(current); current = ''; }
            else current += char;
        }
        cells.push(current);
        return cells.map(cell => cell.trim());
    }

    function parsePositionText(content) {
        const lines = String(content ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
        if (!lines.length) throw new Error('Arquivo de posição vazio.');
        const sample = lines.slice(0, 10).join('\n');
        const delimiter = [';', '\t', ','].sort((a, b) =>
            sample.split(b).length - sample.split(a).length)[0];
        return parsePositionRows(lines.map(line => splitDelimitedLine(line, delimiter)));
    }

    // Posição calculada a partir das categorias do PortfolioCore.account:
    // inclui direitos/recibos (specialAtivos) e quantidades negativas
    // (venda sem histórico), para a divergência aparecer em vez de sumir.
    function computedPositions(categories) {
        const computed = new Map();
        for (const [category, data] of Object.entries(categories || {})) {
            for (const group of [data?.ativos, data?.specialAtivos]) {
                for (const [ticker, asset] of Object.entries(group || {})) {
                    const quantity = Number(asset?.quant) || 0;
                    if (Math.abs(quantity) < 1e-9) continue;
                    const key = productKey(ticker);
                    const entry = computed.get(key) || {key, quantity: 0, categories: []};
                    entry.quantity += quantity;
                    if (!entry.categories.includes(category)) entry.categories.push(category);
                    computed.set(key, entry);
                }
            }
        }
        return computed;
    }

    /**
     * Compara sem alterar nada. `statement` é a lista de parsePosition*;
     * linhas do mesmo ativo (várias instituições) são somadas.
     * Retorna linhas ordenadas por ativo com status:
     * ok | divergent | only-statement | only-computed.
     */
    function reconcile(computed, statement, tolerance = 1e-6) {
        const computedMap = computed instanceof Map ? computed : new Map(Object.entries(computed || {}));
        const statementMap = new Map();
        for (const position of statement || []) {
            const entry = statementMap.get(position.key) ||
                {key: position.key, product: position.product, quantity: 0, institutions: []};
            entry.quantity += position.quantity;
            if (position.institution && !entry.institutions.includes(position.institution)) {
                entry.institutions.push(position.institution);
            }
            statementMap.set(position.key, entry);
        }
        const keys = [...new Set([...computedMap.keys(), ...statementMap.keys()])].sort();
        const rows = keys.map(key => {
            const calc = computedMap.get(key);
            const stmt = statementMap.get(key);
            const computedQuantity = calc ? Number(calc.quantity) || 0 : null;
            const statementQuantity = stmt ? stmt.quantity : null;
            let status;
            if (calc && stmt) status = Math.abs(statementQuantity - computedQuantity) <= tolerance ? 'ok' : 'divergent';
            else status = stmt ? 'only-statement' : 'only-computed';
            return {
                key,
                product: stmt?.product || key,
                categories: calc?.categories || [],
                institutions: stmt?.institutions || [],
                computedQuantity,
                statementQuantity,
                difference: calc && stmt ? statementQuantity - computedQuantity : null,
                status
            };
        });
        const summary = {total: rows.length, ok: 0, divergent: 0, onlyStatement: 0, onlyComputed: 0};
        for (const row of rows) {
            if (row.status === 'ok') summary.ok++;
            else if (row.status === 'divergent') summary.divergent++;
            else if (row.status === 'only-statement') summary.onlyStatement++;
            else summary.onlyComputed++;
        }
        return {rows, summary};
    }

    return {ACCEPTED_HEADERS, number, productKey, parsePositionRows, parsePositionText, computedPositions, reconcile};
});
