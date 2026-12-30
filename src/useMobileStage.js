import { useEffect, useState } from 'react';

// Tela cheia da visão de celular. O iPhone não deixa uma página pedir tela cheia nem
// travar a orientação; nesses casos a tela ocupa a página inteira e o CSS a deita.
export function useMobileStage() {
  const [stageOpen, setStageOpen] = useState(false);

  useEffect(() => {
    if (!stageOpen) return undefined;

    // O botão voltar do Android sai da tela cheia sem passar pelo closeStage.
    function onFullscreenChange() {
      if (!document.fullscreenElement) setStageOpen(false);
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.body.style.overflow = '';
    };
  }, [stageOpen]);

  async function openStage() {
    setStageOpen(true);
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await window.screen.orientation.lock('landscape');
    } catch {
      // Sem suporte: segue só com o layout em CSS.
    }
  }

  function closeStage() {
    setStageOpen(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  return { stageOpen, openStage, closeStage };
}
