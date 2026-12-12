/**
 * Electron Main Process
 * Creates the native desktop window and initializes all backend services.
 */
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { registerIpcHandlers } = require('./src/ipc-handlers');
const { autoUpdater } = require('electron-updater');
const {assertTrustedSender, validateThemeSource} = require('./src/ipc-security');
const {validateExternalUrl} = require('./src/services/external-links');
const {updaterSupport, usesCustomWindowFrame} = require('./src/platform');

let updaterConfigured = false;
let updateDownloaded = false;
function setupAutoUpdater() {
    if (updaterConfigured || !updaterSupport({isPackaged: app.isPackaged}).supported) return;
    updaterConfigured = true;
    const send = (channel, payload) => {
        const window = mainWindow;
        if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
    };

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    // Iniciar verificação 3 segundos após app abrir
    setTimeout(() => {
        autoUpdater.checkForUpdates().catch(err => console.error('Erro silencioso ao checar update:', err));
    }, 3000);

    // Verificar novamente a cada 4 horas
    setInterval(() => {
        autoUpdater.checkForUpdates().catch(err => console.error('Erro silencioso ao checar update:', err));
    }, 4 * 60 * 60 * 1000);

    // Eventos
    autoUpdater.on('checking-for-update', () => {
        console.log('Verificando atualizações...');
    });

    autoUpdater.on('update-available', (info) => {
        send('updater:update-available', info);
    });

    autoUpdater.on('update-not-available', (info) => {
        send('updater:update-not-available', info);
    });

    autoUpdater.on('error', (err) => {
        console.error('Erro no autoUpdater:', err);
        send('updater:error', 'Não foi possível verificar atualizações.');
    });

    autoUpdater.on('download-progress', (progressObj) => {
        send('updater:download-progress', progressObj.percent);
    });

    autoUpdater.on('update-downloaded', (info) => {
        updateDownloaded = true;
        send('updater:update-downloaded', info);
    });
}

// Prevent multiple instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
}

let mainWindow = null;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1024,
        minHeight: 700,
        frame: !usesCustomWindowFrame(),
        icon: path.join(__dirname, 'Icone.png'),
        title: 'V S & A',
        backgroundColor: '#15191C', // Match app background for instant paint
        show: false, // Don't show until ready
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    // Remove default menu bar
    Menu.setApplicationMenu(null);

    // Load the renderer HTML
    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    mainWindow.webContents.setWindowOpenHandler(({url}) => {
        try { shell.openExternal(validateExternalUrl(url)); } catch (_) { /* denied */ }
        return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', event => event.preventDefault());
    const sendWindowState = () => mainWindow?.webContents.send('window:state', { maximized: mainWindow.isMaximized() });
    mainWindow.on('maximize', sendWindowState);
    mainWindow.on('unmaximize', sendWindowState);

    // Show window when content is ready (prevents white flash)
    mainWindow.once('ready-to-show', () => {
        mainWindow.show();
        setupAutoUpdater();
    });

    // Handle window close
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

// Register IPC handlers before window creation
app.whenReady().then(() => {
    registerIpcHandlers();

    ipcMain.handle('window:action', (event, action) => {
        assertTrustedSender(event);
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || win !== mainWindow || !['minimize', 'toggle-maximize', 'close', 'state'].includes(action)) return null;
        if (action === 'minimize') win.minimize();
        if (action === 'toggle-maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
        if (action === 'close') win.close();
        return { maximized: win.isMaximized() };
    });

    // --- Version & Changelog IPC ---
    ipcMain.handle('get-app-version', (event) => {
        assertTrustedSender(event);
        return app.getVersion();
    });

    ipcMain.handle('read-changelog', (event) => {
        assertTrustedSender(event);
        try {
            const changelogPath = path.join(__dirname, 'CHANGELOG.md');
            if (fs.existsSync(changelogPath)) {
                return fs.readFileSync(changelogPath, 'utf-8');
            }
            return '# Changelog\n\nNenhum changelog disponível.';
        } catch (e) {
            return '# Changelog\n\nErro ao ler changelog.';
        }
    });

    // --- Theme Source IPC (nativeTheme) ---
    ipcMain.handle('set-theme-source', (event, source) => {
        assertTrustedSender(event);
        nativeTheme.themeSource = validateThemeSource(source);
        return nativeTheme.shouldUseDarkColors;
    });

    ipcMain.handle('get-system-theme', (event) => {
        assertTrustedSender(event);
        return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    });

    ipcMain.on('updater:quit-and-install', (event) => {
        assertTrustedSender(event);
        if (updateDownloaded && updaterSupport({isPackaged: app.isPackaged}).supported) autoUpdater.quitAndInstall();
    });

    ipcMain.handle('updater:check', async (event) => {
        assertTrustedSender(event);
        const support = updaterSupport({isPackaged: app.isPackaged});
        if (!support.supported) return { error: support.reason };
        try {
            await autoUpdater.checkForUpdates();
            return { success: true };
        } catch (_) {
            return { error: 'Não foi possível verificar atualizações.' };
        }
    });

    createWindow();
}).catch(error => {
    dialog.showErrorBox('Não foi possível iniciar o VS&A', error.message + '\nOs arquivos de dados foram preservados.');
    app.quit();
});

// Handle second instance (focus existing window)
app.on('second-instance', () => {
    if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    }
});

// Quit when all windows are closed (Windows behavior)
app.on('window-all-closed', () => {
    app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});
