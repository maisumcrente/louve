import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { QRCodeSVG } from 'qrcode.react';
import { useEngineStore } from '../store/useEngineStore';
import { useEngineSync } from '../useEngineSync';
import { shortName, toFileUrl } from '../utils/videoPath';
import { LiveView } from './LiveView';
import { useMobileStage } from '../useMobileStage';

function PreviewCard({ title, src, highlight }) {
  const [progress, setProgress] = useState(0);

  return (
    <div className={`rounded-xl border p-3 ${highlight ? 'border-emerald-400 bg-zinc-900' : 'border-zinc-700 bg-zinc-900/50'}`}>
      <h3 className="mb-2 text-sm font-semibold text-zinc-300">{title}</h3>
      <div className="aspect-video overflow-hidden rounded-lg bg-black">
        {src ? (
          <video
            className="h-full w-full object-contain"
            src={toFileUrl(src)}
            muted
            playsInline
            onTimeUpdate={(event) => {
              const video = event.currentTarget;
              if (!video.duration || Number.isNaN(video.duration)) {
                setProgress(0);
                return;
              }
              setProgress((video.currentTime / video.duration) * 100);
            }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-zinc-400">Sem vídeo selecionado</div>
        )}
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded bg-zinc-700">
        <div className="h-full bg-emerald-400 transition-all" style={{ width: `${progress}%` }} />
      </div>
      <p className="mt-2 truncate text-xs text-zinc-400">{shortName(src)}</p>
    </div>
  );
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ControlWindow({ mobile = false }) {
  useEngineSync();
  const mobileSocketRef = useRef(null);
  const { stageOpen, openStage, closeStage } = useMobileStage();

  const {
    playlist,
    currentIndex,
    nextIndex,
    status,
    activeDeck,
    isTransitioning,
    transitionMs,
    wsPort,
    outputOpen,
    volume,
    currentTime,
    duration,
    blackout,
    blackoutType,
    blackoutContent,
    bgMusic,
    isBgMusicPlaying
  } = useEngineStore();

  const currentSrc = useMemo(() => playlist[currentIndex] || '', [playlist, currentIndex]);
  const nextSrc = useMemo(() => playlist[nextIndex] || '', [playlist, nextIndex]);
  const [uiTransitionMs, setUiTransitionMs] = useState(transitionMs);
  const [uiVolume, setUiVolume] = useState(volume);
  const [pendingVolume, setPendingVolume] = useState(null);
  const [uiSeekTime, setUiSeekTime] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [mobileUrl, setMobileUrl] = useState('');

  useEffect(() => {
    if (window.playbackApi && !mobile) {
      window.playbackApi.getMobileUrl().then(setMobileUrl).catch(console.error);
    }
  }, [mobile]);

  useEffect(() => {
    setUiTransitionMs(transitionMs);
  }, [transitionMs]);

  useEffect(() => {
    if (pendingVolume === null || Math.abs(volume - pendingVolume) < 0.005) {
      setUiVolume(volume);
      setPendingVolume(null);
    }
  }, [volume, pendingVolume]);

  useEffect(() => {
    if (!isSeeking) {
      setUiSeekTime(currentTime);
    }
  }, [currentTime, isSeeking]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.playbackApi) {
      return undefined;
    }

    const socketUrl = `${window.location.protocol}//${window.location.hostname}:${wsPort}`;
    const socket = io(socketUrl, {
      transports: ['websocket', 'polling']
    });
    mobileSocketRef.current = socket;

    return () => {
      socket.disconnect();
      mobileSocketRef.current = null;
    };
  }, [wsPort]);

  async function sendCommand(command) {
    if (window.playbackApi) {
      await window.playbackApi.sendCommand(command);
      return;
    }
    mobileSocketRef.current?.emit('command', command);
  }

  async function addVideos() {
    if (!window.playbackApi) return;
    await window.playbackApi.selectVideos();
  }

  async function togglePresentation() {
    if (window.playbackApi) {
      await window.playbackApi.toggleOutput();
      return;
    }
    mobileSocketRef.current?.emit('command', 'toggle-output');
  }

  async function removeVideo(index) {
    if (!window.playbackApi) return;
    await window.playbackApi.removePlaylistItem(index);
  }

  function handleRemovePointerDown(event, index) {
    event.preventDefault();
    removeVideo(index);
  }

  async function moveVideo(fromIndex, toIndex) {
    if (window.playbackApi) {
      await window.playbackApi.reorderPlaylistItem(fromIndex, toIndex);
      return;
    }
    mobileSocketRef.current?.emit('command', { type: 'reorder', fromIndex, toIndex });
  }

  async function setVolumeValue(nextVolume) {
    if (window.playbackApi) {
      await window.playbackApi.setVolume(nextVolume);
      return;
    }
    mobileSocketRef.current?.emit('command', { type: 'set-volume', volume: nextVolume });
  }

  function changeVolumeBy(step) {
    const nextValue = Math.min(1, Math.max(0, Math.round((uiVolume + step) * 100) / 100));
    setPendingVolume(nextValue);
    setUiVolume(nextValue);
    setVolumeValue(nextValue);
  }

  async function seekCurrentVideo(nextTime) {
    if (window.playbackApi) {
      await window.playbackApi.seekCurrent(nextTime);
      return;
    }
    mobileSocketRef.current?.emit('command', { type: 'seek-current', timeSeconds: nextTime });
  }

  if (mobile) {
    return (
      <main className="min-h-screen bg-zinc-950 p-4 text-zinc-100 flex flex-col justify-center">
        <header className="mb-6 mt-4 flex flex-col items-center gap-3 text-center">
          <h1 className="text-3xl font-bold text-emerald-400">Controle Remoto</h1>
          <button
            onClick={togglePresentation}
            className="rounded-full bg-violet-500 px-6 py-2 text-sm font-bold text-black transition hover:bg-violet-400 shadow-md shadow-violet-500/20"
          >
            {outputOpen ? 'Fechar apresentação' : 'Apresentar'}
          </button>
        </header>

        <div className="flex-1 flex flex-col justify-center gap-6 max-w-md mx-auto w-full pb-8">
          {/* Playback ao vivo */}
          {/* O LiveView fica no mesmo lugar da árvore para o vídeo não recarregar ao abrir a tela cheia. */}
          <div className={stageOpen ? 'mobile-stage' : ''}>
            <div className={stageOpen ? 'flex min-w-0 flex-1 flex-col' : ''}>
              <div className={stageOpen ? 'mobile-stage-area' : ''}>
                <div className={stageOpen ? 'mobile-stage-video' : ''}>
                  <LiveView />
                </div>
              </div>
              <div className={`h-2 shrink-0 overflow-hidden rounded bg-zinc-700 ${stageOpen ? 'mt-1' : 'mt-3'}`}>
                <div
                  className="h-full bg-emerald-400"
                  style={{ width: `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between gap-3 text-xs tabular-nums text-zinc-400">
                <span>{formatTime(currentTime)}</span>
                {stageOpen && <span className="truncate text-amber-400">Próximo: {nextSrc ? shortName(nextSrc) : 'nenhum'}</span>}
                <span>{formatTime(duration)}</span>
              </div>
            </div>

            {stageOpen ? (
              <aside className="mobile-stage-controls">
                <button onClick={closeStage} className="border border-zinc-700 text-zinc-300 active:bg-zinc-800">
                  Sair da tela cheia
                </button>
                {outputOpen ? (
                  <div>
                    <button
                      onClick={() => sendCommand('go')}
                      disabled={isTransitioning || !nextSrc}
                      className="bg-sky-500 text-black active:bg-sky-400"
                    >
                      GO
                    </button>
                    <button
                      onClick={() => sendCommand('cut')}
                      disabled={isTransitioning || !nextSrc}
                      className="bg-rose-500 text-black active:bg-rose-400"
                    >
                      CORTE
                    </button>
                  </div>
                ) : (
                  <button onClick={togglePresentation} className="bg-violet-500 text-black active:bg-violet-400">
                    Apresentar
                  </button>
                )}
                <div>
                  <button
                    onClick={() => sendCommand('previous')}
                    disabled={playlist.length < 2 || isTransitioning}
                    className="bg-zinc-800 active:bg-zinc-700"
                  >
                    Anterior
                  </button>
                  <button
                    onClick={() => sendCommand('next')}
                    disabled={playlist.length < 2 || isTransitioning}
                    className="bg-zinc-800 active:bg-zinc-700"
                  >
                    Próximo
                  </button>
                </div>
                <div>
                  <button
                    onClick={() => sendCommand('restart')}
                    disabled={!currentSrc || isTransitioning}
                    className="bg-emerald-500 text-black active:bg-emerald-400"
                  >
                    INÍCIO
                  </button>
                  <button
                    onClick={() => sendCommand('toggle-play')}
                    disabled={!currentSrc || isTransitioning}
                    className="border-2 border-zinc-600 active:bg-zinc-800"
                  >
                    {status === 'playing' ? 'STOP' : 'PLAY'}
                  </button>
                </div>
                <button
                  onClick={() => sendCommand('blackout')}
                  className={blackout ? 'bg-zinc-100 text-black' : 'bg-zinc-800 active:bg-zinc-700'}
                >
                  {blackout ? 'Restaurar Tela' : 'Tela em Branco'}
                </button>
                <button
                  onClick={() => sendCommand('toggle-bg-music')}
                  disabled={!bgMusic}
                  className={isBgMusicPlaying ? 'bg-emerald-500 text-black' : 'bg-zinc-800 active:bg-zinc-700'}
                >
                  Fundo Musical
                </button>
                {/* Botões em vez de barra: com a tela girada pelo CSS, arrastar a barra não funciona. */}
                <div>
                  <button
                    onClick={() => changeVolumeBy(-0.05)}
                    disabled={uiVolume <= 0}
                    className="bg-zinc-800 active:bg-zinc-700"
                    aria-label="Diminuir volume"
                  >
                    Vol −
                  </button>
                  <button
                    onClick={() => changeVolumeBy(0.05)}
                    disabled={uiVolume >= 1}
                    className="bg-zinc-800 active:bg-zinc-700"
                    aria-label="Aumentar volume"
                  >
                    Vol +
                  </button>
                </div>
                <p className="text-center text-xs tabular-nums text-zinc-400">Volume: {Math.round(uiVolume * 100)}%</p>
              </aside>
            ) : (
              <button
                onClick={openStage}
                className="mt-3 w-full rounded-2xl border border-zinc-700 bg-zinc-900 p-4 text-base font-bold active:bg-zinc-800"
              >
                Tela cheia
              </button>
            )}
          </div>

          {/* Status dos vídeos */}
          <div className="grid grid-cols-2 gap-4 text-center">
            <div className="rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-col justify-center min-h-[100px]">
              <div className="text-sm text-emerald-400 font-semibold mb-2">NO AR</div>
              <div className="font-medium truncate text-base">{shortName(currentSrc) || 'Nenhum'}</div>
            </div>
            <div className="rounded-2xl border-2 border-amber-500/30 bg-amber-500/10 p-4 flex flex-col justify-center min-h-[100px]">
              <div className="text-sm text-amber-400 font-semibold mb-2">PRÓXIMO</div>
              <div className="font-medium truncate text-base">{shortName(nextSrc) || 'Nenhum'}</div>
            </div>
          </div>

          {/* Navegação Playlist */}
          <div className="grid grid-cols-2 gap-4">
            <button
              onClick={() => sendCommand('previous')}
              disabled={playlist.length < 2 || isTransitioning}
              className="rounded-3xl bg-zinc-800 active:bg-zinc-700 p-8 text-xl font-bold disabled:opacity-40 transition-colors"
            >
              Anterior
            </button>
            <button
              onClick={() => sendCommand('next')}
              disabled={playlist.length < 2 || isTransitioning}
              className="rounded-3xl bg-zinc-800 active:bg-zinc-700 p-8 text-xl font-bold disabled:opacity-40 transition-colors"
            >
              Próximo
            </button>
          </div>

          {/* Transição */}
          <div className="grid grid-cols-2 gap-4">
            <button
              onClick={() => sendCommand('go')}
              disabled={isTransitioning || !nextSrc}
              className="rounded-3xl bg-sky-500 active:bg-sky-400 p-8 text-3xl font-black text-black disabled:opacity-40 transition-colors shadow-lg shadow-sky-500/20"
            >
              GO
            </button>
            <button
              onClick={() => sendCommand('cut')}
              disabled={isTransitioning || !nextSrc}
              className="rounded-3xl bg-rose-500 active:bg-rose-400 p-8 text-2xl font-black text-black disabled:opacity-40 transition-colors shadow-lg shadow-rose-500/20"
            >
              CORTE
            </button>
          </div>

          {/* Controles de Reprodução */}
          <div className="grid grid-cols-2 gap-4">
            <button
              onClick={() => sendCommand('restart')}
              disabled={!currentSrc || isTransitioning}
              className="rounded-3xl bg-emerald-500 active:bg-emerald-400 p-8 text-2xl font-bold text-black disabled:opacity-40 transition-colors shadow-lg shadow-emerald-500/20"
            >
              INÍCIO
            </button>
            <button
              onClick={() => sendCommand('toggle-play')}
              disabled={!currentSrc || isTransitioning}
              className="rounded-3xl border-4 border-zinc-700 active:bg-zinc-800 p-8 text-2xl font-bold disabled:opacity-40 transition-colors"
            >
              {status === 'playing' ? 'STOP' : 'PLAY'}
            </button>
          </div>

          {/* Volume e Blackout */}
          <div className="mt-2 space-y-4">
            <div className="rounded-3xl bg-zinc-900 p-6 border border-zinc-800">
              <label className="block mb-4 text-center font-semibold text-zinc-300">Volume: {Math.round(uiVolume * 100)}%</label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={uiVolume}
                onInput={(event) => {
                  const nextValue = Number(event.currentTarget.value);
                  setPendingVolume(nextValue);
                  setUiVolume(nextValue);
                  setVolumeValue(nextValue);
                }}
                onChange={(event) => {
                  const nextValue = Number(event.currentTarget.value);
                  setPendingVolume(nextValue);
                  setUiVolume(nextValue);
                  setVolumeValue(nextValue);
                }}
                className="w-full h-4 accent-emerald-500"
              />
            </div>

            <button
              onClick={() => sendCommand('blackout')}
              className={`w-full p-6 text-xl font-bold rounded-3xl transition-colors shadow-lg ${
                blackout 
                  ? 'bg-zinc-100 text-black shadow-zinc-100/20' 
                  : 'bg-zinc-800 text-zinc-300 border-2 border-zinc-700 active:bg-zinc-700'
              }`}
            >
              {blackout ? 'Restaurar Tela' : 'Tela em Branco'}
            </button>

            <button
              onClick={() => sendCommand('toggle-bg-music')}
              disabled={!bgMusic}
              className={`w-full p-6 text-xl font-bold rounded-3xl transition-colors shadow-lg ${
                isBgMusicPlaying
                  ? 'bg-emerald-500 text-black shadow-emerald-500/20'
                  : 'bg-zinc-800 text-zinc-300 border-2 border-zinc-700 active:bg-zinc-700'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              Fundo Musical
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="h-full bg-zinc-950 p-4 text-zinc-100">
      <header className="mb-4 rounded-xl border border-zinc-700 bg-zinc-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Playback Engine MVP</h1>
            <p className="text-sm text-zinc-400">Controle local com dual-player A/B e crossfade</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs">
              Socket.IO: porta <span className="font-semibold">{wsPort}</span>
            </div>
            <button
              onClick={() => setShowUrlModal(true)}
              className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-400 transition hover:bg-sky-500/20"
            >
              Acesso Mobile
            </button>
          </div>
        </div>
      </header>

      <section className="grid h-[calc(100%-6.5rem)] grid-cols-12 gap-4">
        <div className="col-span-4 rounded-xl border border-zinc-700 bg-zinc-900 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Playlist</h2>
            <div className="flex items-center gap-2">
              <button
                onClick={togglePresentation}
                className="rounded-lg bg-violet-500 px-3 py-2 text-sm font-semibold text-black transition hover:bg-violet-400"
              >
                {outputOpen ? 'Fechar apresentação' : 'Apresentar'}
              </button>
              <button
                onClick={addVideos}
                className="rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-black transition hover:bg-emerald-400"
              >
                Adicionar vídeos
              </button>
            </div>
          </div>

          <ul className="h-[calc(100%-3rem)] space-y-2 overflow-auto pr-2">
            {playlist.length === 0 && (
              <li className="rounded-lg border border-dashed border-zinc-700 p-3 text-sm text-zinc-500">
                Nenhum vídeo carregado.
              </li>
            )}

            {playlist.map((item, index) => {
              const isCurrent = index === currentIndex;
              const isNext = index === nextIndex;
              return (
                <li
                  key={`${item}-${index}`}
                  className={`rounded-lg border p-3 text-sm ${
                    isCurrent
                      ? 'border-emerald-400 bg-emerald-500/10'
                      : isNext
                        ? 'border-amber-400 bg-amber-500/10'
                        : 'border-zinc-700 bg-zinc-950'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex flex-col gap-1 shrink-0">
                      <button
                        onClick={() => moveVideo(index, index - 1)}
                        disabled={index === 0}
                        className="flex h-5 w-6 items-center justify-center rounded bg-zinc-800 text-xs text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-30 disabled:hover:bg-zinc-800"
                        title="Mover para cima"
                      >
                        ▲
                      </button>
                      <button
                        onClick={() => moveVideo(index, index + 1)}
                        disabled={index === playlist.length - 1}
                        className="flex h-5 w-6 items-center justify-center rounded bg-zinc-800 text-xs text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-30 disabled:hover:bg-zinc-800"
                        title="Mover para baixo"
                      >
                        ▼
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{shortName(item)}</div>
                      <div className="mt-1 truncate text-xs text-zinc-400">{item}</div>
                    </div>
                    <button
                      onPointerDown={(event) => handleRemovePointerDown(event, index)}
                      onClick={(event) => event.preventDefault()}
                      className="rounded-md border border-rose-500/50 px-2 py-1 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
                    >
                      Remover
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="col-span-8 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            <PreviewCard title="Preview Atual" src={currentSrc} highlight />
            <PreviewCard title="Preview Próximo" src={nextSrc} />
          </div>

          <div className="rounded-xl border border-zinc-700 bg-zinc-900 p-4">
            <h2 className="mb-3 text-lg font-semibold">Transição</h2>
            <div className="grid grid-cols-2 gap-4">
              <button
                onClick={() => sendCommand('go')}
                disabled={isTransitioning || !nextSrc}
                className="rounded-lg bg-sky-500 px-4 py-3 text-lg font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
              >
                GO (Crossfade)
              </button>
              <button
                onClick={() => sendCommand('cut')}
                disabled={isTransitioning || !nextSrc}
                className="rounded-lg bg-rose-500 px-4 py-3 text-lg font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
              >
                Corte instantâneo
              </button>
              <button
                onClick={() => sendCommand('previous')}
                disabled={playlist.length < 2 || isTransitioning}
                className="rounded-lg border border-zinc-600 px-4 py-2 font-semibold disabled:opacity-40"
              >
                Previous
              </button>
              <button
                onClick={() => sendCommand('next')}
                disabled={playlist.length < 2 || isTransitioning}
                className="rounded-lg border border-zinc-600 px-4 py-2 font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-4 text-sm">
              <label className="col-span-2">
                  <div className="mb-2 text-zinc-400">Duração do crossfade: {uiTransitionMs} ms</div>
                  <input
                    type="range"
                    min={0}
                    max={8000}
                    step={100}
                    value={uiTransitionMs}
                    onInput={(event) => {
                      const nextValue = Number(event.currentTarget.value);
                      setUiTransitionMs(nextValue);
                      if (window.playbackApi) {
                        window.playbackApi.setTransitionDuration(nextValue);
                      } else {
                        mobileSocketRef.current?.emit('command', { type: 'set-transition-duration', durationMs: nextValue });
                      }
                    }}
                    className="w-full"
                  />
              </label>
              <label className="col-span-1">
                <div className="mb-2 text-zinc-400">Volume: {Math.round(uiVolume * 100)}%</div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={uiVolume}
                  onInput={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setPendingVolume(nextValue);
                    setUiVolume(nextValue);
                    setVolumeValue(nextValue);
                  }}
                  onChange={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setPendingVolume(nextValue);
                    setUiVolume(nextValue);
                    setVolumeValue(nextValue);
                  }}
                  className="w-full"
                />
              </label>
              <label className="col-span-3">
                <div className="mb-2 flex items-center justify-between text-zinc-400">
                  <span>Timeline</span>
                  <span>{formatTime(isSeeking ? uiSeekTime : currentTime)} / {formatTime(duration)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 0}
                  step={0.1}
                  value={Math.min(isSeeking ? uiSeekTime : currentTime, duration > 0 ? duration : 0)}
                  disabled={!currentSrc || duration <= 0}
                  onPointerDown={() => setIsSeeking(true)}
                  onMouseDown={() => setIsSeeking(true)}
                  onTouchStart={() => setIsSeeking(true)}
                  onPointerUp={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setUiSeekTime(nextValue);
                    seekCurrentVideo(nextValue);
                    setIsSeeking(false);
                  }}
                  onMouseUp={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setUiSeekTime(nextValue);
                    seekCurrentVideo(nextValue);
                    setIsSeeking(false);
                  }}
                  onTouchEnd={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setUiSeekTime(nextValue);
                    seekCurrentVideo(nextValue);
                    setIsSeeking(false);
                  }}
                  onPointerCancel={() => setIsSeeking(false)}
                  onInput={(event) => {
                    const nextValue = Number(event.currentTarget.value);
                    setUiSeekTime(nextValue);
                    if (!isSeeking) {
                      seekCurrentVideo(nextValue);
                    }
                  }}
                  className="w-full disabled:opacity-40"
                />
              </label>
              <div className="col-span-3 self-end grid grid-cols-3 gap-2">
                <button
                  onClick={() => sendCommand('restart')}
                  disabled={!currentSrc || isTransitioning}
                  className="rounded-lg bg-emerald-500 px-4 py-3 font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Início
                </button>
                <button
                  onClick={() => sendCommand('toggle-play')}
                  disabled={!currentSrc || isTransitioning}
                  className="rounded-lg border border-zinc-600 px-4 py-3 font-semibold text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {status === 'playing' ? 'Parar' : 'Continuar'}
                </button>
                <button
                  onClick={() => sendCommand('blackout')}
                  className={`rounded-lg px-4 py-3 font-semibold transition-colors ${
                    blackout ? 'bg-zinc-200 text-black' : 'bg-zinc-800 text-zinc-200 border border-zinc-600'
                  }`}
                >
                  {blackout ? 'Restaurar Tela' : 'Tela em Branco'}
                </button>
              </div>
            </div>

            {/* Configurações de Fundo (Blackout) */}
            <div className="mt-4 rounded-lg bg-zinc-950 p-3 border border-zinc-800">
              <h3 className="mb-2 text-xs font-semibold text-zinc-400">Configurar Tela em Branco</h3>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Exibir texto..."
                  value={blackoutType === 'text' ? blackoutContent : ''}
                  className="flex-1 rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 border border-zinc-700 outline-none focus:border-emerald-500"
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) sendCommand({ type: 'set-blackout-config', blackoutType: 'text', blackoutContent: val });
                    else sendCommand({ type: 'set-blackout-config', blackoutType: 'black', blackoutContent: '' });
                  }}
                />
                <span className="text-zinc-500 text-xs">ou</span>
                <button
                  onClick={async () => {
                    if (!window.playbackApi) return;
                    const path = await window.playbackApi.selectBlackoutImage();
                    if (path) {
                      sendCommand({ type: 'set-blackout-config', blackoutType: 'image', blackoutContent: path });
                    }
                  }}
                  className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-300 hover:bg-zinc-700 border border-zinc-700"
                >
                  Escolher Imagem
                </button>
                <button
                  onClick={() => sendCommand({ type: 'set-blackout-config', blackoutType: 'black', blackoutContent: '' })}
                  disabled={blackoutType === 'black'}
                  className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-300 hover:bg-zinc-700 border border-zinc-700 disabled:opacity-50"
                >
                  Fundo Preto
                </button>
              </div>
            </div>

            {/* Configurações de Música de Fundo */}
            <div className="mt-4 rounded-lg bg-zinc-950 p-3 border border-zinc-800">
              <h3 className="mb-2 text-xs font-semibold text-zinc-400">Música de Fundo (Toca automático no fim)</h3>
              <div className="flex items-center gap-2">
                <div className="flex-1 rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-zinc-400 border border-zinc-700 truncate" title={bgMusic}>
                   {bgMusic ? shortName(bgMusic) : 'Nenhuma música selecionada'}
                </div>
                <button
                  onClick={async () => {
                    if (!window.playbackApi) return;
                    const path = await window.playbackApi.selectBgMusic();
                    if (path) {
                      sendCommand({ type: 'set-bg-music', content: path });
                    }
                  }}
                  className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-300 hover:bg-zinc-700 border border-zinc-700"
                >
                  Selecionar
                </button>
                <button
                  onClick={() => sendCommand('toggle-bg-music')}
                  disabled={!bgMusic}
                  className={`rounded-md px-4 py-1.5 text-sm font-bold disabled:opacity-40 transition-colors ${
                    isBgMusicPlaying ? 'bg-emerald-500 text-black' : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                  }`}
                >
                  {isBgMusicPlaying ? 'Parar Fundo' : 'Tocar Fundo'}
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-4 gap-3 text-xs text-zinc-400">
              <span>Status: <strong className="text-zinc-200">{status}</strong></span>
              <span>Deck no ar: <strong className="text-zinc-200">{activeDeck}</strong></span>
              <span>Atual: <strong className="text-zinc-200">{currentIndex >= 0 ? currentIndex + 1 : '-'}</strong></span>
              <span>Próximo: <strong className="text-zinc-200">{nextIndex >= 0 ? nextIndex + 1 : '-'}</strong></span>
            </div>
          </div>
        </div>
      </section>

      {showUrlModal && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-8 max-w-sm w-full text-center shadow-2xl flex flex-col items-center">
            <h3 className="text-2xl font-bold mb-2 text-emerald-400">Acesso Mobile</h3>
            <p className="text-sm text-zinc-400 mb-6">Aponte a câmera do seu celular para o QR Code (conectado na mesma rede Wi-Fi).</p>
            
            {mobileUrl && (
              <>
                <div className="bg-white p-4 rounded-xl mb-4">
                  <QRCodeSVG value={mobileUrl} size={200} />
                </div>

                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 mb-6 select-all font-mono text-emerald-400 text-sm shadow-inner w-full text-center">
                  {mobileUrl}
                </div>
              </>
            )}
            <button
              onClick={() => setShowUrlModal(false)}
              className="w-full rounded-xl bg-zinc-800 px-4 py-3 font-bold text-zinc-200 hover:bg-zinc-700 transition"
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
