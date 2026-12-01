import type { Extension } from '@codemirror/state';
import { hoverTooltip, type EditorView, type Tooltip } from '@codemirror/view';
import { getSchema } from 'cm6-graphql';
import {
  Kind,
  TypeInfo,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  parse,
  print,
  visit,
  visitWithTypeInfo,
  type DocumentNode,
  type GraphQLArgument,
  type GraphQLField,
  type GraphQLInputField,
  type GraphQLInputType,
  type GraphQLNamedType,
  type GraphQLSchema,
  type Location,
  type OperationDefinitionNode,
  type TypeNode,
  type VariableDefinitionNode,
} from 'graphql';
import { formatDefaultInput } from '@/lib/graphql';

export interface GraphQLHoverDocsTarget {
  field?: string;
  type?: string;
  parentType?: string;
}

export interface GraphQLHoverDetailItem {
  name: string;
  type: string;
  description?: string;
}

export interface GraphQLHoverInfo {
  kind: 'argument' | 'input-field' | 'variable' | 'field' | 'type' | 'enum-value' | 'directive';
  title: string;
  subtitle?: string;
  description?: string;
  defaultValue?: string;
  deprecationReason?: string;
  detailsTitle?: string;
  details?: GraphQLHoverDetailItem[];
  from: number;
  to: number;
  docsTarget?: GraphQLHoverDocsTarget;
}

export interface GraphQLVariablesHoverContext {
  schema?: GraphQLSchema;
  query: string;
  operationName?: string;
}

type VariableUsageMeta = {
  subtitle?: string;
  description?: string;
  defaultValue?: string;
  inputType?: GraphQLInputType;
};

interface CollectedVarEntry {
  varDef: VariableDefinitionNode;
  declaredType: string;
  namedType?: GraphQLNamedType;
  defaultValue?: string;
  usages: VariableUsageMeta[];
}

function isWithinLoc(offset: number, loc?: Location): loc is Location {
  return Boolean(loc && offset >= loc.start && offset <= loc.end);
}

function unwrapTypeNodeName(typeNode: TypeNode): string {
  let cur = typeNode;
  while (cur.kind === Kind.NON_NULL_TYPE || cur.kind === Kind.LIST_TYPE) {
    cur = cur.type;
  }
  return cur.name.value;
}

function getTypeKindLabel(gqlType: GraphQLNamedType): string {
  if (isInputObjectType(gqlType)) return 'INPUT';
  if (isObjectType(gqlType)) return 'OBJECT';
  if (isInterfaceType(gqlType)) return 'INTERFACE';
  if (isUnionType(gqlType)) return 'UNION';
  if (isEnumType(gqlType)) return 'ENUM';
  return 'SCALAR';
}

function isCustomDocumentableType(gqlType?: GraphQLNamedType): boolean {
  if (!gqlType) return false;
  return (
    isInputObjectType(gqlType) ||
    isEnumType(gqlType) ||
    isObjectType(gqlType) ||
    isInterfaceType(gqlType) ||
    isUnionType(gqlType)
  );
}

function describeInputDetails(
  inputType?: GraphQLInputType | GraphQLNamedType,
): { detailsTitle?: string; details?: GraphQLHoverDetailItem[] } {
  if (!inputType) return {};
  const named = getNamedType(inputType);
  if (isInputObjectType(named)) {
    const fields = Object.values(named.getFields());
    if (fields.length === 0) return {};
    return {
      detailsTitle: `Input fields on ${named.name}`,
      details: fields.slice(0, 6).map((f) => ({
        name: f.name,
        type: f.type.toString(),
        description: f.description ?? undefined,
      })),
    };
  }
  if (isEnumType(named)) {
    const vals = named.getValues();
    if (vals.length === 0) return {};
    return {
      detailsTitle: `Enum values (${named.name})`,
      details: vals.slice(0, 8).map((v) => ({
        name: v.name,
        type: '',
        description: v.description ?? undefined,
      })),
    };
  }
  return {};
}

function describeNamedTypeDetails(
  gqlType: GraphQLNamedType,
): { detailsTitle?: string; details?: GraphQLHoverDetailItem[] } {
  if (isInputObjectType(gqlType)) {
    return describeInputDetails(gqlType);
  }
  if (isEnumType(gqlType)) {
    return describeInputDetails(gqlType);
  }
  if (isObjectType(gqlType) || isInterfaceType(gqlType)) {
    const fields = Object.values(gqlType.getFields());
    if (fields.length === 0) return {};
    return {
      detailsTitle: `Fields on ${gqlType.name}`,
      details: fields.slice(0, 6).map((f) => ({
        name: f.name,
        type: f.type.toString(),
        description: f.description ?? undefined,
      })),
    };
  }
  return {};
}

function collectOperationVariables(
  doc: DocumentNode,
  schema: GraphQLSchema,
): Map<OperationDefinitionNode, Map<string, CollectedVarEntry>> {
  const result = new Map<OperationDefinitionNode, Map<string, CollectedVarEntry>>();
  const typeInfo = new TypeInfo(schema);
  let activeOp: OperationDefinitionNode | null = null;
  const argStack: Array<{
    argDef?: GraphQLArgument;
    parentField?: GraphQLField<unknown, unknown>;
    parentTypeName?: string;
    inputType?: GraphQLInputType;
  }> = [];
  const objFieldStack: Array<{
    inputField?: GraphQLInputField;
    parentInputTypeName?: string;
  }> = [];

  visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      OperationDefinition: {
        enter(op) {
          activeOp = op;
          const map = new Map<string, CollectedVarEntry>();
          for (const vd of op.variableDefinitions ?? []) {
            const namedName = unwrapTypeNodeName(vd.type);
            map.set(vd.variable.name.value, {
              varDef: vd,
              declaredType: print(vd.type),
              namedType: schema.getType(namedName) ?? undefined,
              defaultValue: vd.defaultValue ? print(vd.defaultValue) : undefined,
              usages: [],
            });
          }
          result.set(op, map);
        },
        leave() {
          activeOp = null;
        },
      },
      Argument: {
        enter() {
          const argDef = typeInfo.getArgument() ?? undefined;
          const parentField = typeInfo.getFieldDef() ?? undefined;
          const parentType = typeInfo.getParentType() ?? undefined;
          const inputType = typeInfo.getInputType() ?? argDef?.type;
          argStack.push({
            argDef,
            parentField,
            parentTypeName: parentType?.name,
            inputType,
          });
        },
        leave() {
          argStack.pop();
        },
      },
      ObjectField: {
        enter(node) {
          const parentIn = typeInfo.getParentInputType();
          const namedIn = parentIn ? getNamedType(parentIn) : undefined;
          const inputField =
            namedIn && isInputObjectType(namedIn)
              ? namedIn.getFields()[node.name.value]
              : undefined;
          objFieldStack.push({
            inputField,
            parentInputTypeName: namedIn?.name,
          });
        },
        leave() {
          objFieldStack.pop();
        },
      },
      Variable(node) {
        if (!activeOp) return;
        const map = result.get(activeOp);
        const entry = map?.get(node.name.value);
        if (!entry) return;

        const topObj = objFieldStack[objFieldStack.length - 1];
        if (topObj?.inputField) {
          entry.usages.push({
            subtitle: topObj.parentInputTypeName
              ? `Bound to ${topObj.parentInputTypeName}.${topObj.inputField.name}`
              : `Bound to input field ${topObj.inputField.name}`,
            description: topObj.inputField.description ?? undefined,
            defaultValue: formatDefaultInput(topObj.inputField.default),
            inputType: topObj.inputField.type,
          });
          return;
        }

        const topArg = argStack[argStack.length - 1];
        if (topArg?.argDef) {
          entry.usages.push({
            subtitle:
              topArg.parentTypeName && topArg.parentField
                ? `Parameter of ${topArg.parentTypeName}.${topArg.parentField.name}(${topArg.argDef.name})`
                : `Bound to argument ${topArg.argDef.name}`,
            description: topArg.argDef.description ?? undefined,
            defaultValue: formatDefaultInput(topArg.argDef.default),
            inputType: topArg.argDef.type,
          });
        }
      },
    }),
  );

  return result;
}

/**
 * Resolves schema hover documentation for the GraphQL AST node located at `offset`.
 * Returns `null` cleanly when the document has incomplete syntax or offset is outside documented nodes.
 */
export function resolveGraphQLHoverInfo(
  source: string,
  offset: number,
  schema: GraphQLSchema,
): GraphQLHoverInfo | null {
  if (!source.trim() || offset < 0 || offset > source.length) return null;

  let doc: DocumentNode;
  try {
    doc = parse(source);
  } catch {
    return null;
  }

  const varsByOp = collectOperationVariables(doc, schema);
  const typeInfo = new TypeInfo(schema);
  let activeOp: OperationDefinitionNode | null = null;
  let inVarDefDepth = 0;

  const argStack: Array<{
    argDef?: GraphQLArgument;
    parentField?: GraphQLField<unknown, unknown>;
    parentTypeName?: string;
    inputType?: GraphQLInputType;
  }> = [];
  const objFieldStack: Array<{
    inputField?: GraphQLInputField;
    parentInputTypeName?: string;
  }> = [];

  let best: GraphQLHoverInfo | null = null;
  const pickBetter = (candidate: GraphQLHoverInfo) => {
    if (!best || candidate.to - candidate.from <= best.to - best.from) {
      best = candidate;
    }
  };

  visit(
    doc,
    visitWithTypeInfo(typeInfo, {
      OperationDefinition: {
        enter(op) {
          activeOp = op;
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
      Field(node) {
        if (!isWithinLoc(offset, node.name.loc)) return;
        const fieldDef = typeInfo.getFieldDef();
        const parentType = typeInfo.getParentType();
        if (!fieldDef || !parentType) return;

        const returnNamed = getNamedType(fieldDef.type);
        pickBetter({
          kind: 'field',
          title: `${fieldDef.name}: ${fieldDef.type.toString()}`,
          subtitle: `Field on ${parentType.name}`,
          description: fieldDef.description ?? undefined,
          deprecationReason: fieldDef.deprecationReason ?? undefined,
          detailsTitle: fieldDef.args.length > 0 ? 'Arguments' : undefined,
          details:
            fieldDef.args.length > 0
              ? fieldDef.args.slice(0, 6).map((a) => ({
                  name: a.name,
                  type: a.type.toString(),
                  description: a.description ?? undefined,
                }))
              : undefined,
          from: node.name.loc.start,
          to: node.name.loc.end,
          docsTarget: {
            field: fieldDef.name,
            parentType: parentType.name,
            type: returnNamed.name,
          },
        });
      },
      Argument: {
        enter(node) {
          const argDef = typeInfo.getArgument() ?? undefined;
          const parentField = typeInfo.getFieldDef() ?? undefined;
          const parentType = typeInfo.getParentType() ?? undefined;
          const inputType = argDef?.type ?? typeInfo.getInputType() ?? undefined;
          argStack.push({
            argDef,
            parentField,
            parentTypeName: parentType?.name,
            inputType,
          });

          if (!isWithinLoc(offset, node.name.loc) || !argDef) return;
          const namedInput = inputType ? getNamedType(inputType) : undefined;
          const details = describeInputDetails(inputType);
          pickBetter({
            kind: 'argument',
            title: `${argDef.name}: ${argDef.type.toString()}`,
            subtitle:
              parentType && parentField
                ? `Parameter on ${parentType.name}.${parentField.name}`
                : undefined,
            description: argDef.description ?? namedInput?.description ?? undefined,
            defaultValue: formatDefaultInput(argDef.default),
            deprecationReason: argDef.deprecationReason ?? undefined,
            ...details,
            from: node.name.loc.start,
            to: node.name.loc.end,
            docsTarget:
              namedInput && isCustomDocumentableType(namedInput)
                ? { type: namedInput.name }
                : parentType && parentField
                  ? { field: parentField.name, parentType: parentType.name }
                  : undefined,
          });
        },
        leave() {
          argStack.pop();
        },
      },
      ObjectField: {
        enter(node) {
          const parentIn = typeInfo.getParentInputType();
          const namedIn = parentIn ? getNamedType(parentIn) : undefined;
          const inputField =
            namedIn && isInputObjectType(namedIn)
              ? namedIn.getFields()[node.name.value]
              : undefined;
          objFieldStack.push({
            inputField,
            parentInputTypeName: namedIn?.name,
          });

          if (!isWithinLoc(offset, node.name.loc) || !inputField || !namedIn) return;
          const fieldNamed = getNamedType(inputField.type);
          const details = describeInputDetails(inputField.type);
          pickBetter({
            kind: 'input-field',
            title: `${inputField.name}: ${inputField.type.toString()}`,
            subtitle: `Input field on ${namedIn.name}`,
            description: inputField.description ?? fieldNamed.description ?? undefined,
            defaultValue: formatDefaultInput(inputField.default),
            deprecationReason: inputField.deprecationReason ?? undefined,
            ...details,
            from: node.name.loc.start,
            to: node.name.loc.end,
            docsTarget: isCustomDocumentableType(fieldNamed)
              ? { type: fieldNamed.name }
              : { type: namedIn.name },
          });
        },
        leave() {
          objFieldStack.pop();
        },
      },
      Variable(node) {
        if (!isWithinLoc(offset, node.loc)) return;
        const varName = node.name.value;
        const opVars = activeOp ? varsByOp.get(activeOp) : undefined;
        const entry = opVars?.get(varName);

        if (inVarDefDepth > 0 && entry) {
          const firstUsage = entry.usages[0];
          const previewType = firstUsage?.inputType ?? entry.namedType;
          const details = describeInputDetails(previewType);
          pickBetter({
            kind: 'variable',
            title: `$${varName}: ${entry.declaredType}`,
            subtitle: firstUsage?.subtitle ?? 'Operation variable',
            description: firstUsage?.description ?? entry.namedType?.description ?? undefined,
            defaultValue: entry.defaultValue ?? firstUsage?.defaultValue,
            ...details,
            from: node.loc.start,
            to: node.loc.end,
            docsTarget:
              entry.namedType && isCustomDocumentableType(entry.namedType)
                ? { type: entry.namedType.name }
                : undefined,
          });
          return;
        }

        const topObj = objFieldStack[objFieldStack.length - 1];
        if (topObj?.inputField) {
          const namedField = getNamedType(topObj.inputField.type);
          const details = describeInputDetails(topObj.inputField.type);
          pickBetter({
            kind: 'variable',
            title: `$${varName}: ${entry?.declaredType ?? topObj.inputField.type.toString()}`,
            subtitle: topObj.parentInputTypeName
              ? `Input field ${topObj.parentInputTypeName}.${topObj.inputField.name}`
              : `Input field ${topObj.inputField.name}`,
            description: topObj.inputField.description ?? namedField.description ?? undefined,
            defaultValue: entry?.defaultValue ?? formatDefaultInput(topObj.inputField.default),
            deprecationReason: topObj.inputField.deprecationReason ?? undefined,
            ...details,
            from: node.loc.start,
            to: node.loc.end,
            docsTarget: isCustomDocumentableType(namedField)
              ? { type: namedField.name }
              : topObj.parentInputTypeName
                ? { type: topObj.parentInputTypeName }
                : undefined,
          });
          return;
        }

        const topArg = argStack[argStack.length - 1];
        if (topArg?.argDef) {
          const namedInput = getNamedType(topArg.argDef.type);
          const details = describeInputDetails(topArg.argDef.type);
          pickBetter({
            kind: 'variable',
            title: `$${varName}: ${entry?.declaredType ?? topArg.argDef.type.toString()}`,
            subtitle:
              topArg.parentTypeName && topArg.parentField
                ? `Parameter ${topArg.parentTypeName}.${topArg.parentField.name}(${topArg.argDef.name})`
                : `Parameter ${topArg.argDef.name}`,
            description: topArg.argDef.description ?? namedInput.description ?? undefined,
            defaultValue: entry?.defaultValue ?? formatDefaultInput(topArg.argDef.default),
            deprecationReason: topArg.argDef.deprecationReason ?? undefined,
            ...details,
            from: node.loc.start,
            to: node.loc.end,
            docsTarget: isCustomDocumentableType(namedInput)
              ? { type: namedInput.name }
              : topArg.parentTypeName && topArg.parentField
                ? { field: topArg.parentField.name, parentType: topArg.parentTypeName }
                : undefined,
          });
          return;
        }

        if (entry) {
          const details = describeInputDetails(entry.namedType);
          pickBetter({
            kind: 'variable',
            title: `$${varName}: ${entry.declaredType}`,
            subtitle: 'Operation variable',
            description: entry.namedType?.description ?? undefined,
            defaultValue: entry.defaultValue,
            ...details,
            from: node.loc.start,
            to: node.loc.end,
            docsTarget:
              entry.namedType && isCustomDocumentableType(entry.namedType)
                ? { type: entry.namedType.name }
                : undefined,
          });
        }
      },
      EnumValue(node) {
        if (!isWithinLoc(offset, node.loc)) return;
        const enumVal = typeInfo.getEnumValue();
        const inType = typeInfo.getInputType();
        const namedEnum = inType ? getNamedType(inType) : undefined;
        if (!enumVal) return;

        pickBetter({
          kind: 'enum-value',
          title: namedEnum ? `${namedEnum.name}.${enumVal.name}` : enumVal.name,
          subtitle: 'Enum value',
          description: enumVal.description ?? undefined,
          deprecationReason: enumVal.deprecationReason ?? undefined,
          from: node.loc.start,
          to: node.loc.end,
          docsTarget: namedEnum ? { type: namedEnum.name } : undefined,
        });
      },
      NamedType(node) {
        if (!isWithinLoc(offset, node.loc)) return;
        const gqlType = schema.getType(node.name.value);
        if (!gqlType) return;

        const details = describeNamedTypeDetails(gqlType);
        pickBetter({
          kind: 'type',
          title: gqlType.name,
          subtitle: getTypeKindLabel(gqlType),
          description: gqlType.description ?? undefined,
          ...details,
          from: node.loc.start,
          to: node.loc.end,
          docsTarget: { type: gqlType.name },
        });
      },
      Directive(node) {
        if (!isWithinLoc(offset, node.name.loc)) return;
        const dir = typeInfo.getDirective();
        if (!dir) return;

        pickBetter({
          kind: 'directive',
          title: `@${dir.name}`,
          subtitle: 'Directive',
          description: dir.description ?? undefined,
          detailsTitle: dir.args.length > 0 ? 'Arguments' : undefined,
          details:
            dir.args.length > 0
              ? dir.args.map((a) => ({
                  name: a.name,
                  type: a.type.toString(),
                  description: a.description ?? undefined,
                }))
              : undefined,
          from: node.name.loc.start,
          to: node.name.loc.end,
        });
      },
    }),
  );

  return best;
}

interface JsonContainerFrame {
  kind: 'object' | 'array';
  expectKey: boolean;
  currentKey?: string;
}

/**
 * Finds the nested JSON object property path `[rootKey, ..., leafKey]` if `offset` falls inside
 * a JSON object property key token.
 */
export function findJsonPropertyPathAtOffset(
  jsonText: string,
  offset: number,
): { path: string[]; from: number; to: number } | null {
  if (!jsonText || offset < 0 || offset > jsonText.length) return null;

  const stack: JsonContainerFrame[] = [];
  const len = jsonText.length;
  let i = 0;

  while (i < len) {
    const ch = jsonText[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '{') {
      stack.push({ kind: 'object', expectKey: true });
      i += 1;
      continue;
    }

    if (ch === '[') {
      stack.push({ kind: 'array', expectKey: false });
      i += 1;
      continue;
    }

    if (ch === '}' || ch === ']') {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent && parent.kind === 'object') {
        parent.expectKey = false;
      }
      i += 1;
      continue;
    }

    if (ch === ',') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'object') {
        top.expectKey = true;
        top.currentKey = undefined;
      }
      i += 1;
      continue;
    }

    if (ch === ':') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'object') {
        top.expectKey = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      const start = i;
      i += 1;
      let rawContent = '';
      let escaped = false;
      while (i < len) {
        const sc = jsonText[i];
        if (escaped) {
          rawContent += sc;
          escaped = false;
          i += 1;
        } else if (sc === '\\') {
          rawContent += sc;
          escaped = true;
          i += 1;
        } else if (sc === '"') {
          i += 1;
          break;
        } else {
          rawContent += sc;
          i += 1;
        }
      }
      const end = i;

      let decoded = rawContent;
      try {
        decoded = JSON.parse(jsonText.slice(start, end)) as string;
      } catch {
        // Keep raw slice if malformed
      }

      const top = stack[stack.length - 1];
      if (top && top.kind === 'object' && top.expectKey) {
        // Look ahead past whitespace for ':' to confirm this string is a property key
        let k = end;
        while (k < len && /\s/.test(jsonText[k])) k += 1;
        if (jsonText[k] === ':') {
          top.currentKey = decoded;
          if (offset >= start && offset <= end) {
            const path: string[] = [];
            for (let idx = 0; idx < stack.length; idx += 1) {
              const frame = stack[idx];
              if (frame.kind === 'object' && frame.currentKey !== undefined) {
                path.push(frame.currentKey);
              }
            }
            return { path, from: start, to: end };
          }
        }
      }
      continue;
    }

    i += 1;
  }

  return null;
}

/**
 * Resolves hover documentation for JSON property keys inside the GraphQL Variables editor
 * based on the active operation's variable definitions and the introspected schema.
 */
export function resolveGraphQLVariableHoverInfo(
  variablesJson: string,
  offset: number,
  querySource: string,
  schema: GraphQLSchema,
  operationName?: string,
): GraphQLHoverInfo | null {
  if (!variablesJson.trim() || !querySource.trim()) return null;

  const hit = findJsonPropertyPathAtOffset(variablesJson, offset);
  if (!hit || hit.path.length === 0) return null;

  let doc: DocumentNode;
  try {
    doc = parse(querySource);
  } catch {
    return null;
  }

  const ops = doc.definitions.filter(
    (def): def is OperationDefinitionNode => def.kind === Kind.OPERATION_DEFINITION,
  );
  if (ops.length === 0) return null;
  const activeOp =
    (operationName ? ops.find((op) => op.name?.value === operationName) : undefined) ?? ops[0];

  const varsByOp = collectOperationVariables(doc, schema);
  const opVars = varsByOp.get(activeOp);
  const entry = opVars?.get(hit.path[0]);
  if (!entry) return null;

  if (hit.path.length === 1) {
    const firstUsage = entry.usages[0];
    const previewType = firstUsage?.inputType ?? entry.namedType;
    const details = describeInputDetails(previewType);
    return {
      kind: 'variable',
      title: `$${hit.path[0]}: ${entry.declaredType}`,
      subtitle: firstUsage?.subtitle ?? 'GraphQL variable',
      description: firstUsage?.description ?? entry.namedType?.description ?? undefined,
      defaultValue: entry.defaultValue ?? firstUsage?.defaultValue,
      ...details,
      from: hit.from,
      to: hit.to,
      docsTarget:
        entry.namedType && isCustomDocumentableType(entry.namedType)
          ? { type: entry.namedType.name }
          : undefined,
    };
  }

  let currentType: GraphQLNamedType | undefined = entry.namedType;
  let resolvedField: GraphQLInputField | undefined;
  let parentInputName = currentType?.name ?? '';

  for (const segment of hit.path.slice(1)) {
    if (!currentType || !isInputObjectType(currentType)) {
      return null;
    }
    parentInputName = currentType.name;
    const nextField: GraphQLInputField | undefined = currentType.getFields()[segment];
    if (!nextField) {
      return null;
    }
    resolvedField = nextField;
    currentType = getNamedType(nextField.type);
  }

  if (!resolvedField) return null;
  const details = describeInputDetails(resolvedField.type);
  return {
    kind: 'input-field',
    title: `${resolvedField.name}: ${resolvedField.type.toString()}`,
    subtitle: `Input field on ${parentInputName}`,
    description: resolvedField.description ?? currentType?.description ?? undefined,
    defaultValue: formatDefaultInput(resolvedField.default),
    deprecationReason: resolvedField.deprecationReason ?? undefined,
    ...details,
    from: hit.from,
    to: hit.to,
    docsTarget:
      currentType && isCustomDocumentableType(currentType)
        ? { type: currentType.name }
        : parentInputName
          ? { type: parentInputName }
          : undefined,
  };
}

function buildHoverTooltipDom(
  info: GraphQLHoverInfo,
  onOpenDocs?: (target: GraphQLHoverDocsTarget) => void,
): HTMLElement {
  const root = document.createElement('div');
  root.className = 'rift-gql-hover-tooltip';
  root.style.maxWidth = '380px';
  root.style.padding = '8px 10px';
  root.style.fontSize = '12px';
  root.style.lineHeight = '1.45';
  root.style.color = 'var(--text-primary)';

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.gap = '8px';

  const titleEl = document.createElement('code');
  titleEl.className = 'font-mono-code';
  titleEl.style.fontWeight = '600';
  titleEl.style.color = 'var(--accent)';
  titleEl.textContent = info.title;
  header.appendChild(titleEl);

  if (info.docsTarget && onOpenDocs) {
    const docsBtn = document.createElement('button');
    docsBtn.type = 'button';
    docsBtn.textContent = 'View in Docs';
    docsBtn.style.fontSize = '11px';
    docsBtn.style.color = 'var(--accent)';
    docsBtn.style.background = 'var(--accent-muted)';
    docsBtn.style.border = '1px solid var(--border-subtle)';
    docsBtn.style.borderRadius = '4px';
    docsBtn.style.padding = '1px 6px';
    docsBtn.style.cursor = 'pointer';
    docsBtn.style.flexShrink = '0';
    docsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (info.docsTarget) {
        onOpenDocs(info.docsTarget);
      }
    });
    header.appendChild(docsBtn);
  }
  root.appendChild(header);

  if (info.subtitle) {
    const subEl = document.createElement('div');
    subEl.style.marginTop = '2px';
    subEl.style.fontSize = '11px';
    subEl.style.color = 'var(--text-secondary)';
    subEl.textContent = info.subtitle;
    root.appendChild(subEl);
  }

  if (info.deprecationReason) {
    const depEl = document.createElement('div');
    depEl.style.marginTop = '4px';
    depEl.style.fontSize = '11px';
    depEl.style.color = '#F59E0B';
    depEl.textContent = `Deprecated: ${info.deprecationReason}`;
    root.appendChild(depEl);
  }

  if (info.description) {
    const descEl = document.createElement('p');
    descEl.style.margin = '6px 0 0 0';
    descEl.style.color = 'var(--text-primary)';
    descEl.style.whiteSpace = 'pre-wrap';
    descEl.textContent = info.description;
    root.appendChild(descEl);
  }

  if (info.defaultValue !== undefined) {
    const defEl = document.createElement('div');
    defEl.style.marginTop = '5px';
    defEl.style.fontSize = '11px';
    defEl.style.color = 'var(--text-secondary)';
    defEl.textContent = `Default: ${info.defaultValue}`;
    root.appendChild(defEl);
  }

  if (info.details && info.details.length > 0) {
    const detailsBox = document.createElement('div');
    detailsBox.style.marginTop = '6px';
    detailsBox.style.paddingTop = '6px';
    detailsBox.style.borderTop = '1px solid var(--border-subtle)';

    if (info.detailsTitle) {
      const dt = document.createElement('div');
      dt.style.fontSize = '10px';
      dt.style.fontWeight = '600';
      dt.style.textTransform = 'uppercase';
      dt.style.letterSpacing = '0.04em';
      dt.style.color = 'var(--text-secondary)';
      dt.style.marginBottom = '3px';
      dt.textContent = info.detailsTitle;
      detailsBox.appendChild(dt);
    }

    for (const item of info.details) {
      const row = document.createElement('div');
      row.style.fontSize = '11px';
      row.style.marginBottom = '2px';

      const code = document.createElement('span');
      code.className = 'font-mono-code';
      code.style.color = 'var(--text-primary)';
      code.textContent = item.type ? `${item.name}: ${item.type}` : item.name;
      row.appendChild(code);

      if (item.description) {
        const desc = document.createElement('span');
        desc.style.color = 'var(--text-secondary)';
        desc.textContent = ` — ${item.description}`;
        row.appendChild(desc);
      }
      detailsBox.appendChild(row);
    }

    root.appendChild(detailsBox);
  }

  return root;
}

function toCodeMirrorTooltip(
  info: GraphQLHoverInfo | null,
  onOpenDocs?: (target: GraphQLHoverDocsTarget) => void,
): Tooltip | null {
  if (!info) return null;
  return {
    pos: info.from,
    end: info.to,
    above: true,
    create() {
      return { dom: buildHoverTooltipDom(info, onOpenDocs) };
    },
  };
}

/**
 * CodeMirror 6 hover tooltip extension showing live GraphQL schema documentation
 * for parameters, inline input object fields, variables, fields, enums, and types.
 */
export function createGraphQLHoverExtension(
  onOpenDocs?: (target: GraphQLHoverDocsTarget) => void,
): Extension {
  return hoverTooltip((view: EditorView, pos: number) => {
    const schema = getSchema(view.state);
    if (!schema) return null;
    const info = resolveGraphQLHoverInfo(view.state.doc.toString(), pos, schema);
    return toCodeMirrorTooltip(info, onOpenDocs);
  });
}

/**
 * CodeMirror 6 hover tooltip extension for the GraphQL Variables JSON editor,
 * mapping nested JSON keys back to the active operation's variable & input types.
 */
export function createGraphQLVariablesHoverExtension(
  getContext: () => GraphQLVariablesHoverContext,
  onOpenDocs?: (target: GraphQLHoverDocsTarget) => void,
): Extension {
  return hoverTooltip((view: EditorView, pos: number) => {
    const ctx = getContext();
    if (!ctx.schema || !ctx.query.trim()) return null;
    const info = resolveGraphQLVariableHoverInfo(
      view.state.doc.toString(),
      pos,
      ctx.query,
      ctx.schema,
      ctx.operationName,
    );
    return toCodeMirrorTooltip(info, onOpenDocs);
  });
}
