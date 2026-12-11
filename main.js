'use strict';

const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let pkg = { version: '0.0.0', productName: '도큐스튜디오 (DocuStudio)', description: '올인원 문서 오피스' };
try {
  pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
} catch (err) {
  console.error('[Main] package.json 로드 실패:', err.message);
}

const APP_VERSION = app.isPackaged ? app.getVersion() : (pkg.version || app.getVersion());
const APP_TITLE = `도큐스튜디오 (DocuStudio) - 올인원 문서 오피스 v${APP_VERSION}`;

let mainWindow = null;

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

/**
 * Private GitHub 저장소의 releases.atom 404 인증 에러가
 * 사용자 화면에 노출되지 않도록 기본적으로 자동 업데이트를 비활성화합니다.
 * 공개 릴리스 서버 운영 시에만 DOCUSTUDIO_AUTO_UPDATE=1 환경변수로 활성화하세요.
 */
function setupSafeAutoUpdater() {
  if (!app.isPackaged || process.env.DOCUSTUDIO_AUTO_UPDATE !== '1') {
    return;
  }
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.logger = null;

    autoUpdater.on('error', (err) => {
      // 404/401 등 Private 저장소 또는 네트워크 오류는 사용자 배너로 절대 띄우지 않고 내부 로그만 기록
      console.warn('[AutoUpdater] 업데이트 확인 생략(조용한 폴백):', err && err.message ? err.message : err);
    });

    autoUpdater.checkForUpdates().catch((err) => {
      console.warn('[AutoUpdater] checkForUpdates 무시됨:', err && err.message ? err.message : err);
    });
  } catch (err) {
    console.warn('[AutoUpdater] 모듈 초기화 건너뜀:', err.message);
  }
}

// IPC: 앱 메타데이터(단일 버전 기준) 제공
ipcMain.handle('app:get-meta', () => ({
  name: '도큐스튜디오 (DocuStudio)',
  subtitle: '올인원 문서 오피스',
  version: APP_VERSION,
  platform: process.platform,
  electronVersion: process.versions.electron,
  isPackaged: app.isPackaged
}));

// IPC: 바이너리/텍스트 파일 네이티브 저장
ipcMain.handle('dialog:save-file', async (_event, payload) => {
  try {
    const { defaultName, filters, base64Data } = payload || {};
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '파일 저장',
      defaultPath: defaultName || 'document',
      filters: Array.isArray(filters) ? filters : [{ name: 'All Files', extensions: ['*'] }]
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const buffer = Buffer.from(base64Data, 'base64');
    fs.writeFileSync(result.filePath, buffer);
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    return { canceled: false, error: err.message || '파일 저장 중 오류가 발생했습니다.' };
  }
});

// IPC: 파일 열기 (필요 시 네이티브 경로/버퍼 읽기)
ipcMain.handle('dialog:open-file', async (_event, options) => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '문서 열기',
      properties: ['openFile'],
      filters: (options && options.filters) || [
        { name: '지원 문서', extensions: ['pdf', 'hwpx', 'docx', 'xlsx', 'html', 'txt'] }
      ]
    });

    if (result.canceled || !result.filePaths.length) {
      return { canceled: true };
    }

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
  setupSafeAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
