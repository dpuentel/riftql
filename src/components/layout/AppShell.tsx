import * as React from 'react';
import {
  Columns2,
  Command,
  Copy,
  Globe,
  Minus,
  Moon,
  PanelLeft,
  Rows2,
  Settings,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { RiftLogo } from '@/components/brand/RiftLogo';
import { Sidebar } from '@/components/layout/Sidebar';
import { TabBar } from '@/components/layout/TabBar';
import { WindowResizeHandles } from '@/components/layout/WindowResizeHandles';
import { CollectionSettingsModal } from '@/components/modals/CollectionSettingsModal';
import { CookieJarModal } from '@/components/modals/CookieJarModal';
import { EnvironmentModal } from '@/components/modals/EnvironmentModal';
import { SaveRequestModal } from '@/components/modals/SaveRequestModal';
import { RequestPane } from '@/components/request/RequestPane';
import { ResponsePane } from '@/components/response/ResponsePane';
import { ActionTooltip } from '@/components/ui/action-tooltip';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  closeWindow,
  getWindowChromeState,
  minimizeWindow,
  onWindowResized,
  startWindowDragging,
  toggleMaximizeWindow,
  type WindowChromeState,
} from '@/lib/tauri';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { CollectionRecord, FolderRecord, GitSyncStatus } from '@/types/storage';

export interface AppShellModalSlots {
  commandPaletteOpen?: boolean;
  setCommandPaletteOpen?: (open: boolean) => void;
  settingsOpen?: boolean;
  setSettingsOpen?: (open: boolean) => void;
  onOpenGitSyncSettings?: () => void;
  onOpenRemoteUpdates?: () => void;
  onOpenImportCollection?: (target?: { collectionId?: string; folderId?: string }) => void;
  onDiscoverGraphQL?: (target: { collectionId: string; folderId?: string }) => void;
  gitSyncStatus?: GitSyncStatus | null;
  importCurlOpen?: boolean;
  setImportCurlOpen?: (open: boolean) => void;
  codeSnippetOpen?: boolean;
  setCodeSnippetOpen?: (open: boolean) => void;
  envOpen?: boolean;
  setEnvOpen?: (open: boolean) => void;
  cookiesOpen?: boolean;
  setCookiesOpen?: (open: boolean) => void;
  sidebarOpen?: boolean;
  setSidebarOpen?: (open: boolean) => void;
  saveModalTabId?: string | null;
  setSaveModalTabId?: (tabId: string | null) => void;
  createCollectionTrigger?: number;
  urlInputRef?: React.RefObject<HTMLInputElement | null>;
  onPasteCurlInUrl?: (command: string) => boolean;
  extraModals?: React.ReactNode;
}

export function AppShell(props: AppShellModalSlots = {}) {
  const [localSidebarOpen, setLocalSidebarOpen] = React.useState(true);
  const [localEnvOpen, setLocalEnvOpen] = React.useState(false);
  const [localCookiesOpen, setLocalCookiesOpen] = React.useState(false);
  const [localSaveTabId, setLocalSaveTabId] = React.useState<string | null>(null);
  const [editingCollection, setEditingCollection] = React.useState<
    CollectionRecord | undefined
  >();
  const [editingFolder, setEditingFolder] = React.useState<FolderRecord | undefined>();
  const [splitRatio, setSplitRatio] = React.useState(0.5);
  const [locateRequestTrigger, setLocateRequestTrigger] = React.useState(0);
  const [windowChrome, setWindowChrome] = React.useState<WindowChromeState>({
    customTitlebar: false,
    maximized: false,
  });
  const [sidebarWidth, setSidebarWidth] = React.useState(() => {
    if (typeof localStorage === 'undefined') return 260;
    try {
      const saved = Number(localStorage.getItem('riftql-sidebar-width'));
      if (Number.isFinite(saved) && saved >= 200 && saved <= 440) return saved;
    } catch {
      // ignore storage errors
    }
    return 260;
  });
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null);
  const workspaceRowRef = React.useRef<HTMLDivElement | null>(null);
  const draggingRef = React.useRef(false);
  const draggingSidebarRef = React.useRef(false);
  const sidebarWidthRef = React.useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;

  const sidebarOpen = props.sidebarOpen ?? localSidebarOpen;
  const setSidebarOpen = props.setSidebarOpen ?? setLocalSidebarOpen;
  const envOpen = props.envOpen ?? localEnvOpen;
  const setEnvOpen = props.setEnvOpen ?? setLocalEnvOpen;
  const cookiesOpen = props.cookiesOpen ?? localCookiesOpen;
  const setCookiesOpen = props.setCookiesOpen ?? setLocalCookiesOpen;
  const saveTabId = props.saveModalTabId !== undefined ? props.saveModalTabId : localSaveTabId;
  const setSaveTabId = props.setSaveModalTabId ?? setLocalSaveTabId;

  const settings = useSettingsStore((s) => s.settings);
  const resolvedTheme = useSettingsStore((s) => s.resolvedTheme);
  const toggleTheme = useSettingsStore((s) => s.toggleTheme);
  const toggleLayout = useSettingsStore((s) => s.toggleLayout);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const environments = useWorkspaceStore((s) => s.environments);
  const customEnvs = environments.filter((e) => !e.isGlobal);

  const handleLocateActiveRequest = React.useCallback(() => {
    setSidebarOpen(true);
    setLocateRequestTrigger((n) => n + 1);
  }, [setSidebarOpen]);

  const handleLocateHandled = React.useCallback(() => {
    setLocateRequestTrigger(0);
  }, []);

  const handlePointerMove = React.useCallback(
    (e: PointerEvent) => {
      if (draggingSidebarRef.current && workspaceRowRef.current) {
        const rect = workspaceRowRef.current.getBoundingClientRect();
        const next = Math.min(440, Math.max(200, e.clientX - rect.left));
        setSidebarWidth(next);
        return;
      }
      if (!draggingRef.current || !splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (settings.layout === 'horizontal') {
        const next = (e.clientX - rect.left) / Math.max(1, rect.width);
        setSplitRatio(Math.min(0.78, Math.max(0.22, next)));
      } else {
        const next = (e.clientY - rect.top) / Math.max(1, rect.height);
        setSplitRatio(Math.min(0.78, Math.max(0.22, next)));
      }
    },
    [settings.layout],
  );

  const stopDragging = React.useCallback(() => {
    if (draggingSidebarRef.current && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('riftql-sidebar-width', String(Math.round(sidebarWidthRef.current)));
      } catch {
        // ignore storage errors
      }
    }
    draggingRef.current = false;
    draggingSidebarRef.current = false;
  }, []);

  React.useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDragging);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
    };
  }, [handlePointerMove, stopDragging]);

  React.useEffect(() => {
    let active = true;
    let unlistenResize: (() => void) | null = null;

    void getWindowChromeState().then((state) => {
      if (active) setWindowChrome(state);
    });
    void onWindowResized((maximized) => {
      if (active) {
        setWindowChrome((prev) =>
          prev.maximized === maximized ? prev : { ...prev, maximized },
        );
      }
    }).then((fn) => {
      if (active) unlistenResize = fn;
      else fn();
    });

    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  const handleHeaderMouseDown = React.useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!windowChrome.customTitlebar || e.button !== 0 || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      // Ignore synthetic React events bubbling out of portals (e.g. Radix Select/ContextMenu)
      if (!target || !e.currentTarget.contains(target)) {
        return;
      }
      if (
        target.closest(
          'button, a, input, select, textarea, [role="tab"], [role="menuitem"], [role="combobox"], [role="option"], [role="listbox"], [role="menu"], [data-no-drag]',
        )
      ) {
        return;
      }
      if (e.detail === 2) {
        void toggleMaximizeWindow().then((next) =>
          setWindowChrome((prev) =>
            prev.maximized === next ? prev : { ...prev, maximized: next },
          ),
        );
      } else if (e.detail === 1) {
        void startWindowDragging();
      }
    },
    [windowChrome.customTitlebar],
  );

  return (
    <div
      className={cn(
        'flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-base)] text-[var(--text-primary)]',
        windowChrome.customTitlebar &&
          !windowChrome.maximized &&
          'border border-[var(--border-strong)]',
      )}
    >
      {/* Top Window Chrome / Tab Bar */}
      <header
        data-tauri-drag-region={windowChrome.customTitlebar ? '' : undefined}
        onMouseDown={handleHeaderMouseDown}
        className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-base)] px-2 select-none"
      >
        <div className="flex items-center gap-2 pr-1">
          <RiftLogo size={18} />
          <span className="text-xs font-semibold tracking-tight text-[var(--text-primary)]">
            RiftQL
          </span>
        </div>

        <ActionTooltip label="Toggle Sidebar" actionId="toggleSidebar">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Toggle Sidebar"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </Button>
        </ActionTooltip>

        <TabBar />

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1">
          <Select
            value={settings.activeEnvironmentId ?? '__none__'}
            onValueChange={(val) => {
              if (val === '__manage__') {
                setEnvOpen(true);
              } else {
                void updateSettings({
                  activeEnvironmentId: val === '__none__' ? undefined : val,
                });
              }
            }}
          >
            <SelectTrigger
              aria-label="Active environment"
              className="h-7 w-36 text-[0.75rem]"
            >
              <Globe className="h-3 w-3 shrink-0 text-[var(--accent)]" />
              <SelectValue placeholder="No Environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">No Environment</SelectItem>
              {customEnvs.map((env) => (
                <SelectItem key={env.id} value={env.id}>
                  {env.name}
                </SelectItem>
              ))}
              <SelectItem value="__manage__">Manage Environments…</SelectItem>
            </SelectContent>
          </Select>

          <ActionTooltip label="Command Palette" actionId="commandPalette">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Open Command Palette"
              onClick={() => props.setCommandPaletteOpen?.(true)}
            >
              <Command className="h-3.5 w-3.5" />
            </Button>
          </ActionTooltip>

          <ActionTooltip
            label={
              settings.layout === 'horizontal'
                ? 'Switch to Vertical Split'
                : 'Switch to Horizontal Split'
            }
            actionId="toggleLayout"
          >
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Toggle Split Layout"
              onClick={() => void toggleLayout()}
            >
              {settings.layout === 'horizontal' ? (
                <Columns2 className="h-3.5 w-3.5" />
              ) : (
                <Rows2 className="h-3.5 w-3.5" />
              )}
            </Button>
          </ActionTooltip>

          <ActionTooltip label="Toggle Dark / Light Theme" actionId="toggleTheme">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Toggle Theme"
              onClick={() => void toggleTheme()}
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </Button>
          </ActionTooltip>

          <ActionTooltip label="Open Settings" actionId="openSettings">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Open Settings"
              onClick={() => props.setSettingsOpen?.(true)}
            >
              <Settings className="h-3.5 w-3.5" />
            </Button>
          </ActionTooltip>

          {windowChrome.customTitlebar && (
            <>
              <span
                aria-hidden="true"
                className="mx-1 h-4 w-px bg-[var(--border-subtle)]"
              />
              <div
                role="group"
                aria-label="Window controls"
                data-testid="window-controls"
                className="flex items-center gap-0.5"
              >
                <ActionTooltip label="Minimize">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Minimize window"
                    onClick={() => void minimizeWindow()}
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </Button>
                </ActionTooltip>
                <ActionTooltip label={windowChrome.maximized ? 'Restore' : 'Maximize'}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={windowChrome.maximized ? 'Restore window' : 'Maximize window'}
                    onClick={() =>
                      void toggleMaximizeWindow().then((next) =>
                        setWindowChrome((prev) =>
                          prev.maximized === next ? prev : { ...prev, maximized: next },
                        ),
                      )
                    }
                  >
                    {windowChrome.maximized ? (
                      <Copy className="h-3 w-3 -scale-x-100" />
                    ) : (
                      <Square className="h-3 w-3" />
                    )}
                  </Button>
                </ActionTooltip>
                <ActionTooltip label="Close">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Close window"
                    onClick={() => void closeWindow()}
                    className="hover:bg-[#DC2626] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </ActionTooltip>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div ref={workspaceRowRef} className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <>
            <Sidebar
              width={sidebarWidth}
              onOpenEnvironments={() => setEnvOpen(true)}
              onOpenCookies={() => setCookiesOpen(true)}
              onOpenSettings={() => props.setSettingsOpen?.(true)}
              onOpenGitSyncSettings={props.onOpenGitSyncSettings}
              onOpenRemoteUpdates={props.onOpenRemoteUpdates}
              onOpenImportCollection={props.onOpenImportCollection}
              onDiscoverGraphQL={props.onDiscoverGraphQL}
              gitSyncStatus={props.gitSyncStatus}
              onEditCollection={(col) => {
                setEditingFolder(undefined);
                setEditingCollection(col);
              }}
              onEditFolder={(folder) => {
                setEditingCollection(undefined);
                setEditingFolder(folder);
              }}
              createCollectionTrigger={props.createCollectionTrigger}
              locateRequestTrigger={locateRequestTrigger}
              onLocateHandled={handleLocateHandled}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize Sidebar"
              onPointerDown={() => {
                draggingSidebarRef.current = true;
              }}
              className="w-[3px] shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[var(--accent)]"
            />
          </>
        )}

        <main
          ref={splitContainerRef}
          className={cn(
            'flex min-h-0 min-w-0 flex-1 overflow-hidden',
            settings.layout === 'horizontal' ? 'flex-row' : 'flex-col',
          )}
        >
          <div
            style={
              settings.layout === 'horizontal'
                ? { width: `${splitRatio * 100}%` }
                : { height: `${splitRatio * 100}%` }
            }
            className="min-h-0 min-w-0 shrink-0 overflow-hidden"
          >
            <RequestPane
              urlInputRef={props.urlInputRef}
              onOpenSaveModal={(id) => setSaveTabId(id)}
              onOpenCodeSnippet={() => props.setCodeSnippetOpen?.(true)}
              onOpenImportCurl={() => props.setImportCurlOpen?.(true)}
              onPasteCurlInUrl={props.onPasteCurlInUrl}
              onLocateActiveRequest={handleLocateActiveRequest}
            />
          </div>

          {/* Draggable Split Handle */}
          <div
            role="separator"
            aria-orientation={settings.layout === 'horizontal' ? 'vertical' : 'horizontal'}
            onPointerDown={() => {
              draggingRef.current = true;
            }}
            className={cn(
              'shrink-0 bg-[var(--border-subtle)] transition-colors hover:bg-[var(--accent)]',
              settings.layout === 'horizontal'
                ? 'w-[3px] cursor-col-resize'
                : 'h-[3px] cursor-row-resize',
            )}
          />

          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <ResponsePane onOpenCookieJar={() => setCookiesOpen(true)} />
          </div>
        </main>
      </div>

      {/* Workspace Modals */}
      <EnvironmentModal open={envOpen} onOpenChange={setEnvOpen} />
      <CookieJarModal open={cookiesOpen} onOpenChange={setCookiesOpen} />
      <SaveRequestModal
        open={Boolean(saveTabId)}
        tabId={saveTabId}
        onOpenChange={(open) => {
          if (!open) setSaveTabId(null);
        }}
      />
      <CollectionSettingsModal
        open={Boolean(editingCollection || editingFolder)}
        collection={editingCollection}
        folder={editingFolder}
        onOpenChange={(open) => {
          if (!open) {
            setEditingCollection(undefined);
            setEditingFolder(undefined);
          }
        }}
      />

      {props.extraModals}
      <WindowResizeHandles
        enabled={windowChrome.customTitlebar && !windowChrome.maximized}
      />
    </div>
  );
}
