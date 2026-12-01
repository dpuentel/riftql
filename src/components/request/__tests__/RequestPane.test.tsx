import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildSchema } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TabBar } from '@/components/layout/TabBar';
import { RequestPane } from '@/components/request/RequestPane';
import { Toaster } from '@/components/ui/Toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { dispatchGraphQLAction } from '@/lib/graphql-actions';
import { INTROSPECTION_QUERY } from '@/lib/graphql';
import { setTauriBridgeAdapter } from '@/lib/tauri';
import { notify } from '@/store/useNotificationStore';
import { useSchemaStore } from '@/store/useSchemaStore';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';
import { createEmptyDraft, useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { graphqlSync } from 'graphql';

describe('RequestPane and TabBar', () => {
  beforeEach(() => {
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-1',
          title: 'Untitled Request',
          isDirty: false,
          draft: createEmptyDraft('rest'),
          isLoading: false,
        },
      ],
      activeTabId: 'tab-1',
    });
  });

  it('syncs URL query parameters and supports switching to Body and Auth tabs', async () => {
    const user = userEvent.setup();

    render(
      <TooltipProvider>
        <TabBar />
        <RequestPane />
      </TooltipProvider>,
    );

    const urlInput = screen.getByLabelText('Request URL');
    await user.type(urlInput, 'https://api.test/users?page=2');

    const tabState = useTabsStore.getState().tabs[0];
    expect(tabState.draft.params).toHaveLength(1);
    expect(tabState.draft.params[0]).toMatchObject({ key: 'page', value: '2', enabled: true });

    await user.click(screen.getByRole('tab', { name: /body/i }));
    expect(screen.getByText(/this request does not have a body/i)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /auth/i }));
    expect(screen.getByText(/authorization type/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /new request tab/i }));
    expect(useTabsStore.getState().tabs).toHaveLength(2);
  });

  it('renders GraphQLEditor with cm6-graphql and operation selector when protocol is graphql', () => {
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-gql',
          title: 'GQL',
          isDirty: false,
          draft: {
            ...createEmptyDraft('graphql'),
            url: 'https://api.test/graphql',
            graphql: {
              query: 'query GetMe { me { id } }\nmutation UpdateMe { updateMe { id } }',
              variables: '{}',
            },
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-gql',
    });

    render(
      <TooltipProvider>
        <RequestPane />
      </TooltipProvider>,
    );

    const fetchBtn = screen.getByRole('button', { name: /fetch schema/i });
    const docsBtn = screen.getByRole('button', { name: /docs/i });
    expect(fetchBtn).toBeInTheDocument();
    expect(docsBtn).toBeInTheDocument();
    expect(fetchBtn.getAttribute('title')).toBeNull();
    expect(docsBtn.getAttribute('title')).toBeNull();
    expect(screen.getByLabelText('Operation')).toBeInTheDocument();
  });

  it('triggers GraphQL Schema Docs and Fetch Schema shortcuts via GraphQL action bus', async () => {
    const schema = buildSchema(`
      type Query {
        ping: String!
      }
    `);
    const intro = graphqlSync({ schema, source: INTROSPECTION_QUERY });
    setTauriBridgeAdapter({
      invoke: async <T,>(cmd: string) => {
        if (cmd === 'send_http_request_cmd') {
          return {
            responseId: 'resp-1',
            status: 200,
            statusText: 'OK',
            durationMs: 5,
            sizeBytes: 512,
            finalUrl: 'https://api.test/graphql',
            redirectCount: 0,
            headers: [],
            cookies: [],
            bodyKind: 'text',
            bodyText: JSON.stringify(intro),
            truncated: false,
          } as T;
        }
        throw new Error(`Tauri runtime unavailable for command "${cmd}"`);
      },
      openFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => null),
    });

    function ShortcutHarness() {
      useGlobalShortcuts({
        toggleSchemaDocs: () => dispatchGraphQLAction('toggleDocs'),
        fetchGraphQLSchema: () => dispatchGraphQLAction('fetchSchema'),
      });
      return (
        <TooltipProvider>
          <RequestPane />
        </TooltipProvider>
      );
    }

    useSchemaStore.setState({ byEndpoint: {} });
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-gql-shortcut',
          title: 'GQL Shortcut',
          isDirty: false,
          draft: {
            ...createEmptyDraft('graphql'),
            url: 'https://api.test/graphql',
            graphql: { query: 'query Ping { ping }', variables: '{}' },
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-gql-shortcut',
    });

    render(<ShortcutHarness />);

    expect(screen.queryByRole('complementary', { name: 'Schema Docs' })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true });
    expect(screen.getByRole('complementary', { name: 'Schema Docs' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole('complementary', { name: 'Schema Docs' })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'R', ctrlKey: true, shiftKey: true });
    expect(await screen.findByText('Schema Loaded')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Schema Docs' })).toBeInTheDocument();
    setTauriBridgeAdapter(null);
  });

  it('renames unsaved and saved requests inline from RequestPane header', async () => {
    const user = userEvent.setup();
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Billing',
          description: '',
          auth: { type: 'none' },
          variables: [],
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      folders: [],
      savedRequests: [
        {
          id: 'req-1',
          collectionId: 'col-1',
          name: 'Old Name',
          protocol: 'rest',
          method: 'GET',
          url: 'https://api.test/invoices',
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
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-saved',
          savedRequestId: 'req-1',
          collectionId: 'col-1',
          title: 'Old Name',
          isDirty: false,
          draft: { ...createEmptyDraft('rest'), id: 'req-1', name: 'Old Name' },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-saved',
    });

    render(
      <TooltipProvider>
        <TabBar />
        <RequestPane />
      </TooltipProvider>,
    );

    expect(screen.getByText('Billing /')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rename request' }));
    const input = screen.getByLabelText('Request name');
    await user.clear(input);
    await user.type(input, 'List Invoices{Enter}');

    expect(useTabsStore.getState().tabs[0]?.title).toBe('List Invoices');
    expect(useWorkspaceStore.getState().savedRequests[0]?.name).toBe('List Invoices');
  });

  it('supports resizing GraphQL panels and adding a query/mutation from Schema Docs into the editor', async () => {
    const user = userEvent.setup();
    const schema = buildSchema(`
      type User {
        id: ID!
        name: String!
      }
      type Query {
        user(id: ID!): User
      }
      type Mutation {
        deleteUser(id: ID!): Boolean!
      }
    `);

    useSchemaStore.getState().setSchema('https://api.test/graphql', schema);
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-gql-2',
          title: 'GQL Docs',
          isDirty: false,
          draft: {
            ...createEmptyDraft('graphql'),
            url: 'https://api.test/graphql',
            graphql: { query: 'query {\n  \n}', variables: '{}' },
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-gql-2',
    });

    render(
      <TooltipProvider>
        <RequestPane />
      </TooltipProvider>,
    );

    // Variables resize separator visible by default
    expect(screen.getByRole('separator', { name: /resize variables panel/i })).toBeInTheDocument();

    // Open Schema Docs -> Schema Docs resize separator renders
    await user.click(screen.getByRole('button', { name: /docs/i }));
    expect(
      screen.getByRole('separator', { name: /resize schema docs panel/i }),
    ).toBeInTheDocument();

    // Browse Query -> Add user operation to editor
    await user.click(screen.getByRole('button', { name: /query Query/i }));
    await user.click(screen.getByRole('button', { name: 'Add user to editor' }));

    let gql = useTabsStore.getState().tabs[0]?.draft.graphql;
    expect(gql?.operationName).toBe('User');
    expect(gql?.query).toContain('query User($id: ID!)');
    expect(gql?.query).toContain('user(id: $id)');
    expect(JSON.parse(gql?.variables ?? '{}')).toEqual({ id: '' });

    // Also add mutation via search box
    await user.type(screen.getByLabelText('Search schema'), 'deleteUser');
    await user.click(screen.getByRole('button', { name: 'Add deleteUser to editor' }));
    gql = useTabsStore.getState().tabs[0]?.draft.graphql;
    expect(gql?.operationName).toBe('DeleteUser');
    expect(gql?.query).toContain('mutation DeleteUser($id: ID!)');
  });

  it('displays inherited folder Base URL banner and combined URL preview in RequestPane', async () => {
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-1',
          name: 'Platform',
          description: '',
          baseUrl: 'https://api.platform.test',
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
          name: 'V1 Users',
          baseUrl: '/v1/users',
          auth: { type: 'inherit' },
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        },
      ],
      savedRequests: [],
    });

    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-inherited',
          savedRequestId: 'req-1',
          collectionId: 'col-1',
          folderId: 'fld-1',
          title: 'Get Profile',
          isDirty: false,
          draft: {
            ...createEmptyDraft('rest'),
            id: 'req-1',
            name: 'Get Profile',
            url: '/profile',
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-inherited',
    });

    render(
      <TooltipProvider>
        <RequestPane />
      </TooltipProvider>,
    );

    expect(screen.getByText(/inherits from Folder "V1 Users":/i)).toBeInTheDocument();
    expect(screen.getByText('https://api.platform.test/v1/users/profile')).toBeInTheDocument();
  });

  it('keeps clean tabs undirty when switching, formats GraphQL variables JSON, and triggers Ctrl+Enter from editor', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    function Harness() {
      useGlobalShortcuts({ sendRequest: onSend });
      return (
        <TooltipProvider>
          <TabBar />
          <RequestPane />
        </TooltipProvider>
      );
    }

    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-rest',
          savedRequestId: 'r1',
          title: 'REST One',
          isDirty: false,
          draft: {
            ...createEmptyDraft('rest'),
            id: 'r1',
            name: 'REST One',
            url: 'https://api.test/one',
            body: { mode: 'json', content: '{"ok":true}' },
          },
          isLoading: false,
        },
        {
          id: 'tab-gql',
          savedRequestId: 'r2',
          title: 'GQL Two',
          isDirty: false,
          draft: {
            ...createEmptyDraft('graphql'),
            id: 'r2',
            name: 'GQL Two',
            url: 'https://api.test/graphql',
            graphql: {
              query: 'query GetUser($id: ID!) { user(id: $id) { name } }',
              variables: '{"id":"42","active":true}',
            },
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-rest',
    });

    render(<Harness />);

    // Open Body tab on REST tab, then switch to GQL tab and back -> neither should mark dirty!
    await user.click(screen.getByRole('tab', { name: /^body$/i }));
    expect(useTabsStore.getState().tabs.every((t) => !t.isDirty)).toBe(true);

    await user.click(screen.getByText('GQL Two'));
    expect(useTabsStore.getState().tabs.every((t) => !t.isDirty)).toBe(true);

    await user.click(screen.getByText('REST One'));
    expect(useTabsStore.getState().tabs.every((t) => !t.isDirty)).toBe(true);

    // Switch to GraphQL tab, focus CodeMirror editor, press Ctrl+Enter -> sends without inserting blank line
    await user.click(screen.getByText('GQL Two'));
    const gqlEditor = screen.getByLabelText('GraphQL query editor');
    gqlEditor.focus();
    fireEvent.keyDown(gqlEditor, { key: 'Enter', ctrlKey: true });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(useTabsStore.getState().tabs[1]?.draft.graphql.query).toBe(
      'query GetUser($id: ID!) { user(id: $id) { name } }',
    );

    // Format minified GraphQL variables JSON
    await user.click(screen.getByRole('button', { name: 'Format variables JSON' }));
    expect(useTabsStore.getState().tabs[1]?.draft.graphql.variables).toBe(
      '{\n  "id": "42",\n  "active": true\n}',
    );
  });

  it('silently validates GraphQL queries against schema on open and applies undoable Auto Fix', async () => {
    const user = userEvent.setup();
    notify.clear();
    useSchemaStore.setState({ byEndpoint: {} });
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, autoValidateGraphqlOnOpen: true } });

    const backendSchema = buildSchema(`
      type Account {
        id: ID!
        email: String!
      }
      type Query {
        account(id: ID!, tenantId: ID!): Account
      }
    `);
    const intro = graphqlSync({ schema: backendSchema, source: INTROSPECTION_QUERY });
    let introspectCalls = 0;

    setTauriBridgeAdapter({
      invoke: async <T,>(cmd: string) => {
        if (cmd === 'send_http_request_cmd') {
          introspectCalls += 1;
          return {
            responseId: 'resp-intro',
            status: 200,
            statusText: 'OK',
            durationMs: 4,
            sizeBytes: 512,
            finalUrl: 'https://auto-fix.test/graphql',
            redirectCount: 0,
            headers: [],
            cookies: [],
            bodyKind: 'text',
            bodyText: JSON.stringify(intro),
            truncated: false,
          } as T;
        }
        throw new Error(`Tauri runtime unavailable for command "${cmd}"`);
      },
      openFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => null),
    });

    const originalBrokenQuery = 'query GetAcc($id: Int!) { account(id: $id) { id emial } }';
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-autofix',
          title: 'Account',
          isDirty: false,
          draft: {
            ...createEmptyDraft('graphql'),
            url: 'https://auto-fix.test/graphql',
            graphql: {
              query: originalBrokenQuery,
              variables: '{"id":"1"}',
              operationName: 'GetAcc',
            },
          },
          isLoading: false,
        },
      ],
      activeTabId: 'tab-autofix',
    });

    render(
      <TooltipProvider>
        <RequestPane />
        <Toaster />
      </TooltipProvider>,
    );

    const autoFixBtn = await screen.findByRole('button', { name: /auto fix/i });
    expect(introspectCalls).toBe(1);
    expect(screen.getByText(/schema issue/i)).toBeInTheDocument();

    await user.click(autoFixBtn);

    const fixedGql = useTabsStore.getState().tabs[0]?.draft.graphql;
    expect(fixedGql?.query).toContain('$id: ID!');
    expect(fixedGql?.query).toContain('$tenantId: ID!');
    expect(fixedGql?.query).toContain('email');
    expect(JSON.parse(fixedGql?.variables ?? '{}')).toEqual({ id: '1', tenantId: '' });
    expect(screen.queryByRole('button', { name: /auto fix/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useTabsStore.getState().tabs[0]?.draft.graphql.query).toBe(originalBrokenQuery);

    setTauriBridgeAdapter(null);
    act(() => {
      notify.clear();
    });
  });
});
