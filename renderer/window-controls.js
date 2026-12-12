(() => {
    const api = window.api;
    const bar = document.getElementById('app-window-bar');
    if (!api || !bar) return;

    if (api.customWindowFrame) {
        // Só a classe e a barra: o offset de 38px e o app shell são
        // responsabilidade do CSS (window-controls.css). Estilos inline
        // antigos aqui tiravam a sidebar do fluxo (position:fixed),
        // fazendo-a cobrir o conteúdo e interceptar cliques, e somavam
        // outros 38px na topbar (top:38px sobre o margin-top do shell).
        document.body.classList.add('windows-custom-frame');
        bar.hidden = false;
    }

    const setMaximized = ({ maximized } = {}) => {
        document.querySelectorAll('[data-window-action="toggle-maximize"]').forEach(button => {
            const label = maximized ? 'Restaurar janela' : 'Maximizar janela';
            button.setAttribute('aria-label', label);
            button.title = label;
        });
    };

    document.querySelectorAll('[data-window-action]').forEach(button => {
        button.addEventListener('click', async () => {
            try { setMaximized(await api.windowAction(button.dataset.windowAction)); }
            catch (error) { console.error('Falha no controle da janela:', error); }
        });
    });
    bar.addEventListener('dblclick', event => {
        if (event.target.closest('button')) return;
        api.windowAction('toggle-maximize').then(setMaximized).catch(console.error);
    });
    api.onWindowState(setMaximized);
    api.windowAction('state').then(setMaximized).catch(console.error);
})();
