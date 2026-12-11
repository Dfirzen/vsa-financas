/* Aba "Dados" das configurações: backup/restauração do perfil e
 * conciliação com extrato de posição. A lógica testável vive em
 * src/services/backup-service.js e renderer/position-core.js; aqui só
 * há coleta do localStorage, diálogos via IPC e apresentação.
 *
 * Backup inclui: configurações (sem credenciais), metas, conversas,
 * estratégia salva e as chaves abaixo do localStorage. Não inclui
 * chaves de API/token, caches de cotações/proventos nem os extratos
 * XLSX da B3 — esses continuam sendo backup separado.
 */
(function () {
    'use strict';
    // Espelha RENDERER_KEYS de backup-service.js (o processo principal
    // valida a allowlist de novo; chave fora da lista é recusada).
    const RENDERER_KEYS = ['theme', 'assetsView', 'lastSync', 'dismissed_rights_alert',
        'vsa-analysis-v1', 'vsa-health-rules-v1', 'vsa_ir_operacoes', 'vsa_multi_assets'];
    const el = id => document.getElementById(id);
    const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g,
        c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
    const quantity = value => value === null || value === undefined ? '—' :
        Number(value).toLocaleString('pt-BR', {maximumFractionDigits: 8});

    function collectRendererData() {
        const data = {};
        for (const key of RENDERER_KEYS) {
            const value = localStorage.getItem(key);
            if (value !== null) data[key] = value;
        }
        return data;
    }

    function snapshotRendererData() {
        return Object.fromEntries(RENDERER_KEYS.map(key => [key, localStorage.getItem(key)]));
    }

    function applyRendererData(data) {
        for (const key of RENDERER_KEYS) {
            if (data && Object.prototype.hasOwnProperty.call(data, key)) localStorage.setItem(key, data[key]);
            else localStorage.removeItem(key);
        }
    }

    function setStatus(id, message) {
        const status = el(id);
        if (status) status.textContent = message;
    }

    async function exportBackup() {
        const password = el('backup-password').value;
        const confirmation = el('backup-password-confirm').value;
        if (password && password !== confirmation) {
            setStatus('backup-status', 'A confirmação da senha não confere.');
            return;
        }
        if (password && password.length < 8) {
            setStatus('backup-status', 'Use uma senha de pelo menos 8 caracteres (12 ou mais é melhor).');
            return;
        }
        setStatus('backup-status', 'Preparando backup…');
        try {
            const result = await window.api.exportBackup({renderer: collectRendererData(), password: password || null});
            if (result.canceled) { setStatus('backup-status', 'Exportação cancelada.'); return; }
            setStatus('backup-status', `Backup ${result.encrypted ? 'criptografado ' : ''}salvo em ${result.fileName}. ` +
                'Ele não contém suas chaves de API/token nem os extratos da B3.');
        } catch (error) {
            setStatus('backup-status', error.message || 'Não foi possível exportar o backup.');
        } finally {
            el('backup-password').value = '';
            el('backup-password-confirm').value = '';
        }
    }

    async function restoreBackup() {
        const password = el('backup-password').value;
        setStatus('backup-status', 'Lendo backup…');
        let prepared = null;
        try {
            prepared = await window.api.prepareRestoreBackup({password: password || null});
            if (prepared.canceled) { setStatus('backup-status', 'Restauração cancelada.'); return; }
            const when = prepared.summary.createdAt
                ? new Date(prepared.summary.createdAt).toLocaleString('pt-BR') : 'data desconhecida';
            const confirmed = window.confirm(
                `Restaurar o backup de ${when} (${prepared.fileName})?\n\n` +
                'Configurações, metas, conversas, cadastros manuais e registros de IR atuais serão substituídos. ' +
                'As chaves de API/token deste computador são preservadas. O aplicativo será recarregado ao final.');
            if (!confirmed) {
                await window.api.cancelRestoreBackup(prepared.id);
                setStatus('backup-status', 'Restauração cancelada; nada foi alterado.');
                return;
            }
            // Aplica o localStorage com snapshot: se a gravação dos
            // arquivos falhar no processo principal, desfaz aqui também.
            const snapshot = snapshotRendererData();
            try {
                applyRendererData(prepared.renderer);
                const result = await window.api.commitRestoreBackup(prepared.id);
                setStatus('backup-status', 'Backup restaurado. Recarregando o aplicativo…');
                if (result.summary && !result.summary.credentialsPreserved) {
                    window.alert('Backup restaurado. Como ele nunca contém credenciais, reconfigure suas chaves de API/token nas configurações.');
                }
                window.location.reload();
            } catch (error) {
                applyRendererData(snapshot);
                throw error;
            }
        } catch (error) {
            setStatus('backup-status', error.message || 'Não foi possível restaurar o backup.');
        } finally {
            el('backup-password').value = '';
            el('backup-password-confirm').value = '';
        }
    }

    function classifyTicker(ticker) {
        const t = String(ticker || '').toUpperCase().trim();
        if (t.endsWith('12')) return {type: 'subscricao', label: 'Direito de Subscrição'};
        if (t.endsWith('13')) return {type: 'recibo', label: 'Recibo de Subscrição'};
        if (t.endsWith('F')) return {type: 'fracao', label: 'Fração'};
        return {type: 'normal', label: 'Normal'};
    }

    function computedFromMovements() {
        if (!window.b3Data || window.b3Data.length < 2) return null;
        const ledger = window.PortfolioCore.account(window.b3Data,
            (product, ticker) => window.AssetClassifier.classify(product, ticker, window.appConfig?.asset_class_overrides || {}),
            classifyTicker, 'Todos');
        return window.PositionCore.computedPositions(ledger.categories);
    }

    async function readStatementFile(file) {
        if (file.size > 25 * 1024 * 1024) throw new Error('Arquivo maior que 25 MB.');
        if (/\.xlsx?$/i.test(file.name)) {
            const workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), {type: 'array'});
            let lastError = null;
            // Tenta cada aba: a posição pode não estar na primeira.
            for (const name of workbook.SheetNames) {
                try {
                    return window.PositionCore.parsePositionRows(
                        XLSX.utils.sheet_to_json(workbook.Sheets[name], {header: 1}));
                } catch (error) { lastError = error; }
            }
            throw lastError || new Error('Planilha vazia.');
        }
        if (/\.(csv|txt|tsv)$/i.test(file.name)) {
            return window.PositionCore.parsePositionText(await file.text());
        }
        throw new Error('Formato não suportado; use .xlsx, .xls, .csv ou .txt.');
    }

    const STATUS_LABELS = {
        'ok': 'Confere',
        'divergent': 'Quantidade divergente',
        'only-statement': 'Só no extrato de posição',
        'only-computed': 'Só nas movimentações'
    };

    async function reconcileFile(file) {
        const resultBox = el('position-result');
        try {
            const computed = computedFromMovements();
            if (!computed) {
                setStatus('position-status', 'Importe primeiro o extrato de movimentação da B3 para comparar.');
                return;
            }
            const statement = await readStatementFile(file);
            const report = window.PositionCore.reconcile(computed, statement.positions);
            const {summary} = report;
            setStatus('position-status',
                `${summary.ok} conferem · ${summary.divergent} com quantidade divergente · ` +
                `${summary.onlyStatement} só no extrato de posição · ${summary.onlyComputed} só nas movimentações. ` +
                'Nada foi alterado: confira as divergências manualmente (histórico incompleto, eventos corporativos, transferências).' +
                (statement.warnings.length ? ' Avisos: ' + statement.warnings.join(' ') : ''));
            resultBox.innerHTML = '<table class="config-override-table"><thead><tr>' +
                '<th>Ativo</th><th>Posição (extrato)</th><th>Calculado (movimentações)</th><th>Diferença</th><th>Situação</th>' +
                '</tr></thead><tbody>' + report.rows.map(row =>
                    '<tr><td>' + escapeHtml(row.product) +
                    (row.institutions.length ? '<br><small>' + escapeHtml(row.institutions.join(', ')) + '</small>' : '') +
                    '</td><td>' + quantity(row.statementQuantity) + '</td><td>' + quantity(row.computedQuantity) +
                    '</td><td>' + (row.difference === null ? '—' : quantity(row.difference)) +
                    '</td><td>' + STATUS_LABELS[row.status] + '</td></tr>').join('') +
                '</tbody></table>';
        } catch (error) {
            resultBox.innerHTML = '';
            setStatus('position-status', error.message || 'Não foi possível ler o extrato de posição.');
        }
    }

    function init() {
        el('btn-backup-export')?.addEventListener('click', exportBackup);
        el('btn-backup-restore')?.addEventListener('click', restoreBackup);
        const input = el('position-file');
        input?.addEventListener('change', async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) await reconcileFile(file);
        });
    }

    window.DataUI = {collectRendererData, RENDERER_KEYS};
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init) : init();
})();
