(() => {
    const api = window.api;
    const bar = document.getElementById('app-window-bar');
    if (!api || !bar) return;

    if (api.customWindowFrame) {
        document.body.classList.add('windows-custom-frame');
        bar.hidden = false;
        const sidebar = document.querySelector('.app-sidebar');
        const topbar = document.querySelector('.app-topbar');
        if (sidebar) {
            sidebar.style.setProperty('position', 'fixed', 'important');
            sidebar.style.setProperty('left', '0', 'important');
            sidebar.style.setProperty('top', '38px', 'important');
            sidebar.style.setProperty('height', 'calc(100vh - 38px)', 'important');
            sidebar.style.setProperty('max-height', 'calc(100vh - 38px)', 'important');
            sidebar.style.setProperty('transform', 'none', 'important');
            sidebar.style.setProperty('min-height', '0', 'important');
            sidebar.style.setProperty('align-self', 'flex-start', 'important');
            sidebar.style.setProperty('transition', 'none', 'important');
        }
        if (topbar) topbar.style.setProperty('top', '38px', 'important');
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
