import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadProject } from '../src/project';

const fixtures = path.join(import.meta.dirname, 'fixtures');

describe('loadProject', () => {
  test('loads tags whose components import TSX and CSS', async () => {
    const { config } = await loadProject(path.join(fixtures, 'basic'));
    const callout = config.tags?.callout;

    expect(callout?.render).toBeTypeOf('function');
    // Imported from the component module, so the component has to be evaluated
    expect(callout?.attributes?.type.matches).toEqual(['note', 'warning']);
  });

  test('resolves tsconfig paths and compiles JSX whatever the tsconfig says', async () => {
    // Next.js projects alias `@/*` and have used `"jsx": "preserve"`
    const { config } = await loadProject(path.join(fixtures, 'aliased'));

    expect(config.tags?.note.attributes?.tone.matches).toEqual([
      'info',
      'success',
    ]);
  });

  test('spreads the config module over the schema modules', async () => {
    const { config } = await loadProject(path.join(fixtures, 'basic'));

    expect(config.variables).toEqual({ product: 'Markdoc' });
    expect(config.nodes).toEqual({});
    expect(config.functions).toEqual({});
  });

  test('parses partials keyed by their path in the partials directory', async () => {
    const { config } = await loadProject(path.join(fixtures, 'basic'));

    expect(Object.keys(config.partials ?? {})).toEqual(['header.md']);
    expect(config.partials?.['header.md'].type).toBe('document');
  });

  test('removes the bundle after loading', async () => {
    // A project of its own, since other tests share the fixtures' cache directory
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'markdoc-cli-'));
    fs.writeFileSync(path.join(cwd, 'package.json'), '{}');
    fs.mkdirSync(path.join(cwd, 'markdoc'));
    fs.writeFileSync(
      path.join(cwd, 'markdoc', 'tags.js'),
      'export const note = { attributes: {} };',
    );

    const { config } = await loadProject(cwd);

    expect(Object.keys(config.tags ?? {})).toEqual(['note']);
    expect(
      fs.readdirSync(path.join(cwd, 'node_modules', '.cache', 'markdoc')),
    ).toEqual([]);
    fs.rmSync(cwd, { recursive: true });
  });

  test('names the module that failed to load', async () => {
    const error = await loadProject(path.join(fixtures, 'broken')).catch(
      (error) => error,
    );

    expect(error.code).toBe('SCHEMA_LOAD_FAILED');
    // Vitest's stack traces bypass source maps, so cli.test.ts checks the location
    expect(error.shortMessage).toBe('Failed to load markdoc/tags.ts');
    expect(error.details).toBe('window is not defined');
  });

  test('uses an empty schema when the default schema directory is missing', async () => {
    const { config } = await loadProject(path.join(fixtures, 'plain'));

    expect(config).toEqual({
      tags: {},
      nodes: {},
      functions: {},
      partials: {},
    });
  });

  test('fails when a requested schema directory is missing', async () => {
    const error = await loadProject(
      path.join(fixtures, 'plain'),
      'schema',
    ).catch((error) => error);

    expect(error.code).toBe('SCHEMA_LOAD_FAILED');
    expect(error.message).toBe('Schema directory not found: schema');
  });
});
