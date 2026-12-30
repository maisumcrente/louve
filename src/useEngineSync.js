import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useEngineStore } from './store/useEngineStore';

export function useEngineSync() {
  const setStateFromMain = useEngineStore((state) => state.setStateFromMain);

  useEffect(() => {
    let unsubscribe;
    let socket;
    const playbackApi = typeof window !== 'undefined' ? window.playbackApi : undefined;

    if (playbackApi) {
      playbackApi.getState().then((state) => {
        if (state) setStateFromMain(state);
      });

      unsubscribe = playbackApi.onState((state) => {
        if (state) setStateFromMain(state);
      });

      return () => {
        unsubscribe?.();
      };
    }

    const socketUrl = `${window.location.protocol}//${window.location.hostname}:3030`;
    socket = io(socketUrl, {
      transports: ['websocket', 'polling']
    });

    socket.on('engine:state', (state) => {
      if (state) setStateFromMain(state);
    });

    return () => {
      socket?.disconnect();
    };
  }, [setStateFromMain]);
}
