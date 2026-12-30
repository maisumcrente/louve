# Playback Engine MVP (Electron + React)

Aplicativo desktop para playback ao vivo com **dual-player A/B**, **crossfade de vídeo + áudio**, janela de controle e janela de saída fullscreen.

## Funcionalidades implementadas

- Dual-player A/B com elementos `HTML5 video`
- Preload do próximo vídeo no player inativo
- Crossfade suave (opacidade + volume) e corte instantâneo
- **Control Window** com:
  - Playlist
  - Preview atual/próximo
  - Botões: `GO`, `Corte instantâneo`, `Next`, `Previous`, `Stop`
  - Barra de progresso no preview
  - Ajuste de duração de transição
- **Output Window** limpa em fullscreen (somente vídeo)
- Servidor **Socket.IO** para controle remoto via rede
  - Comandos suportados: `next`, `previous`, `go`, `stop`, `cut`
- Suporte de seleção para: `mp4`, `webm`, `mov`, `avi`, `mkv`

> Observação: a reprodução real de cada formato depende dos codecs disponíveis no Chromium/Electron do sistema operacional.

## Estrutura de pastas

```txt
playback-engine/
├── electron/
│   ├── main.js          # processo principal, janelas, IPC e Socket.IO
│   └── preload.js       # bridge segura renderer <-> main
├── src/
│   ├── components/
│   │   ├── ControlWindow.jsx
│   │   └── OutputWindow.jsx
│   ├── store/
│   │   └── useEngineStore.js
│   ├── styles/
│   │   └── index.css
│   ├── utils/
│   │   └── videoPath.js
│   ├── main.jsx
│   └── useEngineSync.js
├── .env.example
├── index.html
├── package.json
└── vite.config.js
```

## Requisitos

- Node.js 20+
- npm 10+
- Linux ou Windows

## Instalação

```bash
npm install
cp .env.example .env
```

## Desenvolvimento

```bash
npm run dev
```

Isso abre:
- Janela de controle (UI)
- Janela de output fullscreen

## Build

Build web local:
```bash
npm run build
```

Empacotar para Linux:
```bash
npm run build:linux
```

Empacotar para Windows:
```bash
npm run build:win
```

## Controle remoto via Socket.IO

Servidor sobe na porta definida em `WS_PORT` (padrão `3030`).

Exemplo cliente JS:

```js
import { io } from 'socket.io-client';

const socket = io('http://IP_DA_MAQUINA:3030');
socket.emit('command', 'next');
socket.emit('command', 'previous');
socket.emit('command', 'go');
socket.emit('command', 'stop');
socket.emit('command', 'cut');

socket.on('engine:state', (state) => {
  console.log(state);
});
```

## Fluxo operacional

1. Clique em **Adicionar vídeos** na Control Window.
2. O primeiro vídeo entra como atual e o segundo como próximo (preload).
3. Use **GO** para crossfade ou **Corte instantâneo** para troca seca.
4. Use `Next/Previous` para escolher o próximo item antes de executar a troca.
