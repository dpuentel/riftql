export type GraphQLToolbarAction = 'fetchSchema' | 'toggleDocs';

type Listener = (action: GraphQLToolbarAction) => void;

const listeners = new Set<Listener>();

/**
 * Lightweight imperative bus allowing global keyboard shortcuts and Command Palette
 * actions to drive the active GraphQL editor without prop-drilling through AppShell.
 */
export function dispatchGraphQLAction(action: GraphQLToolbarAction): void {
  for (const listener of listeners) {
    listener(action);
  }
}

export function subscribeGraphQLAction(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
