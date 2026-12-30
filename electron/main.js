const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Readable } = require('node:stream');
const { app, BrowserWindow, ipcMain, dialog, screen, protocol } = require('electron');
const { Server } = require('socket.io');
const os = require('node:os');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const WS_PORT = Number(process.env.WS_PORT || 3030);
const DEFAULT_TRANSITION_MS = Number(process.env.TRANSITION_MS || 1200);
const PROGRESS_BROADCAST_INTERVAL_MS = 120;

let controlWindow = null;
let outputWindow = null;
let socketServer = null;
let io = null;
let lastProgressBroadcastAt = 0;

const engineState = {
  playlist: [],
  currentIndex: -1,
  nextIndex: -1,
  activeDeck: 'A',
  status: 'stopped',
  isTransitioning: false,
  transitionMs: DEFAULT_TRANSITION_MS,
  wsPort: WS_PORT,
  outputOpen: false,
  volume: 1,
  currentTime: 0,
  duration: 0,
  blackout: false,
  blackoutType: 'black',
  blackoutContent: '',
  bgMusic: '',
  isBgMusicPlaying: false
};

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const APP_VIDEO_PROTOCOL = 'appvideo';
const STATIC_CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

// Sem "standard", o Chromium não deixa o player pular dentro do arquivo, e MP4 com o
// índice no fim não abre. Precisa rodar antes do app.whenReady().
protocol.registerSchemesAsPrivileged([
  { scheme: APP_VIDEO_PROTOCOL, privileges: { standard: true, stream: true } }
]);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const toRendererState = () => ({ ...engineState });

function getOutputUrl(view) {
  if (isDev) {
    return `${process.env.VITE_DEV_SERVER_URL}?view=${view}`;
  }
  return `file://${path.join(__dirname, '..', 'dist', 'index.html')}?view=${view}`;
}

function normalizeRequestedFilePath(rawPath) {
  if (!rawPath) return '';

  const decodedPath = decodeURIComponent(rawPath);
  if (process.platform === 'win32') {
    return decodedPath.replace(/^\//, '');
  }
  return decodedPath.startsWith('/') ? decodedPath : `/${decodedPath}`;
}

function registerVideoProtocol() {
  protocol.handle(APP_VIDEO_PROTOCOL, async (request) => {
    try {
      const requestedUrl = new URL(request.url);
      const rawPath = requestedUrl.pathname || requestedUrl.host || '';
      const normalizedPath = normalizeRequestedFilePath(rawPath);

      if (!normalizedPath) {
        return new Response('Invalid media path', { status: 400 });
      }

      const stats = await fs.promises.stat(normalizedPath);
      if (!stats.isFile()) {
        return new Response('Media not found', { status: 404 });
      }

      const extension = path.extname(normalizedPath).toLowerCase();
      const contentType = extension === '.mp4'
        ? 'video/mp4'
        : extension === '.webm'
          ? 'video/webm'
          : extension === '.mov'
            ? 'video/quicktime'
            : 'application/octet-stream';

      const rangeHeader = request.headers.get('range');
      if (!rangeHeader) {
        if (request.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Type': contentType,
              'Content-Length': String(stats.size)
            }
          });
        }

        return new Response(Readable.toWeb(fs.createReadStream(normalizedPath)), {
          status: 200,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Type': contentType,
            'Content-Length': String(stats.size)
          }
        });
      }

      const [rawStart, rawEnd] = rangeHeader.replace(/bytes=/, '').split('-');
      const start = rawStart ? Number(rawStart) : 0;
      const end = rawEnd ? Number(rawEnd) : stats.size - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stats.size) {
        return new Response(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${stats.size}`
          }
        });
      }

      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 206,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stats.size}`,
            'Content-Length': String(end - start + 1)
          }
        });
      }

      return new Response(Readable.toWeb(fs.createReadStream(normalizedPath, { start, end })), {
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${stats.size}`,
          'Content-Length': String(end - start + 1)
        }
      });
    } catch {
      return new Response('Invalid media path', { status: 400 });
    }
  });
}

function sendStateToRenderers() {
  const payload = toRendererState();
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send('engine:state', payload);
  }
  if (outputWindow && !outputWindow.isDestroyed()) {
    outputWindow.webContents.send('engine:state', payload);
  }
  if (io) {
    io.emit('engine:state', payload);
  }
}

function recalculatePointers() {
  if (engineState.playlist.length === 0) {
    engineState.currentIndex = -1;
    engineState.nextIndex = -1;
    engineState.status = 'stopped';
    engineState.currentTime = 0;
    engineState.duration = 0;
    return;
  }

  const maxIndex = engineState.playlist.length - 1;
  if (engineState.currentIndex > maxIndex) {
    engineState.currentIndex = maxIndex;
  }

  if (engineState.currentIndex < 0 || engineState.currentIndex >= engineState.playlist.length) {
    engineState.currentIndex = 0;
  }

  if (engineState.playlist.length === 1) {
    engineState.nextIndex = -1;
  } else {
    if (
      engineState.nextIndex < 0 ||
      engineState.nextIndex >= engineState.playlist.length ||
      engineState.nextIndex === engineState.currentIndex
    ) {
      let suggested = engineState.currentIndex + 1;
      if (suggested >= engineState.playlist.length) {
        suggested = -1;
      }
      engineState.nextIndex = suggested;
    }
  }

}

function reorderPlaylist(fromIndex, toIndex) {
  if (
    Number.isNaN(fromIndex) || fromIndex < 0 || fromIndex >= engineState.playlist.length ||
    Number.isNaN(toIndex) || toIndex < 0 || toIndex >= engineState.playlist.length ||
    fromIndex === toIndex
  ) {
    return;
  }

  const item = engineState.playlist.splice(fromIndex, 1)[0];
  engineState.playlist.splice(toIndex, 0, item);

  if (engineState.currentIndex === fromIndex) {
      engineState.currentIndex = toIndex;
  } else if (fromIndex < engineState.currentIndex && toIndex >= engineState.currentIndex) {
      engineState.currentIndex--;
  } else if (fromIndex > engineState.currentIndex && toIndex <= engineState.currentIndex) {
      engineState.currentIndex++;
  }

  if (engineState.nextIndex === fromIndex) {
      engineState.nextIndex = toIndex;
  } else if (fromIndex < engineState.nextIndex && toIndex >= engineState.nextIndex) {
      engineState.nextIndex--;
  } else if (fromIndex > engineState.nextIndex && toIndex <= engineState.nextIndex) {
      engineState.nextIndex++;
  }

  recalculatePointers();
  sendStateToRenderers();
}

function queueNextManual(step) {
  if (engineState.playlist.length <= 1) return;
  if (engineState.currentIndex === -1) return;

  const total = engineState.playlist.length;
  let currentTarget = engineState.nextIndex === -1 ? total : engineState.nextIndex;
  
  let next = currentTarget + step;
  if (next < 0) next = 0;
  if (next >= total) next = -1;

  if (next === engineState.currentIndex) {
      next += step;
      if (next < 0) next = 0;
      if (next >= total) next = -1;
  }
  
  engineState.nextIndex = next;
}

function triggerTransition(mode = 'fade', source = 'ui') {
  if (!outputWindow || outputWindow.isDestroyed()) return;
  if (engineState.isTransitioning) return;
  if (engineState.currentIndex === -1) return;
  
  if (source === 'auto-end') {
    executeCommand('stop', 'auto-end');
    engineState.blackout = true;
    if (engineState.bgMusic) {
      engineState.isBgMusicPlaying = true;
    }
    sendStateToRenderers();
    return;
  }

  if (engineState.nextIndex === -1) return;
  
  if (engineState.currentIndex === engineState.nextIndex) return;

  engineState.isTransitioning = true;
  engineState.status = 'playing';
  engineState.blackout = false;
  engineState.isBgMusicPlaying = false;
  outputWindow.webContents.send('output:transition', {
    mode,
    source,
    durationMs: mode === 'cut' ? 0 : engineState.transitionMs,
    currentIndex: engineState.currentIndex,
    nextIndex: engineState.nextIndex,
    currentSrc: engineState.playlist[engineState.currentIndex],
    nextSrc: engineState.playlist[engineState.nextIndex],
    activeDeck: engineState.activeDeck
  });
  sendStateToRenderers();
}

function executeCommand(command, source = 'ui') {
  const cmdStr = typeof command === 'string' ? command : command.type;

  switch (cmdStr) {
    case 'go':
      triggerTransition('fade', source);
      break;
    case 'cut':
      triggerTransition('cut', source);
      break;
    case 'next':
      queueNextManual(1);
      sendStateToRenderers();
      break;
    case 'previous':
      queueNextManual(-1);
      sendStateToRenderers();
      break;
    case 'play':
      if (engineState.currentIndex === -1) break;
      engineState.status = 'playing';
      sendStateToRenderers();
      break;
    case 'stop':
      engineState.status = 'stopped';
      outputWindow?.webContents.send('output:stop');
      sendStateToRenderers();
      break;
    case 'toggle-play':
      if (engineState.currentIndex === -1) break;
      if (engineState.status === 'playing') {
        engineState.status = 'stopped';
        outputWindow?.webContents.send('output:stop');
      } else {
        engineState.status = 'playing';
        engineState.isBgMusicPlaying = false;
        engineState.blackout = false;
      }
      sendStateToRenderers();
      break;
    case 'restart':
      if (engineState.currentIndex === -1) break;
      engineState.status = 'playing';
      engineState.isBgMusicPlaying = false;
      engineState.blackout = false;
      if (outputWindow && !outputWindow.isDestroyed()) {
        outputWindow.webContents.send('output:seek-current', { timeSeconds: 0 });
      }
      sendStateToRenderers();
      break;
    case 'blackout':
      engineState.blackout = !engineState.blackout;
      sendStateToRenderers();
      break;
    case 'set-blackout-config':
      engineState.blackoutType = command.blackoutType || 'black';
      engineState.blackoutContent = command.blackoutContent || '';
      sendStateToRenderers();
      break;
    case 'toggle-bg-music':
      if (!engineState.bgMusic) break;
      engineState.isBgMusicPlaying = !engineState.isBgMusicPlaying;
      sendStateToRenderers();
      break;
    case 'set-bg-music':
      engineState.bgMusic = command.content || '';
      sendStateToRenderers();
      break;
    default:
      break;
  }
}

function closeOutputOnEscape(window) {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    if (!outputWindow || outputWindow.isDestroyed()) return;

    event.preventDefault();
    engineState.status = 'stopped';
    engineState.isTransitioning = false;
    outputWindow.close();
  });
}

function createControlWindow() {
  controlWindow = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 980,
    minHeight: 700,
    title: 'Playback Engine - Control',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  closeOutputOnEscape(controlWindow);
  controlWindow.loadURL(getOutputUrl('control'));
  controlWindow.on('closed', () => {
    controlWindow = null;
    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.close();
    }
    app.quit();
  });
}

function createOutputWindow() {
  const displays = screen.getAllDisplays();
  const controlDisplay = controlWindow && !controlWindow.isDestroyed()
    ? screen.getDisplayMatching(controlWindow.getBounds())
    : null;
  const oppositeDisplay = controlDisplay
    ? displays.find((display) => display.id !== controlDisplay.id) || null
    : null;
  const targetDisplay = oppositeDisplay || controlDisplay || screen.getPrimaryDisplay();

  outputWindow = new BrowserWindow({
    x: targetDisplay.bounds.x,
    y: targetDisplay.bounds.y,
    width: targetDisplay.bounds.width,
    height: targetDisplay.bounds.height,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    title: 'Playback Engine - Output',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  closeOutputOnEscape(outputWindow);
  outputWindow.loadURL(getOutputUrl('output'));
  outputWindow.once('ready-to-show', () => {
    outputWindow.setFullScreen(true);
    engineState.outputOpen = true;
    sendStateToRenderers();
  });
  outputWindow.on('closed', () => {
    outputWindow = null;
    engineState.outputOpen = false;
    sendStateToRenderers();
  });
}

function setupIpc() {
  ipcMain.handle('dialog:select-videos', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow, {
      title: 'Selecionar vídeos',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Vídeos',
          extensions: ['mp4', 'webm', 'mov', 'avi', 'mkv']
        }
      ]
    });

    if (canceled || !filePaths.length) {
      return [];
    }

    engineState.playlist.push(...filePaths);
    recalculatePointers();
    sendStateToRenderers();

    return filePaths;
  });

  ipcMain.handle('dialog:select-blackout-image', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow, {
      title: 'Selecionar Imagem de Fundo',
      properties: ['openFile'],
      filters: [
        {
          name: 'Imagens',
          extensions: ['jpg', 'png', 'jpeg', 'webp']
        }
      ]
    });

    if (canceled || !filePaths.length) {
      return null;
    }

    return filePaths[0];
  });

  ipcMain.handle('dialog:select-bg-music', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow, {
      title: 'Selecionar Música/Vídeo de Fundo',
      properties: ['openFile'],
      filters: [
        {
          name: 'Mídia (Áudio/Vídeo)',
          extensions: ['mp3', 'wav', 'ogg', 'aac', 'mp4', 'webm', 'mov', 'avi', 'mkv']
        }
      ]
    });

    if (canceled || !filePaths.length) {
      return null;
    }

    return filePaths[0];
  });

  function getLocalIp() {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          return net.address;
        }
      }
    }
    return '127.0.0.1';
  }

  ipcMain.handle('network:get-ip', () => getLocalIp());

  ipcMain.handle('network:get-mobile-url', () => {
    const ip = getLocalIp();
    if (isDev && process.env.VITE_DEV_SERVER_URL) {
      try {
        const url = new URL(process.env.VITE_DEV_SERVER_URL);
        return `http://${ip}:${url.port}/mobile`;
      } catch (e) {}
    }
    return `http://${ip}:${WS_PORT}/mobile`;
  });

  ipcMain.handle('engine:get-state', async () => toRendererState());

  ipcMain.handle('engine:command', async (_, command) => {
    executeCommand(command, 'ui');
    return toRendererState();
  });

  ipcMain.handle('engine:set-transition-duration', async (_, durationMs) => {
    const parsed = Number(durationMs);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 15000) {
      engineState.transitionMs = parsed;
      sendStateToRenderers();
    }
    return toRendererState();
  });

  ipcMain.handle('engine:set-volume', async (_, volume) => {
    const parsed = Number(volume);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
      engineState.volume = parsed;
      sendStateToRenderers();
    }
    return toRendererState();
  });

  ipcMain.handle('engine:seek-current', async (_, timeSeconds) => {
    const parsed = Number(timeSeconds);
    if (!outputWindow || outputWindow.isDestroyed() || Number.isNaN(parsed) || parsed < 0) {
      return toRendererState();
    }

    outputWindow.webContents.send('output:seek-current', { timeSeconds: parsed });
    return toRendererState();
  });

  ipcMain.handle('output:toggle', async () => {
    engineState.status = 'stopped';
    engineState.isTransitioning = false;

    if (!outputWindow || outputWindow.isDestroyed()) {
      createOutputWindow();
      return toRendererState();
    }

    outputWindow.close();
    return toRendererState();
  });

  ipcMain.handle('engine:remove-item', async (_, index) => {
    const targetIndex = Number(index);
    if (Number.isNaN(targetIndex) || targetIndex < 0 || targetIndex >= engineState.playlist.length) {
      return toRendererState();
    }

    engineState.playlist.splice(targetIndex, 1);
    recalculatePointers();
    sendStateToRenderers();
    return toRendererState();
  });

  ipcMain.handle('engine:reorder-item', async (_, { fromIndex, toIndex }) => {
    reorderPlaylist(Number(fromIndex), Number(toIndex));
    return toRendererState();
  });

  ipcMain.on('output:ready', () => {
    sendStateToRenderers();
  });

  ipcMain.on('output:progress', (_, payload) => {
    const currentTime = Number(payload?.currentTime);
    const duration = Number(payload?.duration);
    if (Number.isNaN(currentTime) || Number.isNaN(duration)) {
      return;
    }

    engineState.currentTime = currentTime;
    engineState.duration = duration;

    const now = Date.now();
    if (now - lastProgressBroadcastAt < PROGRESS_BROADCAST_INTERVAL_MS) {
      return;
    }

    lastProgressBroadcastAt = now;
    sendStateToRenderers();
  });

  ipcMain.on('output:transition-complete', (_, payload) => {
    const { newDeck } = payload || {};

    engineState.activeDeck = newDeck === 'B' ? 'B' : 'A';
    engineState.currentIndex = engineState.nextIndex;

    if (engineState.playlist.length <= 1) {
      engineState.nextIndex = -1;
    } else {
      let upcoming = engineState.currentIndex + 1;
      if (upcoming >= engineState.playlist.length) upcoming = -1;
      engineState.nextIndex = upcoming;
    }

    engineState.isTransitioning = false;
    engineState.status = 'playing';
    sendStateToRenderers();
  });

  ipcMain.on('output:ended', () => {
    if (engineState.status !== 'playing') return;
    triggerTransition('cut', 'auto-end');
  });
}

// No app empacotado não existe o servidor do Vite, então a página do celular sai daqui.
function serveMobileApp(pathname, req, res) {
  const distDir = path.join(__dirname, '..', 'dist');
  const isPage = pathname === '/' || pathname === '/mobile';
  const filePath = isPage
    ? path.join(distDir, 'index.html')
    : path.normalize(path.join(distDir, decodeURIComponent(pathname)));

  if (!['GET', 'HEAD'].includes(req.method || '') || !filePath.startsWith(distDir + path.sep)) {
    res.writeHead(404);
    res.end();
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': STATIC_CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': content.length
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  });
}

function setupSocketServer() {
  socketServer = http.createServer((req, res) => {
    try {
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || `localhost:${WS_PORT}`}`);

      if (requestUrl.pathname === '/media') {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
            'Access-Control-Allow-Headers': 'Range,Content-Type'
          });
          res.end();
          return;
        }

        if (!['GET', 'HEAD'].includes(req.method || '')) {
          res.writeHead(405, {
            'Access-Control-Allow-Origin': '*'
          });
          res.end('Method not allowed');
          return;
        }

        const rawPath = requestUrl.searchParams.get('path') || '';
        const normalizedPath = normalizeRequestedFilePath(rawPath);

        if (!normalizedPath) {
          res.writeHead(400, {
            'Access-Control-Allow-Origin': '*'
          });
          res.end('Invalid media path');
          return;
        }

        fs.stat(normalizedPath, (error, stats) => {
          if (error || !stats.isFile()) {
            res.writeHead(404, {
              'Access-Control-Allow-Origin': '*'
            });
            res.end('Media not found');
            return;
          }

          const extension = path.extname(normalizedPath).toLowerCase();
          const contentType = extension === '.mp4'
            ? 'video/mp4'
            : extension === '.webm'
              ? 'video/webm'
              : extension === '.mov'
                ? 'video/quicktime'
                : 'application/octet-stream';

          const rangeHeader = req.headers.range;
          if (!rangeHeader) {
            res.writeHead(200, {
              'Access-Control-Allow-Origin': '*',
              'Accept-Ranges': 'bytes',
              'Content-Type': contentType,
              'Content-Length': stats.size
            });
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            fs.createReadStream(normalizedPath).pipe(res);
            return;
          }

          const [rawStart, rawEnd] = rangeHeader.replace(/bytes=/, '').split('-');
          const start = rawStart ? Number(rawStart) : 0;
          const end = rawEnd ? Number(rawEnd) : stats.size - 1;

          if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stats.size) {
            res.writeHead(416, {
              'Access-Control-Allow-Origin': '*',
              'Content-Range': `bytes */${stats.size}`
            });
            res.end();
            return;
          }

          res.writeHead(206, {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes',
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stats.size}`,
            'Content-Length': end - start + 1
          });

          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(normalizedPath, { start, end }).pipe(res);
        });
        return;
      }

      serveMobileApp(requestUrl.pathname, req, res);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });

  io = new Server(socketServer, {

    cors: {
      origin: '*'
    }
  });

  io.on('connection', (socket) => {
    socket.emit('engine:state', toRendererState());

    socket.on('command', (payload) => {
      const command = typeof payload === 'string' ? payload : payload?.type;
      if (!command) return;

      if (['next', 'previous', 'go', 'stop', 'cut', 'play', 'blackout', 'set-blackout-config', 'toggle-output', 'toggle-play', 'restart', 'toggle-bg-music', 'set-bg-music'].includes(command)) {
        if (command === 'toggle-output') {
          engineState.status = 'stopped';
          engineState.isTransitioning = false;
          if (!outputWindow || outputWindow.isDestroyed()) {
            createOutputWindow();
          } else {
            outputWindow.close();
          }
          sendStateToRenderers();
          return;
        }
        executeCommand(payload, 'socket');
      } else if (command === 'reorder') {
        reorderPlaylist(payload.fromIndex, payload.toIndex);
      } else if (command === 'set-volume') {
        const parsed = Number(payload.volume);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          engineState.volume = parsed;
          sendStateToRenderers();
        }
      } else if (command === 'set-transition-duration') {
        const parsed = Number(payload.durationMs);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 15000) {
          engineState.transitionMs = parsed;
          sendStateToRenderers();
        }
      } else if (command === 'seek-current') {
        const parsed = Number(payload.timeSeconds);
        if (outputWindow && !outputWindow.isDestroyed() && !Number.isNaN(parsed) && parsed >= 0) {
          outputWindow.webContents.send('output:seek-current', { timeSeconds: parsed });
        }
      }
    });
  });

  socketServer.listen(WS_PORT, '0.0.0.0', () => {
    console.log(`[socket] servidor iniciado na porta ${WS_PORT}`);
  });
}

app.whenReady().then(() => {
  registerVideoProtocol();
  createControlWindow();
  setupIpc();
  setupSocketServer();

  app.on('activate', () => {
    if (!controlWindow || controlWindow.isDestroyed()) {
      createControlWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  io?.close();
  socketServer?.close();
});
