import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Sidebar,
  canDropDraggedItem,
  collectAncestorContainerIds,
  computeDragAutoScrollSpeed,
  computeRequestInsertIndex,
} from '@/components/layout/Sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { setTauriBridgeAdapter } from '@/lib/tauri';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';
import { createEmptyDraft, useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

describe('Sidebar collections, subfolders, delete folder, and rename actions', () => {
  beforeEach(() => {
    setTauriBridgeAdapter(null);
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS }, resolvedTheme: 'dark', isLoaded: true });
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Users API',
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
          id: 'folder-1',
          collectionId: 'col-1',
          name: 'Accounts',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [
        {
          id: 'req-1',
          collectionId: 'col-1',
          folderId: 'folder-1',
          name: 'Get Profile',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/me',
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
      ],
      environments: [
        { id: 'g1', name: 'Global', isGlobal: true, variables: [], createdAt: '', updatedAt: '' },
      ],
      history: [],
      cookies: [],
      isLoaded: true,
    });
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-1',
          savedRequestId: 'req-1',
          collectionId: 'col-1',
          folderId: 'folder-1',
          title: 'Get Profile',
          isDirty: false,
          draft: { ...createEmptyDraft('rest'), id: 'req-1', name: 'Get Profile' },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-1',
    });
  });

  const renderSidebar = () =>
    render(
      <TooltipProvider>
        <Sidebar
          onOpenEnvironments={vi.fn()}
          onOpenCookies={vi.fn()}
          onOpenSettings={vi.fn()}
          onEditCollection={vi.fn()}
          onEditFolder={vi.fn()}
        />
      </TooltipProvider>,
    );

  it('creates nested subfolders inside folders and renames them inline', async () => {
    const user = userEvent.setup();
    renderSidebar();

    // Expand collection
    await user.click(screen.getByText('Users API'));
    expect(screen.getByText('Accounts')).toBeInTheDocument();

    // Create subfolder inside Accounts
    await user.click(screen.getByRole('button', { name: 'New subfolder in Accounts' }));
    const renameInput = screen.getByLabelText('Rename folder');
    await user.clear(renameInput);
    await user.type(renameInput, 'Billing{Enter}');

    expect(screen.getByText('Billing')).toBeInTheDocument();
    const billingFolder = useWorkspaceStore.getState().folders.find((f) => f.name === 'Billing');
    expect(billingFolder).toBeDefined();
    expect(billingFolder?.parentId).toBe('folder-1');
  });

  it('renames a saved request inline and syncs open tab title', async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByText('Users API'));
    await user.click(screen.getByText('Accounts'));
    expect(screen.getByText('Get Profile')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename Get Profile' }));
    const renameInput = screen.getByLabelText('Rename request');
    await user.clear(renameInput);
    await user.type(renameInput, 'Fetch Current User{Enter}');

    expect(screen.getByText('Fetch Current User')).toBeInTheDocument();
    expect(useWorkspaceStore.getState().savedRequests[0]?.name).toBe('Fetch Current User');
    expect(useTabsStore.getState().tabs[0]?.title).toBe('Fetch Current User');
    expect(useTabsStore.getState().tabs[0]?.draft.name).toBe('Fetch Current User');
  });

  it('deletes a folder with confirmation, cascading requests and detaching open tabs', async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByText('Users API'));
    await user.click(screen.getByRole('button', { name: 'Delete Accounts' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Accounts' }));

    expect(useWorkspaceStore.getState().folders).toHaveLength(0);
    expect(useWorkspaceStore.getState().savedRequests).toHaveLength(0);
    expect(useTabsStore.getState().tabs[0]?.savedRequestId).toBeUndefined();
    expect(useTabsStore.getState().tabs[0]?.folderId).toBeUndefined();
  });

  it('supports drag and drop for requests and folders across folders and collections while preventing cycles', async () => {
    const user = userEvent.setup();
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Users API',
          description: '',
          auth: { type: 'none' },
          variables: [],
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'col-2',
          name: 'Billing API',
          description: '',
          auth: { type: 'none' },
          variables: [],
          sortOrder: 1,
          createdAt: '',
          updatedAt: '',
        },
      ],
      folders: [
        {
          id: 'folder-1',
          collectionId: 'col-1',
          name: 'Accounts',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'folder-1-child',
          collectionId: 'col-1',
          parentId: 'folder-1',
          name: 'SubAccounts',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'folder-2',
          collectionId: 'col-2',
          name: 'Invoices',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [
        {
          id: 'req-1',
          collectionId: 'col-1',
          folderId: 'folder-1',
          name: 'Get Profile',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/me',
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
      ],
    });

    // Cycle protection: folder-1 cannot be dropped onto its descendant folder-1-child
    expect(
      canDropDraggedItem(
        { kind: 'folder', id: 'folder-1' },
        { kind: 'folder', collectionId: 'col-1', folderId: 'folder-1-child' },
        useWorkspaceStore.getState().folders,
        useWorkspaceStore.getState().savedRequests,
      ),
    ).toBe(false);

    const { container } = renderSidebar();
    await user.click(screen.getByText('Users API'));
    await user.click(screen.getByText('Accounts'));
    await user.click(screen.getByText('Billing API'));

    const reqRow = screen.getByText('Get Profile').closest('[draggable="true"]') as HTMLElement;
    const invoicesDrop = container.querySelector('[data-drop-target="folder:folder-2"]') as HTMLElement;
    const billingRootDrop = container.querySelector(
      '[data-drop-target="collection:col-2"]',
    ) as HTMLElement;

    // Drag Get Profile -> Billing API / Invoices folder
    fireEvent.dragStart(reqRow);
    fireEvent.dragOver(invoicesDrop);
    fireEvent.drop(invoicesDrop);

    await waitFor(() => {
      const movedReq = useWorkspaceStore.getState().savedRequests.find((r) => r.id === 'req-1');
      expect(movedReq?.collectionId).toBe('col-2');
      expect(movedReq?.folderId).toBe('folder-2');
      expect(useTabsStore.getState().tabs[0]?.collectionId).toBe('col-2');
      expect(useTabsStore.getState().tabs[0]?.folderId).toBe('folder-2');
    });

    // Drag Get Profile -> Billing API collection root
    const movedReqRow = screen
      .getByText('Get Profile')
      .closest('[draggable="true"]') as HTMLElement;
    fireEvent.dragStart(movedReqRow);
    fireEvent.dragOver(billingRootDrop);
    fireEvent.drop(billingRootDrop);

    await waitFor(() => {
      const rootReq = useWorkspaceStore.getState().savedRequests.find((r) => r.id === 'req-1');
      expect(rootReq?.collectionId).toBe('col-2');
      expect(rootReq?.folderId).toBeUndefined();
      expect(useTabsStore.getState().tabs[0]?.folderId).toBeUndefined();
    });

    // Drag Accounts folder -> Billing API collection root (also moves descendant SubAccounts)
    const accountsRow = container.querySelector(
      '[data-drop-target="folder:folder-1"]',
    ) as HTMLElement;
    fireEvent.dragStart(accountsRow);
    fireEvent.dragOver(billingRootDrop);
    fireEvent.drop(billingRootDrop);

    await waitFor(() => {
      const accounts = useWorkspaceStore.getState().folders.find((f) => f.id === 'folder-1');
      const sub = useWorkspaceStore.getState().folders.find((f) => f.id === 'folder-1-child');
      expect(accounts?.collectionId).toBe('col-2');
      expect(accounts?.parentId).toBeUndefined();
      expect(sub?.collectionId).toBe('col-2');
    });
  });

  it('sorts saved requests alphabetically within a folder without disturbing other containers', async () => {
    const user = userEvent.setup();
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'API',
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
          id: 'fld-1',
          collectionId: 'col-1',
          name: 'Users',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [
        {
          id: 'req-z',
          collectionId: 'col-1',
          folderId: 'fld-1',
          name: 'Zebra Users',
          protocol: 'rest',
          method: 'GET',
          url: '/z',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 0,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '',
        },
        {
          id: 'req-a',
          collectionId: 'col-1',
          folderId: 'fld-1',
          name: 'Alpha Users',
          protocol: 'rest',
          method: 'GET',
          url: '/a',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 1,
          createdAt: '2026-01-01T00:00:01Z',
          updatedAt: '',
        },
        {
          id: 'req-m',
          collectionId: 'col-1',
          folderId: 'fld-1',
          name: 'Middle Users',
          protocol: 'rest',
          method: 'GET',
          url: '/m',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 2,
          createdAt: '2026-01-01T00:00:02Z',
          updatedAt: '',
        },
      ],
    });

    renderSidebar();
    await user.click(screen.getByText('API'));
    await user.click(screen.getByText('Users'));

    await user.click(screen.getByRole('button', { name: 'Sort requests in Users' }));

    await waitFor(() => {
      const sorted = useWorkspaceStore
        .getState()
        .savedRequests.slice()
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((r) => r.name);
      expect(sorted).toEqual(['Alpha Users', 'Middle Users', 'Zebra Users']);
    });
  });

  it('locates active deeply nested saved request by expanding ancestors, clearing mismatched filter, scrolling, and shading row', async () => {
    const user = userEvent.setup();
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Platform API',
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
          id: 'fld-1',
          collectionId: 'col-1',
          name: 'Auth',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'fld-2',
          collectionId: 'col-1',
          parentId: 'fld-1',
          name: 'Tokens',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [
        {
          id: 'req-deep',
          collectionId: 'col-1',
          folderId: 'fld-2',
          name: 'Refresh Token',
          protocol: 'rest',
          method: 'POST',
          url: 'https://api.test/oauth/token',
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
      ],
    });

    // Helper collects collection + root-to-leaf ancestor folders and handles cycles safely
    const targetReq = useWorkspaceStore.getState().savedRequests[0]!;
    expect(
      collectAncestorContainerIds(targetReq, useWorkspaceStore.getState().folders),
    ).toEqual(['col-1', 'fld-1', 'fld-2']);
    expect(
      collectAncestorContainerIds(targetReq, [
        {
          id: 'fld-1',
          collectionId: 'col-1',
          parentId: 'fld-2',
          name: 'Auth',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'fld-2',
          collectionId: 'col-1',
          parentId: 'fld-1',
          name: 'Tokens',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ]),
    ).toEqual(['col-1', 'fld-1', 'fld-2']);

    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-deep',
          savedRequestId: 'req-deep',
          collectionId: 'col-1',
          folderId: 'fld-2',
          title: 'Refresh Token',
          isDirty: false,
          draft: { ...createEmptyDraft('rest'), id: 'req-deep', name: 'Refresh Token' },
          isLoading: false,
        },
        {
          id: 'tab-unsaved',
          title: 'Untitled Request',
          isDirty: false,
          draft: createEmptyDraft('rest'),
          isLoading: false,
        },
      ],
      activeTabId: 'tab-deep',
    });

    renderSidebar();

    // Collapsed initially
    expect(screen.queryByText('Refresh Token')).not.toBeInTheDocument();

    // Type a conflicting filter
    const filterInput = screen.getByLabelText('Sidebar filter');
    await user.type(filterInput, 'nonexistent');

    // Click Locate Active Request (bullseye icon)
    const locateBtn = screen.getByRole('button', { name: 'Locate Active Request' });
    expect(locateBtn).toBeEnabled();
    await user.click(locateBtn);

    expect(filterInput).toHaveValue('');
    expect(screen.getByText('Auth')).toBeInTheDocument();
    expect(screen.getByText('Tokens')).toBeInTheDocument();

    const row = screen.getByText('Refresh Token').closest('[data-request-id="req-deep"]');
    expect(row).toHaveAttribute('data-active-request', 'true');
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(scrollIntoViewMock).toHaveBeenCalled();

    // Switch to unsaved tab -> Locate button disables
    act(() => {
      useTabsStore.setState({ activeTabId: 'tab-unsaved' });
    });
    expect(screen.getByRole('button', { name: 'Locate Active Request' })).toBeDisabled();
  });

  it('computes progressive edge auto-scroll velocity inside top and bottom thresholds', () => {
    // Dead zone in middle
    expect(computeDragAutoScrollSpeed(200, 100, 400)).toBe(0);
    expect(computeDragAutoScrollSpeed(250, 100, 400)).toBe(0);
    // Degenerate container
    expect(computeDragAutoScrollSpeed(100, 100, 100)).toBe(0);

    // Top edge: closer to top => larger negative speed (progressive quadratic ramp)
    const topOuter = computeDragAutoScrollSpeed(140, 100, 400);
    const topInner = computeDragAutoScrollSpeed(110, 100, 400);
    const topAtEdge = computeDragAutoScrollSpeed(90, 100, 400);
    expect(topOuter).toBeLessThan(0);
    expect(topInner).toBeLessThan(topOuter);
    expect(topAtEdge).toBe(-760);

    // Bottom edge: closer to bottom => larger positive speed
    const bottomOuter = computeDragAutoScrollSpeed(360, 100, 400);
    const bottomInner = computeDragAutoScrollSpeed(390, 100, 400);
    const bottomAtEdge = computeDragAutoScrollSpeed(410, 100, 400);
    expect(bottomOuter).toBeGreaterThan(0);
    expect(bottomInner).toBeGreaterThan(bottomOuter);
    expect(bottomAtEdge).toBe(760);
  });

  it('computes request insert index and detects no-op adjacent slots', () => {
    const requests = [
      {
        id: 'r1',
        collectionId: 'c1',
        folderId: 'f1',
        name: 'First',
        protocol: 'rest' as const,
        method: 'GET',
        url: '',
        params: [],
        headers: [],
        auth: { type: 'inherit' as const },
        body: { mode: 'none' as const },
        graphql: { query: '', variables: '{}' },
        settings: {},
        sortOrder: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'r2',
        collectionId: 'c1',
        folderId: 'f1',
        name: 'Second',
        protocol: 'rest' as const,
        method: 'GET',
        url: '',
        params: [],
        headers: [],
        auth: { type: 'inherit' as const },
        body: { mode: 'none' as const },
        graphql: { query: '', variables: '{}' },
        settings: {},
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:01Z',
        updatedAt: '2026-01-01T00:00:01Z',
      },
      {
        id: 'r3',
        collectionId: 'c1',
        folderId: 'f1',
        name: 'Third',
        protocol: 'rest' as const,
        method: 'GET',
        url: '',
        params: [],
        headers: [],
        auth: { type: 'inherit' as const },
        body: { mode: 'none' as const },
        graphql: { query: '', variables: '{}' },
        settings: {},
        sortOrder: 2,
        createdAt: '2026-01-01T00:00:02Z',
        updatedAt: '2026-01-01T00:00:02Z',
      },
    ];

    // Dropping r1 before itself or before r2 is a no-op
    expect(
      computeRequestInsertIndex(
        'r1',
        { kind: 'request-insert', collectionId: 'c1', folderId: 'f1', targetRequestId: 'r1', position: 'before' },
        requests,
      ).isNoOp,
    ).toBe(true);
    expect(
      computeRequestInsertIndex(
        'r1',
        { kind: 'request-insert', collectionId: 'c1', folderId: 'f1', targetRequestId: 'r2', position: 'before' },
        requests,
      ).isNoOp,
    ).toBe(true);

    // Dropping r1 after r2 moves it to index 1
    expect(
      computeRequestInsertIndex(
        'r1',
        { kind: 'request-insert', collectionId: 'c1', folderId: 'f1', targetRequestId: 'r2', position: 'after' },
        requests,
      ),
    ).toEqual({ targetIndex: 1, isNoOp: false });

    // Dropping r3 before r1 moves it to index 0
    expect(
      computeRequestInsertIndex(
        'r3',
        { kind: 'request-insert', collectionId: 'c1', folderId: 'f1', targetRequestId: 'r1', position: 'before' },
        requests,
      ),
    ).toEqual({ targetIndex: 0, isNoOp: false });
  });

  it('manually reorders saved requests via drag and drop within and across folders', async () => {
    const user = userEvent.setup();
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'API',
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
          id: 'f-1',
          collectionId: 'col-1',
          name: 'Folder One',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'f-2',
          collectionId: 'col-1',
          name: 'Folder Two',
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
          folderId: 'f-1',
          name: 'First',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/1',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 0,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'req-2',
          collectionId: 'col-1',
          folderId: 'f-1',
          name: 'Second',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/2',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 1,
          createdAt: '2026-01-01T00:00:01Z',
          updatedAt: '2026-01-01T00:00:01Z',
        },
        {
          id: 'req-3',
          collectionId: 'col-1',
          folderId: 'f-1',
          name: 'Third',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/3',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 2,
          createdAt: '2026-01-01T00:00:02Z',
          updatedAt: '2026-01-01T00:00:02Z',
        },
        {
          id: 'req-4',
          collectionId: 'col-1',
          folderId: 'f-2',
          name: 'Target A',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/a',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 0,
          createdAt: '2026-01-01T00:00:03Z',
          updatedAt: '2026-01-01T00:00:03Z',
        },
        {
          id: 'req-5',
          collectionId: 'col-1',
          folderId: 'f-2',
          name: 'Target B',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/b',
          params: [],
          headers: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' },
          graphql: { query: '', variables: '{}' },
          settings: {},
          sortOrder: 1,
          createdAt: '2026-01-01T00:00:04Z',
          updatedAt: '2026-01-01T00:00:04Z',
        },
      ],
    });
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-1',
          savedRequestId: 'req-1',
          collectionId: 'col-1',
          folderId: 'f-1',
          title: 'First',
          isDirty: false,
          draft: { ...createEmptyDraft('rest'), id: 'req-1', name: 'First' },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-1',
    });

    const { container } = renderSidebar();
    await user.click(screen.getByText('API'));
    await user.click(screen.getByText('Folder One'));
    await user.click(screen.getByText('Folder Two'));

    const getRow = (id: string) =>
      container.querySelector(`[data-request-id="${id}"]`) as HTMLElement;

    // Mock bounding rects (each row 28px tall)
    const mockRowRect = (el: HTMLElement, top: number) => {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 28,
        left: 0,
        right: 200,
        width: 200,
        height: 28,
        x: 0,
        y: top,
        toJSON: () => ({}),
      });
    };

    const r1El = getRow('req-1');
    const r3El = getRow('req-3');
    mockRowRect(r1El, 100);
    mockRowRect(r3El, 156);

    const fireDragWithY = (
      el: HTMLElement,
      eventName: 'dragover' | 'drop',
      clientY: number,
    ) => {
      const ev = new Event(eventName, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clientY', { value: clientY });
      fireEvent(el, ev);
    };

    // 1. Drag First onto bottom half of Third -> First moves to end of Folder One
    fireEvent.dragStart(r1El);
    fireDragWithY(r3El, 'dragover', 178);
    expect(r3El).toHaveAttribute('data-drop-position', 'after');
    fireDragWithY(r3El, 'drop', 178);

    await waitFor(() => {
      const f1Ordered = useWorkspaceStore
        .getState()
        .savedRequests.filter((r) => r.folderId === 'f-1')
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((r) => r.name);
      expect(f1Ordered).toEqual(['Second', 'Third', 'First']);
    });

    // 2. Drag First onto top half of Second -> First moves before Second
    const r1UpdatedEl = getRow('req-1');
    const r2El = getRow('req-2');
    mockRowRect(r2El, 100);
    fireEvent.dragStart(r1UpdatedEl);
    fireDragWithY(r2El, 'dragover', 105);
    expect(r2El).toHaveAttribute('data-drop-position', 'before');
    fireDragWithY(r2El, 'drop', 105);

    await waitFor(() => {
      const f1Ordered = useWorkspaceStore
        .getState()
        .savedRequests.filter((r) => r.folderId === 'f-1')
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((r) => r.name);
      expect(f1Ordered).toEqual(['First', 'Second', 'Third']);
    });

    // 3. Drag First across folders onto top half of Target B -> inserts between Target A and Target B
    const r1CrossEl = getRow('req-1');
    const targetBEl = getRow('req-5');
    mockRowRect(targetBEl, 240);
    fireEvent.dragStart(r1CrossEl);
    fireDragWithY(targetBEl, 'dragover', 245);
    expect(targetBEl).toHaveAttribute('data-drop-position', 'before');
    fireDragWithY(targetBEl, 'drop', 245);

    await waitFor(() => {
      const f2Ordered = useWorkspaceStore
        .getState()
        .savedRequests.filter((r) => r.folderId === 'f-2')
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((r) => r.name);
      expect(f2Ordered).toEqual(['Target A', 'First', 'Target B']);
      expect(useTabsStore.getState().tabs[0]?.folderId).toBe('f-2');
    });
  });

  it('auto-scrolls smoothly near container edges during drag and stops on dragEnd', async () => {
    const user = userEvent.setup();
    const rafCallbacks: Array<{ id: number; cb: FrameRequestCallback }> = [];
    let nextRafId = 1;
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafCallbacks.push({ id, cb });
        return id;
      });
    const cancelSpy = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((id: number) => {
        const idx = rafCallbacks.findIndex((item) => item.id === id);
        if (idx >= 0) rafCallbacks.splice(idx, 1);
      });

    try {
      const { container } = renderSidebar();
      await user.click(screen.getByText('Users API'));
      await user.click(screen.getByText('Accounts'));

      const scrollEl = container.querySelector('[data-sidebar-scroll="true"]') as HTMLElement;
      Object.defineProperty(scrollEl, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(scrollEl, 'clientHeight', { value: 300, configurable: true });
      scrollEl.scrollTop = 100;
      vi.spyOn(scrollEl, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 400,
        left: 0,
        right: 260,
        width: 260,
        height: 300,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      });

      const fireDragOverY = (el: HTMLElement, clientY: number) => {
        const ev = new Event('dragover', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clientY', { value: clientY });
        fireEvent(el, ev);
      };

      const reqRow = screen.getByText('Get Profile').closest('[draggable="true"]') as HTMLElement;
      fireEvent.dragStart(reqRow);

      // Drag near bottom edge -> should schedule RAF and increase scrollTop
      fireDragOverY(scrollEl, 392);
      expect(rafCallbacks.length).toBeGreaterThan(0);

      const flushFrame = (ts: number) => {
        const item = rafCallbacks.shift();
        if (item) item.cb(ts);
      };
      act(() => {
        flushFrame(16);
        flushFrame(46);
      });
      const scrolledDown = scrollEl.scrollTop;
      expect(scrolledDown).toBeGreaterThan(100);

      // Drag near top edge -> should reverse direction and decrease scrollTop
      fireDragOverY(scrollEl, 108);
      act(() => {
        flushFrame(76);
        flushFrame(106);
      });
      expect(scrollEl.scrollTop).toBeLessThan(scrolledDown);

      // DragEnd stops RAF loop cleanly
      fireEvent.dragEnd(reqRow);
      expect(cancelSpy).toHaveBeenCalled();
    } finally {
      rafSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  });
});
