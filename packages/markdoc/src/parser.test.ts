import { describe, expect, it } from 'vitest';
// @ts-check

import { any } from 'deep-assert';
import Variable from '../src/ast/variable';
import parser from '../src/parser';
import Tokenizer from '../src/tokenizer';

describe('Markdown parser', () => {
  const fence = '```';
  const tokenizer = new Tokenizer({ allowComments: true });

  function convert(example, options?) {
    const content = example.replace(/\n\s+/gm, '\n').trim();
    const tokens = tokenizer.tokenize(content);
    return parser(tokens, options);
  }

  describe('handling options', () => {
    it('no args', () => {
      const example = convert(`# This is a test`);
      expect(example.children[0]).toDeepEqual({
        ...any(),
        type: 'heading',
        location: {
          ...any(),
          file: undefined,
        },
      });
    });

    it('filename as string', () => {
      const example = convert(`# This is a test`, 'foo.md');
      expect(example.children[0]).toDeepEqual({
        ...any(),
        type: 'heading',
        location: {
          ...any(),
          file: 'foo.md',
        },
      });
    });

    it('filename as property', () => {
      const example = convert(`# This is a test`, { file: 'foo.md' });
      expect(example.children[0]).toDeepEqual({
        ...any(),
        type: 'heading',
        location: {
          ...any(),
          file: 'foo.md',
        },
      });
    });

    it('location off', () => {
      const example = convert(`# This is a test`, {
        file: 'foo.md',
        location: false,
      });
      expect(example.children[0].location).toBeUndefined();
    });

    it('location on', () => {
      const example = convert(`# This is a test`, {
        file: 'foo.md',
        location: true,
      });
      const expected = { file: 'foo.md', start: { line: 0 }, end: { line: 1 } };
      expect(example.children[0].location).toDeepEqualSubset(expected);

      const example2 = convert(`# This is a test`, { file: 'foo.md' });
      expect(example2.children[0].location).toDeepEqualSubset(expected);
    });
  });

  describe('handling frontmatter', () => {
    it('simple frontmatter', () => {
      const example = convert(`
      ---
      foo: bar
      ---
      `);

      expect(example).toDeepEqual({
        ...any(),
        type: 'document',
        attributes: {
          frontmatter: 'foo: bar',
        },
        children: [],
      });
    });

    it('frontmatter followed by content', () => {
      const example = convert(`
      ---
      foo: bar
      test: true
      ---

      # This is a test
      `);

      expect(example).toDeepEqual({
        ...any(),
        type: 'document',
        attributes: {
          frontmatter: 'foo: bar\ntest: true',
        },
        children: [{ type: 'heading', attributes: { level: 1 }, ...any() }],
      });
    });
  });

  describe('handling attributes', () => {
    it('for emphasis', () => {
      const items = (doc, n = 0) =>
        doc.children[0].children[0].children[n].attributes.marker;

      const example1 = convert(`a*b*c`);
      expect(items(example1, 1)).toEqual('*');

      const example1a = convert(`a**b**c`);
      expect(items(example1a, 1)).toEqual('**');

      const example2 = convert(`_foo_ bar`);
      expect(items(example2)).toEqual('_');

      const example2a = convert(`__foo__ bar`);
      expect(items(example2a)).toEqual('__');

      const example3 = convert(`foo *bar* baz`);
      expect(items(example3, 1)).toEqual('*');

      const example3a = convert(`foo **bar** baz`);
      expect(items(example3a, 1)).toEqual('**');
    });

    it('for heading', () => {
      const document = convert(`# Sample Heading`);
      expect(document.children[0].attributes).toDeepEqual({ level: 1 });
    });

    it('for list', () => {
      const unordered = convert(`
      * Example 1
      * Example 2
      * Example 3
      `);

      const ordered = convert(`
      1. Example 1
      2. Example 2
      3. Example 3
      `);

      expect(unordered.children[0].attributes.ordered).toEqual(false);
      expect(ordered.children[0].attributes.ordered).toEqual(true);
    });

    it('for ordered list start', () => {
      const unordered = convert(`
      * Example 1
      * Example 2
      * Example 3
      `);

      const numbered = convert(`
      3. Example 1
      4. Example 2
      5. Example 3
      `);

      const numberedStartAtOne = convert(`
      1. Example 1
      4. Example 2
      5. Example 3
      `);

      const start = (list) => list.children[0].attributes.start;

      expect(start(unordered)).toEqual(undefined);
      expect(start(numbered)).toEqual(3);
      expect(start(numberedStartAtOne)).toEqual(undefined);
    });

    it('for link with one word', () => {
      const document = convert(`
      [foo](/bar)
      `);

      const link = document.children[0].children[0].children[0];
      expect(link.attributes).toDeepEqual({ href: '/bar' });
    });

    it('for link with one word and a title', () => {
      const document = convert(`
      [foo](/bar "title")
      `);

      const link = document.children[0].children[0].children[0];
      expect(link.attributes).toDeepEqual({ href: '/bar', title: 'title' });
    });

    it('for link', () => {
      const document = convert(`
      [this is a test](/bar)
      `);

      const link = document.children[0].children[0].children[0];
      expect(link.attributes).toDeepEqual({ href: '/bar' });
    });

    it('for text', () => {
      const document = convert(`
      This is a test
      `);

      const p = document.children[0].children[0].children[0];
      expect(p.attributes).toDeepEqual({ content: 'This is a test' });
    });

    it('for code fence', () => {
      const simple = convert(`
      ${fence}ruby
      This is a test
      ${fence}
      `);

      const complex = convert(`
      ${fence}ruby this is a test
      This is a test
      ${fence}
      `);

      const empty = convert(`
      ${fence}
      This is a test
      ${fence}
      `);

      expect(simple.children[0].attributes).toDeepEqual({
        language: 'ruby',
        content: 'This is a test\n',
      });

      expect(complex.children[0].attributes).toDeepEqual({
        language: 'ruby',
        content: 'This is a test\n',
      });

      expect(empty.children[0].attributes).toDeepEqual({
        content: 'This is a test\n',
      });
    });

    it('for image with no title', () => {
      const document = convert(`![foo](/url)`);
      const image = document.children[0].children[0].children[0];
      expect(image.attributes.title).toBe(undefined);
      expect(image.attributes.src).toBe('/url');
      expect(image.attributes.alt).toBe('foo');
    });

    it('for image with a title', () => {
      const document = convert(`![foo](/url "title")`);
      const image = document.children[0].children[0].children[0];
      expect(image.attributes.title).toBe('title');
      expect(image.attributes.src).toBe('/url');
      expect(image.attributes.alt).toBe('foo');
    });

    it('for table with alignments', () => {
      const document = convert(`
      | Left | Center | Right |
      | :--- | :----: | ----: |
      | Left | Center | Right |
      `);
      const [thead, tbody] = document.children[0].children;

      expect(thead.children[0].children[0].attributes.align).toBe('left');
      expect(thead.children[0].children[1].attributes.align).toBe('center');
      expect(thead.children[0].children[2].attributes.align).toBe('right');

      expect(tbody.children[0].children[0].attributes.align).toBe('left');
      expect(tbody.children[0].children[1].attributes.align).toBe('center');
      expect(tbody.children[0].children[2].attributes.align).toBe('right');
    });
  });

  it('handling a header', () => {
    const example = convert(`
    # Sample Heading
    
    This is a sample paragraph
    `);

    expect(example).toDeepEqualSubset({
      type: 'document',
      children: [
        {
          type: 'heading',
          attributes: { level: 1 },
          children: [
            {
              type: 'inline',
              children: [
                { type: 'text', attributes: { content: 'Sample Heading' } },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          children: [
            {
              type: 'inline',
              children: [
                {
                  type: 'text',
                  attributes: { content: 'This is a sample paragraph' },
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('handling an image', () => {
    const example = convert('![Alt](/logo.png)');
    expect(example).toDeepEqualSubset({
      type: 'document',
      children: [
        {
          type: 'paragraph',
          attributes: {},
          children: [
            {
              type: 'inline',
              children: [
                {
                  type: 'image',
                  attributes: { alt: 'Alt', src: '/logo.png' },
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  describe('handling lists', () => {
    it('with bullets', () => {
      const example = convert(`
      * foo
      * bar
      `);

      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'list',
            attributes: { ordered: false },
            children: [
              {
                type: 'item',
                children: [
                  {
                    type: 'inline',
                    children: [
                      { type: 'text', attributes: { content: 'foo' } },
                    ],
                  },
                ],
              },
              {
                type: 'item',
                children: [
                  {
                    type: 'inline',
                    children: [
                      { type: 'text', attributes: { content: 'bar' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('with numbers', () => {
      const example = convert(`
      1. foo
      2. bar
      `);

      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'list',
            attributes: { ordered: true },
            children: [
              {
                type: 'item',
                children: [
                  {
                    type: 'inline',
                    children: [
                      { type: 'text', attributes: { content: 'foo' } },
                    ],
                  },
                ],
              },
              {
                type: 'item',
                children: [
                  {
                    type: 'inline',
                    children: [
                      { type: 'text', attributes: { content: 'bar' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });
  });

  describe('handling fenced code', () => {
    it('with a language', () => {
      const example = convert(`
      ${fence}ruby
      puts "foo"
      ${fence}
      `);

      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'fence',
            attributes: { language: 'ruby', content: 'puts "foo"\n' },
          },
        ],
      });
    });

    it('with an annotation', () => {
      const example = convert(`
      ${fence}ruby {% #foo .bar %}
      test
      ${fence}
      `);

      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'fence',
            attributes: {
              id: 'foo',
              class: { bar: true },
              language: 'ruby',
              content: 'test\n',
            },
          },
        ],
      });
    });
  });

  describe('handling tags', () => {
    describe('at block level', () => {
      it('with a class', () => {
        const example = convert(`
        {% callout .foo .bar %}
        ### Heading

        This is a paragraph
        {% /callout %}
        `);

        expect(example).toDeepEqualSubset({
          type: 'document',
          children: [
            {
              type: 'tag',
              tag: 'callout',
              attributes: { class: { foo: true, bar: true } },
              children: [
                {
                  type: 'heading',
                  attributes: { level: 3 },
                  children: [
                    {
                      type: 'inline',
                      children: [
                        { type: 'text', attributes: { content: 'Heading' } },
                      ],
                    },
                  ],
                },
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'inline',
                      children: [
                        {
                          type: 'text',
                          attributes: { content: 'This is a paragraph' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        });
      });

      it('with nesting', () => {
        const example = convert(`
        {% callout %}
        {% callout %}
        This is a test
        {% /callout %}
        {% /callout %}
        `);

        expect(example).toDeepEqualSubset({
          type: 'document',
          children: [
            {
              type: 'tag',
              tag: 'callout',
              children: [
                {
                  type: 'tag',
                  tag: 'callout',
                  children: [
                    {
                      type: 'paragraph',
                      children: [
                        {
                          type: 'inline',
                          children: [
                            {
                              type: 'text',
                              attributes: { content: 'This is a test' },
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        });
      });
    });
  });

  describe('handling annotations', () => {
    describe('in a header', () => {
      it('with an id', () => {
        const example = convert(`# Sample Heading {% #foo-bar %}`);
        expect(example).toDeepEqualSubset({
          type: 'document',
          children: [
            {
              type: 'heading',
              attributes: { id: 'foo-bar', level: 1 },
              children: [
                {
                  type: 'inline',
                  children: [
                    {
                      type: 'text',
                      attributes: { content: 'Sample Heading ' },
                    },
                  ],
                },
              ],
            },
          ],
        });
      });

      it('with a class', () => {
        const example = convert(`# Sample Heading {% .foo-bar .test %}`);
        expect(example).toDeepEqualSubset({
          type: 'document',
          children: [
            {
              type: 'heading',
              attributes: { class: { 'foo-bar': true, test: true }, level: 1 },
              children: [
                {
                  type: 'inline',
                  children: [
                    {
                      type: 'text',
                      attributes: { content: 'Sample Heading ' },
                    },
                  ],
                },
              ],
            },
          ],
        });
      });

      it('with complex values', () => {
        const example = convert(
          `# Sample Heading {% #asdf .foo-bar .test foo="bar" %}`,
        );
        expect(example).toDeepEqualSubset({
          type: 'document',
          children: [
            {
              type: 'heading',
              attributes: {
                class: { 'foo-bar': true, test: true },
                id: 'asdf',
                level: 1,
                foo: 'bar',
              },
              children: [
                {
                  type: 'inline',
                  children: [
                    {
                      type: 'text',
                      attributes: { content: 'Sample Heading ' },
                    },
                  ],
                },
              ],
            },
          ],
        });
      });

      it('with a valid level', () => {
        const example = convert(`# Sample Heading {% level=2 %}`);
        const heading = example.children[0];
        expect(heading.attributes.level).toEqual(2);
        expect(heading.errors).toDeepEqualSubset([
          { id: 'duplicate-attribute', level: 'warning' },
        ]);
      });

      it('with an invalid level', () => {
        const levels = ['"1>x"', '"2"', '0', '7'];
        for (const level of levels) {
          const example = convert(`# Sample Heading {% level=${level} %}`);
          const heading = example.children[0];
          expect(heading.attributes.level).toEqual(1);
          expect(heading.errors).toDeepEqualSubset([
            { id: 'attribute-value-invalid', level: 'error' },
          ]);
        }
      });
    });
  });

  describe('handling variables', () => {
    it('by itself on a line', () => {
      const example = convert(`{% $test %}`);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            children: [
              {
                type: 'inline',
                children: [
                  {
                    type: 'text',
                    attributes: { content: new Variable(['test'], null) },
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('in an inline text node', () => {
      const example = convert(`This is a test: {% $test %}`);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            children: [
              {
                type: 'inline',
                children: [
                  { type: 'text', attributes: { content: 'This is a test: ' } },
                  {
                    type: 'text',
                    attributes: { content: new Variable(['test'], null) },
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('with nested property access', () => {
      const example = convert('{% $bar.baz[1].test %}');
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            children: [
              {
                type: 'inline',
                children: [
                  {
                    type: 'text',
                    attributes: {
                      content: new Variable(['bar', 'baz', 1, 'test'], null),
                    },
                  },
                ],
              },
            ],
          },
        ],
      });
    });
  });

  it('parsing nested tags with indentation should not throw', () => {
    expect(() => {
      convert(`
{% tag1 %}
      {% tag2 %}
          Contents
      {% /tag2 %}
{% /tag1 %}
    `);
    }).not.toThrow();
  });

  it('parsing comments', () => {
    const example = convert(`
    this is a test

    <!-- foo -->
    `);

    expect(example).toDeepEqualSubset({
      type: 'document',
      children: [
        { type: 'paragraph' },
        { type: 'comment', attributes: { content: 'foo' } },
      ],
    });
  });

  describe('handles attribute errors correctly', () => {
    for (const name of ['__proto__', 'prototype', 'constructor']) {
      for (const source of [
        `{% foo ${name}={src:"javascript:alert(1)"} /%}`,
        `text {% ${name}={src:"javascript:alert(1)"} %}`,
        `![text](/image.png) {% ${name}={src:"javascript:alert(1)"} %}`,
        `${fence} {% ${name}={src:"javascript:alert(1)"} %}\ntext\n${fence}`,
      ]) {
        it(`rejects reserved attribute ${name} in ${source}`, () => {
          const document = convert(source);
          const node = [...document.walk()].find((node) =>
            node.errors.some((error) => error.id === 'attribute-name-invalid'),
          );

          expect(node).toBeDefined();
          expect(node?.errors).toDeepEqualSubset([
            { id: 'attribute-name-invalid', level: 'critical' },
          ]);
          expect(Object.getPrototypeOf(node?.attributes)).toBeNull();
          expect(
            // biome-ignore lint/suspicious/noPrototypeBuiltins: Keep the regression check compatible with ES2021.
            Object.prototype.hasOwnProperty.call(node?.attributes, name),
          ).toBe(false);
          expect(node?.attributes.src).toBeUndefined();
        });
      }
    }

    it('does not treat inherited property names as duplicates', () => {
      const document = convert('{% foo toString="first" toString="second" /%}');
      expect(document.children[0].errors).toDeepEqualSubset([
        { id: 'duplicate-attribute', level: 'warning' },
      ]);
      expect(document.children[0].errors.length).toBe(1);
      expect(document.children[0].attributes.toString).toBe('second');
    });

    it('with error for duplicate attributes', () => {
      const example = convert(`{% foo bar=1 bar=2 bar=3 bar=4 /%}`);
      expect(example.children[0].errors.length).toBe(3);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            tag: 'foo',
            errors: [
              { id: 'duplicate-attribute' },
              { id: 'duplicate-attribute' },
              { id: 'duplicate-attribute' },
            ],
          },
        ],
      });
    });

    it('with error for duplicate ids', () => {
      const example = convert(`{% foo #bar #baz #qux /%}`);
      expect(example.children[0].errors.length).toBe(2);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            tag: 'foo',
            errors: [
              { id: 'duplicate-attribute' },
              { id: 'duplicate-attribute' },
            ],
          },
        ],
      });
    });

    it('with annotation values', () => {
      const example = convert(`testing {% foo=1 foo=2 %}`);
      expect(example.children[0].errors.length).toBe(1);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            errors: [{ id: 'duplicate-attribute' }],
          },
        ],
      });
    });

    it('across annotations on the same node', () => {
      const example = convert(`testing {% foo=1 %} another test {% foo=1 %}`);
      expect(example.children[0].errors.length).toBe(1);
      expect(example).toDeepEqualSubset({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            errors: [{ id: 'duplicate-attribute' }],
          },
        ],
      });
    });

    it('with no error for multiple classes', () => {
      const example = convert(`{% foo .bar .baz .qux /%}`);
      expect(example.children[0].errors.length).toBe(0);
    });
  });

  it('displays error for annotations in a fence', () => {
    const example = convert(`
    ~~~
    test
    {% #foo %}
    test
    ~~~
    `);

    expect(Object.values(example.annotations).length).toEqual(0);
    expect(example.children[0].errors[0]?.id).toEqual('no-inline-annotations');
  });

  it('correctly identifies inlines', () => {
    const example = convert(`
    # This is a test

    {% foo %}
    Another {% bar %}test{% /bar %} test
    {% /foo %}

    * bar
    `);

    expect(example).toDeepEqualSubset({
      type: 'document',
      inline: false,
      children: [
        {
          type: 'heading',
          inline: false,
          children: [
            {
              type: 'inline',
              inline: false,
              children: [{ type: 'text', inline: true }],
            },
          ],
        },
        {
          type: 'tag',
          tag: 'foo',
          inline: false,
          children: [
            {
              type: 'paragraph',
              inline: false,
              children: [
                {
                  type: 'inline',
                  inline: false,
                  children: [
                    { type: 'text', inline: true },
                    {
                      type: 'tag',
                      tag: 'bar',
                      inline: true,
                      children: [{ type: 'text', inline: true }],
                    },
                    { type: 'text', inline: true },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'list',
          inline: false,
          children: [
            {
              type: 'item',
              inline: false,
              children: [
                {
                  type: 'inline',
                  inline: false,
                  children: [{ type: 'text', inline: true }],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  describe('handles structural errors correctly', () => {
    it('with unmatched closing tag', () => {
      const example = convert(`
    {% foo %}
    Test
    {% /bar %}
    `);

      expect(example.children[0].errors[0].id).toEqual('missing-closing');
    });

    it('missing opening', () => {
      const example = convert(`
      This a test
      {% /foo %}
      `);

      expect(example.children[1].errors[0].id).toEqual('missing-opening');
    });

    it('with missing closing tag', () => {
      const example = convert(`
    {% foo %}
    Test
    `);

      expect(example.children[0].errors[0].id).toEqual('missing-closing');
    });

    describe('with an unterminated string attribute', () => {
      function parseErrors(example) {
        return Array.from(convert(example).walk()).flatMap(
          (node) => node.errors,
        );
      }

      const expected = {
        id: 'parse-error',
        level: 'critical',
        message: 'Unterminated string in tag attribute',
      };

      it('reports an error for a block-level tag', () => {
        expect(parseErrors(`{% quote content="test /%}`)).toDeepEqualSubset([
          expected,
        ]);
      });

      it('reports an error for an inline tag', () => {
        expect(
          parseErrors(`Some {% quote content="test /%} text`),
        ).toDeepEqualSubset([expected]);
      });

      it('reports an error for a tag in a fence', () => {
        expect(
          parseErrors(`
          ${fence}
          {% quote content="test /%}
          ${fence}
          `),
        ).toDeepEqualSubset([expected]);
      });

      it('parses valid tags that follow it', () => {
        const example = convert(`Some {% foo a="x /%} then {% bar /%}`);
        const nodes = Array.from(example.walk());
        expect(nodes.filter((node) => node.errors.length)).toHaveLength(1);
        expect(nodes.find((node) => node.tag === 'bar')).toBeTruthy();
      });

      it('leaves {% as text when there is no closing delimiter', () => {
        expect(parseErrors(`Some {% foo a="x text`)).toEqual([]);
      });
    });
  });

  describe('table parsing', () => {
    function setupTableDoc(rows: string[]) {
      return `
        {% table %}
        - column 1
        - column 2
        ---
        ${rows.join('\n')}
        {% /table %}
      `;
    }

    it('should preserve default if tag during table parsing without extra parser args', () => {
      const document = setupTableDoc([
        `
        {% if $fakeCondition.condition1 %}
        - cell 1
        - cell 2
        {% else /%}
        - cell 3
        - cell 4
        {% /if %}
        `,
      ]);

      const parsedDoc = convert(document);
      const tags = [...parsedDoc.walk()]
        .filter((node) => node.type === 'tag')
        .map((node) => node.tag);

      expect(tags).toContain('if');
    });

    it('should not preserve unregistered tags during table parsing without extra parser args', () => {
      const document = setupTableDoc([
        `
        {% if-pref conditions=[{platform: 'web'}] %}
        - cell 1
        - cell 2
        {% /if-pref %}
        {% if-pref conditions=[{platform: 'ios'}] %}
        - cell 1
        - cell 2
        {% /if-pref %}
        `,
      ]);

      const parsedDoc = convert(document);
      const tags = [...parsedDoc.walk()]
        .filter((node) => node.type === 'tag')
        .map((node) => node.tag);

      expect(tags).not.toContain('if-pref');
    });

    it('should preserve all registered tags and ignore unregistered tags during table parsing with extra parser args', () => {
      const document = setupTableDoc([
        `
        {% if-pref conditions=[{platform: 'web'}] %}
        - cell 1
        - cell 2
        {% /if-pref %}
        {% if-pref conditions=[{platform: 'ios'}] %}
        - cell 1
        - cell 2
        {% /if-pref %}
        `,
        `
        {% if $fakeCondition.condition1 %}
        - cell 1
        - cell 2
        {% else /%}
        - cell 3
        - cell 4
        {% /if %}
        `,
        `
        {% unregistered-if-tag $fakeCondition.condition2 %}
        - cell 1
        - cell 2
        {% /unregistered-if-tag %}
        `,
      ]);

      const parsedDoc = convert(document, {
        conditionalTags: ['if', 'if-pref'],
      });
      const tags = [...parsedDoc.walk()]
        .filter((node) => node.type === 'tag')
        .map((node) => node.tag);

      expect(tags).toContain('if');
      expect(tags).toContain('if-pref');
      expect(tags).not.toContain('unregistered-if-tag');
    });
  });
});
