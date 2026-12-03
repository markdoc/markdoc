import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const bin = path.join(import.meta.dirname, '..', 'bin', 'markdoc.js');
const basic = path.join(import.meta.dirname, 'fixtures', 'basic');

async function markdoc(args: string[], cwd = basic) {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [bin, ...args],
      { cwd },
    );
    return { code: 0, stdout };
  } catch (error: any) {
    return { code: error.code as number, stdout: error.stdout as string };
  }
}

test('exits with 1 and prints the report when a file has errors', async () => {
  const { code, stdout } = await markdoc(['check', 'content', '--json']);

  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toMatchObject({
    files: 3,
    errors: 3,
    diagnostics: expect.arrayContaining([
      expect.objectContaining({
        file: 'content/invalid.md',
        line: 7,
        id: 'attribute-value-invalid',
      }),
    ]),
  });
});

test('exits with 0 when every file is valid', async () => {
  const { code, stdout } = await markdoc([
    'check',
    'content/valid.md',
    '--json',
  ]);

  expect(code).toBe(0);
  expect(JSON.parse(stdout).errors).toBe(0);
});

test('reports a schema that fails to load as an error', async () => {
  const { code, stdout } = await markdoc(
    ['check', 'content', '--json'],
    path.join(import.meta.dirname, 'fixtures', 'broken'),
  );

  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toEqual({
    code: 'SCHEMA_LOAD_FAILED',
    message:
      'Failed to load markdoc/tags.ts (error at components/Theme.tsx:2:14)\n\nDetails: window is not defined',
    retryable: false,
  });
});

test('takes the schema directory from --schema-path', async () => {
  const { code, stdout } = await markdoc([
    'check',
    'content',
    '--schema-path',
    'missing',
    '--json',
  ]);

  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toMatchObject({
    code: 'SCHEMA_LOAD_FAILED',
    message: 'Schema directory not found: missing',
  });
});

test('describes the check command to agents', async () => {
  const { stdout } = await markdoc(['--llms-full', '--format', 'json']);
  const [command, ...others] = JSON.parse(stdout).commands;

  expect(others.map((command: any) => command.name)).toEqual(['schema']);
  expect(command.name).toBe('check');
  expect(command.schema.args).toMatchObject({
    properties: { paths: { type: 'array' } },
  });
  expect(command.schema.args.required).toBeUndefined();
  expect(command.schema.options).toMatchObject({
    properties: { schemaPath: { type: 'string' } },
  });
  expect(command.schema.options.required).toBeUndefined();
});

test('checks the working directory when no paths are given', async () => {
  const { stdout } = await markdoc(['check', '--json']);

  // content/ plus the partial in markdoc/partials
  expect(JSON.parse(stdout).files).toBe(4);
});

test('prints the schema that content can use', async () => {
  const { code, stdout } = await markdoc(['schema', '--json']);
  const schema = JSON.parse(stdout);

  expect(code).toBe(0);
  expect(schema.tags.callout.attributes.type.matches).toEqual([
    'note',
    'warning',
  ]);
  expect(schema.partials).toEqual(['header.md']);
});
