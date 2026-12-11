'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let pkg = {
  version: '2.0.0',
  productName: '도큐스튜디오 (DocuStudio)',
  description: '올인원 문서 오피스',
  build: {}
};

try {
  pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
} catch (err) {
  console.error('[Main] package.json 로드 실패:', err.message);
}

const APP_VERSION = app.isPackaged ? app.getVersion() : (pkg.version || app.getVersion());
const APP_TITLE = `도큐스튜디오 (DocuStudio) - 올인원 문서 오피스 v${APP_VERSION}`;

// package.json의 publish 설정에서 Releases URL 자동 추출
const publishCfg = (pkg.build && Array.isArray(pkg.build.publish) && pkg.build.publish[0]) || {};
const RELEASES_URL = (publishCfg.owner && publishCfg.repo)
  ? `https://github.com/${publishCfg.owner}/${publishCfg.repo}/releases/latest`
  : '';

let mainWindow = null;
let autoUpdater = null;

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    title: APP_TITLE,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(APP_TITLE);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;

  try {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = null;

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking' });
    });

    autoUpdater.on('update-available', (info) => {
      sendUpdateStatus({
        state: 'available',
        version: info.version,
        canAutoInstall: process.platform === 'win32',
        releaseUrl: RELEASES_URL
      });
    });

    autoUpdater.on('update-not-available', () => {
      sendUpdateStatus({ state: 'latest', version: APP_VERSION });
    });

    autoUpdater.on('download-progress', (prog) => {
      sendUpdateStatus({
        state: 'downloading',
        percent: Math.round(prog.percent || 0)
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      sendUpdateStatus({ state: 'downloaded', version: info.version });
    });

    autoUpdater.on('error', (err) => {
      // Private 저장소 404/401 또는 오프라인 오류는 사용자 배너로 띄우지 않고 조용히 처리
      console.warn('[AutoUpdater] 무시된 오류:', err && err.message ? err.message : err);
      sendUpdateStatus({ state: 'silent-error' });
    });

    // 앱 실행 4초 뒤 자동으로 최신 버전 확인
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 4000);
  } catch (err) {
    console.warn('[AutoUpdater] 초기화 건너뜀:', err.message);
  }
}

// IPC: 수동 업데이트 확인
ipcMain.handle('updater:check', async () => {
  if (!app.isPackaged || !autoUpdater) {
    return { ok: false, reason: '설치된 정식 빌드 앱에서만 업데이트 확인이 가능합니다.' };
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    const latestVer = result && result.updateInfo ? result.updateInfo.version : APP_VERSION;
    return { ok: true, latestVersion: latestVer, currentVersion: APP_VERSION };
  } catch (err) {
    return { ok: false, reason: '업데이트 서버에 연결할 수 없습니다. (저장소가 Public인지 확인해 주세요)' };
  }
});

// IPC: 업데이트 다운로드 (Windows는 자동 다운로드, 미서명 macOS는 릴리스 페이지 열기)
ipcMain.handle('updater:download', async () => {
  if (process.platform === 'darwin') {
    if (RELEASES_URL) await shell.openExternal(RELEASES_URL);
    return { ok: true, external: true };
  }
  if (!autoUpdater) return { ok: false };
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    if (RELEASES_URL) await shell.openExternal(RELEASES_URL);
    return { ok: false, reason: err.message };
  }
});

// IPC: 다운로드 완료 후 즉시 재시작 & 덮어쓰기 설치
ipcMain.handle('updater:install', () => {
  if (autoUpdater) {
    autoUpdater.quitAndInstall(false, true);
  }
});

// IPC: 앱 메타데이터(단일 버전 기준) 제공
ipcMain.handle('app:get-meta', () => ({
  name: '도큐스튜디오 (DocuStudio)',
  subtitle: '올인원 문서 오피스',
  version: APP_VERSION,
  platform: process.platform,
  electronVersion: process.versions.electron,
  isPackaged: app.isPackaged,
  releasesUrl: RELEASES_URL
}));

// IPC: 파일 저장 대화상자
ipcMain.handle('dialog:save-file', async (_event, payload) => {
  try {
    const { defaultName, filters, base64Data } = payload || {};
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '파일 저장',
      defaultPath: defaultName || 'document',
      filters: Array.isArray(filters) ? filters : [{ name: 'All Files', extensions: ['*'] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, Buffer.from(base64Data, 'base64'));
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    return { canceled: false, error: err.message || '파일 저장 중 오류가 발생했습니다.' };
  }
});

// IPC: 파일 열기 대화상자
ipcMain.handle('dialog:open-file', async (_event, options) => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '문서 열기',
      properties: ['openFile'],
      filters: (options && options.filters) || [
        { name: '지원 문서', extensions: ['pdf', 'hwpx', 'docx', 'xlsx', 'csv'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const filePath = result.filePaths[0];
    const data = fs.readFileSync(filePath);
    return {
      canceled: false,
      filePath,
      fileName: path.basename(filePath),
      base64Data: data.toString('base64')
    };
  } catch (err) {
    return { canceled: false, error: err.message || '파일 열기 중 오류가 발생했습니다.' };
  }
});

app.whenReady().then(() => {
  createMainWindow();
  setupAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
