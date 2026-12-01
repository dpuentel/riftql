# T-105 — UI/Keyboard Polish & GraphQL Developer Experience

- **Status:** `DONE`
- **Area:** UI / Keyboard / GraphQL DX

## Summary

Address six UX and GraphQL developer-experience improvements reported from daily desktop usage (plus one visual overflow bug spotted in the GraphQL operation selector screenshot):

1. Eliminate duplicate tooltips (`ActionTooltip` Radix popup + native browser `title`) and wire missing keyboard shortcuts for GraphQL actions (`Fetch Schema`, `Docs`), while fixing `<SelectTrigger>` multi-word text wrapping in `GraphQLEditor`.
2. Fix `Ctrl+K` (`CommandPalette`) keyboard navigation and `Enter` selection after filtering requests by name.
3. Add hover documentation tooltips for GraphQL arguments, input fields, variables, and schema parameters in `CodeEditor`, Variables JSON, and `SchemaDocsPanel`.
4. Allow opening documentation for the active GraphQL operation / root fields directly from `SchemaDocsPanel` (and from `Ctrl/Cmd+Click` inside the editor).
5. Automatically validate opened GraphQL queries against cached backend introspection (non-execution, safe offline fallback) and provide an undoable **Auto Fix** action for schema drift.
6. Allow selecting a destination folder inside `DiscoverGraphQLModal` (defaulting to `Auto (AUTO-DISCOVERED)` to preserve existing behavior).

---

## Phased Action Plan

### Phase 1 — Fix Double Tooltips, Operation Selector Overflow & GraphQL Shortcuts

- **Root Causes Observed:**
  - `src/components/ui/action-tooltip.tsx` passes BOTH a Radix `<TooltipContent>` portal and `React.cloneElement(children, { title: fullTitle })`, causing browsers/WebView2 to render the native OS tooltip directly underneath or over the custom tooltip after a short hover delay.
  - `src/components/request/GraphQLEditor.tsx` uses `<SelectTrigger className="h-6 w-44 text-[0.75rem]">` containing multi-word `<span className="font-mono-code">{op.operation} {op.name}</span>`, while `src/components/ui/select.tsx` has no single-line truncation on its value slot—wrapping `mutation DummyMutation` onto two lines that bleed outside the `h-6` trigger border.
  - `Fetch / Refresh GraphQL Schema` and `Toggle Schema Docs` in `GraphQLEditor.tsx` wrap `<ActionTooltip>` without an `actionId`, so no shortcut badge is displayed; meanwhile, inline row/list micro-buttons intentionally have no shortcut because none should exist globally.
- **Changes:**
  - `src/components/ui/action-tooltip.tsx`: remove the `title: fullTitle` prop injection from `React.cloneElement` so only Radix `<TooltipContent>` displays on hover/focus. Verify every icon-only child preserves an explicit `aria-label` for accessibility.
  - Audit remaining `title=` attributes on buttons (e.g., `src/components/ui/dialog.tsx` `Close (Esc)` and resize handle) and align or convert interactive buttons to `ActionTooltip` without `title`.
  - `src/components/ui/select.tsx` & `src/components/request/GraphQLEditor.tsx`: add `min-w-0 [&>span]:truncate [&>span]:whitespace-nowrap` on `SelectTrigger` and `shrink-0` on `ChevronDown`, and apply `truncate` to the selected operation display so `mutation DummyMutation` always stays cleanly single-line inside the trigger.
  - `src/types/shortcuts.ts`, `src/lib/shortcuts.ts`, `src/App.tsx`: register `fetchGraphQLSchema` (`Mod+Shift+R`) and `toggleSchemaDocs` (`Mod+Shift+D`) in `DEFAULT_SHORTCUTS` and `useGlobalShortcuts` (acting on the active tab when `protocol === 'graphql'`, dispatching a clean store/callback/custom-event bridge to `GraphQLEditor`).
  - `src/components/request/GraphQLEditor.tsx`: pass `actionId="fetchGraphQLSchema"` and `actionId="toggleSchemaDocs"` to the `Fetch Schema` and `Docs` `ActionTooltip` wrappers, and document that low-frequency inline buttons (row remove, sort A-Z, rename icon, etc.) remain label-only without artificial global shortcuts.
- **Tests:**
  - Update `src/components/ui/__tests__/ActionTooltip.test.tsx` to verify that rendered triggers do not receive a native `title` attribute and that Radix tooltip text + live dynamic shortcuts appear on hover/focus.
  - Extend `src/components/request/__tests__/RequestPane.test.tsx` to cover `fetchGraphQLSchema` / `toggleSchemaDocs` shortcut triggers and operation selector single-line rendering.

---

### Phase 2 — Fix `Ctrl+K` Command Palette Keyboard Selection After Search

- **Root Causes Observed:**
  - `src/components/modals/CommandPalette.tsx` sets Saved Request `value={`${req.name} ${req.url} ${colName}`}` without `req.id` or folder name. When two requests share the same name and collection with empty `req.url` (common when using inherited collection/folder Base URLs), their `cmdk` item `value`s collide: `cmdk`'s `Object.is(n.current.value, next)` short-circuits `ArrowDown`/`ArrowUp` and highlights multiple rows simultaneously.
  - `cmdk@1.1.1` runs internal scoring (`shouldFilter={true}`), reorders React 19 DOM nodes directly via `appendChild`, and defers controlled `<Command.Input value={query}>` search synchronization inside a `useEffect`, making keyboard state fragile after typing.
  - Missing `loop` navigation and missing folder disambiguation; line 301 also still uses pixel class `text-[10px]` instead of `rem`.
- **Changes:**
  - Replace `cmdk` in `src/components/modals/CommandPalette.tsx` (currently the only consumer in the codebase) with a lightweight, deterministic React combobox/listbox inside the existing Radix `Dialog` (or, as a secondary fallback, `shouldFilter={false}` with unique `id`-prefixed values):
    - Filter and rank Quick Actions, Saved Requests (matching name, folder path, collection name, URL, method/protocol), and Environments synchronously inside `useMemo`.
    - Maintain `activeIndex` clamped to `[0, flatItems.length - 1]`, resetting cleanly to `0` whenever `query` or filtered results change.
    - Handle `ArrowDown`, `ArrowUp` (with wrap-around loop), `Home`, `End`, `Enter` (preventing default & executing `activeItem.onSelect`), and `Escape` consistently from `<input>` keydown, calling `scrollIntoView({ block: 'nearest' })` on the active option.
    - Keep full ARIA combobox semantics (`role="combobox"`, `aria-activedescendant`, `role="listbox"`, `role="option"`, `aria-selected`) and show `Collection / Folder` breadcrumbs to disambiguate identically named requests.
    - Replace `text-[10px]` with `text-[0.6875rem]` per `DESIGN.md`.
- **Tests:**
  - Expand `src/components/modals/__tests__/CommandPalette.test.tsx` to test keyboard-only flows: type query → `ArrowDown` / `ArrowUp` → `Enter` (with mocked Saved Requests including duplicate request names across folders/collections and inherited empty URLs).

---

### Phase 3 — Hover Documentation for GraphQL Parameters

- **Root Causes Observed:**
  - `cm6-graphql@1.0.0` exposes autocomplete, lint, and `Ctrl/Cmd+Click` jump, but includes no hover tooltip extension.
  - `src/components/graphql/SchemaDocsPanel.tsx` displays field argument names, types, and default values (`a.name`, `a.type`, `a.defaultValue`), but discards `a.description` and renders argument types as unclickable plain `<span>` elements.
- **Changes:**
  - Create `src/lib/graphql-hover.ts` (zero new npm dependencies, using `@codemirror/view`'s `hoverTooltip` alongside `graphql`'s `parse`, `TypeInfo`, `visit`, and `visitWithTypeInfo`):
    - Locate the innermost AST node at hover cursor position without crashing on partial/syntax-invalid edits (fallback graceful null when unparseable).
    - Resolve parameter and schema metadata for:
      - Field arguments (`ArgumentNode` → argument name, input type, default value, `argDef.description`, deprecation, plus compact field/enum preview for `InputObjectType` / `EnumType`).
      - Inline input object fields (`ObjectFieldNode` inside input arguments → input field type, default, description).
      - Variable definitions & usages (`VariableDefinitionNode` / `VariableNode` → variable type, default value, description of the bound argument when applicable).
      - Output fields, types, enum values, and directives (`FieldNode`, `NamedTypeNode`, `EnumValueNode`, `DirectiveNode`).
    - Include an interactive *"View in Docs"* action inside the tooltip that jumps directly to that type/field in `SchemaDocsPanel`.
  - Wire the hover extension into `src/components/editor/CodeEditor.tsx` for `language === 'graphql'` reading the live schema from `cm6-graphql`'s `getSchema(view.state)` so schema updates never remount `EditorView`.
  - Optionally surface variable type/description tooltips on JSON keys inside the `Variables (JSON)` `CodeEditor` using the active GraphQL operation's variable definitions + cached schema.
  - Update `src/components/graphql/SchemaDocsPanel.tsx` to render `a.description` on arguments (and/or interactive argument tooltips) and turn argument types into clickable buttons that navigate to their `INPUT` / `ENUM` / `SCALAR` definitions.
- **Note on Scope:** Hover parameter documentation applies specifically to GraphQL requests backed by an introspected schema; REST requests have no live server schema unless an OpenAPI/Swagger spec was imported (out of scope for this ticket).
- **Tests:**
  - Add `src/lib/__tests__/graphql-hover.test.ts` testing AST/cursor lookup across arguments, nested input object fields, variables, output fields, and syntax-incomplete queries.
  - Update `src/components/graphql/__tests__/SchemaDocsPanel.test.tsx` to verify argument descriptions and clickable input-type navigation.

---

### Phase 4 — Open Current Query / Operation Documentation in Schema Docs Panel

- **Root Causes Observed:**
  - `SchemaDocsPanel` (`src/components/graphql/SchemaDocsPanel.tsx`) stores breadcrumbs purely as type names (`string[]`) and has no field-level detail view or awareness of the active operation in the editor.
  - `GraphQLEditor.tsx` ignores the `_field` argument in `onShowInDocs={(_field, type, parentType) => ...}`, only opening `type || parentType`.
- **Changes:**
  - `src/lib/graphql.ts`: add `extractActiveOperationContext(querySource, operationName?)` returning `{ operationKind, operationName, rootFields: Array<{ fieldName: string; rootTypeName?: string }> }` (resolving fragment spreads on the root selection set cleanly).
  - `src/components/graphql/SchemaDocsPanel.tsx`:
    - Upgrade navigation breadcrumbs from `string[]` to discriminated entries:
      `{ kind: 'type'; typeName: string }` | `{ kind: 'field'; parentTypeName: string; fieldName: string }`.
    - Add a dedicated **Field / Operation Detail View** displaying field signature, description, deprecation warning, structured Arguments table (with descriptions, default values, and clickable input types), clickable Return Type link, and return type fields preview + quick `+ Add` / insert action if relevant.
    - Accept `activeOperation?: { operationKind: GraphQLRootOperationKind; operationName?: string; rootFields: string[] }` and add a prominent **"Current Query"** / **"Current Operation"** pill in `SchemaDocsPanel`:
      - Single root field → jumps straight to `{ kind: 'field', parentTypeName, fieldName }` (e.g., `Query.user` or `Mutation.createOrder`).
      - Multiple root fields in the active operation → displays a compact dropdown/pill list to pick which root field to inspect.
      - Field missing from loaded schema → shows a clear inline notice instead of failing silently.
  - `src/components/request/GraphQLEditor.tsx`: compute `activeOperation` from the active tab's query + selected `operationName` and pass it to `SchemaDocsPanel`; update `onShowInDocs` so `Ctrl/Cmd+Click` (or tooltip *"View in Docs"*) navigates to exact field views when `field` & `parentType` are provided.
- **Tests:**
  - Unit tests in `src/lib/__tests__/graphql.test.ts` for `extractActiveOperationContext` (single op, multi-op selector, fragment root fields).
  - Component tests in `SchemaDocsPanel.test.tsx` and `RequestPane.test.tsx` verifying "Current Operation" navigation and field-level breadcrumbs.

---

### Phase 5 — Auto-Validate Opened GraphQL Queries & Safe "Auto Fix"

- **Architectural Guardrails (Critical):**
  - **Never execute the user's GraphQL query or mutation against the backend on tab open** (executing a mutation or slow query automatically on click would cause destructive side effects or heavy server load).
  - Instead, validate locally against the endpoint's **GraphQL introspection schema** using `graphql`'s `validate(schema, ast)`!
  - Schema fetching on open must be **cached per endpoint with a TTL + in-flight request deduplication** (`ensureSchemaForTab` in `src/store/useSchemaStore.ts`), silent on network/offline/introspection-disabled errors (never pop alarming error toasts when opening saved requests offline), and controllable via a Settings toggle (`autoValidateGraphQLOnOpen`, default `true`, using `#[serde(default = "...")]` in Rust `AppSettings` so existing configs stay compatible).
- **Changes:**
  - `src/store/useSchemaStore.ts`: add TTL tracking (e.g., 5 min configurable/default) + `inFlightByEndpoint` map + `ensureSchemaForTab(tab)` that reuses fresh cached schemas immediately and deduplicates concurrent tab opens.
  - `src/lib/graphql-autofix.ts`: implement `validateGraphQLDocument(query, schema, options)` and `autoFixGraphQLDocument({ query, variablesJson, operationName, schema })`:
    - **Safe, deterministic repairs (applied by `Auto Fix`):**
      1. **Unknown output fields:** remove fields dropped from the schema (keeping remaining valid selections; if an object selection set becomes empty, fill safe scalar/enum leaf fields or `{ __typename }`).
      2. **High-confidence unambiguous typos:** rename fields/arguments matching Levenshtein distance ≤ 2 when there is a single clear candidate of compatible shape (e.g., `emial` → `email`).
      3. **Selection set mismatches:** add leaf selection set for object/interface/union fields missing `{ ... }`, and strip `{ ... }` attached to scalar/enum fields.
      4. **Variable type drift:** update `$var: OldType` in `VariableDefinitionNode` when its usage matches a schema argument/input field whose type/nullability changed.
      5. **Required arguments added:** insert missing non-null arguments (`arg: $arg` + `$arg: Type` definition) and merge default values non-destructively into `variablesJson` via `mergeVariablesJson`.
      6. **Removed / unknown arguments & orphaned variables:** remove dropped arguments and prune variables no longer referenced anywhere in the document.
    - **Reported as manual-only (never guessed by `Auto Fix`):**
      - GraphQL syntax errors, missing/removed root queries/mutations with no obvious unambiguous rename, ambiguous rename candidates, or structural return-type changes that require domain intent.
  - `src/components/request/GraphQLEditor.tsx` & `src/components/modals/SettingsModal.tsx`:
    - Trigger silent `ensureSchemaForTab(tab)` when a GraphQL tab opens or becomes active (when `endpointKey` is configured and `autoValidateGraphQLOnOpen !== false`).
    - Show a non-intrusive status strip above/below the toolbar when issues are detected (`2 schema issues` + collapsible diagnostic list + **`Auto Fix (2)`** / **`Fix & Review`** button).
    - Apply repairs cleanly via `updateDraft` **without** mutating CodeMirror outside history (so `Ctrl+Z` / a toast `Undo` button reverts immediately) and **without** auto-saving to SQLite/Git until the user explicitly saves.
- **Tests:**
  - Comprehensive unit suite in `src/lib/__tests__/graphql-autofix.test.ts` covering removed fields, nested empty selection recovery, typo disambiguation, variable type updates, added required args + Variables JSON merge, pruned unused variables, scalar vs object selection fixes, and refusing unsafe guesses on broken root ops/ambiguous renames.
  - Component tests in `RequestPane.test.tsx` / `GraphQLEditor` verifying silent background validation on tab activation, status banner, `Auto Fix`, and Undo behavior.

---

### Phase 6 — Destination Folder Selector in GraphQL Auto-Discover

- **Root Causes Observed:**
  - `src/components/modals/DiscoverGraphQLModal.tsx` always generates requests into a hardcoded `AUTO-DISCOVERED` subfolder under the launched container (`collectionId` / `folderId`). Users scanning a collection or folder may want generated operations placed into a chosen existing subfolder (or collection root) directly.
  - Naming note: the codebase uses hyphenated `AUTO-DISCOVERED` (`AUTO_DISCOVERED_FOLDER_NAME` in `src/lib/graphql.ts`) — keep that canonical name for consistency with existing tests and collections.
- **Changes:**
  - `src/components/modals/DiscoverGraphQLModal.tsx`:
    - Add a **Destination Folder** `<Select>` in the options bar/header reusing `buildIndentedFolders` (`src/lib/collections.ts`):
      - Default option `'__auto__'`: **`Auto (AUTO-DISCOVERED subfolder)`** (exact current behavior: reuses or creates `AUTO-DISCOVERED` inside the scanned collection/folder).
      - When opened on a **collection**: allow selecting `Collection root (No folder)` or any existing folder in that collection (`buildIndentedFolders(folders, collectionId)`).
      - When opened on a **folder**: scope destination choices by default to **`This folder`**, **`Auto (AUTO-DISCOVERED)`**, and descendant subfolders (`collectDescendantFolderIds`) so generated requests always inherit the scanned folder's Base URL/Auth and remain visible to future duplicate-coverage scans (optionally allow toggling *"Show all folders in collection"* with a clear warning if Base URL/Auth or coverage scope differs).
    - Update `handleGenerate()` to resolve `targetFolderId` (`undefined` for collection root when explicitly selected at collection level, chosen `folder.id`, or created/reused `AUTO-DISCOVERED` folder), compute `startSortOrder` cleanly for the target container, and update `DialogDescription` + `onGenerated` summary message accurately.
- **Tests:**
  - Expand `src/components/modals/__tests__/DiscoverGraphQLModal.test.tsx` to cover:
    - Default behavior (`Auto (AUTO-DISCOVERED)`) unchanged when no folder is picked.
    - Generating into a specific existing nested folder (without creating `AUTO-DISCOVERED`).
    - Generating into collection root when opened at collection level.
    - Verifying duplicate-coverage detection (`Covered`) on subsequent scans.

---

## Technical Risks & Design Decisions

1. **Removing `title` in `ActionTooltip`:** Screen readers rely on `aria-label` (or text content inside the button), not `title`. Any icon-only button wrapped by `ActionTooltip` must have an explicit `aria-label` so removing `title` never harms accessibility.
2. **Replacing `cmdk` vs patching `cmdk`:** `CommandPalette.tsx` is the only consumer of `cmdk`. A small custom combobox/listbox inside Radix `Dialog` eliminates third-party DOM reordering bugs in React 19 permanently and keeps keyboard handling predictable without removing `cmdk` from `package.json` until verified clean.
3. **Auto-Validation Latency & Rate Limits:** Endpoint-level in-memory TTL caching + in-flight deduplication ensures switching rapidly between 10 tabs against the same endpoint sends at most **1** introspection request, and silent failure ensures offline/auth-gated/introspection-disabled APIs do not spam error banners.
4. **Auto-Fix Conservatism:** Schema drift fixes should never silently invent intent or delete an entire query body. Unfixable diagnostics stay highlighted with clear reasons while safe structural fixes apply as normal undoable draft changes.
5. **Auto-Discover Folder Scope:** Allowing generation outside the scanned folder subtree would make the next scan inside that folder re-propose the same operations as "new" (because `existingInScope` filters to `collectDescendantFolderIds`) and could break inherited Base URL/Auth; scoping folder-level scans to the folder subtree by default avoids silent bugs.

---

## Acceptance Criteria & Verification

- **Phase 1:** Hovering any toolbar button shows only the single RiftQL Radix tooltip (never a double native `title` tooltip); `Fetch Schema` and `Docs` show working shortcuts; `SelectTrigger` truncates long `operation Name` labels cleanly inside its border.
- **Phase 2:** Opening `Ctrl+K`, typing a request name (even with duplicate names across collections/folders or empty URLs), navigating with `ArrowUp`/`ArrowDown`, and pressing `Enter` consistently selects and opens the highlighted request.
- **Phase 3:** Hovering arguments, input object fields, variables, and schema fields in the GraphQL editor (and argument types in `SchemaDocsPanel`) displays rich parameter docs without remounting `EditorView`.
- **Phase 4:** `SchemaDocsPanel` offers quick access to the active operation's documentation and `Ctrl/Cmd+Click` opens the exact field view.
- **Phase 5:** Opening a GraphQL request validates silently against cached introspection (never executing queries/mutations), lists schema mismatches, and offers an undoable **Auto Fix** button for deterministic fixes.
- **Phase 6:** `DiscoverGraphQLModal` lets users choose any valid destination folder while defaulting cleanly to `AUTO-DISCOVERED`.
- **Full Verification Suite:**
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm build`
  - `cargo test --manifest-path src-tauri/Cargo.toml --offline`
