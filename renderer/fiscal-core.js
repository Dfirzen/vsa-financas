/* Base fiscal segura (puro, compartilhado renderer/testes).
 *
 * Esta tela é um controle manual de vendas e de imposto já pago
 * informado pelo usuário. Ela NÃO apura DARF, isenção nem saldo de
 * prejuízo compensável: sem os dados e as regras completos (ver
 * docs/fiscal.md), qualquer número seria falsa precisão. O módulo
 * valida/normaliza registros, agrupa por mês/classe e devolve a
 * apuração explicitamente como "não calculada", com os motivos.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.FiscalCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const CLASSES = Object.freeze(['acoes', 'acoes_day', 'fiis', 'etfs', 'tesouro']);
    const CLASS_LABELS = Object.freeze({
        acoes: 'Ações', acoes_day: 'Ações Day Trade', fiis: 'FIIs',
        etfs: 'ETFs', tesouro: 'Tesouro Direto', todos: 'Todos'
    });
    const HOLDING_PERIODS = Object.freeze(['curto', 'medio', 'longo_1', 'longo_2']);
    const MAX_OBSERVATION_LENGTH = 500;
    const NOT_CALCULATED_REASONS = Object.freeze([
        'Os registros são mensais e manuais: não há operações individuais com datas de aquisição/venda, taxas, IRRF por operação nem separação completa de day trade e swing trade.',
        'Não há saldo inicial de prejuízos compensáveis por classe nem informes de rendimentos importados.',
        'Regras de isenção, alíquotas e prazos mudam com a legislação e precisam de validação tributária antes de qualquer apuração.'
    ]);

    const finite = value => typeof value === 'number' ? Number.isFinite(value) :
        (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));

    /**
     * Normaliza um registro manual. Com strict (gravação nova), vendas
     * precisam ser positivas; sem strict (leitura de registros antigos),
     * aceita vendas zero para não invalidar o histórico já salvo.
     * Retorna null quando o registro é inválido — quem chama preserva o
     * conteúdo original em vez de sobrescrever.
     */
    function normalizeRecord(record, {strict = false} = {}) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
        const classe = String(record.classe ?? '');
        const mes = String(record.mes ?? '');
        if (!CLASSES.includes(classe)) return null;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return null;
        if (![record.vendas, record.custo, record.irPago ?? 0].every(finite)) return null;
        const vendas = Number(record.vendas), custo = Number(record.custo), irPago = Number(record.irPago ?? 0);
        if (custo < 0 || irPago < 0 || vendas < 0 || (strict && vendas <= 0)) return null;
        const tempo = HOLDING_PERIODS.includes(record.tempo) ? record.tempo : 'longo_2';
        const obs = typeof record.obs === 'string' ? record.obs.slice(0, MAX_OBSERVATION_LENGTH) : '';
        const id = typeof record.id === 'number' || typeof record.id === 'string' ? record.id : null;
        return {id, classe, mes, vendas, custo, tempo, irPago, obs};
    }

    function normalizeRecords(records) {
        if (!Array.isArray(records)) return null;
        const normalized = records.map(record => normalizeRecord(record));
        return normalized.some(record => record === null) ? null : normalized;
    }

    function matchesClass(record, classFilter) {
        if (!classFilter || classFilter === 'todos') return true;
        // A aba "Ações" mostra swing e day trade juntos, como antes.
        if (classFilter === 'acoes') return record.classe === 'acoes' || record.classe === 'acoes_day';
        return record.classe === classFilter;
    }

    /**
     * Agrupa registros normalizados por mês/classe no ano e filtro dados.
     * resultadoBruto é só vendas − custo informado; não é base de cálculo.
     */
    function summarize(records, {year, classFilter = 'todos'} = {}) {
        const filtered = (records || []).filter(record =>
            (year === undefined || Number(record.mes.slice(0, 4)) === Number(year)) &&
            matchesClass(record, classFilter));
        const groups = new Map();
        for (const record of filtered) {
            const key = record.mes + ':' + record.classe;
            const group = groups.get(key) || {mes: record.mes, classe: record.classe, vendas: 0, custo: 0, irPago: 0, registros: 0};
            group.vendas += record.vendas;
            group.custo += record.custo;
            group.irPago += record.irPago;
            group.registros++;
            groups.set(key, group);
        }
        const rows = [...groups.values()]
            .sort((a, b) => a.mes.localeCompare(b.mes) || a.classe.localeCompare(b.classe))
            .map(group => ({...group, resultadoBruto: group.vendas - group.custo}));
        const totals = rows.reduce((sum, row) => ({
            vendas: sum.vendas + row.vendas, custo: sum.custo + row.custo,
            irPago: sum.irPago + row.irPago, resultadoBruto: sum.resultadoBruto + row.resultadoBruto
        }), {vendas: 0, custo: 0, irPago: 0, resultadoBruto: 0});
        return {rows, totals, recordCount: filtered.length};
    }

    /**
     * Apuração: sempre não calculada nesta base. Os campos são null (não
     * zero) para a interface nunca exibir "R$ 0,00" como se fosse devido.
     */
    function assessment(records) {
        return {
            status: 'not-calculated',
            darf: null,
            exemption: null,
            taxableBase: null,
            lossBalance: null,
            reasons: [...NOT_CALCULATED_REASONS],
            recordCount: Array.isArray(records) ? records.length : 0
        };
    }

    /** O que falta para um módulo fiscal futuro poder apurar (docs/fiscal.md). */
    function readiness(records) {
        const list = Array.isArray(records) ? records : [];
        const missing = [];
        if (!list.length) missing.push('Nenhuma venda registrada.');
        missing.push('Operações individuais datadas (aquisição e venda) por ativo, com taxas e IRRF.');
        missing.push('Saldo inicial de prejuízos compensáveis por classe/modalidade.');
        missing.push('Informes de rendimentos e notas de corretagem para conferência.');
        missing.push('Regras tributárias versionadas e validadas para o ano-calendário.');
        return {ready: false, missing};
    }

    return {CLASSES, CLASS_LABELS, HOLDING_PERIODS, MAX_OBSERVATION_LENGTH,
        normalizeRecord, normalizeRecords, matchesClass, summarize, assessment, readiness};
});
