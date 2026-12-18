import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';

export interface DialogFilter {
  name: string;
  extensions: string[];
}

export type TauriBridgeAdapter = {
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
  openFile: (options?: {
    title?: string;
    multiple?: boolean;
    filters?: DialogFilter[];
  }) => Promise<string | null>;
  saveFile: (options?: {
    title?: string;
    defaultPath?: string;
    filters?: DialogFilter[];
  }) => Promise<string | null>;
  openDirectory?: (options?: {
    title?: string;
    defaultPath?: string;
  }) => Promise<string | null>;
  listen?: <T>(
    event: string,
    handler: (payload: T) => void,
  ) => Promise<() => void> | (() => void);
};

let customAdapter: TauriBridgeAdapter | null = null;

export function setTauriBridgeAdapter(adapter: TauriBridgeAdapter | null): void {
  customAdapter = adapter;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

export function hasNativeFileBridge(): boolean {
  return Boolean(customAdapter) || isTauriRuntime();
}

export async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (customAdapter) {
    return customAdapter.invoke<T>(command, args);
  }
  if (!isTauriRuntime()) {
    throw new Error(`Tauri runtime unavailable for command "${command}"`);
  }
  return invoke<T>(command, args);
}

export async function pickOpenFile(options?: {
  title?: string;
  filters?: DialogFilter[];
}): Promise<string | null> {
  if (customAdapter) {
    return customAdapter.openFile({
      title: options?.title,
      multiple: false,
      filters: options?.filters,
    });
  }
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    title: options?.title ?? 'Select file',
    multiple: false,
    directory: false,
    filters: options?.filters,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveFile(options?: {
  title?: string;
  defaultPath?: string;
  filters?: DialogFilter[];
}): Promise<string | null> {
  if (customAdapter) {
    return customAdapter.saveFile(options);
  }
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await saveDialog({
    title: options?.title ?? 'Save file',
    defaultPath: options?.defaultPath,
    filters: options?.filters,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickOpenDirectory(options?: {
  title?: string;
  defaultPath?: string;
}): Promise<string | null> {
  if (customAdapter?.openDirectory) {
    return customAdapter.openDirectory(options);
  }
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    title: options?.title ?? 'Select folder',
    defaultPath: options?.defaultPath,
    multiple: false,
    directory: true,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function listenEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (customAdapter?.listen) {
    return customAdapter.listen<T>(event, handler);
  }
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (ev) => {
    handler(ev.payload);
  });
}

export type WindowResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

export interface WindowChromeState {
  customTitlebar: boolean;
  maximized: boolean;
}

const mockWindowResizeListeners = new Set<(maximized: boolean) => void>();
let mockWindowChromeState: WindowChromeState = {
  customTitlebar: false,
  maximized: false,
};

export function __setMockWindowChromeState(next: Partial<WindowChromeState>): void {
  const prevMaximized = mockWindowChromeState.maximized;
  mockWindowChromeState = {
    ...mockWindowChromeState,
    ...next,
  };
  if (mockWindowChromeState.maximized !== prevMaximized) {
    for (const listener of mockWindowResizeListeners) {
      listener(mockWindowChromeState.maximized);
    }
  }
}

export function __resetMockWindowChromeState(): void {
  mockWindowResizeListeners.clear();
  mockWindowChromeState = { customTitlebar: false, maximized: false };
}

export async function getWindowChromeState(): Promise<WindowChromeState> {
  if (!isTauriRuntime()) {
    return { ...mockWindowChromeState };
  }
  try {
    const win = getCurrentWindow();
    const [decorated, maximized] = await Promise.all([win.isDecorated(), win.isMaximized()]);
    return {
      customTitlebar: !decorated,
      maximized,
    };
  } catch {
    return { customTitlebar: false, maximized: false };
  }
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) {
    const next = !mockWindowChromeState.maximized;
    mockWindowChromeState = {
      ...mockWindowChromeState,
      maximized: next,
    };
    for (const listener of mockWindowResizeListeners) {
      listener(next);
    }
    return next;
  }
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function closeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().close();
}

export async function startWindowDragging(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().startDragging();
}

export async function startWindowResizeDragging(
  direction: WindowResizeDirection,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().startResizeDragging(direction);
}

export async function onWindowResized(
  handler: (maximized: boolean) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    mockWindowResizeListeners.add(handler);
    return () => {
      mockWindowResizeListeners.delete(handler);
    };
  }
  const win = getCurrentWindow();
  return win.onResized(() => {
    void win
      .isMaximized()
      .then(handler)
      .catch(() => {});
  });
}
