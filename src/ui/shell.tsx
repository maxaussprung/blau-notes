import React, { createContext, useContext } from 'react';

export type ShellState = {
  isWide: boolean;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  currentSpaceId: string;
  setCurrentSpaceId: (id: string) => void;
  openFeedback: () => void;
};

export const ShellContext = createContext<ShellState>({
  isWide: true,
  sidebarOpen: false,
  setSidebarOpen: () => {},
  currentSpaceId: '',
  setCurrentSpaceId: () => {},
  openFeedback: () => {},
});

export const useShell = () => useContext(ShellContext);
