'use strict';
/* Fase 2, frente B: backup/restauração, conciliação de posição e base
   fiscal. Somente dados sintéticos inventados. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const Backup = require('../src/services/backup-service');
const {ConfigService} = require('../src/services/config-service');
const Position = require('../renderer/position-core');
const Fiscal = require('../renderer/fiscal-core');
const Portfolio = require('../renderer/portfolio-core');

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase2-'));
}
function writeProfile(dir, overrides = {}) {
    const profile = {
        'config.json': {is_configured: true, user_name: 'Sintético', excel_folder_path: '/tmp/extratos',
            ai_provider: 'openai', ai_api_key: 'segredo-teste', brapi_token: 'token-sintetico',
            ai_api_key_encrypted: 'Y2lwaGVyLXRleHQ=', asset_class_overrides: {TEST11: 'FIIs'}},
        'metas.json': [{id: 'renda_mensal', title: 'Renda', value_target: 500}],
        'conversations.json': {active_id: 'conv-1', conversations: [{id: 'conv-1', title: 'Oi', messages: []}]},
        'strategy.json': {current: {summary: 'Estratégia sintética', portfolio_hash: 'abc'}, history: []},
        ...overrides
    };
    for (const [name, data] of Object.entries(profile)) {
        if (data !== null) fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
    }
    return profile;
}
const rendererData = {
    theme: 'dark',
    vsa_ir_operacoes: JSON.stringify([{id: 1, classe: 'fiis', mes: '2026-01', vendas: 100, custo: 50, irPago: 5}]),
    vsa_multi_assets: JSON.stringify({rendaFixa: [], cripto: [], manualAssets: []})
};

test('backup sem senha: integridade, sem segredos e restauração completa', () => {
    const dir = tempDir(); writeProfile(dir);
    fs.writeFileSync(path.join(dir, 'quotes_cache.json'), '{"TEST11":1}');
    const backup = Backup.createBackup({dataDir: dir, renderer: rendererData, appVersion: '9.9.9'});
    assert.equal(backup.encrypted, false);
    assert.ok(!backup.text.includes('segredo-teste'));
    assert.ok(!backup.text.includes('token-sintetico'));
    assert.ok(!backup.text.includes('Y2lwaGVyLXRleHQ='));
    assert.ok(!backup.text.includes('quotes_cache'));
    assert.deepEqual(backup.summary.files, ['config.json', 'conversations.json', 'metas.json', 'strategy.json']);

    const parsed = Backup.parseBackup(backup.text);
    assert.equal(parsed.payload.renderer.theme, 'dark');
    assert.equal(parsed.payload.files['config.json'].user_name, 'Sintético');

    const target = tempDir();
    fs.writeFileSync(path.join(target, 'config.json'),
        JSON.stringify({user_name: 'Atual', ai_api_key_encrypted: 'Y3VycmVudA=='}));
    fs.writeFileSync(path.join(target, 'strategy.json'), '{"current":null,"history":[]}');
    const summary = Backup.restoreProfileFiles({dataDir: target, payload: parsed.payload});
    assert.equal(summary.credentialsPreserved, true);
    const restored = JSON.parse(fs.readFileSync(path.join(target, 'config.json'), 'utf8'));
    assert.equal(restored.user_name, 'Sintético');
    // Credencial cifrada deste computador é preservada; texto puro, nunca.
    assert.equal(restored.ai_api_key_encrypted, 'Y3VycmVudA==');
    assert.equal(restored.ai_api_key, undefined);
    assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'metas.json'), 'utf8'))[0].id, 'renda_mensal');
    assert.deepEqual(fs.readdirSync(target).filter(n => n.startsWith('.vsa-restore')), []);
});

test('backup adulterado, versão futura e formato errado são recusados', () => {
    const dir = tempDir(); writeProfile(dir);
    const backup = Backup.createBackup({dataDir: dir, renderer: rendererData});
    const tampered = backup.text.replace('Sintético', 'Adulterado');
    assert.throws(() => Backup.parseBackup(tampered), error => error.code === 'BACKUP_INTEGRITY');
    const future = JSON.parse(backup.text); future.version = 99;
    assert.throws(() => Backup.parseBackup(JSON.stringify(future)),
        error => error.code === 'BACKUP_VERSION_UNSUPPORTED');
    assert.throws(() => Backup.parseBackup('{"format":"outro"}'), /não é um backup/);
    assert.throws(() => Backup.parseBackup('não-json'), /não é um backup válido/);
    assert.throws(() => Backup.parseBackup(''), /vazio ou grande demais/);
});

test('backup com senha: AES-GCM + scrypt, senha errada/ausente recusada', () => {
    const dir = tempDir(); writeProfile(dir);
    const backup = Backup.createBackup({dataDir: dir, renderer: rendererData, password: 'senha-sintetica-forte'});
    assert.equal(backup.encrypted, true);
    assert.ok(!backup.text.includes('Sintético'));
    assert.ok(!backup.text.includes('senha-sintetica-forte'));
    const envelope = JSON.parse(backup.text);
    assert.equal(envelope.kdf.name, 'scrypt');
    assert.equal(envelope.cipher.name, 'aes-256-gcm');
    assert.throws(() => Backup.parseBackup(backup.text), error => error.code === 'BACKUP_PASSWORD_REQUIRED');
    assert.throws(() => Backup.parseBackup(backup.text, 'senha-errada-123'),
        error => error.code === 'BACKUP_DECRYPT_FAILED');
    const parsed = Backup.parseBackup(backup.text, 'senha-sintetica-forte');
    assert.equal(parsed.payload.files['metas.json'][0].value_target, 500);
    // Adulterar o ciphertext quebra a autenticação GCM.
    const tampered = JSON.parse(backup.text);
    tampered.ciphertext = Buffer.from('adulterado-adulterado').toString('base64');
    assert.throws(() => Backup.parseBackup(JSON.stringify(tampered), 'senha-sintetica-forte'),
        error => error.code === 'BACKUP_DECRYPT_FAILED');
    // Parâmetros de KDF absurdos são recusados antes de derivar.
    const dos = JSON.parse(backup.text); dos.kdf.N = 2 ** 30;
    assert.throws(() => Backup.parseBackup(JSON.stringify(dos), 'senha-sintetica-forte'), /Parâmetros/);
    assert.throws(() => Backup.createBackup({dataDir: dir, password: 'curta'}), /pelo menos|entre 8/);
});

test('backup valida allowlist do renderer e formato dos arquivos', () => {
    const dir = tempDir(); writeProfile(dir);
    assert.throws(() => Backup.createBackup({dataDir: dir, renderer: {chave_qualquer: 'x'}}), /não permitida/);
    assert.throws(() => Backup.createBackup({dataDir: dir, renderer: {vsa_ir_operacoes: '{quebrado'}}), /JSON válido/);
    assert.throws(() => Backup.createBackup({dataDir: dir, renderer: {theme: 'azul'}}), /Tema inválido/);
    assert.throws(() => Backup.createBackup({dataDir: dir, renderer: {theme: 42}}), /Valor inválido/);
    const broken = tempDir(); writeProfile(broken, {'metas.json': {nao: 'é lista'}});
    assert.throws(() => Backup.createBackup({dataDir: broken}), /metas\.json/);
    // Payload forjado com arquivo fora da allowlist não restaura.
    assert.throws(() => Backup.restoreProfileFiles({dataDir: tempDir(),
        payload: {files: {'../fora.json': {}}, renderer: {}}}), /não permitido/);
});

test('restauração remove arquivos ausentes no backup e faz rollback em falha', () => {
    const source = tempDir(); writeProfile(source, {'strategy.json': null});
    const backup = Backup.createBackup({dataDir: source, renderer: {}});
    const target = tempDir(); writeProfile(target);
    Backup.restoreProfileFiles({dataDir: target, payload: Backup.parseBackup(backup.text).payload});
    assert.equal(fs.existsSync(path.join(target, 'strategy.json')), false);

    // Falha injetada no segundo rename: perfil anterior volta inteiro.
    const victim = tempDir(); writeProfile(victim);
    const before = Object.fromEntries(fs.readdirSync(victim)
        .map(name => [name, fs.readFileSync(path.join(victim, name), 'utf8')]));
    let renames = 0;
    const flakyFs = {...fs, renameSync: (...args) => {
        if (++renames === 2) throw new Error('falha sintética de disco');
        return fs.renameSync(...args);
    }};
    assert.throws(() => Backup.restoreProfileFiles({
        dataDir: victim, payload: Backup.parseBackup(backup.text).payload, fsImpl: flakyFs
    }), error => error.code === 'BACKUP_RESTORE_FAILED');
    for (const [name, content] of Object.entries(before)) {
        assert.equal(fs.readFileSync(path.join(victim, name), 'utf8'), content, name);
    }
    assert.deepEqual(fs.readdirSync(victim).filter(n => n.startsWith('.vsa-restore')), []);
});

test('restauração interrompida é desfeita na abertura; concluída só limpa', () => {
    const dir = tempDir(); writeProfile(dir);
    const rollbackDir = path.join(dir, '.vsa-restore-rollback-sintetico');
    fs.mkdirSync(rollbackDir);
    fs.copyFileSync(path.join(dir, 'config.json'), path.join(rollbackDir, 'config.json'));
    fs.writeFileSync(path.join(rollbackDir, 'manifest.json'), JSON.stringify({
        files: [{name: 'config.json', existed: true}, {name: 'metas.json', existed: true}]
    }));
    fs.copyFileSync(path.join(dir, 'metas.json'), path.join(rollbackDir, 'metas.json'));
    // Simula queda no meio: config já trocado, metas removido.
    fs.writeFileSync(path.join(dir, 'config.json'), '{"user_name":"Parcial"}');
    fs.unlinkSync(path.join(dir, 'metas.json'));
    assert.equal(Backup.recoverInterruptedRestore(dir), 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).user_name, 'Sintético');
    assert.ok(fs.existsSync(path.join(dir, 'metas.json')));
    assert.equal(fs.existsSync(rollbackDir), false);

    const doneDir = path.join(dir, '.vsa-restore-rollback-concluido');
    fs.mkdirSync(doneDir);
    fs.writeFileSync(path.join(doneDir, 'committed'), '');
    fs.writeFileSync(path.join(dir, 'config.json'), '{"user_name":"Novo"}');
    assert.equal(Backup.recoverInterruptedRestore(dir), 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).user_name, 'Novo');
});

test('fluxo em duas fases: preparar, cancelar e confirmar', () => {
    const source = tempDir(); writeProfile(source);
    const target = tempDir();
    const service = new Backup.BackupService({dataDir: target, appVersion: '9.9.9'});
    const backup = Backup.createBackup({dataDir: source, renderer: rendererData});
    const prepared = service.prepareRestore(backup.text);
    assert.equal(prepared.renderer.theme, 'dark');
    assert.equal(fs.existsSync(path.join(target, 'config.json')), false);
    assert.equal(service.cancelRestore(prepared.id), true);
    assert.throws(() => service.commitRestore(prepared.id), /expirou/);
    const again = service.prepareRestore(backup.text);
    const summary = service.commitRestore(again.id);
    assert.deepEqual(summary.files, ['config.json', 'conversations.json', 'metas.json', 'strategy.json']);
    assert.ok(fs.existsSync(path.join(target, 'conversations.json')));
});

test('configService.reload relê o config restaurado do disco', () => {
    const dir = tempDir();
    const safeStorage = {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'gnome_libsecret',
        encryptString: value => Buffer.from('cifrado:' + value),
        decryptString: buffer => buffer.toString().replace('cifrado:', '')
    };
    const service = new ConfigService({dataDir: dir, safeStorage});
    service.saveConfig({is_configured: true, user_name: 'Antes', ai_provider: 'openai',
        ai_api_key: 'chave-sintetica', brapi_token: '', excel_folder_path: '', asset_class_overrides: {}});
    assert.equal(service.getConfig().user_name, 'Antes');
    // Restauração troca o arquivo preservando o texto cifrado.
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    stored.user_name = 'Depois';
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(stored));
    assert.equal(service.getConfig().user_name, 'Antes'); // cache
    service.reload();
    const reloaded = service.getConfig();
    assert.equal(reloaded.user_name, 'Depois');
    assert.equal(reloaded.ai_api_key, 'chave-sintetica');
});

// ---------- Conciliação de posição ----------

test('parser de posição aceita cabeçalhos variados, títulos e instituições', () => {
    const parsed = Position.parsePositionRows([
        ['Posição custodiada', ''],
        ['Código de Negociação', 'Instituição', 'Quantidade', 'Quantidade Disponível', 'Preço de fechamento'],
        ['TEST11 - FUNDO SINTÉTICO FII', 'Corretora A', '10', '8', '100,00'],
        ['TEST11 - FUNDO SINTÉTICO FII', 'Corretora B', 5, 5, 100],
        ['ABCD3F - EMPRESA SINTÉTICA', 'Corretora A', '1.000,00', '', ''],
        ['Total', '', '1015', '', '']
    ]);
    assert.equal(parsed.headersUsed.quantidade, 'Quantidade'); // total, não disponível
    assert.equal(parsed.positions.length, 3);
    assert.equal(parsed.positions[0].key, 'TEST11');
    assert.equal(parsed.positions[2].key, 'ABCD3'); // fracionário consolidado
    assert.equal(parsed.positions[2].quantity, 1000);

    const csv = Position.parsePositionText('Produto;Qtd\nWRLD11 - ETF SINTÉTICO;2,5\n');
    assert.deepEqual(csv.positions.map(p => [p.key, p.quantity]), [['WRLD11', 2.5]]);
    const tsv = Position.parsePositionText('Ativo\tSaldo\nTesouro Selic 2029\t3\n');
    assert.equal(tsv.positions[0].key, 'TESOURO SELIC 2029');
});

test('parser de posição avisa linhas ilegíveis e recusa sem cabeçalho', () => {
    const parsed = Position.parsePositionRows([
        ['Produto', 'Quantidade'],
        ['TEST11 - FUNDO', 'abc'],
        ['ABCD3 - EMPRESA', -2],
        ['EFGH4 - OUTRA', 7]
    ]);
    assert.equal(parsed.positions.length, 1);
    assert.equal(parsed.warnings.length, 2);
    assert.throws(() => Position.parsePositionRows([['Foo', 'Bar'], ['x', 1]]), /Cabeçalhos aceitos/);
    assert.throws(() => Position.parsePositionText(''), /vazio/);
});

test('conciliação classifica divergências sem alterar os dados', () => {
    const categories = {
        FIIs: {ativos: {TEST11: {quant: 15}, SUMIU11: {quant: 4}}, specialAtivos: {TEST12: {quant: 2}}},
        Ações: {ativos: {ABCD3: {quant: 1000}, NEGA3: {quant: -3}}, specialAtivos: {}}
    };
    const computed = Position.computedPositions(categories);
    const statement = Object.freeze([
        Object.freeze({key: 'TEST11', product: 'TEST11 - FUNDO', quantity: 10, institution: 'Corretora A'}),
        Object.freeze({key: 'TEST11', product: 'TEST11 - FUNDO', quantity: 5, institution: 'Corretora B'}),
        Object.freeze({key: 'ABCD3', product: 'ABCD3 - EMPRESA', quantity: 900, institution: ''}),
        Object.freeze({key: 'NOVO11', product: 'NOVO11 - FUNDO', quantity: 1, institution: ''})
    ]);
    const report = Position.reconcile(computed, statement);
    const byKey = Object.fromEntries(report.rows.map(row => [row.key, row]));
    assert.equal(byKey.TEST11.status, 'ok'); // 10 + 5 entre instituições
    assert.deepEqual(byKey.TEST11.institutions, ['Corretora A', 'Corretora B']);
    assert.equal(byKey.ABCD3.status, 'divergent');
    assert.equal(byKey.ABCD3.difference, -100);
    assert.equal(byKey.NOVO11.status, 'only-statement');
    assert.equal(byKey.SUMIU11.status, 'only-computed');
    assert.equal(byKey.TEST12.status, 'only-computed'); // direito de subscrição
    assert.equal(byKey.NEGA3.computedQuantity, -3); // venda sem histórico aparece
    assert.deepEqual(report.summary, {total: 6, ok: 1, divergent: 1, onlyStatement: 1, onlyComputed: 3});
});

test('conciliação ponta a ponta: movimentações sintéticas × planilha XLSX', () => {
    const columns = Portfolio.columns;
    const movement = [columns,
        ['Credito', '10/01/2026', 'Transferência - Liquidação', 'TEST11 - FUNDO DE INVESTIMENTO IMOBILIÁRIO FII', 'Corretora Sintética', 10, 100, 1000],
        ['Credito', '11/01/2026', 'Transferência - Liquidação', 'WRLD11 - ETF SINTÉTICO FDO INDICE', 'Corretora Sintética', 2, 150, 300]
    ];
    const ledger = Portfolio.account(movement, () => 'FIIs', () => ({type: 'normal', label: 'Normal'}), 'Todos');
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Produto', 'Instituição', 'Quantidade'],
        ['TEST11 - FUNDO DE INVESTIMENTO IMOBILIÁRIO FII', 'Corretora Sintética', 10],
        ['WRLD11 - ETF SINTÉTICO FDO INDICE', 'Corretora Sintética', 3]
    ]), 'Posição');
    const buffer = XLSX.write(workbook, {type: 'buffer', bookType: 'xlsx'});
    const read = XLSX.read(buffer, {type: 'buffer'});
    const statement = Position.parsePositionRows(
        XLSX.utils.sheet_to_json(read.Sheets['Posição'], {header: 1}));
    const report = Position.reconcile(Position.computedPositions(ledger.categories), statement.positions);
    assert.equal(report.summary.ok, 1);
    assert.equal(report.rows.find(row => row.key === 'WRLD11').difference, 1);
});

// ---------- Base fiscal ----------

test('fiscal: validação estrita na gravação e tolerante na leitura legada', () => {
    assert.equal(Fiscal.normalizeRecord({classe: 'fiis', mes: '2026-01', vendas: 100, custo: 50, irPago: 5}, {strict: true}).vendas, 100);
    assert.equal(Fiscal.normalizeRecord({classe: 'fiis', mes: '2026-01', vendas: 0, custo: 0}, {strict: true}), null);
    assert.equal(Fiscal.normalizeRecord({classe: 'fiis', mes: '2026-01', vendas: 0, custo: 0}).vendas, 0);
    assert.equal(Fiscal.normalizeRecord({classe: 'cripto', mes: '2026-01', vendas: 1, custo: 0}), null);
    assert.equal(Fiscal.normalizeRecord({classe: 'acoes', mes: '2026-13', vendas: 1, custo: 0}), null);
    assert.equal(Fiscal.normalizeRecord({classe: 'acoes', mes: '2026-01', vendas: -1, custo: 0}), null);
    assert.equal(Fiscal.normalizeRecord({classe: 'acoes', mes: '2026-01', vendas: 1, custo: 'x'}), null);
    assert.equal(Fiscal.normalizeRecords([{classe: 'acoes', mes: '2026-01', vendas: 1, custo: 0}, {quebrado: true}]), null);
    assert.equal(Fiscal.normalizeRecords('não-lista'), null);
    const long = Fiscal.normalizeRecord({classe: 'tesouro', mes: '2026-02', vendas: 10, custo: 9, tempo: 'inventado', obs: 'x'.repeat(900)});
    assert.equal(long.tempo, 'longo_2');
    assert.equal(long.obs.length, Fiscal.MAX_OBSERVATION_LENGTH);
});

test('fiscal: agrupamento por mês/classe e totais do filtro', () => {
    const records = Fiscal.normalizeRecords([
        {classe: 'acoes', mes: '2026-01', vendas: 1000, custo: 800, irPago: 10},
        {classe: 'acoes_day', mes: '2026-01', vendas: 500, custo: 600, irPago: 0},
        {classe: 'fiis', mes: '2026-01', vendas: 200, custo: 150, irPago: 5},
        {classe: 'fiis', mes: '2025-12', vendas: 999, custo: 1, irPago: 0}
    ]);
    const acoes = Fiscal.summarize(records, {year: 2026, classFilter: 'acoes'});
    assert.equal(acoes.rows.length, 2); // swing e day trade separados no grupo
    assert.equal(acoes.totals.resultadoBruto, 100);
    assert.equal(acoes.totals.irPago, 10);
    const todos = Fiscal.summarize(records, {year: 2026, classFilter: 'todos'});
    assert.equal(todos.recordCount, 3);
    assert.equal(todos.totals.vendas, 1700);
});

test('fiscal: apuração é não calculada (null, nunca zero inventado)', () => {
    const result = Fiscal.assessment([]);
    assert.equal(result.status, 'not-calculated');
    assert.equal(result.darf, null);
    assert.equal(result.exemption, null);
    assert.equal(result.taxableBase, null);
    assert.equal(result.lossBalance, null);
    assert.ok(result.reasons.length >= 3);
    const readiness = Fiscal.readiness([]);
    assert.equal(readiness.ready, false);
    assert.ok(readiness.missing.some(item => /prejuízos compensáveis/.test(item)));
});

test('UI de dados e IR não calculado estão ligados na interface', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    for (const id of ['config-panel-dados', 'btn-backup-export', 'btn-backup-restore',
        'backup-password', 'position-file', 'position-result']) {
        assert.ok(html.includes(`id="${id}"`), id);
    }
    assert.ok(html.includes('Não inclui</strong> chaves de API/token'));
    assert.ok(html.includes('id="ir-kpi-darf-mes">Não calculado'));
    assert.ok(!/Curto \(≤ 180 dias\) —/.test(html)); // sem alíquota sugerida
    for (const script of ['position-core.js', 'fiscal-core.js', 'data-ui.js']) {
        assert.ok(html.includes(`src="${script}"`), script);
    }
    const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
    for (const channel of ['backup-export', 'backup-restore-prepare', 'backup-restore-commit', 'backup-restore-cancel']) {
        assert.ok(preload.includes(channel), channel);
    }
});
