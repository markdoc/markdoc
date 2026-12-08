import type {
  Config,
  ConfigFunction,
  Schema,
  SchemaAttribute,
} from '@markdoc/markdoc';
import Markdoc from '@markdoc/markdoc';
import { z } from 'incur';
import { Diagnostic } from './check.js';

const Source = z
  .enum(['markdoc', 'project'])
  .describe('Whether Markdoc or the project defines it');

const Attribute = z.object({
  type: z.string().optional(),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  matches: z
    .union([z.array(z.unknown()), z.string()])
    .optional()
    .describe('Allowed values, or a regular expression'),
  errorLevel: Diagnostic.shape.level.optional(),
  description: z.string().optional(),
});

const Entry = z.object({
  source: Source,
  description: z.string().optional(),
  render: z.string().optional().describe('Element or component it renders'),
  inline: z.boolean().optional(),
  selfClosing: z.boolean().optional(),
  children: z
    .array(z.string())
    .optional()
    .describe('Node types allowed as children'),
  attributes: z.record(z.string(), Attribute),
  slots: z
    .record(z.string(), z.object({ required: z.boolean().optional() }))
    .optional(),
});

const FunctionEntry = z.object({
  source: Source,
  returns: z.string().optional(),
  parameters: z.record(z.string(), Attribute).optional(),
});

export const SchemaReport = z.object({
  tags: z.record(z.string(), Entry),
  nodes: z.record(z.string(), Entry),
  functions: z.record(z.string(), FunctionEntry),
  globalAttributes: z
    .record(z.string(), Attribute)
    .describe('Attributes that every tag and node accepts'),
  variables: z.array(z.string()).describe('Top-level variable names'),
  partials: z.array(z.string()).describe('Files the partial tag can include'),
});

export type SchemaReport = z.output<typeof SchemaReport>;

type Type = SchemaAttribute['type'];

// Leaves out unset fields, which TOON and YAML would print as null
function defined<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as T;
}

// Names types the way validation messages do
function typeName(type: Type): string | undefined {
  if (type === undefined) return undefined;
  if (typeof type === 'string') return type;
  if (Array.isArray(type)) return type.map(typeName).join(' | ');
  return type.name;
}

function renderName(render: unknown): string | undefined {
  if (typeof render === 'string') return render;
  if (typeof render === 'function') return render.name || undefined;
}

function matchesOf(
  matches: SchemaAttribute['matches'],
  config: Config,
): unknown[] | string | undefined {
  let value = matches;
  if (typeof value === 'function') {
    try {
      value = value(config);
    } catch {
      return undefined;
    }
  }
  if (value instanceof RegExp) return String(value);
  return value ?? undefined;
}

function describeAttributes(
  attributes: Record<string, SchemaAttribute> = {},
  config: Config,
) {
  return Object.fromEntries(
    Object.entries(attributes).map(([name, attribute]) => [
      name,
      defined({
        type: typeName(attribute.type),
        required: attribute.required,
        default:
          typeof attribute.default === 'function'
            ? undefined
            : attribute.default,
        matches: matchesOf(attribute.matches, config),
        errorLevel: attribute.errorLevel,
        description: attribute.description,
      }),
    ]),
  );
}

function describeEntries(
  builtIn: Record<string, Schema>,
  project: Record<string, Schema> = {},
  config: Config,
) {
  const merged = { ...builtIn, ...project };
  return Object.fromEntries(
    Object.keys(merged)
      .sort()
      .map((name) => {
        const schema = merged[name]!;
        return [
          name,
          defined({
            source: Object.hasOwn(project, name) ? 'project' : 'markdoc',
            description: schema.description,
            render: renderName(schema.render),
            inline: schema.inline,
            selfClosing: schema.selfClosing,
            children: schema.children,
            attributes: describeAttributes(schema.attributes, config),
            slots: schema.slots
              ? Object.fromEntries(
                  Object.entries(schema.slots).map(([name, slot]) => [
                    name,
                    defined({ required: slot.required }),
                  ]),
                )
              : undefined,
          } as const),
        ];
      }),
  );
}

/**
 * Describes the tags, nodes, functions, variables, and partials that
 * validation uses: Markdoc's built-ins merged with the project's config.
 */
export function describeSchema(config: Config): SchemaReport {
  // Validation merges the built-ins the same way
  const merged: Config = {
    ...config,
    tags: { ...Markdoc.tags, ...config.tags },
    nodes: { ...Markdoc.nodes, ...config.nodes },
    functions: { ...Markdoc.functions, ...config.functions },
  };
  const functions: Record<string, ConfigFunction> = merged.functions ?? {};

  return {
    tags: describeEntries(Markdoc.tags, config.tags, merged),
    nodes: describeEntries(Markdoc.nodes, config.nodes, merged),
    functions: Object.fromEntries(
      Object.keys(functions)
        .sort()
        .map((name) => [
          name,
          defined({
            source: Object.hasOwn(config.functions ?? {}, name)
              ? 'project'
              : 'markdoc',
            returns: typeName(functions[name]!.returns),
            parameters: functions[name]!.parameters
              ? describeAttributes(functions[name]!.parameters, merged)
              : undefined,
          } as const),
        ]),
    ),
    globalAttributes: describeAttributes(Markdoc.globalAttributes, merged),
    // `check` adds the per-file `markdoc.frontmatter` namespace when the
    // project defines variables
    variables: config.variables
      ? [...new Set([...Object.keys(config.variables), 'markdoc'])].sort()
      : [],
    partials: Object.keys(config.partials ?? {}).sort(),
  };
}
