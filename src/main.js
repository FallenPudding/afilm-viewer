const { app, BrowserWindow, dialog, ipcMain, nativeImage } = require('electron');
const { createHash } = require('node:crypto');
const fsSync = require('node:fs');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const startupDiagnosticsEnabled = process.env.AFILM_DIAGNOSTICS === '1';
const startupDiagnosticsPath = process.env.AFILM_DIAGNOSTICS_PATH || path.join(
  process.env.HOME || require('node:os').tmpdir(),
  'Library', 'Logs', 'AFilm Viewer', 'startup-diagnostics.log'
);

function writeStartupDiagnostic(event, detail = '') {
  if (!startupDiagnosticsEnabled) return;
  try {
    fsSync.mkdirSync(path.dirname(startupDiagnosticsPath), { recursive: true });
    const suffix = detail ? ` ${String(detail).replace(/\s+/g, ' ').trim()}` : '';
    fsSync.appendFileSync(startupDiagnosticsPath, `${new Date().toISOString()} ${event}${suffix}\n`, 'utf8');
  } catch {}
}

if (startupDiagnosticsEnabled) {
  writeStartupDiagnostic('main-module-loaded', `platform=${process.platform} arch=${process.arch} electron=${process.versions.electron} node=${process.versions.node}`);
  process.on('uncaughtException', (error) => {
    writeStartupDiagnostic('uncaught-exception', error?.stack || error?.message || error);
    app.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    writeStartupDiagnostic('unhandled-rejection', reason?.stack || reason?.message || reason);
    app.exit(1);
  });
  app.on('will-quit', () => writeStartupDiagnostic('will-quit'));
  app.on('quit', (_event, exitCode) => writeStartupDiagnostic('quit', `exitCode=${exitCode}`));
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.cr3']);
const RAW_EXTENSIONS = new Set(['.cr3']);
let mainWindow;
const approvedImageFolders = new Set();
let rawWorkerPool;
let rawWorkerPoolPromise;
let copyHistoryCache;

const pathKey = (filePath) => path.resolve(filePath).toLowerCase();
const isApprovedImage = (filePath, extensions = IMAGE_EXTENSIONS) => {
  const resolved = path.resolve(filePath);
  return approvedImageFolders.has(pathKey(path.dirname(resolved))) && extensions.has(path.extname(resolved).toLowerCase());
};

async function getCopyHistory() {
  if (copyHistoryCache) return copyHistoryCache;
  try {
    const historyPath = path.join(app.getPath('userData'), 'copy-history.json');
    const parsed = JSON.parse(await fs.readFile(historyPath, 'utf8'));
    copyHistoryCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    copyHistoryCache = {};
  }
  return copyHistoryCache;
}

async function saveCopyHistory(history) {
  const historyPath = path.join(app.getPath('userData'), 'copy-history.json');
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  const temporaryPath = `${historyPath}.tmp`;
  await fs.writeFile(temporaryPath, JSON.stringify(history), 'utf8');
  await fs.rename(temporaryPath, historyPath);
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function encodeWebJpeg(sourcePath) {
  const image = nativeImage.createFromPath(sourcePath);
  if (image.isEmpty()) throw new Error('This JPEG could not be opened for web conversion.');
  const { width, height } = image.getSize();
  if (!width || !height) throw new Error('Image dimensions are unavailable.');
  const scale = Math.min(1, 2000 / Math.max(width, height));
  const resized = scale < 1
    ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' })
    : image;
  const targetLimit = 700 * 1024;
  let data;
  for (const quality of [88, 82, 76, 70, 64, 58, 52, 46, 40]) {
    data = resized.toJPEG(quality);
    if (data.length <= targetLimit) break;
  }
  return { data, overLimit: data.length > targetLimit };
}

async function writeConvertedImage(data, destinationFolder, fileName) {
  const extension = path.extname(fileName);
  const stem = path.basename(fileName, extension);
  let output = path.join(destinationFolder, fileName);
  let suffix = 1;
  while (await pathExists(output)) {
    const existing = await fs.readFile(output);
    if (existing.equals(data)) return { targetPath: output, skipped: true };
    output = path.join(destinationFolder, `${stem} (${suffix})${extension}`);
    suffix += 1;
  }
  await fs.writeFile(output, data, { flag: 'wx' });
  return { targetPath: output, skipped: false };
}

async function openRawFile(filePath) {
  if (!rawWorkerPoolPromise) {
    rawWorkerPoolPromise = import('flashraw/worker').then(({ createWorkerPool }) => {
      rawWorkerPool = createWorkerPool({ size: 2 });
      return rawWorkerPool;
    });
  }
  const pool = await rawWorkerPoolPromise;
  return pool.open(filePath);
}

function createWindow() {
  writeStartupDiagnostic('creating-browser-window');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 920,
    minHeight: 680,
    backgroundColor: '#f5f7fb',
    title: 'AFilm Viewer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  writeStartupDiagnostic('browser-window-created');
  mainWindow.webContents.on('did-finish-load', () => writeStartupDiagnostic('renderer-finished-load'));
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    writeStartupDiagnostic('renderer-load-failed', `code=${errorCode} description=${errorDescription} url=${validatedURL}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeStartupDiagnostic('renderer-process-gone', JSON.stringify(details));
  });
  mainWindow.on('closed', () => writeStartupDiagnostic('browser-window-closed'));
  mainWindow.loadFile(path.join(__dirname, 'index.html')).catch((error) => {
    writeStartupDiagnostic('load-file-rejected', error?.stack || error?.message || error);
  });
}

app.whenReady().then(() => {
  writeStartupDiagnostic('app-ready');
  app.setAppUserModelId('com.afilm.viewer');

  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('folder:choose', async (_event, title, previousFolder) => {
    let defaultPath = app.getPath('pictures');
    if (typeof previousFolder === 'string' && previousFolder) {
      const previousParent = path.dirname(path.resolve(previousFolder));
      try {
        if ((await fs.stat(previousParent)).isDirectory()) defaultPath = previousParent;
      } catch {}
    }
    try {
      if (!(await fs.stat(defaultPath)).isDirectory()) defaultPath = app.getPath('home');
    } catch {
      defaultPath = app.getPath('home');
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openDirectory'],
      defaultPath
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('images:list', async (_event, folder) => {
    if (!folder || typeof folder !== 'string') throw new Error('Choose a source folder first.');
    const resolved = path.resolve(folder);
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    approvedImageFolders.add(pathKey(resolved));
    const images = [];
    for (const entry of entries) {
      if (!entry.isFile() || !IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      const fullPath = path.join(resolved, entry.name);
      const stat = await fs.stat(fullPath);
      images.push({
        name: entry.name,
        path: fullPath,
        folder: resolved,
        url: pathToFileURL(fullPath).href,
        raw: RAW_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
        size: stat.size,
        modified: stat.mtimeMs
      });
    }
    return images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  });

  ipcMain.handle('images:exif', async (_event, filePath) => {
    if (typeof filePath !== 'string') return null;
    const resolved = path.resolve(filePath);
    if (!isApprovedImage(resolved)) return null;
    try {
      if (RAW_EXTENSIONS.has(path.extname(resolved).toLowerCase())) {
        const raw = await openRawFile(resolved);
        try {
          const meta = raw.metadata;
          return {
            Make: meta.camera?.make || meta.camera?.canonicalMake,
            Model: meta.camera?.model || meta.camera?.name,
            LensModel: meta.lens?.model,
            DateTimeOriginal: meta.captureTime,
            ExposureTime: meta.exposure?.exposureTime,
            FNumber: meta.exposure?.fNumber,
            ISO: meta.exposure?.iso,
            FocalLength: meta.exposure?.focalLength,
            ImageWidth: meta.width,
            ImageHeight: meta.height
          };
        } finally {
          await raw.close();
        }
      }
      const { default: exifr } = await import('exifr');
      const tags = await exifr.parse(resolved, [
        'Make', 'Model', 'DateTimeOriginal', 'CreateDate', 'ExposureTime',
        'FNumber', 'ISO', 'FocalLength', 'LensModel', 'ImageWidth', 'ImageHeight'
      ]);
      if (!tags) return null;
      return Object.fromEntries(Object.entries(tags).filter(([, value]) => value !== undefined && value !== null && value !== ''));
    } catch {
      return null;
    }
  });

  ipcMain.handle('images:thumbnail', async (_event, filePath) => {
    if (typeof filePath !== 'string') return null;
    const resolved = path.resolve(filePath);
    if (!isApprovedImage(resolved)) return null;
    try {
      if (RAW_EXTENSIONS.has(path.extname(resolved).toLowerCase())) {
        const raw = await openRawFile(resolved);
        try {
          const preview = await raw.preview();
          if (!preview?.data) return null;
          const thumbnail = nativeImage.createFromBuffer(Buffer.from(preview.data)).resize({ width: 360 });
          return thumbnail.isEmpty() ? null : {
            src: `data:image/jpeg;base64,${thumbnail.toJPEG(78).toString('base64')}`,
            orientation: preview.orientation || raw.metadata.orientation || 1
          };
        } finally {
          await raw.close();
        }
      }
      const thumbnail = await nativeImage.createThumbnailFromPath(resolved, { width: 360, height: 270 });
      return thumbnail.isEmpty() ? null : thumbnail.toDataURL();
    } catch {
      return null;
    }
  });

  ipcMain.handle('images:raw-preview', async (_event, filePath) => {
    if (typeof filePath !== 'string') return null;
    const resolved = path.resolve(filePath);
    if (!isApprovedImage(resolved, RAW_EXTENSIONS)) return null;
    try {
      const raw = await openRawFile(resolved);
      try {
        const preview = await raw.preview();
        if (!preview?.data || !preview.mimeType) return null;
        return {
          src: `data:${preview.mimeType};base64,${Buffer.from(preview.data).toString('base64')}`,
          orientation: preview.orientation || raw.metadata.orientation || 1
        };
      } finally {
        await raw.close();
      }
    } catch {
      return null;
    }
  });

  ipcMain.handle('images:copied-status', async (_event, { files, destination }) => {
    if (!Array.isArray(files) || typeof destination !== 'string') return [];
    const dest = path.resolve(destination);
    const records = (await getCopyHistory())[pathKey(dest)] || {};
    const copied = [];
    for (const filePath of files) {
      if (typeof filePath !== 'string') continue;
      const source = path.resolve(filePath);
      if (!isApprovedImage(source)) continue;
      const record = records[pathKey(source)];
      if (!record) continue;
      try {
        const [sourceStat, targetStat] = await Promise.all([fs.stat(source), fs.stat(record.targetPath)]);
        if (sourceStat.size === record.sourceSize && sourceStat.mtimeMs === record.sourceModified && targetStat.size === record.targetSize && targetStat.mtimeMs === record.targetModified) copied.push(source);
      } catch {}
    }
    return copied;
  });

  ipcMain.handle('images:copy', async (event, { files, destination, copyMode = 'original' }) => {
    if (!Array.isArray(files) || !destination || !approvedImageFolders.size) throw new Error('Choose images and a destination folder.');
    const dest = path.resolve(destination);
    const mode = copyMode === 'web' ? 'web' : 'original';
    await fs.access(dest);
    const total = files.length;
    const results = [];
    const history = await getCopyHistory();
    const destKey = pathKey(dest);
    const records = history[destKey] || (history[destKey] = {});
    let historyChanged = false;

    for (let index = 0; index < total; index += 1) {
      const source = path.resolve(files[index]);
      const originalName = path.basename(source);
      try {
        if (!IMAGE_EXTENSIONS.has(path.extname(originalName).toLowerCase())) throw new Error('Unsupported image type.');
        if (!isApprovedImage(source)) throw new Error('This file is outside the selected source folders.');
        if (pathKey(path.dirname(source)) === pathKey(dest)) throw new Error('The destination must be different from every source folder.');
        const stat = await fs.stat(source);
        if (!stat.isFile()) throw new Error('This file is no longer available.');

        const sourceKey = pathKey(source);
        const previous = records[sourceKey];
        const extension = path.extname(originalName).toLowerCase();
        const convertThisFile = mode === 'web' && ['.jpg', '.jpeg'].includes(extension);
        let handledByHistory = false;
        let skipped = false;
        let webOverLimit = false;
        let output;
        const previousMode = previous?.mode || 'original';
        const sourceUnchanged = previous && previousMode === mode && previous.sourceSize === stat.size && previous.sourceModified === stat.mtimeMs;
        if (sourceUnchanged) {
          try {
            const targetStat = await fs.stat(previous.targetPath);
            if (targetStat.size === previous.targetSize && targetStat.mtimeMs === previous.targetModified) {
              output = previous.targetPath;
              handledByHistory = true;
              skipped = true;
            }
          } catch {}
        }

        let record = sourceUnchanged ? { ...previous } : {};
        if (!handledByHistory && convertThisFile) {
          const converted = encodeWebJpeg(source);
          const writeResult = await writeConvertedImage(converted.data, dest, originalName);
          output = writeResult.targetPath;
          skipped = writeResult.skipped;
          webOverLimit = converted.overLimit;
        } else if (!handledByHistory) {
          const sourceExtension = path.extname(originalName);
          const stem = path.basename(originalName, sourceExtension);
          output = path.join(dest, originalName);
          let suffix = 1;
          let matchedExisting = false;
          let sourceHash;
          while (await pathExists(output)) {
            const existingStat = await fs.stat(output);
            if (existingStat.size === stat.size) {
              sourceHash ||= await hashFile(source);
              if (sourceHash === await hashFile(output)) {
                matchedExisting = true;
                break;
              }
            }
            output = path.join(dest, `${stem} (${suffix})${extension}`);
            suffix += 1;
          }
          if (matchedExisting) {
            skipped = true;
          } else {
            await fs.copyFile(source, output, 1);
          }
        }
        const targetStat = await fs.stat(output);
        record = {
          ...record,
          targetPath: output,
          sourceSize: stat.size,
          sourceModified: stat.mtimeMs,
          targetSize: targetStat.size,
          targetModified: targetStat.mtimeMs,
          mode
        };
        records[sourceKey] = record;
        historyChanged = true;
        results.push({
          name: path.basename(output),
          ok: true,
          copied: !skipped,
          skipped,
          converted: convertThisFile,
          sourcePath: source,
          webOverLimit
        });
      } catch (error) {
        results.push({ name: originalName, ok: false, error: error.message });
      }
      if (!event.sender.isDestroyed()) {
        event.sender.send('copy:progress', { completed: index + 1, total, current: originalName });
      }
    }
    if (historyChanged) await saveCopyHistory(history);
    return results;
  });

  createWindow();
  writeStartupDiagnostic('window-created');
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  writeStartupDiagnostic('app-ready-handler-rejected', error?.stack || error?.message || error);
  app.exit(1);
});

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  rawWorkerPool?.terminate();
});
