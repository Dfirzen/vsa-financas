/* Pure navigation model shared by renderer/script.js and node:test.
   Extracted from the screen-switching code (Fase 2, frente A): it decides
   which sidebar item is highlighted, which item carries aria-current and
   what the page header says, without touching the DOM. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.VsaNavigation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const PAGE_TITLES = {
        'visao-executiva': {title: 'Visão Executiva', subtitle: 'Cockpit Patrimonial Consolidado'},
        'saude-carteira': {title: 'Saúde da Carteira', subtitle: 'Concentração, renda e qualidade dos dados'},
        'visao-geral': {title: 'Fundos Imobiliários', subtitle: 'Construção de Renda Passiva e Proventos (FIIs)'},
        'screen-acoes': {title: 'Ações', subtitle: 'Carteira de Ações e Empresas Brasileiras'},
        'screen-etfs': {title: 'ETFs', subtitle: 'Fundos de Índice Nacionais e Globais'},
        'screen-renda-fixa': {title: 'Renda Fixa', subtitle: 'Tesouro Direto, CDBs e Títulos Públicos'},
        'screen-cripto': {title: 'Criptomoedas', subtitle: 'Ativos Digitais e Criptoeconomia'},
        'proventos': {title: 'Proventos de FIIs', subtitle: 'Histórico de Dividendos e Rendimentos Mensais'},
        'patrimonio': {title: 'Evolução Patrimonial', subtitle: 'Histórico de Aportes e Valor Aplicado'},
        'rentabilidade': {title: 'Rentabilidade de FIIs', subtitle: 'Performance e Ganho de Capital'},
        'metas': {title: 'Metas Financeiras', subtitle: 'Planejamento e Independência Financeira'},
        'analise': {title: 'Análise da Carteira', subtitle: 'Resultados e metas com a Kaguya'},
        'simulador': {title: 'Simulador de Aportes', subtitle: 'Explore cenários com suas próprias premissas'},
        'ir-control': {title: 'Imposto de Renda', subtitle: 'Apuração Mensal de Ganhos de Capital e DARF'}
    };

    const FII_SCREENS = ['visao-geral', 'proventos', 'patrimonio', 'rentabilidade'];

    const FII_SUBTITLES = {
        'visao-geral': 'Resumo da Carteira, Posições e Foco na Construção',
        'proventos': 'Proventos Recebidos, Calendário e Histórico de Rendimentos',
        'patrimonio': 'Evolução Patrimonial e Histórico de Aportes',
        'rentabilidade': 'Rentabilidade Individual e Ganho de Capital por Ativo'
    };

    const SCREEN_IDS = Object.keys(PAGE_TITLES);

    function isFiiScreen(targetId) {
        return FII_SCREENS.includes(targetId);
    }

    /* Returns null for an unknown target so callers keep the current screen
       instead of blanking the app. activeNav is the sidebar data-target to
       highlight (the FII group entry for every FII sub-screen), while
       currentNav is the exact screen for aria-current. */
    function resolveNavigation(targetId) {
        if (!targetId || !PAGE_TITLES[targetId]) return null;
        const fii = isFiiScreen(targetId);
        return {
            targetId,
            isFiiScreen: fii,
            activeNav: fii ? 'visao-geral' : targetId,
            currentNav: targetId,
            openInvestmentsGroup: fii,
            title: fii ? 'Fundos Imobiliários' : PAGE_TITLES[targetId].title,
            subtitle: fii
                ? (FII_SUBTITLES[targetId] || 'Construção de Renda Passiva e Proventos (FIIs)')
                : PAGE_TITLES[targetId].subtitle,
            announce: PAGE_TITLES[targetId].title
        };
    }

    return {PAGE_TITLES, FII_SCREENS, FII_SUBTITLES, SCREEN_IDS, isFiiScreen, resolveNavigation};
});
