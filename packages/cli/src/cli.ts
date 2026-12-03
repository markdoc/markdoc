import fs from 'node:fs';
import { Cli, z } from 'incur';
import { check, Report } from './check.js';
import { DEFAULT_SCHEMA_PATH, loadProject } from './project.js';
import { describeSchema, SchemaReport } from './schema.js';

const { version } = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const SchemaOptions = z.object({
  // `--schema` is a built-in incur flag
  schemaPath: z
    .string()
    .optional()
    .describe(
      `Directory with the config, tags, nodes, and functions modules and a partials directory. Default: ${DEFAULT_SCHEMA_PATH}`,
    ),
});

const readOnly = {
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
};

export const cli = Cli.create('markdoc', {
  description: 'Validate Markdoc content against a project schema.',
  version,
  // incur's update notice offers `--update`, which installs the CLI globally and
  // leaves a project's own copy, and so the notice, as they were
  update: false,
  // One command needs no search step
  mcp: { tools: { discovery: 'direct' } },
})
  .command('check', {
    description: 'Validate Markdoc files against the project schema.',
    // Optional rather than defaulted, so JSON Schema and MCP clients don't list them as required
    args: z.object({
      paths: z
        .array(z.string())
        .optional()
        .describe(
          'Files or directories to check. Directories are searched for .md and .mdoc files. Default: the working directory',
        ),
    }),
    options: SchemaOptions,
    output: Report,
    examples: [
      {
        args: { paths: ['app', 'markdoc/partials'] },
        description: 'Check the pages under app and the partials',
      },
    ],
    hint: 'Exits with status 1 when any diagnostic is at level error or critical.',
    mcp: readOnly,
    async run(c) {
      const report = await check({
        cwd: process.cwd(),
        paths: c.args.paths ?? ['.'],
        schemaPath: c.options.schemaPath,
      });
      // The report is returned as data either way, so failing is left to the exit status
      if (report.errors > 0) process.exitCode = 1;
      return report;
    },
  })
  .command('schema', {
    description:
      'Describe the tags, nodes, functions, variables, and partials that content can use.',
    options: SchemaOptions,
    output: SchemaReport,
    examples: [
      { description: 'Describe the schema in ./markdoc' },
      {
        options: { schemaPath: 'src/markdoc' },
        description: 'Describe the schema in src/markdoc',
      },
    ],
    hint: "Includes Markdoc's built-in tags, nodes, and functions, marked with their source.",
    mcp: readOnly,
    async run(c) {
      const { config } = await loadProject(process.cwd(), c.options.schemaPath);
      return describeSchema(config);
    },
  });
