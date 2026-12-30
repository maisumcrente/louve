import { create } from 'zustand';

export const useEngineStore = create((set) => ({
  playlist: [],
  currentIndex: -1,
  nextIndex: -1,
  activeDeck: 'A',
  status: 'stopped',
  isTransitioning: false,
  transitionMs: 1200,
  wsPort: 3030,
  outputOpen: false,
  volume: 1,
  currentTime: 0,
  duration: 0,
  blackout: false,
  blackoutType: 'black',
  blackoutContent: '',
  bgMusic: '',
  isBgMusicPlaying: false,
  setStateFromMain: (nextState) => set({ ...nextState })
}));
