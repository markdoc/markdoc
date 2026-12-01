import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadProject } from '../src/project';
import { describeSchema } from '../src/schema';

const basic = path.join(import.meta.dirname, 'fixtures', 'basic');

describe('describeSchema', () => {
  test("describes the project's tags with their attributes", async () => {
    const { config } = await loadProject(basic);
    const schema = describeSchema(config);

    expect(schema.tags.callout).toEqual({
      source: 'project',
      render: 'Callout',
      children: ['paragraph'],
      attributes: {
        type: { type: 'String', default: 'note', matches: ['note', 'warning'] },
        title: { type: 'String' },
      },
    });
  });

  test("includes Markdoc's built-ins, marked with their source", async () => {
    const { config } = await loadProject(basic);
    const schema = describeSchema(config);

    expect(schema.tags.if.source).toBe('markdoc');
    expect(schema.nodes.fence.attributes.process).toEqual({
      type: 'Boolean',
      default: true,
    });
    expect(schema.functions.and).toEqual({ source: 'markdoc' });
    expect(Object.keys(schema.globalAttributes)).toEqual(['class', 'id']);
  });

  test('lists variables, with the frontmatter namespace, and partials', async () => {
    const { config } = await loadProject(basic);
    const schema = describeSchema(config);

    expect(schema.variables).toEqual(['markdoc', 'product']);
    expect(schema.partials).toEqual(['header.md']);
  });

  test('marks built-ins that the project overrides as project', () => {
    const schema = describeSchema({
      nodes: { heading: { render: 'Heading', attributes: {} } },
    });

    expect(schema.nodes.heading).toEqual({
      source: 'project',
      render: 'Heading',
      attributes: {},
    });
    expect(schema.nodes.paragraph.source).toBe('markdoc');
  });

  test('resolves computed matches and names other kinds of values', () => {
    const schema = describeSchema({
      variables: { sizes: ['small', 'large'] },
      tags: {
        box: {
          attributes: {
            size: {
              type: String,
              matches: (config) => config.variables?.sizes,
            },
            code: { type: String, matches: /^[A-Z]+$/ },
            width: { type: [String, Number] },
            broken: {
              type: String,
              matches: () => {
                throw new Error('unavailable');
              },
            },
          },
        },
      },
    });

    expect(schema.tags.box.attributes).toEqual({
      size: { type: 'String', matches: ['small', 'large'] },
      code: { type: 'String', matches: '/^[A-Z]+$/' },
      width: { type: 'String | Number' },
      broken: { type: 'String' },
    });
  });

  test('describes a project without variables or partials', () => {
    const schema = describeSchema({});

    expect(schema.variables).toEqual([]);
    expect(schema.partials).toEqual([]);
    expect(
      Object.values(schema.tags).every((tag) => tag.source === 'markdoc'),
    ).toBe(true);
  });
});
