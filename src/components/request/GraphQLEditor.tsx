import * as React from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { CodeEditor } from '@/components/editor/CodeEditor';
import {
  SchemaDocsPanel,
  type SchemaDocsTarget,
} from '@/components/graphql/SchemaDocsPanel';
import { ActionTooltip } from '@/components/ui/action-tooltip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  appendOperationToDocument,
  buildOperationFromField,
  extractActiveOperationContext,
  extractOperations,
  formatGraphQL,
  formatVariablesJson,
  mergeVariablesJson,
  type GraphQLRootOperationKind,
} from '@/lib/graphql';
import { subscribeGraphQLAction } from '@/lib/graphql-actions';
import {
  autoFixGraphQLDocument,
  validateGraphQLDocument,
} from '@/lib/graphql-autofix';
import { notify } from '@/store/useNotificationStore';
import { resolveEndpointKey, useSchemaStore } from '@/store/useSchemaStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useTabsStore } from '@/store/useTabsStore';

const MIN_VARS_HEIGHT = 72;
const MAX_VARS_HEIGHT = 480;
const DEFAULT_VARS_HEIGHT = 140;

const MIN_DOCS_WIDTH = 220;
const MAX_DOCS_WIDTH = 640;
const DEFAULT_DOCS_WIDTH = 320;

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function writeStoredNumber(key: string, value: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // ignore storage errors
  }
}

export function GraphQLEditor() {
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const updateDraft = useTabsStore((s) => s.updateDraft);

  const byEndpoint = useSchemaStore((s) => s.byEndpoint);
  const fetchSchemaForTab = useSchemaStore((s) => s.fetchSchemaForTab);
  const ensureSchemaForTab = useSchemaStore((s) => s.ensureSchemaForTab);
  const autoValidateGraphqlOnOpen = useSettingsStore(
    (s) => s.settings.autoValidateGraphqlOnOpen !== false,
  );

  const [showDocs, setShowDocs] = React.useState(false);
  const [docsTarget, setDocsTarget] = React.useState<SchemaDocsTarget | undefined>();
  const [docsTargetNonce, setDocsTargetNonce] = React.useState(0);
  const [showIssuesDetail, setShowIssuesDetail] = React.useState(false);
  const [showVariables, setShowVariables] = React.useState(true);
  const [variablesHeight, setVariablesHeight] = React.useState(() =>
    readStoredNumber('riftql-gql-vars-height', DEFAULT_VARS_HEIGHT, MIN_VARS_HEIGHT, MAX_VARS_HEIGHT),
  );
  const [docsWidth, setDocsWidth] = React.useState(() =>
    readStoredNumber('riftql-gql-docs-width', DEFAULT_DOCS_WIDTH, MIN_DOCS_WIDTH, MAX_DOCS_WIDTH),
  );

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const editorColumnRef = React.useRef<HTMLDivElement | null>(null);
  const dragModeRef = React.useRef<'vars' | 'docs' | null>(null);
  const varsHeightRef = React.useRef(variablesHeight);
  const docsWidthRef = React.useRef(docsWidth);
  const triggerFetchSchemaRef = React.useRef<() => void>(() => {});
  const tabRef = React.useRef(tab);
  tabRef.current = tab;

  varsHeightRef.current = variablesHeight;
  docsWidthRef.current = docsWidth;

  React.useEffect(() => {
    return subscribeGraphQLAction((action) => {
      if (action === 'fetchSchema') {
        triggerFetchSchemaRef.current();
      } else if (action === 'toggleDocs') {
        setShowDocs((v) => !v);
      }
    });
  }, []);

  React.useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const mode = dragModeRef.current;
      if (!mode) return;

      if (mode === 'vars' && editorColumnRef.current) {
        const rect = editorColumnRef.current.getBoundingClientRect();
        const maxPossible = Math.min(MAX_VARS_HEIGHT, Math.max(MIN_VARS_HEIGHT, rect.height - 170));
        const next = Math.min(
          maxPossible,
          Math.max(MIN_VARS_HEIGHT, rect.bottom - e.clientY - 32),
        );
        setVariablesHeight(next);
      } else if (mode === 'docs' && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const maxPossible = Math.min(MAX_DOCS_WIDTH, Math.max(MIN_DOCS_WIDTH, rect.width - 240));
        const next = Math.min(
          maxPossible,
          Math.max(MIN_DOCS_WIDTH, rect.right - e.clientX),
        );
        setDocsWidth(next);
      }
    };

    const handlePointerUp = () => {
      if (dragModeRef.current === 'vars') {
        writeStoredNumber('riftql-gql-vars-height', varsHeightRef.current);
      } else if (dragModeRef.current === 'docs') {
        writeStoredNumber('riftql-gql-docs-width', docsWidthRef.current);
      }
      dragModeRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const operations = React.useMemo(
    () => (tab ? extractOperations(tab.draft.graphql.query) : []),
    [tab?.draft.graphql.query],
  );
  const activeOperation = React.useMemo(
    () =>
      tab
        ? extractActiveOperationContext(tab.draft.graphql.query, tab.draft.graphql.operationName)
        : null,
    [tab?.draft.graphql.query, tab?.draft.graphql.operationName],
  );
  const endpointKey = tab
    ? resolveEndpointKey(tab.draft.url, tab.collectionId, tab.folderId)
    : '';
  const schemaEntry = endpointKey ? byEndpoint[endpointKey] : undefined;

  React.useEffect(() => {
    const currentTab = tabRef.current;
    if (!currentTab || !endpointKey || !autoValidateGraphqlOnOpen) return;
    if (!currentTab.draft.graphql.query.trim()) return;
    void ensureSchemaForTab(currentTab, { silent: true });
  }, [tab?.id, endpointKey, autoValidateGraphqlOnOpen, ensureSchemaForTab]);

  const validationReport = React.useMemo(() => {
    if (!tab || !schemaEntry?.schema) return null;
    return validateGraphQLDocument(schemaEntry.schema, tab.draft.graphql.query);
  }, [schemaEntry?.schema, tab?.draft.graphql.query]);

  React.useEffect(() => {
    if (!validationReport || validationReport.valid) {
      setShowIssuesDetail(false);
    }
  }, [validationReport]);

  if (!tab) return null;

  const { draft } = tab;
  const namedOperations = operations.filter((op) => Boolean(op.name));

  const openDocsAt = (field?: string, type?: string, parentType?: string) => {
    const cleanType = type?.replace(/[[\]!]/g, '').trim();
    const cleanParent = parentType?.replace(/[[\]!]/g, '').trim();
    if (field && cleanParent) {
      setDocsTarget({ kind: 'field', parentTypeName: cleanParent, fieldName: field });
      setDocsTargetNonce((n) => n + 1);
      setShowDocs(true);
    } else if (cleanType || cleanParent) {
      setDocsTarget({ kind: 'type', typeName: cleanType || cleanParent! });
      setDocsTargetNonce((n) => n + 1);
      setShowDocs(true);
    }
  };

  const handleFormatQuery = () => {
    try {
      const formatted = formatGraphQL(draft.graphql.query);
      if (formatted === draft.graphql.query) return;
      updateDraft(tab.id, (prev) => ({
        ...prev,
        graphql: { ...prev.graphql, query: formatted },
      }));
    } catch {
      // Keep current text if GraphQL query has syntax errors
    }
  };

  const variablesValidation = (() => {
    if (!draft.graphql.variables.trim()) return null;
    try {
      JSON.parse(draft.graphql.variables);
      return { valid: true };
    } catch {
      return { valid: false };
    }
  })();

  const handleFormatVariables = () => {
    try {
      const formatted = formatVariablesJson(draft.graphql.variables);
      if (formatted === draft.graphql.variables) return;
      updateDraft(tab.id, (prev) => ({
        ...prev,
        graphql: { ...prev.graphql, variables: formatted },
      }));
    } catch {
      // Keep current text if variables contain invalid JSON or template tokens
    }
  };

  const handleFetchSchema = async () => {
    if (!endpointKey || schemaEntry?.loading) return;
    const schema = await fetchSchemaForTab(tab);
    if (schema) {
      setShowDocs(true);
    }
  };
  triggerFetchSchemaRef.current = () => {
    void handleFetchSchema();
  };

  const handleAutoFix = () => {
    if (!schemaEntry?.schema) return;
    const prevQuery = draft.graphql.query;
    const prevVars = draft.graphql.variables;
    const targetTabId = tab.id;

    const result = autoFixGraphQLDocument(schemaEntry.schema, prevQuery, prevVars);
    if (!result.changed) return;

    updateDraft(targetTabId, (prev) => ({
      ...prev,
      graphql: {
        ...prev.graphql,
        query: result.query,
        variables: result.variables,
      },
    }));

    const summaryPreview = result.summary.slice(0, 3).join('; ');
    const description =
      result.summary.length > 3
        ? `${summaryPreview}; +${result.summary.length - 3} more`
        : summaryPreview;

    const pushToast = result.remainingIssues.length === 0 ? notify.success : notify.info;
    pushToast(
      result.remainingIssues.length === 0
        ? 'GraphQL query auto-fixed'
        : `Applied ${result.summary.length} auto-fix${result.summary.length === 1 ? '' : 'es'}`,
      {
        description,
        actions: [
          {
            label: 'Undo',
            variant: 'secondary',
            onClick: () => {
              updateDraft(targetTabId, (prev) => ({
                ...prev,
                graphql: {
                  ...prev.graphql,
                  query: prevQuery,
                  variables: prevVars,
                },
              }));
            },
          },
        ],
      },
    );
  };

  const handleInsertOperation = (
    operationKind: GraphQLRootOperationKind,
    fieldName: string,
  ) => {
    if (!schemaEntry?.schema) return;
    const generated = buildOperationFromField(schemaEntry.schema, operationKind, fieldName);
    updateDraft(tab.id, (prev) => {
      const appended = appendOperationToDocument(prev.graphql.query, generated);
      const nextVars = mergeVariablesJson(prev.graphql.variables, generated.variables);
      return {
        ...prev,
        graphql: {
          ...prev.graphql,
          query: appended.query,
          variables: nextVars,
          operationName: appended.operationName,
        },
      };
    });
    if (Object.keys(generated.variables).length > 0) {
      setShowVariables(true);
    }
  };

  return (
    <div ref={containerRef} className="flex h-full min-h-0">
      <div ref={editorColumnRef} className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* GraphQL Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {namedOperations.length > 0 && (
              <Select
                value={draft.graphql.operationName || namedOperations[0]?.name || ''}
                onValueChange={(opName) =>
                  updateDraft(tab.id, (prev) =>
                    prev.graphql.operationName === opName
                      ? prev
                      : {
                          ...prev,
                          graphql: { ...prev.graphql, operationName: opName },
                        },
                  )
                }
              >
                <SelectTrigger className="h-6 w-48 text-[0.75rem]" aria-label="Operation">
                  <SelectValue placeholder="Operation" />
                </SelectTrigger>
                <SelectContent>
                  {namedOperations.map((op) => (
                    <SelectItem key={op.name!} value={op.name!}>
                      <span className="truncate whitespace-nowrap font-mono-code">
                        {op.operation} {op.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <ActionTooltip label="Format Query" actionId="formatBody">
              <Button size="xs" variant="secondary" onClick={handleFormatQuery}>
                <Wand2 className="h-3 w-3" />
                <span>Format</span>
              </Button>
            </ActionTooltip>
          </div>

          <div className="flex items-center gap-1.5">
            {schemaEntry?.error && (
              <Badge variant="destructive" title={schemaEntry.error}>
                Introspection failed
              </Badge>
            )}
            {schemaEntry?.schema && !schemaEntry.error && (
              <Badge variant="success">Schema Loaded</Badge>
            )}

            <ActionTooltip label="Fetch / Refresh GraphQL Schema" actionId="fetchGraphQLSchema">
              <Button
                size="xs"
                variant="secondary"
                disabled={!endpointKey || schemaEntry?.loading}
                onClick={() => void handleFetchSchema()}
              >
                {schemaEntry?.loading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>{schemaEntry?.schema ? 'Refresh Schema' : 'Fetch Schema'}</span>
              </Button>
            </ActionTooltip>

            <ActionTooltip label="Toggle Schema Docs" actionId="toggleSchemaDocs">
              <Button
                size="xs"
                variant={showDocs ? 'default' : 'secondary'}
                onClick={() => setShowDocs((v) => !v)}
              >
                <BookOpen className="h-3 w-3" />
                <span>Docs</span>
              </Button>
            </ActionTooltip>
          </div>
        </div>

        {/* Schema Validation / Auto Fix Banner */}
        {validationReport && !validationReport.valid && (
          <div
            role="status"
            className="flex flex-col gap-1.5 rounded-md border border-[#D97706]/35 bg-[#D97706]/10 px-2.5 py-1.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[#B45309] dark:text-[#FBBF24]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span className="font-medium tabular-nums">
                  {validationReport.issues.length} schema issue
                  {validationReport.issues.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowIssuesDetail((v) => !v)}
                  className="cursor-pointer underline opacity-85 hover:opacity-100"
                >
                  {showIssuesDetail ? 'Hide details' : 'Details'}
                </button>
              </div>

              {validationReport.canAutoFix && (
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  onClick={handleAutoFix}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Auto Fix</span>
                </Button>
              )}
            </div>

            {showIssuesDetail && (
              <ul className="flex flex-col gap-0.5 border-t border-[#D97706]/25 pt-1 font-mono-code text-[0.75rem] text-[var(--text-primary)]">
                {validationReport.issues.map((issue, idx) => (
                  <li key={`${idx}-${issue.message}`}>
                    {issue.line ? `L${issue.line}: ` : ''}
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Query Editor */}
        <div className="min-h-[120px] flex-1">
          <CodeEditor
            key={`gql-query-${tab.id}`}
            value={draft.graphql.query}
            language="graphql"
            graphqlSchema={schemaEntry?.schema}
            onShowInDocs={openDocsAt}
            onChange={(query) =>
              updateDraft(tab.id, (prev) => ({
                ...prev,
                graphql: { ...prev.graphql, query },
              }))
            }
            placeholder="query GetUser($id: ID!) { ... }"
            ariaLabel="GraphQL query editor"
          />
        </div>

        {/* Resizable Handle for Variables Panel */}
        {showVariables && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize Variables panel"
            onPointerDown={() => {
              dragModeRef.current = 'vars';
            }}
            className="group flex h-2 shrink-0 cursor-row-resize items-center justify-center select-none"
          >
            <div className="h-[2px] w-12 rounded-full bg-[var(--border-subtle)] transition-colors group-hover:bg-[var(--accent)]" />
          </div>
        )}

        {/* Collapsible & Resizable Variables Panel */}
        <div className="flex shrink-0 flex-col rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center justify-between gap-2 px-2.5 py-1">
            <button
              type="button"
              onClick={() => setShowVariables((v) => !v)}
              className="flex flex-1 cursor-pointer items-center gap-1.5 py-0.5 text-left text-[0.75rem] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <span>Variables (JSON)</span>
              {showVariables ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>

            <div className="flex items-center gap-1.5">
              {variablesValidation && !variablesValidation.valid && (
                <Badge variant="warning">Invalid JSON</Badge>
              )}
              <ActionTooltip label="Format Variables JSON" actionId="formatBody">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-label="Format variables JSON"
                  onClick={handleFormatVariables}
                >
                  <Wand2 className="h-3 w-3" />
                  <span>Format</span>
                </Button>
              </ActionTooltip>
            </div>
          </div>
          {showVariables && (
            <div
              style={{ height: `${variablesHeight}px` }}
              className="border-t border-[var(--border-subtle)]"
            >
              <CodeEditor
                key={`gql-vars-${tab.id}`}
                value={draft.graphql.variables}
                language="json"
                graphqlVariablesContext={{
                  schema: schemaEntry?.schema,
                  query: draft.graphql.query,
                  operationName: draft.graphql.operationName,
                }}
                onShowInDocs={openDocsAt}
                onChange={(variables) =>
                  updateDraft(tab.id, (prev) => ({
                    ...prev,
                    graphql: { ...prev.graphql, variables },
                  }))
                }
                placeholder='{"id": "1"}'
                className="rounded-t-none border-0"
                ariaLabel="GraphQL variables editor"
              />
            </div>
          )}
        </div>
      </div>

      {showDocs && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Schema Docs panel"
            onPointerDown={() => {
              dragModeRef.current = 'docs';
            }}
            className="group flex w-2 shrink-0 cursor-col-resize items-center justify-center select-none"
          >
            <div className="h-12 w-[2px] rounded-full bg-[var(--border-subtle)] transition-colors group-hover:bg-[var(--accent)]" />
          </div>
          <SchemaDocsPanel
            schema={schemaEntry?.schema}
            initialTarget={docsTarget}
            targetNonce={docsTargetNonce}
            activeOperation={activeOperation}
            width={docsWidth}
            onInsertOperation={handleInsertOperation}
            onClose={() => setShowDocs(false)}
          />
        </>
      )}
    </div>
  );
}
