import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { check, collectFiles } from '../src/check';

const fixtures = path.join(import.meta.dirname, 'fixtures');
const basic = path.join(fixtures, 'basic');

describe('check', () => {
  test('reports nothing for a valid document', async () => {
    const report = await check({ cwd: basic, paths: ['content/valid.md'] });

    expect(report).toEqual({
      files: 1,
      errors: 0,
      warnings: 0,
      diagnostics: [],
    });
  });

  test('reports an invalid attribute value at its 1-based line', async () => {
    const report = await check({ cwd: basic, paths: ['content/invalid.md'] });

    expect(report.diagnostics).toContainEqual({
      file: 'content/invalid.md',
      line: 7,
      level: 'error',
      id: 'attribute-value-invalid',
      message: `Attribute 'type' must match one of ["note","warning"]. Got 'nope' instead.`,
    });
  });

  test('validates frontmatter variables when the project defines variables', async () => {
    const report = await check({ cwd: basic, paths: ['content/invalid.md'] });

    expect(report.diagnostics).toContainEqual({
      file: 'content/invalid.md',
      line: 7,
      level: 'error',
      id: 'variable-undefined',
      message: `Undefined variable: 'markdoc.frontmatter.subtitle'`,
    });
  });

  test('reports parse errors', async () => {
    const report = await check({
      cwd: basic,
      paths: ['content/unclosed.mdoc'],
    });

    expect(report.diagnostics).toEqual([
      {
        file: 'content/unclosed.mdoc',
        line: 3,
        level: 'critical',
        id: 'missing-closing',
        message: `Node 'callout' is missing closing`,
      },
    ]);
  });

  test('counts errors across files', async () => {
    const report = await check({ cwd: basic, paths: ['content'] });

    expect(report.files).toBe(3);
    expect(report.errors).toBe(3);
    expect(report.warnings).toBe(0);
  });

  test('validates with the built-in schema when there is no schema directory', async () => {
    const report = await check({
      cwd: path.join(fixtures, 'plain'),
      paths: ['content'],
    });

    // Without configured variables, variables are not validated
    expect(report.diagnostics).toEqual([
      {
        file: 'content/page.md',
        line: 3,
        level: 'critical',
        id: 'tag-undefined',
        message: `Undefined tag: 'unknown'`,
      },
    ]);
  });

  test('fails when no files match', async () => {
    const error = await check({ cwd: basic, paths: ['markdoc/tags.ts'] })
      .then(() => check({ cwd: basic, paths: ['components'] }))
      .catch((error) => error);

    expect(error.code).toBe('NO_FILES');
    expect(error.message).toBe('No .md or .mdoc files found in components');
  });
});

describe('collectFiles', () => {
  let cwd: string;

  beforeAll(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'markdoc-cli-'));
    for (const file of [
      'docs/b.md',
      'docs/a.mdoc',
      'docs/nested/c.md',
      'docs/notes.txt',
      'docs/node_modules/package/README.md',
      'docs/.hidden/d.md',
      'CHANGELOG.markdown',
    ]) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), '');
    }
  });

  afterAll(() => fs.rmSync(cwd, { recursive: true }));

  test('finds .md and .mdoc files, skipping node_modules and dot-directories', async () => {
    expect(await collectFiles(cwd, ['docs'])).toEqual([
      'docs/a.mdoc',
      'docs/b.md',
      'docs/nested/c.md',
    ]);
  });

  test('checks files named explicitly whatever their extension', async () => {
    expect(
      await collectFiles(cwd, ['CHANGELOG.markdown', 'docs/b.md']),
    ).toEqual(['CHANGELOG.markdown', 'docs/b.md']);
  });

  test('lists each file once', async () => {
    expect(
      await collectFiles(cwd, ['docs/nested', 'docs/nested/c.md']),
    ).toEqual(['docs/nested/c.md']);
  });

  test('fails for a missing path', async () => {
    const error = await collectFiles(cwd, ['missing']).catch((error) => error);

    expect(error.code).toBe('PATH_NOT_FOUND');
  });
});
