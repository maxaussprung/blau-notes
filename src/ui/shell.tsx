import React, { createContext, useContext } from 'react';

export type ShellState = {
  isWide: boolean;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  currentSpaceId: string;
  setCurrentSpaceId: (id: string) => void;
  openCapture: () => void;
};

export const ShellContext = createContext<ShellState>({
  isWide: true,
  sidebarOpen: false,
  setSidebarOpen: () => {},
  currentSpaceId: '',
  setCurrentSpaceId: () => {},
  openCapture: () => {},
});

export const useShell = () => useContext(ShellContext);
