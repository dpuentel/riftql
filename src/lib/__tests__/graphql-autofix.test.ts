import { buildSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import { autoFixGraphQLDocument, validateGraphQLDocument } from '@/lib/graphql-autofix';

const V2_SCHEMA = buildSchema(`
  enum Role {
    ADMIN
    MEMBER
  }

  type Profile {
    bio: String
    avatarUrl: String
  }

  type User {
    id: ID!
    email: String!
    role: Role!
    profile: Profile
  }

  type Query {
    user(id: ID!, tenantId: ID!): User
    health: Boolean!
    listActiveUsers(limit: Int): [User!]!
    listAdminUsers(limit: Int): [User!]!
  }

  type Mutation {
    updateUser(id: ID!, email: String!): User!
  }
`);

describe('graphql-autofix', () => {
  it('validates clean queries without proposing fixes', () => {
    const query = `
      query GetUser($id: ID!, $tenantId: ID!) {
        user(id: $id, tenantId: $tenantId) {
          id
          email
        }
      }
    `;
    const report = validateGraphQLDocument(V2_SCHEMA, query);
    expect(report.valid).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.canAutoFix).toBe(false);
  });

  it('repairs drifted fields, empty selection sets, scalar selections, variable types, required args, and unused variables', () => {
    const brokenQuery = `
      query GetUser($id: Int!, $oldUnused: String) {
        user(id: $id, obsoleteArg: "x") {
          emial
          legacyDeletedField
          id { subField }
          profile
        }
      }
    `;
    const initialVars = JSON.stringify({ id: 'usr_1' }, null, 2);

    const report = validateGraphQLDocument(V2_SCHEMA, brokenQuery);
    expect(report.valid).toBe(false);
    expect(report.canAutoFix).toBe(true);
    expect(report.fixableCount).toBeGreaterThan(0);

    const fixed = autoFixGraphQLDocument(V2_SCHEMA, brokenQuery, initialVars);
    expect(fixed.changed).toBe(true);
    expect(fixed.remainingIssues).toEqual([]);
    expect(fixed.query).toContain('$id: ID!');
    expect(fixed.query).toContain('$tenantId: ID!');
    expect(fixed.query).not.toContain('$oldUnused');
    expect(fixed.query).not.toContain('obsoleteArg');
    expect(fixed.query).not.toContain('legacyDeletedField');
    expect(fixed.query).toContain('email');
    expect(fixed.query).toContain('profile {');
    expect(fixed.query).not.toContain('subField');

    // Existing variables stay intact while required missing arg default is merged
    expect(JSON.parse(fixed.variables)).toEqual({
      id: 'usr_1',
      tenantId: '',
    });
  });

  it('populates leaf fields when every sub-field in a nested selection set was dropped', () => {
    const brokenQuery = `
      query GetUser($id: ID!, $tenantId: ID!) {
        user(id: $id, tenantId: $tenantId) {
          removedOne
          removedTwo
        }
      }
    `;
    const fixed = autoFixGraphQLDocument(V2_SCHEMA, brokenQuery, '{}');
    expect(fixed.changed).toBe(true);
    expect(fixed.remainingIssues).toEqual([]);
    expect(fixed.query).toContain('id');
  });

  it('refuses to delete unrecognized root operations or guess on syntax errors', () => {
    const deletedRoot = `
      query Gone {
        completelyRemovedOperation {
          id
        }
      }
    `;
    const reportDeleted = validateGraphQLDocument(V2_SCHEMA, deletedRoot);
    expect(reportDeleted.valid).toBe(false);
    expect(reportDeleted.canAutoFix).toBe(false);
    expect(autoFixGraphQLDocument(V2_SCHEMA, deletedRoot, '{}').changed).toBe(false);

    const syntaxErr = 'query Broken {';
    const reportSyntax = validateGraphQLDocument(V2_SCHEMA, syntaxErr);
    expect(reportSyntax.valid).toBe(false);
    expect(reportSyntax.canAutoFix).toBe(false);
    expect(reportSyntax.issues[0]?.kind).toBe('syntax');
  });

  it('repairs variable definitions whose declared type name was removed from schema', () => {
    const queryWithRemovedType = `
      query GetUser($id: RemovedCustomId!, $tenantId: ID!) {
        user(id: $id, tenantId: $tenantId) {
          id
        }
      }
    `;
    const fixed = autoFixGraphQLDocument(V2_SCHEMA, queryWithRemovedType, '{}');
    expect(fixed.changed).toBe(true);
    expect(fixed.remainingIssues).toEqual([]);
    expect(fixed.query).toContain('$id: ID!');
  });
});
