'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function selectionRect(start, end, bounds) {
  if (![start?.x, start?.y, end?.x, end?.y, bounds?.x, bounds?.y, bounds?.width, bounds?.height].every(Number.isFinite)) return null;
  const clampX = x => Math.round(Math.max(bounds.x, Math.min(bounds.x + bounds.width, x)));
  const clampY = y => Math.round(Math.max(bounds.y, Math.min(bounds.y + bounds.height, y)));
  const x = Math.min(clampX(start.x), clampX(end.x)), y = Math.min(clampY(start.y), clampY(end.y));
  const width = Math.abs(clampX(end.x) - clampX(start.x)), height = Math.abs(clampY(end.y) - clampY(start.y));
  return width >= 3 && height >= 3 ? { x, y, width, height } : null;
}

async function captureScreenshot(rect, consume, run = promisify(execFile)) {
  if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isInteger) || rect.width < 3 || rect.height < 3) throw new Error('Некорректная область снимка');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gpt-screenshot-'));
  const stamp = new Date().toISOString().replace('T', ' ').replace(/[:.]/g, '-').slice(0, 19);
  const filename = path.join(folder, `Снимок экрана ${stamp}.png`);
  try {
    await run('/usr/sbin/screencapture', ['-x', '-t', 'png', `-R${rect.x},${rect.y},${rect.width},${rect.height}`, filename], { timeout: 15000, maxBuffer: 1048576 });
    await fs.chmod(filename, 0o600);
    const bytes = await fs.readFile(filename);
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Не удалось получить изображение экрана');
    return await consume(filename);
  } catch (error) {
    if (error.code === 'ENOENT' || error.stderr || error.killed) throw new Error('Снимок не получен. Проверьте разрешение GPT Chat на запись экрана в настройках macOS.');
    throw error;
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
}

class RegionSelector {
  constructor({ BrowserWindow, screen, ipcMain, globalShortcut, pauseCursor }) { Object.assign(this, { BrowserWindow, screen, ipcMain, globalShortcut, pauseCursor }); }
  cancel() { this.finish?.(null); }
  async select() {
    if (this.finish) { this.cancel(); return null; }
    const displays = this.screen.getAllDisplays().map(d => d.bounds);
    const x = Math.min(...displays.map(d => d.x)), y = Math.min(...displays.map(d => d.y));
    const bounds = { x, y, width: Math.max(...displays.map(d => d.x + d.width)) - x, height: Math.max(...displays.map(d => d.y + d.height)) - y };
    const overlay = new this.BrowserWindow({ ...bounds, frame: false, transparent: true, backgroundColor: '#00000000', show: false, focusable: false, acceptFirstMouse: true, hasShadow: false, skipTaskbar: true, resizable: false, movable: false, enableLargerThanScreen: true, webPreferences: { preload: path.join(__dirname, 'selection-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    this.window = overlay; this.pauseCursor(true);
    let timer, handler, escapeRegistered = false;
    try {
      overlay.setContentProtection(true); overlay.setAlwaysOnTop(true, 'screen-saver', 2);
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      overlay.webContents.on('will-navigate', event => event.preventDefault());
      const result = new Promise(resolve => {
        this.finish = resolve;
        handler = (event, points) => {
          if (event.sender !== overlay.webContents || event.senderFrame !== overlay.webContents.mainFrame) return;
          if (!points) return resolve(null);
          const origin = overlay.getBounds();
          const rect = selectionRect({ x: origin.x + points.start?.x, y: origin.y + points.start?.y }, { x: origin.x + points.end?.x, y: origin.y + points.end?.y }, bounds);
          resolve(rect);
        };
        this.ipcMain.on('screenshot:selection', handler);
        overlay.once('closed', () => resolve(null));
        timer = setTimeout(() => resolve(null), 45000);
      });
      escapeRegistered = this.globalShortcut.register('Escape', () => this.cancel());
      if (!escapeRegistered) throw new Error('Не удалось включить отмену выделения по Escape');
      await overlay.loadFile('selection.html');
      overlay.setBounds(bounds); overlay.showInactive();
      return await result;
    } finally {
      clearTimeout(timer); if (handler) this.ipcMain.removeListener('screenshot:selection', handler);
      if (escapeRegistered) this.globalShortcut.unregister('Escape');
      this.finish = null; this.window = null;
      if (!overlay.isDestroyed()) { overlay.hide(); overlay.destroy(); }
      this.pauseCursor(false);
    }
  }
}
module.exports = { captureScreenshot, RegionSelector, selectionRect };
