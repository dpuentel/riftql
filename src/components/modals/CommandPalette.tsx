import * as React from 'react';
import {
  BookOpen,
  Code2,
  Columns2,
  Cookie,
  FolderPlus,
  FolderUp,
  Globe,
  Import,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  SunMoon,
  Wand2,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { getMethodColorClass } from '@/lib/format';
import { dispatchGraphQLAction } from '@/lib/graphql-actions';
import { formatShortcutForDisplay, getEffectiveShortcuts } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { ShortcutActionId } from '@/types/shortcuts';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSendRequest: () => void;
  onFormatBody: () => void;
  onImportCurl: () => void;
  onImportCollection?: () => void;
  onOpenCodeSnippet: () => void;
  onToggleSidebar: () => void;
  onOpenCookies: () => void;
  onOpenEnvironments: () => void;
  onOpenSettings: () => void;
  onNewCollection: () => void;
}

interface PaletteItem {
  id: string;
  section: 'actions' | 'requests' | 'environments';
  primaryText: string;
  searchText: string;
  score: number;
  onSelect: () => void;
  renderContent: () => React.ReactNode;
}

function buildFolderPathMap(
  folders: Array<{ id: string; parentId?: string; name: string }>,
): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const paths = new Map<string, string>();
  for (const folder of folders) {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur: { id: string; parentId?: string; name: string } | undefined = folder;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    paths.set(folder.id, parts.join(' / '));
  }
  return paths;
}

function scoreItemMatch(primaryText: string, searchText: string, query: string): number {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return 1;

  const fullLower = searchText.toLowerCase();
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (!fullLower.includes(token)) {
      return 0;
    }
  }

  const primaryLower = primaryText.toLowerCase();
  let score = 10;
  if (primaryLower === normalizedQuery) {
    score += 1000;
  } else if (primaryLower.startsWith(normalizedQuery)) {
    score += 400;
  } else if (primaryLower.includes(normalizedQuery)) {
    score += 150;
  } else if (tokens.every((token) => primaryLower.includes(token))) {
    score += 60;
  }
  return score;
}

export function CommandPalette({
  open,
  onOpenChange,
  onSendRequest,
  onFormatBody,
  onImportCurl,
  onImportCollection,
  onOpenCodeSnippet,
  onToggleSidebar,
  onOpenCookies,
  onOpenEnvironments,
  onOpenSettings,
  onNewCollection,
}: CommandPaletteProps) {
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);

  const listId = React.useId();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const itemRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());

  const customShortcuts = useSettingsStore((s) => s.settings.customShortcuts);
  const activeEnvId = useSettingsStore((s) => s.settings.activeEnvironmentId);
  const toggleTheme = useSettingsStore((s) => s.toggleTheme);
  const toggleLayout = useSettingsStore((s) => s.toggleLayout);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const savedRequests = useWorkspaceStore((s) => s.savedRequests);
  const collections = useWorkspaceStore((s) => s.collections);
  const folders = useWorkspaceStore((s) => s.folders);
  const environments = useWorkspaceStore((s) => s.environments);

  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const newTab = useTabsStore((s) => s.newTab);
  const openSavedRequest = useTabsStore((s) => s.openSavedRequest);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const isActiveGraphQL = activeTab?.draft.protocol === 'graphql';

  React.useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const bindings = React.useMemo(
    () => getEffectiveShortcuts(customShortcuts),
    [customShortcuts],
  );
  const shortcutLabel = React.useCallback(
    (id: ShortcutActionId) => formatShortcutForDisplay(bindings[id]),
    [bindings],
  );

  const collectionNames = React.useMemo(
    () => new Map(collections.map((c) => [c.id, c.name])),
    [collections],
  );
  const folderPaths = React.useMemo(() => buildFolderPathMap(folders), [folders]);

  const runAndClose = React.useCallback(
    (fn: () => void) => {
      onOpenChange(false);
      fn();
    },
    [onOpenChange],
  );

  const sections = React.useMemo(() => {
    const quickActions: Array<{
      id: string;
      label: string;
      icon: React.ReactNode;
      shortcutId?: ShortcutActionId;
      onSelect: () => void;
    }> = [
      {
        id: 'new-rest-tab',
        label: 'New REST Request Tab',
        icon: <Plus className="h-3.5 w-3.5" />,
        shortcutId: 'newTab',
        onSelect: () => newTab('rest'),
      },
      {
        id: 'new-gql-tab',
        label: 'New GraphQL Request Tab',
        icon: <Plus className="h-3.5 w-3.5 text-[#E879F9]" />,
        onSelect: () => newTab('graphql'),
      },
      {
        id: 'send-request',
        label: 'Send Active Request',
        icon: <Send className="h-3.5 w-3.5 text-[var(--accent)]" />,
        shortcutId: 'sendRequest',
        onSelect: onSendRequest,
      },
      {
        id: 'format-body',
        label: 'Format Request Body / GraphQL Query',
        icon: <Wand2 className="h-3.5 w-3.5" />,
        shortcutId: 'formatBody',
        onSelect: onFormatBody,
      },
      ...(isActiveGraphQL
        ? [
            {
              id: 'fetch-gql-schema',
              label: 'Fetch / Refresh GraphQL Schema',
              icon: <RefreshCw className="h-3.5 w-3.5 text-[#E879F9]" />,
              shortcutId: 'fetchGraphQLSchema' as ShortcutActionId,
              onSelect: () => dispatchGraphQLAction('fetchSchema'),
            },
            {
              id: 'toggle-gql-docs',
              label: 'Toggle GraphQL Schema Docs',
              icon: <BookOpen className="h-3.5 w-3.5 text-[#E879F9]" />,
              shortcutId: 'toggleSchemaDocs' as ShortcutActionId,
              onSelect: () => dispatchGraphQLAction('toggleDocs'),
            },
          ]
        : []),
      {
        id: 'import-curl',
        label: 'Import cURL Command',
        icon: <Import className="h-3.5 w-3.5" />,
        shortcutId: 'importCurl',
        onSelect: onImportCurl,
      },
      ...(onImportCollection
        ? [
            {
              id: 'import-collection',
              label: 'Import Collection / Spec (Postman, Altair, Insomnia, OpenAPI)',
              icon: <FolderUp className="h-3.5 w-3.5" />,
              onSelect: onImportCollection,
            },
          ]
        : []),
      {
        id: 'copy-snippet',
        label: 'Copy as Code Snippet',
        icon: <Code2 className="h-3.5 w-3.5" />,
        shortcutId: 'openCodeSnippet',
        onSelect: onOpenCodeSnippet,
      },
      {
        id: 'new-collection',
        label: 'New Collection',
        icon: <FolderPlus className="h-3.5 w-3.5" />,
        shortcutId: 'newCollection',
        onSelect: onNewCollection,
      },
      {
        id: 'toggle-sidebar',
        label: 'Toggle Sidebar',
        icon: <PanelLeft className="h-3.5 w-3.5" />,
        shortcutId: 'toggleSidebar',
        onSelect: onToggleSidebar,
      },
      {
        id: 'toggle-layout',
        label: 'Toggle Horizontal / Vertical Split',
        icon: <Columns2 className="h-3.5 w-3.5" />,
        shortcutId: 'toggleLayout',
        onSelect: () => void toggleLayout(),
      },
      {
        id: 'toggle-theme',
        label: 'Toggle Dark / Light Theme',
        icon: <SunMoon className="h-3.5 w-3.5" />,
        shortcutId: 'toggleTheme',
        onSelect: () => void toggleTheme(),
      },
      {
        id: 'manage-cookies',
        label: 'Manage Domain Cookie Jar',
        icon: <Cookie className="h-3.5 w-3.5" />,
        shortcutId: 'openCookies',
        onSelect: onOpenCookies,
      },
      {
        id: 'manage-envs',
        label: 'Manage Environments',
        icon: <Globe className="h-3.5 w-3.5" />,
        shortcutId: 'openEnvironments',
        onSelect: onOpenEnvironments,
      },
      {
        id: 'open-settings',
        label: 'Open Settings & Shortcuts',
        icon: <Settings className="h-3.5 w-3.5" />,
        shortcutId: 'openSettings',
        onSelect: onOpenSettings,
      },
    ];

    const sortByScore = (items: PaletteItem[]) =>
      query.trim() ? [...items].sort((a, b) => b.score - a.score) : items;

    const actionItems: PaletteItem[] = sortByScore(
      quickActions
        .map((act) => ({
          id: `action:${act.id}`,
          section: 'actions' as const,
          primaryText: act.label,
          searchText: act.label,
          score: scoreItemMatch(act.label, act.label, query),
          onSelect: act.onSelect,
          renderContent: () => (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-[var(--text-secondary)]">{act.icon}</span>
                <span className="truncate">{act.label}</span>
              </div>
              {act.shortcutId && (
                <kbd className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-base)] px-1.5 py-0.5 font-mono-code text-[0.6875rem] text-[var(--text-secondary)]">
                  {shortcutLabel(act.shortcutId)}
                </kbd>
              )}
            </>
          ),
        }))
        .filter((item) => item.score > 0),
    );

    const requestItems: PaletteItem[] = sortByScore(
      savedRequests
        .map((req) => {
          const badge = req.protocol === 'graphql' ? 'GQL' : req.method;
          const colName = collectionNames.get(req.collectionId) ?? '';
          const folderPath = req.folderId ? folderPaths.get(req.folderId) ?? '' : '';
          const containerPath = [colName, folderPath].filter(Boolean).join(' / ');
          const searchText = `${req.name} ${badge} ${containerPath} ${req.url}`;

          return {
            id: `request:${req.id}`,
            section: 'requests' as const,
            primaryText: req.name,
            searchText,
            score: scoreItemMatch(req.name, searchText, query),
            onSelect: () => openSavedRequest(req),
            renderContent: () => (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'w-9 shrink-0 font-mono-code text-[0.6875rem] font-semibold',
                      getMethodColorClass(badge),
                    )}
                  >
                    {badge}
                  </span>
                  <span className="truncate font-medium">{req.name}</span>
                  {containerPath && (
                    <span className="truncate text-[0.75rem] text-[var(--text-secondary)]">
                      {containerPath}
                    </span>
                  )}
                </div>
                <span className="max-w-[160px] shrink-0 truncate font-mono-code text-[0.6875rem] text-[var(--text-tertiary)]">
                  {req.url}
                </span>
              </>
            ),
          };
        })
        .filter((item) => item.score > 0),
    );

    const customEnvs = environments.filter((e) => !e.isGlobal);
    const rawEnvItems: PaletteItem[] = [
      {
        id: 'env:__none__',
        section: 'environments',
        primaryText: 'No Environment',
        searchText: 'No Environment Clear Active',
        score: scoreItemMatch('No Environment', 'No Environment Clear Active', query),
        onSelect: () => void updateSettings({ activeEnvironmentId: undefined }),
        renderContent: () => (
          <>
            <span>No Environment</span>
            {!activeEnvId && (
              <span className="font-mono-code text-[0.6875rem] text-[var(--accent)]">
                Active
              </span>
            )}
          </>
        ),
      },
      ...customEnvs.map((env) => ({
        id: `env:${env.id}`,
        section: 'environments' as const,
        primaryText: env.name,
        searchText: `Environment ${env.name}`,
        score: scoreItemMatch(env.name, `Environment ${env.name}`, query),
        onSelect: () => void updateSettings({ activeEnvironmentId: env.id }),
        renderContent: () => (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span className="truncate">{env.name}</span>
            </div>
            {activeEnvId === env.id && (
              <span className="font-mono-code text-[0.6875rem] text-[var(--accent)]">
                Active
              </span>
            )}
          </>
        ),
      })),
    ];

    const envItems = sortByScore(rawEnvItems.filter((item) => item.score > 0));

    return [
      { key: 'actions', heading: 'Quick Actions', items: actionItems },
      { key: 'requests', heading: 'Saved Requests', items: requestItems },
      { key: 'environments', heading: 'Switch Environment', items: envItems },
    ].filter((sec) => sec.items.length > 0);
  }, [
    query,
    newTab,
    onSendRequest,
    onFormatBody,
    isActiveGraphQL,
    onImportCurl,
    onImportCollection,
    onOpenCodeSnippet,
    onNewCollection,
    onToggleSidebar,
    toggleLayout,
    toggleTheme,
    onOpenCookies,
    onOpenEnvironments,
    onOpenSettings,
    shortcutLabel,
    savedRequests,
    collectionNames,
    folderPaths,
    openSavedRequest,
    environments,
    updateSettings,
    activeEnvId,
  ]);

  const flatItems = React.useMemo(
    () => sections.flatMap((sec) => sec.items),
    [sections],
  );

  const safeActiveIndex =
    flatItems.length > 0 ? Math.min(Math.max(activeIndex, 0), flatItems.length - 1) : -1;
  const activeItem = safeActiveIndex >= 0 ? flatItems[safeActiveIndex] : undefined;
  const activeItemDomId = activeItem ? `${listId}-${activeItem.id}` : undefined;

  React.useEffect(() => {
    if (!open || !activeItem) return;
    const node = itemRefs.current.get(activeItem.id);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeItem?.id]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (flatItems.length === 0) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((prev) => {
          const cur = Math.min(Math.max(prev, 0), flatItems.length - 1);
          return (cur + 1) % flatItems.length;
        });
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((prev) => {
          const cur = Math.min(Math.max(prev, 0), flatItems.length - 1);
          return (cur - 1 + flatItems.length) % flatItems.length;
        });
        break;
      case 'Home':
        e.preventDefault();
        setActiveIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setActiveIndex(flatItems.length - 1);
        break;
      case 'Enter': {
        e.preventDefault();
        if (activeItem) {
          runAndClose(activeItem.onSelect);
        }
        break;
      }
      default:
        break;
    }
  };

  let runningIndex = 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showClose={false} className="max-w-xl overflow-hidden p-0">
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search saved requests, workspace commands, and environments.
        </DialogDescription>

        <div
          onKeyDown={handleKeyDown}
          className="flex flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]"
        >
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <input
              ref={inputRef}
              autoFocus
              type="text"
              role="combobox"
              aria-expanded={true}
              aria-controls={listId}
              aria-activedescendant={activeItemDomId}
              aria-autocomplete="list"
              aria-label="Command palette search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type a command, request name, or environment…"
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
            />
          </div>

          <div
            id={listId}
            role="listbox"
            aria-label="Command results"
            className="max-h-80 overflow-auto p-1.5 rift-scroll"
          >
            {flatItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
                No matching commands or requests.
              </div>
            ) : (
              sections.map((section, sectionIdx) => (
                <div
                  key={section.key}
                  role="group"
                  aria-label={section.heading}
                  className={cn('px-1 py-1', sectionIdx > 0 && 'mt-1')}
                >
                  <div className="pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    {section.heading}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {section.items.map((item) => {
                      const itemIndex = runningIndex++;
                      const isSelected = itemIndex === safeActiveIndex;
                      return (
                        <button
                          key={item.id}
                          ref={(node) => {
                            if (node) itemRefs.current.set(item.id, node);
                            else itemRefs.current.delete(item.id);
                          }}
                          id={`${listId}-${item.id}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-selected={isSelected ? 'true' : 'false'}
                          onMouseMove={() => {
                            if (activeIndex !== itemIndex) {
                              setActiveIndex(itemIndex);
                            }
                          }}
                          onClick={() => runAndClose(item.onSelect)}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-normal text-[var(--text-primary)] transition-colors',
                            isSelected ? 'bg-[var(--accent-muted)]' : 'hover:bg-[var(--bg-hover)]',
                          )}
                        >
                          {item.renderContent()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
