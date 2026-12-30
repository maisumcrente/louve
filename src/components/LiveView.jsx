import { useEffect, useRef, useState } from 'react';
import { useEngineStore } from '../store/useEngineStore';
import { toFileUrl } from '../utils/videoPath';

const SYNC_INTERVAL_MS = 250;
// Sem progresso novo por esse tempo, a saída parou de tocar ou a conexão caiu.
const STALE_AFTER_MS = 2000;
// Acima disso pula direto para o ponto certo; abaixo, ajusta a velocidade aos poucos.
const SEEK_DRIFT_SECONDS = 1;
const RATE_DRIFT_SECONDS = 0.12;
const SEEK_COOLDOWN_MS = 2000;
const OUTGOING_TIME_MS = 1500;

// Espelho mudo da janela de saída. Usa os mesmos decks A/B: o deck ativo segue o
// tempo informado pelo computador e o outro já fica com o próximo vídeo.
export function LiveView() {
  const {
    playlist,
    currentIndex,
    nextIndex,
    activeDeck,
    status,
    isTransitioning,
    transitionMs,
    outputOpen,
    currentTime,
    blackout,
    blackoutType,
    blackoutContent,
    isBgMusicPlaying
  } = useEngineStore();

  const videoRefs = useRef({ A: null, B: null });
  const sampleRef = useRef({ time: 0, at: 0 });
  const previousDeckRef = useRef({ deck: '', src: '' });
  const outgoingRef = useRef({ time: 0, until: 0 });
  const lastSeekAtRef = useRef(0);
  const [failedSrc, setFailedSrc] = useState({ A: '', B: '' });
  const [needsTap, setNeedsTap] = useState(false);
  const [hasSignal, setHasSignal] = useState(false);

  const liveDeck = activeDeck === 'B' ? 'B' : 'A';
  const idleDeck = liveDeck === 'A' ? 'B' : 'A';
  const currentSrc = playlist[currentIndex] || '';
  const nextSrc = playlist[nextIndex] || '';
  const deckSrc = { [liveDeck]: currentSrc, [idleDeck]: nextSrc };
  const shouldPlay = outputOpen && status === 'playing' && !!currentSrc;

  useEffect(() => {
    const old = outgoingRef.current;
    if (performance.now() < old.until && Math.abs(currentTime - old.time) < 1) return;
    sampleRef.current = { time: currentTime, at: performance.now() };
  }, [currentTime]);

  // Ao trocar de deck, os primeiros estados ainda podem trazer o tempo do vídeo anterior.
  // Ignora esses valores para não pular o vídeo novo para o lugar errado.
  useEffect(() => {
    const previous = previousDeckRef.current;
    if (previous.src && previous.deck !== liveDeck) {
      sampleRef.current = null;
      outgoingRef.current = {
        time: useEngineStore.getState().currentTime,
        until: performance.now() + OUTGOING_TIME_MS
      };
    }
    previousDeckRef.current = { deck: liveDeck, src: currentSrc };
  }, [liveDeck, currentSrc]);

  // Ao dar play, conta a partir do ponto em que estava pausado.
  useEffect(() => {
    if (shouldPlay && sampleRef.current) sampleRef.current.at = performance.now();
  }, [shouldPlay]);

  function play(video) {
    video.muted = true;
    video.play().then(
      () => setNeedsTap(false),
      (error) => {
        if (error.name === 'NotAllowedError') setNeedsTap(true);
      }
    );
  }

  useEffect(() => {
    // Um deck recém-ativado precisa poder se alinhar na hora.
    lastSeekAtRef.current = 0;

    function sync() {
      const live = videoRefs.current[liveDeck];
      const idle = videoRefs.current[idleDeck];
      if (idle && !isTransitioning && !idle.paused) idle.pause();
      if (!sampleRef.current) return;

      const now = performance.now();
      const age = now - sampleRef.current.at;
      const fresh = age < STALE_AFTER_MS;
      const playing = shouldPlay && fresh;
      setHasSignal(fresh);

      if (!live || !currentSrc || live.readyState < 1) return;

      const target = sampleRef.current.time + (playing ? age / 1000 : 0);
      const drift = target - live.currentTime;

      if (playing) {
        if (live.paused && !live.ended) play(live);
        const canSeek = !live.seeking && now - lastSeekAtRef.current > SEEK_COOLDOWN_MS;
        if (Math.abs(drift) > SEEK_DRIFT_SECONDS) {
          live.playbackRate = 1;
          if (canSeek) {
            live.currentTime = target;
            lastSeekAtRef.current = now;
          }
        } else {
          live.playbackRate = Math.abs(drift) > RATE_DRIFT_SECONDS ? 1 + Math.sign(drift) * 0.1 : 1;
        }
        return;
      }

      if (!live.paused) live.pause();
      if (!live.seeking && Math.abs(drift) > 0.1) live.currentTime = target;
    }

    sync();
    const timer = setInterval(sync, SYNC_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [liveDeck, idleDeck, currentSrc, shouldPlay, isTransitioning]);

  useEffect(() => {
    const incoming = videoRefs.current[idleDeck];
    if (!isTransitioning || !incoming) return;
    incoming.playbackRate = 1;
    incoming.currentTime = 0;
    play(incoming);
  }, [isTransitioning, idleDeck]);

  const visibleDeck = isTransitioning ? idleDeck : liveDeck;
  const failed = !!deckSrc[visibleDeck] && failedSrc[visibleDeck] === deckSrc[visibleDeck];

  let badge = { text: 'PARADO', className: 'bg-zinc-700 text-zinc-200' };
  if (!outputOpen) badge = { text: 'FECHADA', className: 'bg-zinc-700 text-zinc-200' };
  else if (shouldPlay && !hasSignal) badge = { text: 'SEM SINAL', className: 'bg-amber-500 text-black' };
  else if (shouldPlay) badge = { text: 'AO VIVO', className: 'bg-red-600 text-white' };

  let message = '';
  if (!outputOpen) message = 'A apresentação está fechada';
  else if (!currentSrc) message = 'Nenhum vídeo na playlist';
  else if (failed && !blackout) message = 'O celular não consegue exibir este vídeo. No computador ele segue normalmente.';

  return (
    <div
      className="relative aspect-video w-full overflow-hidden rounded-2xl border border-zinc-700 bg-black"
      style={{ containerType: 'inline-size' }}
    >
      {['A', 'B'].map((deck) => (
        <video
          key={deck}
          ref={(element) => {
            videoRefs.current[deck] = element;
          }}
          src={deckSrc[deck] ? toFileUrl(deckSrc[deck]) : undefined}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          style={{
            opacity: deck === visibleDeck && deckSrc[deck] ? 1 : 0,
            transition: isTransitioning ? `opacity ${transitionMs}ms linear` : 'none'
          }}
          muted
          playsInline
          preload={deck === liveDeck ? 'auto' : 'metadata'}
          onError={() => setFailedSrc((previous) => ({ ...previous, [deck]: deckSrc[deck] }))}
          onLoadedMetadata={() => setFailedSrc((previous) => ({ ...previous, [deck]: '' }))}
        />
      ))}

      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black transition-opacity duration-300"
        style={{ opacity: blackout ? 1 : 0 }}
      >
        {blackoutType === 'image' && blackoutContent && (
          <img src={toFileUrl(blackoutContent)} className="h-full w-full object-contain" alt="" />
        )}
        {blackoutType === 'text' && blackoutContent && (
          <div
            className="whitespace-pre-wrap text-center font-bold text-white"
            style={{ fontSize: '3.125cqw', padding: '2.5cqw' }}
          >
            {blackoutContent}
          </div>
        )}
      </div>

      {message && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-zinc-300">
          {message}
        </div>
      )}

      {needsTap && shouldPlay && !message && (
        <button
          onClick={() => play(videoRefs.current[visibleDeck])}
          className="absolute inset-0 flex items-center justify-center bg-black/60 text-base font-bold text-white"
        >
          Toque para ver ao vivo
        </button>
      )}

      <span className={`pointer-events-none absolute left-2 top-2 rounded px-2 py-0.5 text-xs font-bold ${badge.className}`}>
        {badge.text}
      </span>
      {isBgMusicPlaying && (
        <span className="pointer-events-none absolute right-2 top-2 rounded bg-emerald-500 px-2 py-0.5 text-xs font-bold text-black">
          FUNDO MUSICAL
        </span>
      )}
    </div>
  );
}
