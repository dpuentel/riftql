import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/components/modals/CommandPalette';
import { TooltipProvider } from '@/components/ui/tooltip';
import { setTauriBridgeAdapter } from '@/lib/tauri';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';
import { useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

describe('CommandPalette', () => {
  beforeEach(() => {
    setTauriBridgeAdapter(null);
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS }, isLoaded: true });
    useTabsStore.setState({ tabs: [], activeTabId: '' });
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Auth API',
          description: '',
          auth: { type: 'none' },
          variables: [],
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      folders: [
        {
          id: 'fld-admin',
          collectionId: 'col-1',
          name: 'Admin',
          baseUrl: '',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'fld-public',
          collectionId: 'col-1',
          name: 'Public',
          baseUrl: '',
          auth: { type: 'inherit' },
          sortOrder: 1,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [
        {
          id: 'req-1',
          collectionId: 'col-1',
          name: 'Fetch Session',
          protocol: 'rest',
          method: 'GET',
          url: 'https://auth.test/session',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'req-dup-1',
          collectionId: 'col-1',
          folderId: 'fld-admin',
          name: 'getUsers',
          protocol: 'graphql',
          method: 'POST',
          url: '',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'graphql' },
          graphql: { query: 'query AdminUsers { users { id } }', variables: '{}' },
          settings: {},
          sortOrder: 1,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'req-dup-2',
          collectionId: 'col-1',
          folderId: 'fld-public',
          name: 'getUsers',
          protocol: 'graphql',
          method: 'POST',
          url: '',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'graphql' },
          graphql: { query: 'query PublicUsers { users { id } }', variables: '{}' },
          settings: {},
          sortOrder: 2,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'req-3',
          collectionId: 'col-1',
          folderId: 'fld-public',
          name: 'getUserById',
          protocol: 'graphql',
          method: 'POST',
          url: '',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'graphql' },
          graphql: { query: 'query GetUser($id: ID!) { user(id: $id) { id } }', variables: '{}' },
          settings: {},
          sortOrder: 3,
          createdAt: '',
          updatedAt: '',
        },
      ],
      environments: [
        { id: 'g1', name: 'Global', isGlobal: true, variables: [], createdAt: '', updatedAt: '' },
        { id: 'e1', name: 'Production', isGlobal: false, variables: [], createdAt: '', updatedAt: '' },
      ],
    });
  });

  it('searches saved requests, displays live shortcuts, and opens clicked items', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    render(
      <TooltipProvider>
        <CommandPalette
          open
          onOpenChange={onOpenChange}
          onSendRequest={vi.fn()}
          onFormatBody={vi.fn()}
          onImportCurl={vi.fn()}
          onOpenCodeSnippet={vi.fn()}
          onToggleSidebar={vi.fn()}
          onOpenCookies={vi.fn()}
          onOpenEnvironments={vi.fn()}
          onOpenSettings={vi.fn()}
          onNewCollection={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText('Fetch Session')).toBeInTheDocument();
    expect(screen.getByText('Production')).toBeInTheDocument();

    const input = screen.getByLabelText('Command palette search');
    await user.type(input, 'Fetch Session');
    await user.click(screen.getByText('Fetch Session'));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(useTabsStore.getState().tabs.some((t) => t.savedRequestId === 'req-1')).toBe(true);
  });

  it('navigates filtered requests including duplicate names via ArrowDown/ArrowUp and selects with Enter', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    render(
      <TooltipProvider>
        <CommandPalette
          open
          onOpenChange={onOpenChange}
          onSendRequest={vi.fn()}
          onFormatBody={vi.fn()}
          onImportCurl={vi.fn()}
          onOpenCodeSnippet={vi.fn()}
          onToggleSidebar={vi.fn()}
          onOpenCookies={vi.fn()}
          onOpenEnvironments={vi.fn()}
          onOpenSettings={vi.fn()}
          onNewCollection={vi.fn()}
        />
      </TooltipProvider>,
    );

    const input = screen.getByLabelText('Command palette search');
    await user.type(input, 'getUser');

    // Disambiguation shows folder names alongside collection
    expect(screen.getByText('Auth API / Admin')).toBeInTheDocument();
    expect(screen.getAllByText('Auth API / Public').length).toBeGreaterThanOrEqual(1);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    // ArrowDown moves cleanly through duplicate-named requests to getUserById, ArrowUp steps back
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowUp}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Enter}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(useTabsStore.getState().tabs.some((t) => t.savedRequestId === 'req-3')).toBe(true);
  });

  it('selects duplicate second request cleanly with Enter after a single ArrowDown', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    render(
      <TooltipProvider>
        <CommandPalette
          open
          onOpenChange={onOpenChange}
          onSendRequest={vi.fn()}
          onFormatBody={vi.fn()}
          onImportCurl={vi.fn()}
          onOpenCodeSnippet={vi.fn()}
          onToggleSidebar={vi.fn()}
          onOpenCookies={vi.fn()}
          onOpenEnvironments={vi.fn()}
          onOpenSettings={vi.fn()}
          onNewCollection={vi.fn()}
        />
      </TooltipProvider>,
    );

    const input = screen.getByLabelText('Command palette search');
    await user.type(input, 'getUsers');
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(useTabsStore.getState().tabs.some((t) => t.savedRequestId === 'req-dup-2')).toBe(true);
  });
});
