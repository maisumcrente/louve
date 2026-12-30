import { useEffect, useRef } from 'react';
import { useEngineStore } from '../store/useEngineStore';
import { useEngineSync } from '../useEngineSync';
import { toFileUrl } from '../utils/videoPath';

function setDeckState(video, { opacity, volume, playing }, masterVolume) {
  if (!video) return;

  const nextVolume = Math.max(0, Math.min(1, volume * masterVolume));
  video.style.opacity = String(opacity);
  video.volume = nextVolume;
  video.muted = nextVolume === 0;

  if (playing) {
    video.play().catch(async () => {
      video.muted = true;
      await video.play().catch(() => {});
      if (nextVolume > 0) {
        video.muted = false;
      }
    });
  } else {
    video.pause();
  }
}

export function OutputWindow() {
  useEngineSync();
  const deckARef = useRef(null);
  const deckBRef = useRef(null);
  const sourceRef = useRef({ A: null, B: null });

  const bgMusicRef = useRef(null);

  const { playlist, currentIndex, nextIndex, activeDeck, status, volume, blackout, blackoutType, blackoutContent, bgMusic, isBgMusicPlaying } = useEngineStore();

  useEffect(() => {
    const audio = bgMusicRef.current;
    if (!audio) return;
    if (isBgMusicPlaying && bgMusic) {
      if (audio.src !== toFileUrl(bgMusic)) {
        audio.src = toFileUrl(bgMusic);
      }
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [isBgMusicPlaying, bgMusic]);

  useEffect(() => {
    if (bgMusicRef.current) {
      bgMusicRef.current.volume = volume;
    }
  }, [volume]);

  function getVideo(deck) {
    return deck === 'A' ? deckARef.current : deckBRef.current;
  }

  function notifyCurrentProgress() {
    const liveDeck = activeDeck === 'B' ? 'B' : 'A';
    const liveVideo = getVideo(liveDeck);
    if (!liveVideo) return;
    const currentTime = Number.isFinite(liveVideo.currentTime) ? liveVideo.currentTime : 0;
    const duration = Number.isFinite(liveVideo.duration) ? liveVideo.duration : 0;
    window.playbackApi?.notifyOutputProgress({ currentTime, duration });
  }

  function ensureSource(deck, filePath) {
    const video = getVideo(deck);
    if (!video) return;
    if (!filePath) {
      video.removeAttribute('src');
      video.load();
      sourceRef.current[deck] = null;
      return;
    }

    if (sourceRef.current[deck] !== filePath) {
      video.src = toFileUrl(filePath);
      video.load();
      sourceRef.current[deck] = filePath;
    }
  }


  function preloadNext(inactiveDeck, filePath) {
    ensureSource(inactiveDeck, filePath);
    const video = getVideo(inactiveDeck);
    if (!video) return;
    setDeckState(video, { opacity: 0, volume: 0, playing: false }, volume);
  }

  async function runTransition(payload) {
    const fromDeck = payload.activeDeck === 'B' ? 'B' : 'A';
    const toDeck = fromDeck === 'A' ? 'B' : 'A';

    const fromVideo = getVideo(fromDeck);
    const toVideo = getVideo(toDeck);
    if (!fromVideo || !toVideo) return;

    ensureSource(toDeck, payload.nextSrc);
    toVideo.currentTime = 0;
    setDeckState(toVideo, { opacity: 0, volume: 0, playing: true }, volume);

    if (payload.mode === 'cut' || payload.durationMs <= 0) {
      setDeckState(fromVideo, { opacity: 0, volume: 0, playing: false }, volume);
      setDeckState(toVideo, { opacity: 1, volume: 1, playing: true }, volume);
      notifyCurrentProgress();
      window.playbackApi?.notifyTransitionComplete({ newDeck: toDeck });
      return;
    }

    const duration = payload.durationMs;
    const startedAt = performance.now();

    const tick = (now) => {
      const elapsed = now - startedAt;
      const ratio = Math.min(1, elapsed / duration);

      setDeckState(fromVideo, { opacity: 1 - ratio, volume: 1 - ratio, playing: true }, volume);
      setDeckState(toVideo, { opacity: ratio, volume: ratio, playing: true }, volume);

      if (ratio < 1) {
        requestAnimationFrame(tick);
      } else {
        setDeckState(fromVideo, { opacity: 0, volume: 0, playing: false }, volume);
        setDeckState(toVideo, { opacity: 1, volume: 1, playing: true }, volume);
        notifyCurrentProgress();
        window.playbackApi?.notifyTransitionComplete({ newDeck: toDeck });
      }
    };

    requestAnimationFrame(tick);
  }

  useEffect(() => {
    const playbackApi = typeof window !== 'undefined' ? window.playbackApi : undefined;

    if (!playbackApi) {
      return undefined;
    }

    const offTransition = playbackApi.onOutputTransition((payload) => {
      runTransition(payload);
    });

    const offStop = playbackApi.onOutputStop(() => {
      const videoA = deckARef.current;
      const videoB = deckBRef.current;
      if (!videoA || !videoB) return;
      setDeckState(videoA, { opacity: 0, volume: 0, playing: false }, volume);
      setDeckState(videoB, { opacity: 0, volume: 0, playing: false }, volume);
      notifyCurrentProgress();
    });

    const offSeekCurrent = playbackApi.onSeekCurrent((payload) => {
      const timeSeconds = Number(payload?.timeSeconds);
      if (Number.isNaN(timeSeconds) || timeSeconds < 0) {
        return;
      }
      const liveDeck = activeDeck === 'B' ? 'B' : 'A';
      const liveVideo = getVideo(liveDeck);
      if (!liveVideo) {
        return;
      }
      const duration = Number.isFinite(liveVideo.duration) ? liveVideo.duration : 0;
      const boundedTime = duration > 0 ? Math.min(timeSeconds, duration) : timeSeconds;
      liveVideo.currentTime = boundedTime;
      notifyCurrentProgress();
    });

    playbackApi.notifyOutputReady();

    return () => {
      offTransition?.();
      offStop?.();
      offSeekCurrent?.();
    };
  }, [activeDeck, volume]);

  useEffect(() => {
    const currentSrc = playlist[currentIndex];
    const nextSrc = playlist[nextIndex];

    if (!currentSrc) {
      const videoA = deckARef.current;
      const videoB = deckBRef.current;
      if (videoA && videoB) {
        setDeckState(videoA, { opacity: 0, volume: 0, playing: false }, volume);
        setDeckState(videoB, { opacity: 0, volume: 0, playing: false }, volume);
      }
      notifyCurrentProgress();
      return;
    }

    const liveDeck = activeDeck === 'B' ? 'B' : 'A';
    const preloadDeck = liveDeck === 'A' ? 'B' : 'A';

    ensureSource(liveDeck, currentSrc);
    preloadNext(preloadDeck, nextSrc);

    const liveVideo = getVideo(liveDeck);
    if (!liveVideo) return;

    if (status === 'playing') {
      setDeckState(liveVideo, { opacity: 1, volume: 1, playing: true }, volume);
    } else {
      setDeckState(liveVideo, { opacity: 1, volume: 1, playing: false }, volume);
    }
    notifyCurrentProgress();
  }, [playlist, currentIndex, nextIndex, activeDeck, status, volume]);

  return (
    <main className="relative h-full w-full overflow-hidden bg-black">
      <video
        ref={bgMusicRef}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-300"
        style={{ opacity: isBgMusicPlaying ? 1 : 0 }}
        playsInline
        loop
      />
      <video
        ref={deckARef}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity"
        playsInline
        preload="auto"
        onTimeUpdate={notifyCurrentProgress}
        onLoadedMetadata={notifyCurrentProgress}
        onEnded={() => window.playbackApi?.notifyVideoEnded()}
      />
      <video
        ref={deckBRef}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity"
        playsInline
        preload="auto"
        onTimeUpdate={notifyCurrentProgress}
        onLoadedMetadata={notifyCurrentProgress}
        onEnded={() => window.playbackApi?.notifyVideoEnded()}
      />
      <div 
        className="pointer-events-none absolute inset-0 z-50 bg-black transition-opacity duration-300 flex items-center justify-center" 
        style={{ opacity: blackout ? 1 : 0 }} 
      >
        {blackoutType === 'image' && blackoutContent && (
          <img src={toFileUrl(blackoutContent)} className="w-full h-full object-contain" alt="" />
        )}
        {blackoutType === 'text' && blackoutContent && (
          <div className="text-white text-6xl font-bold p-12 text-center whitespace-pre-wrap">{blackoutContent}</div>
        )}
      </div>
    </main>
  );
}
