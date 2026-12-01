import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildSchema } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { SchemaDocsPanel } from '@/components/graphql/SchemaDocsPanel';
import { TooltipProvider } from '@/components/ui/tooltip';

describe('SchemaDocsPanel', () => {
  const schema = buildSchema(`
    enum Status {
      ACTIVE
      ARCHIVED
    }
    input AccountFilter {
      status: Status = ACTIVE
    }
    type Account {
      id: ID!
      email: String!
      status: Status!
    }
    type Query {
      account(
        "Target account ID"
        id: ID!
        "Optional visibility filter"
        filter: AccountFilter
      ): Account
      health: Boolean!
    }
    type Mutation {
      archiveAccount(id: ID!): Account!
    }
  `);

  it('browses root types, drills into fields/types, and navigates breadcrumbs', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <TooltipProvider>
        <SchemaDocsPanel schema={schema} onClose={onClose} />
      </TooltipProvider>,
    );

    expect(screen.getByText('Root')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /query Query/i }));

    expect(screen.getByText('account')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Account' }));

    expect(screen.getByText('email')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Root' }));
    expect(screen.getByText('All Types (8)')).toBeInTheDocument();
  });

  it('opens current operation docs with argument descriptions, clickable input types, and missing-field guard', async () => {
    const user = userEvent.setup();

    const { rerender } = render(
      <TooltipProvider>
        <SchemaDocsPanel
          schema={schema}
          activeOperation={{
            operationKind: 'query',
            operationName: 'GetAccount',
            rootFields: ['account'],
          }}
        />
      </TooltipProvider>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Open docs for current operation account' }),
    );
    expect(screen.getByText('Target account ID')).toBeInTheDocument();
    expect(screen.getByText('Optional visibility filter')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'AccountFilter' }));
    expect(screen.getByText('INPUT')).toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <SchemaDocsPanel
          schema={schema}
          activeOperation={{
            operationKind: 'query',
            operationName: 'LegacyOp',
            rootFields: ['deletedField'],
          }}
        />
      </TooltipProvider>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Open docs for current operation deletedField' }),
    );
    expect(screen.getByText(/was not found on/i)).toBeInTheDocument();
  });

  it('filters types and fields via search input and allows adding root operations to editor', async () => {
    const user = userEvent.setup();
    const onInsertOperation = vi.fn();

    render(
      <TooltipProvider>
        <SchemaDocsPanel schema={schema} onInsertOperation={onInsertOperation} />
      </TooltipProvider>,
    );

    await user.type(screen.getByLabelText('Search schema'), 'account');
    expect(screen.getByRole('button', { name: 'Add account to editor' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add archiveAccount to editor' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add archiveAccount to editor' }));
    expect(onInsertOperation).toHaveBeenCalledWith('mutation', 'archiveAccount');

    // Clear search and browse into Query -> account, then Account (non-root type has no Add button)
    await user.clear(screen.getByLabelText('Search schema'));
    await user.click(screen.getByRole('button', { name: /query Query/i }));
    await user.click(screen.getByRole('button', { name: 'Add health to editor' }));
    expect(onInsertOperation).toHaveBeenCalledWith('query', 'health');

    await user.click(screen.getByRole('button', { name: 'Account' }));
    expect(screen.queryByRole('button', { name: /to editor/i })).not.toBeInTheDocument();
  });
});
