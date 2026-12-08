import fs from 'node:fs';
import path from 'node:path';
import type { Config, ValidateError } from '@markdoc/markdoc';
import Markdoc from '@markdoc/markdoc';
import { Errors, z } from 'incur';
import yaml from 'js-yaml';
import {
  loadProject,
  MARKDOC_EXTENSIONS,
  type Project,
  relative,
  walk,
} from './project.js';

export const Diagnostic = z.object({
  file: z.string().describe('Path relative to the working directory'),
  line: z.number().describe('1-based line number'),
  level: z.enum(['debug', 'info', 'warning', 'error', 'critical']),
  id: z.string().describe('Markdoc error ID, such as attribute-value-invalid'),
  message: z.string(),
});

export const Report = z.object({
  files: z.number().describe('Number of files checked'),
  errors: z.number().describe('Diagnostics at level error or critical'),
  warnings: z.number().describe('Diagnostics at level warning'),
  diagnostics: z.array(Diagnostic),
});

export type Diagnostic = z.output<typeof Diagnostic>;
export type Report = z.output<typeof Report>;

/** Expands files and directories into the Markdoc files to check, relative to `cwd`. */
export async function collectFiles(
  cwd: string,
  paths: string[],
): Promise<string[]> {
  const files = new Set<string>();
  for (const input of paths) {
    const target = path.resolve(cwd, input);
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat)
      throw new Errors.IncurError({
        code: 'PATH_NOT_FOUND',
        message: `No such file or directory: ${input}`,
      });
    if (stat.isDirectory()) {
      for await (const file of walk(target)) files.add(file);
    } else {
      // Files named explicitly are checked whatever their extension
      files.add(target);
    }
  }
  return [...files].map((file) => relative(cwd, file)).sort();
}

function lineOf(error: ValidateError) {
  // Markdoc's lines are 0-based
  return (error.location?.start.line ?? error.lines[0] ?? 0) + 1;
}

async function checkFile(
  project: Project,
  file: string,
  source: string,
): Promise<Diagnostic[]> {
  const ast = Markdoc.parse(project.tokenizer.tokenize(source), { file });
  const diagnostics: Diagnostic[] = [];

  let config: Config = project.config;
  // The Next.js plugin adds the frontmatter namespace when it renders. Adding it
  // here when the project defines no variables would turn on variable validation.
  if (config.variables) {
    let frontmatter: unknown = {};
    try {
      frontmatter = ast.attributes.frontmatter
        ? (yaml.load(ast.attributes.frontmatter) ?? {})
        : {};
    } catch (error) {
      diagnostics.push({
        file,
        line: 1,
        level: 'error',
        id: 'frontmatter-invalid',
        message: `Invalid YAML frontmatter: ${error instanceof yaml.YAMLException ? error.reason : error}`,
      });
    }
    config = {
      ...config,
      variables: { ...config.variables, markdoc: { frontmatter } },
    };
  }

  // `validate` returns a promise when a schema's validation is asynchronous
  const errors: ValidateError[] = await Markdoc.validate(ast, config);
  for (const error of errors) {
    diagnostics.push({
      file,
      line: lineOf(error),
      level: error.error.level,
      id: error.error.id,
      message: error.error.message,
    });
  }
  return diagnostics.sort((a, b) => a.line - b.line);
}

/** Validates Markdoc files against the project schema in `schemaPath`. */
export async function check(options: {
  cwd: string;
  paths: string[];
  schemaPath?: string;
}): Promise<Report> {
  const { cwd, paths, schemaPath } = options;
  const project = await loadProject(cwd, schemaPath);
  const files = await collectFiles(cwd, paths);
  if (files.length === 0)
    throw new Errors.IncurError({
      code: 'NO_FILES',
      message: `No ${MARKDOC_EXTENSIONS.join(' or ')} files found in ${paths.join(', ')}`,
    });

  const diagnostics: Diagnostic[] = [];
  for (const file of files) {
    const source = await fs.promises.readFile(path.resolve(cwd, file), 'utf8');
    diagnostics.push(...(await checkFile(project, file, source)));
  }

  return {
    files: files.length,
    errors: diagnostics.filter(
      (d) => d.level === 'error' || d.level === 'critical',
    ).length,
    warnings: diagnostics.filter((d) => d.level === 'warning').length,
    diagnostics,
  };
}
