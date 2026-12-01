import {
  Kind,
  TypeInfo,
  getNamedType,
  isInterfaceType,
  isNonNullType,
  isObjectType,
  isUnionType,
  parse,
  print,
  validate,
  visit,
  visitWithTypeInfo,
  type ArgumentNode,
  type DocumentNode,
  type GraphQLError,
  type GraphQLInputType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type TypeNode,
  type VariableDefinitionNode,
} from 'graphql';
import {
  buildDefaultValueForInputType,
  buildSelectionSet,
  mergeVariablesJson,
} from '@/lib/graphql';

export interface GraphQLValidationIssue {
  message: string;
  line?: number;
  column?: number;
  fixable: boolean;
  kind:
    | 'syntax'
    | 'unknown-field'
    | 'selection-set'
    | 'unknown-arg'
    | 'missing-required-arg'
    | 'variable-type'
    | 'unused-variable'
    | 'other';
}

export interface GraphQLValidationReport {
  valid: boolean;
  issues: GraphQLValidationIssue[];
  fixableCount: number;
  canAutoFix: boolean;
}

export interface GraphQLAutoFixResult {
  changed: boolean;
  query: string;
  variables: string;
  summary: string[];
  remainingIssues: GraphQLValidationIssue[];
}

function classifyIssue(message: string): GraphQLValidationIssue['kind'] {
  if (/Syntax Error/i.test(message)) return 'syntax';
  if (/Cannot query field/i.test(message)) return 'unknown-field';
  if (/must have a selection of subfields|must not have a selection/i.test(message)) {
    return 'selection-set';
  }
  if (/Unknown argument/i.test(message)) return 'unknown-arg';
  if (/argument .* is required|is required, but it was not provided/i.test(message)) {
    return 'missing-required-arg';
  }
  if (/Variable "\$[^"]+" of type .* used in position expecting/i.test(message)) {
    return 'variable-type';
  }
  if (/Variable "\$[^"]+" is never used/i.test(message)) return 'unused-variable';
  return 'other';
}

function toIssue(err: GraphQLError, fixable: boolean): GraphQLValidationIssue {
  return {
    message: err.message,
    line: err.locations?.[0]?.line,
    column: err.locations?.[0]?.column,
    fixable,
    kind: classifyIssue(err.message),
  };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = Array.from({ length: n + 1 }, (_, j) => j);
  const curr = new Array<number>(n + 1).fill(0);

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) {
      prev[j] = curr[j];
    }
  }
  return prev[n];
}

function findUnambiguousMatch(target: string, candidates: string[]): string | undefined {
  if (candidates.length === 0) return undefined;
  const lowerTarget = target.toLowerCase();

  const exactCaseInsensitive = candidates.filter((c) => c.toLowerCase() === lowerTarget);
  if (exactCaseInsensitive.length === 1) {
    return exactCaseInsensitive[0];
  }

  let minDist = Infinity;
  let bestMatches: string[] = [];

  for (const cand of candidates) {
    const d = levenshtein(lowerTarget, cand.toLowerCase());
    if (d < minDist) {
      minDist = d;
      bestMatches = [cand];
    } else if (d === minDist) {
      bestMatches.push(cand);
    }
  }

  const maxAllowedDist = target.length >= 4 ? 2 : 1;
  if (minDist <= maxAllowedDist && bestMatches.length === 1) {
    return bestMatches[0];
  }
  return undefined;
}

function parseSelectionSetText(selText: string): SelectionSetNode | undefined {
  const normalized = selText.trim();
  if (!normalized) return undefined;
  try {
    const parsed = parse(`query _ ${normalized}`);
    const op = parsed.definitions[0];
    if (op?.kind === Kind.OPERATION_DEFINITION) {
      return op.selectionSet;
    }
  } catch {
    // Fallback below
  }
  const fallback = parse('query _ { __typename }');
  const op = fallback.definitions[0];
  return op?.kind === Kind.OPERATION_DEFINITION ? op.selectionSet : undefined;
}

function parseTypeNodeText(typeStr: string): TypeNode | undefined {
  try {
    const parsed = parse(`query _($v: ${typeStr}) { __typename }`);
    const op = parsed.definitions[0];
    if (op?.kind === Kind.OPERATION_DEFINITION) {
      return op.variableDefinitions?.[0]?.type;
    }
  } catch {
    // ignore unparseable type string
  }
  return undefined;
}

function isCompositeOutput(
  schema: GraphQLSchema,
  typeName: string,
): boolean {
  const t = schema.getType(typeName);
  return Boolean(t && (isObjectType(t) || isInterfaceType(t) || isUnionType(t)));
}

function isEmptyOrStarterQuery(query: string): boolean {
  const trimmed = query.trim();
  return !trimmed || /^query\s*\{\s*\}$/.test(trimmed);
}

/**
 * Repairs unknown fields (renaming unambiguous typos, removing deleted sub-fields) without deleting
 * root operations directly unless there is an unambiguous rename candidate.
 */
function passRepairOutputFields(
  doc: DocumentNode,
  schema: GraphQLSchema,
  summary: string[],
): DocumentNode {
  const rootOpSelections = new WeakSet<SelectionSetNode>();
  for (const def of doc.definitions) {
    if (def.kind === Kind.OPERATION_DEFINITION) {
      rootOpSelections.add(def.selectionSet);
    }
  }

  const typeInfo = new TypeInfo(schema);
  const selSetStack: SelectionSetNode[] = [];

  return visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      SelectionSet: {
        enter(node) {
          selSetStack.push(node);
        },
        leave() {
          selSetStack.pop();
        },
      },
      Field: {
        enter(node) {
          if (node.name.value.startsWith('__')) return undefined;
          const fieldDef = typeInfo.getFieldDef();
          if (fieldDef) return undefined;

          const parentType = typeInfo.getParentType();
          if (!parentType || (!isObjectType(parentType) && !isInterfaceType(parentType))) {
            return undefined;
          }

          const enclosingSel = selSetStack[selSetStack.length - 1];
          const isRootOpField = Boolean(enclosingSel && rootOpSelections.has(enclosingSel));
          const allFields = Object.values(parentType.getFields()).filter(
            (f) => !f.name.startsWith('__'),
          );
          const compatibleFields = allFields.filter((f) => {
            const childNamed = getNamedType(f.type);
            const composite =
              isObjectType(childNamed) || isInterfaceType(childNamed) || isUnionType(childNamed);
            return Boolean(node.selectionSet) === composite;
          });

          const match =
            findUnambiguousMatch(
              node.name.value,
              compatibleFields.map((f) => f.name),
            ) ??
            findUnambiguousMatch(
              node.name.value,
              allFields.map((f) => f.name),
            );

          if (match) {
            summary.push(`Renamed field "${parentType.name}.${node.name.value}" -> "${match}"`);
            return {
              ...node,
              name: { kind: Kind.NAME, value: match },
            };
          }

          if (!isRootOpField) {
            summary.push(`Removed unknown field "${parentType.name}.${node.name.value}"`);
            return null;
          }

          return undefined;
        },
      },
    }),
  );
}

/**
 * Ensures composite fields have valid non-empty selection sets and scalar/enum fields have none.
 */
function passRepairSelectionSets(
  doc: DocumentNode,
  schema: GraphQLSchema,
  summary: string[],
): DocumentNode {
  const typeInfo = new TypeInfo(schema);

  return visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      Field: {
        enter(node) {
          if (node.name.value.startsWith('__')) return undefined;
          const fieldDef = typeInfo.getFieldDef();
          if (!fieldDef) return undefined;

          const parentType = typeInfo.getParentType();
          const namedOut = getNamedType(fieldDef.type);
          const needsSel = isCompositeOutput(schema, namedOut.name);

          if (needsSel && (!node.selectionSet || node.selectionSet.selections.length === 0)) {
            const generatedSel = buildSelectionSet(
              fieldDef.type,
              schema,
              1,
              1,
              new Set(parentType ? [parentType.name] : []),
            );
            const parsedSel = parseSelectionSetText(generatedSel);
            if (parsedSel) {
              summary.push(`Added selection set for "${fieldDef.name}"`);
              return { ...node, selectionSet: parsedSel };
            }
          }

          if (!needsSel && node.selectionSet) {
            summary.push(`Removed selection set from scalar field "${fieldDef.name}"`);
            return { ...node, selectionSet: undefined };
          }

          return undefined;
        },
      },
    }),
  );
}

/**
 * Repairs unknown/typo arguments on valid fields and inserts missing required non-null arguments
 * together with operation variable definitions and JSON starter defaults.
 */
function passRepairArguments(
  doc: DocumentNode,
  schema: GraphQLSchema,
  incomingVariables: Record<string, unknown>,
  summary: string[],
): DocumentNode {
  const typeInfo = new TypeInfo(schema);
  let declaredVarsForOp = new Map<string, string>();
  let pendingVarDefs: VariableDefinitionNode[] = [];

  const allocateVarName = (baseName: string, typeStr: string): string => {
    const existingType = declaredVarsForOp.get(baseName);
    if (!existingType || existingType === typeStr) {
      return baseName;
    }
    let idx = 2;
    while (declaredVarsForOp.has(`${baseName}${idx}`) && declaredVarsForOp.get(`${baseName}${idx}`) !== typeStr) {
      idx += 1;
    }
    return `${baseName}${idx}`;
  };

  return visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      OperationDefinition: {
        enter(op) {
          declaredVarsForOp = new Map<string, string>();
          pendingVarDefs = [];
          for (const vd of op.variableDefinitions ?? []) {
            declaredVarsForOp.set(vd.variable.name.value, print(vd.type));
          }
        },
        leave(op) {
          if (pendingVarDefs.length === 0) return undefined;
          return {
            ...op,
            variableDefinitions: [...(op.variableDefinitions ?? []), ...pendingVarDefs],
          };
        },
      },
      Field: {
        enter(node) {
          if (node.name.value.startsWith('__')) return undefined;
          const fieldDef = typeInfo.getFieldDef();
          if (!fieldDef) return undefined;

          const validArgNames = fieldDef.args.map((a) => a.name);
          const validArgSet = new Set(validArgNames);
          const existingArgs = node.arguments ?? [];
          const nextArgs: ArgumentNode[] = [];
          const seenArgNames = new Set<string>();
          let modified = false;

          for (const arg of existingArgs) {
            const argName = arg.name.value;
            if (validArgSet.has(argName)) {
              nextArgs.push(arg);
              seenArgNames.add(argName);
              continue;
            }

            const candidate = findUnambiguousMatch(
              argName,
              validArgNames.filter((name) => !seenArgNames.has(name)),
            );
            if (candidate) {
              modified = true;
              seenArgNames.add(candidate);
              summary.push(`Renamed argument "${argName}" -> "${candidate}"`);
              nextArgs.push({
                ...arg,
                name: { kind: Kind.NAME, value: candidate },
              });
            } else {
              modified = true;
              summary.push(`Removed unknown argument "${argName}"`);
            }
          }

          for (const reqArg of fieldDef.args) {
            if (!isNonNullType(reqArg.type) || reqArg.default !== undefined) continue;
            if (seenArgNames.has(reqArg.name)) continue;

            const typeStr = reqArg.type.toString();
            const typeNode = parseTypeNodeText(typeStr);
            if (!typeNode) continue;

            const varName = allocateVarName(reqArg.name, typeStr);
            if (!declaredVarsForOp.has(varName)) {
              declaredVarsForOp.set(varName, typeStr);
              pendingVarDefs.push({
                kind: Kind.VARIABLE_DEFINITION,
                variable: { kind: Kind.VARIABLE, name: { kind: Kind.NAME, value: varName } },
                type: typeNode,
                defaultValue: undefined,
                directives: [],
              });
              if (!(varName in incomingVariables)) {
                incomingVariables[varName] = buildDefaultValueForInputType(reqArg.type);
              }
            }

            nextArgs.push({
              kind: Kind.ARGUMENT,
              name: { kind: Kind.NAME, value: reqArg.name },
              value: {
                kind: Kind.VARIABLE,
                name: { kind: Kind.NAME, value: varName },
              },
            });
            seenArgNames.add(reqArg.name);
            modified = true;
            summary.push(`Added required argument "${reqArg.name}: $${varName}"`);
          }

          return modified ? { ...node, arguments: nextArgs } : undefined;
        },
      },
    }),
  );
}

/**
 * Updates drifted variable types when validation fails on variable type mismatch,
 * and prunes variables that are no longer referenced in the operation.
 */
function passRepairVariables(
  doc: DocumentNode,
  schema: GraphQLSchema,
  summary: string[],
): DocumentNode {
  const varDefSpans: Array<{ name: string; start: number; end: number }> = [];
  visit(doc, {
    VariableDefinition(vd) {
      if (vd.loc) {
        varDefSpans.push({
          name: vd.variable.name.value,
          start: vd.loc.start,
          end: vd.loc.end,
        });
      }
    },
  });

  const errors = validate(schema, doc);
  const erroredVars = new Set<string>();
  for (const err of errors) {
    for (const node of err.nodes ?? []) {
      if (node.kind === Kind.VARIABLE) {
        erroredVars.add(node.name.value);
      } else if (node.kind === Kind.VARIABLE_DEFINITION) {
        erroredVars.add(node.variable.name.value);
      } else if (node.loc) {
        for (const span of varDefSpans) {
          if (node.loc.start >= span.start && node.loc.end <= span.end) {
            erroredVars.add(span.name);
          }
        }
      }
    }
    const msgMatch = err.message.match(/Variable "\$([^"]+)"/);
    if (msgMatch?.[1]) {
      erroredVars.add(msgMatch[1]);
    }
  }

  const typeInfo = new TypeInfo(schema);
  let activeOp: OperationDefinitionNode | null = null;
  let inVarDefDepth = 0;
  const usedByOp = new Map<OperationDefinitionNode, Set<string>>();
  const expectedTypesByOp = new Map<OperationDefinitionNode, Map<string, Set<string>>>();

  visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      OperationDefinition: {
        enter(op) {
          activeOp = op;
          usedByOp.set(op, new Set());
          expectedTypesByOp.set(op, new Map());
        },
        leave() {
          activeOp = null;
        },
      },
      VariableDefinition: {
        enter() {
          inVarDefDepth += 1;
        },
        leave() {
          inVarDefDepth = Math.max(0, inVarDefDepth - 1);
        },
      },
      Variable(node) {
        if (!activeOp || inVarDefDepth > 0) return;
        const varName = node.name.value;
        usedByOp.get(activeOp)?.add(varName);
        const expectedInput: GraphQLInputType | null | undefined = typeInfo.getInputType();
        if (expectedInput) {
          const map = expectedTypesByOp.get(activeOp);
          if (map) {
            let set = map.get(varName);
            if (!set) {
              set = new Set<string>();
              map.set(varName, set);
            }
            set.add(expectedInput.toString());
          }
        }
      },
    }),
  );

  return visit(doc, {
    OperationDefinition(op) {
      const existingDefs = op.variableDefinitions ?? [];
      if (existingDefs.length === 0) return undefined;
      const usedVars = usedByOp.get(op) ?? new Set<string>();
      const expectedMap = expectedTypesByOp.get(op) ?? new Map<string, Set<string>>();

      let changed = false;
      const nextDefs: VariableDefinitionNode[] = [];

      for (const vd of existingDefs) {
        const varName = vd.variable.name.value;
        if (!usedVars.has(varName)) {
          changed = true;
          summary.push(`Removed unused variable $${varName}`);
          continue;
        }

        const expectedCandidates = Array.from(expectedMap.get(varName) ?? []);
        if (erroredVars.has(varName) && expectedCandidates.length === 1) {
          const targetType = expectedCandidates[0];
          if (targetType !== print(vd.type)) {
            const parsedType = parseTypeNodeText(targetType);
            if (parsedType) {
              changed = true;
              summary.push(`Updated $${varName} type to ${targetType}`);
              nextDefs.push({ ...vd, type: parsedType });
              continue;
            }
          }
        }

        nextDefs.push(vd);
      }

      return changed ? { ...op, variableDefinitions: nextDefs } : undefined;
    },
  });
}

/**
 * Validates a GraphQL query against a schema and reports exact fixability without executing operations.
 */
export function validateGraphQLDocument(
  schema: GraphQLSchema,
  query: string,
): GraphQLValidationReport {
  if (isEmptyOrStarterQuery(query)) {
    return { valid: true, issues: [], fixableCount: 0, canAutoFix: false };
  }

  let doc: DocumentNode;
  try {
    doc = parse(query);
  } catch (err) {
    const gqlErr = err as GraphQLError;
    return {
      valid: false,
      issues: [
        {
          message: gqlErr.message || 'GraphQL syntax error',
          line: gqlErr.locations?.[0]?.line,
          column: gqlErr.locations?.[0]?.column,
          fixable: false,
          kind: 'syntax',
        },
      ],
      fixableCount: 0,
      canAutoFix: false,
    };
  }

  const rawErrors = validate(schema, doc);
  if (rawErrors.length === 0) {
    return { valid: true, issues: [], fixableCount: 0, canAutoFix: false };
  }

  const dryRun = autoFixGraphQLDocument(schema, query, '{}');
  const remainingMsgSet = new Set(dryRun.remainingIssues.map((issue) => issue.message));
  const issues = rawErrors.map((err) =>
    toIssue(err, dryRun.changed && !remainingMsgSet.has(err.message)),
  );
  const fixableCount = issues.filter((issue) => issue.fixable).length;

  return {
    valid: false,
    issues,
    fixableCount,
    canAutoFix: dryRun.changed,
  };
}

/**
 * Deterministically repairs safe schema drift in a GraphQL query & variables JSON
 * (unknown/typo fields, scalar/composite selection sets, argument mismatches, missing required args,
 * variable type drift, and unused variables), preserving user-entered values and never guessing syntax/root deletions.
 */
export function autoFixGraphQLDocument(
  schema: GraphQLSchema,
  query: string,
  variablesJson: string,
): GraphQLAutoFixResult {
  if (isEmptyOrStarterQuery(query)) {
    return {
      changed: false,
      query,
      variables: variablesJson,
      summary: [],
      remainingIssues: [],
    };
  }

  let doc: DocumentNode;
  try {
    doc = parse(query);
  } catch (err) {
    const gqlErr = err as GraphQLError;
    return {
      changed: false,
      query,
      variables: variablesJson,
      summary: [],
      remainingIssues: [
        {
          message: gqlErr.message || 'GraphQL syntax error',
          line: gqlErr.locations?.[0]?.line,
          column: gqlErr.locations?.[0]?.column,
          fixable: false,
          kind: 'syntax',
        },
      ],
    };
  }

  const initialErrors = validate(schema, doc);
  if (initialErrors.length === 0) {
    return {
      changed: false,
      query,
      variables: variablesJson,
      summary: [],
      remainingIssues: [],
    };
  }

  const summary: string[] = [];
  const incomingVariables: Record<string, unknown> = {};

  let workingDoc = passRepairOutputFields(doc, schema, summary);
  workingDoc = passRepairSelectionSets(workingDoc, schema, summary);
  workingDoc = passRepairArguments(workingDoc, schema, incomingVariables, summary);
  workingDoc = passRepairVariables(workingDoc, schema, summary);

  const nextQuery = print(workingDoc);
  const nextVariables =
    Object.keys(incomingVariables).length > 0
      ? mergeVariablesJson(variablesJson, incomingVariables)
      : variablesJson;

  let remainingErrors: readonly GraphQLError[] = initialErrors;
  try {
    const reparsed = parse(nextQuery);
    remainingErrors = validate(schema, reparsed);
  } catch {
    return {
      changed: false,
      query,
      variables: variablesJson,
      summary: [],
      remainingIssues: initialErrors.map((e) => toIssue(e, false)),
    };
  }

  const improved =
    (nextQuery !== query || nextVariables !== variablesJson) &&
    remainingErrors.length < initialErrors.length;

  if (!improved) {
    return {
      changed: false,
      query,
      variables: variablesJson,
      summary: [],
      remainingIssues: initialErrors.map((e) => toIssue(e, false)),
    };
  }

  return {
    changed: true,
    query: nextQuery,
    variables: nextVariables,
    summary,
    remainingIssues: remainingErrors.map((e) => toIssue(e, false)),
  };
}
