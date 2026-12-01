import { buildSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import {
  resolveGraphQLHoverInfo,
  resolveGraphQLVariableHoverInfo,
} from '@/lib/graphql-hover';

const TEST_SCHEMA = buildSchema(`
  "Account visibility filter"
  enum AccountStatus {
    "Active users"
    ACTIVE
    "Suspended accounts"
    SUSPENDED
  }

  "Filter options for searching accounts"
  input AccountFilter {
    "Filter by status"
    status: AccountStatus = ACTIVE
    "Case-insensitive email fragment"
    emailContains: String
  }

  type Account {
    id: ID!
    email: String!
    status: AccountStatus!
  }

  type Query {
    "Look up a single account by ID"
    account(
      "Unique user identifier"
      id: ID!
      "Include archived accounts in lookup"
      includeArchived: Boolean = false
    ): Account

    "Search accounts with filter"
    accounts(
      "Search criteria"
      filter: AccountFilter!
      limit: Int = 20
    ): [Account!]!
  }
`);

describe('graphql-hover', () => {
  it('resolves argument docs including description, default value, and bound variable context', () => {
    const query = `
      query FindAccounts($filter: AccountFilter!, $limit: Int) {
        accounts(filter: $filter, limit: $limit) {
          id
          email
        }
      }
    `;

    // Hover on argument name `filter`
    const argOffset = query.indexOf('filter: $filter') + 2;
    const argHover = resolveGraphQLHoverInfo(query, argOffset, TEST_SCHEMA);
    expect(argHover).toMatchObject({
      kind: 'argument',
      title: 'filter: AccountFilter!',
      subtitle: 'Parameter on Query.accounts',
      description: 'Search criteria',
      detailsTitle: 'Input fields on AccountFilter',
      docsTarget: { type: 'AccountFilter' },
    });
    expect(argHover?.details?.map((d) => d.name)).toEqual(['status', 'emailContains']);

    // Hover on bound variable `$limit` inside argument list
    const varUsageOffset = query.indexOf('$limit)') + 2;
    const varHover = resolveGraphQLHoverInfo(query, varUsageOffset, TEST_SCHEMA);
    expect(varHover).toMatchObject({
      kind: 'variable',
      title: '$limit: Int',
      defaultValue: '20',
      subtitle: 'Parameter Query.accounts(limit)',
    });

    // Hover on argument `includeArchived` with description & default
    const q2 = 'query { account(id: "1", includeArchived: true) { id } }';
    const incHover = resolveGraphQLHoverInfo(q2, q2.indexOf('includeArchived') + 3, TEST_SCHEMA);
    expect(incHover).toMatchObject({
      kind: 'argument',
      title: 'includeArchived: Boolean',
      description: 'Include archived accounts in lookup',
      defaultValue: 'false',
      docsTarget: { field: 'account', parentType: 'Query' },
    });
  });

  it('resolves inline input object fields, enum values, output fields, and tolerates syntax errors', () => {
    const query = 'query { accounts(filter: { status: SUSPENDED, emailContains: "test" }) { email } }';

    const inputFieldHover = resolveGraphQLHoverInfo(
      query,
      query.indexOf('emailContains') + 2,
      TEST_SCHEMA,
    );
    expect(inputFieldHover).toMatchObject({
      kind: 'input-field',
      title: 'emailContains: String',
      subtitle: 'Input field on AccountFilter',
      description: 'Case-insensitive email fragment',
    });

    const enumHover = resolveGraphQLHoverInfo(query, query.indexOf('SUSPENDED') + 2, TEST_SCHEMA);
    expect(enumHover).toMatchObject({
      kind: 'enum-value',
      title: 'AccountStatus.SUSPENDED',
      description: 'Suspended accounts',
      docsTarget: { type: 'AccountStatus' },
    });

    const fieldHover = resolveGraphQLHoverInfo(query, query.indexOf('accounts(') + 2, TEST_SCHEMA);
    expect(fieldHover).toMatchObject({
      kind: 'field',
      title: 'accounts: [Account!]!',
      subtitle: 'Field on Query',
      description: 'Search accounts with filter',
      docsTarget: { field: 'accounts', parentType: 'Query', type: 'Account' },
    });

    // Incomplete syntax returns null cleanly
    expect(resolveGraphQLHoverInfo('query { account(', 5, TEST_SCHEMA)).toBeNull();
  });

  it('resolves hover documentation on Variables JSON keys and nested input object fields', () => {
    const query = `
      query Search($filter: AccountFilter!) {
        accounts(filter: $filter) {
          id
        }
      }
    `;
    const varsJson = JSON.stringify(
      {
        filter: {
          status: 'ACTIVE',
          emailContains: '@riftql.dev',
        },
      },
      null,
      2,
    );

    const topHover = resolveGraphQLVariableHoverInfo(
      varsJson,
      varsJson.indexOf('"filter"') + 3,
      query,
      TEST_SCHEMA,
      'Search',
    );
    expect(topHover).toMatchObject({
      kind: 'variable',
      title: '$filter: AccountFilter!',
      description: 'Search criteria',
      docsTarget: { type: 'AccountFilter' },
    });

    const nestedHover = resolveGraphQLVariableHoverInfo(
      varsJson,
      varsJson.indexOf('"emailContains"') + 3,
      query,
      TEST_SCHEMA,
      'Search',
    );
    expect(nestedHover).toMatchObject({
      kind: 'input-field',
      title: 'emailContains: String',
      subtitle: 'Input field on AccountFilter',
      description: 'Case-insensitive email fragment',
      docsTarget: { type: 'AccountFilter' },
    });
  });
});
