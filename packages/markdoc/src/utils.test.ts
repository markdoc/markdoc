import { describe, expect, it } from 'vitest';
import { findTagEnd, parseTags } from '../src/utils';

describe('Templating', () => {
  describe('parseTags', () => {
    it('simple example', () => {
      const example =
        'this is a {% foo blah="asdf" %}test{% /foo %} of template parsing';
      const output = parseTags(example);
      const expected = [
        { type: 'text', content: 'this is a ', start: 0, end: 9 },
        {
          type: 'tag_open',
          info: '{% foo blah="asdf" %}',
          start: 10,
          end: 30,
          nesting: 1,
          meta: {
            tag: 'foo',
            attributes: [{ name: 'blah', type: 'attribute', value: 'asdf' }],
          },
        },
        { type: 'text', content: 'test', start: 31, end: 34 },
        {
          type: 'tag_close',
          nesting: -1,
          meta: { tag: 'foo' },
          info: '{% /foo %}',
          start: 35,
          end: 44,
        },
        { type: 'text', content: ' of template parsing', start: 45, end: 64 },
      ];

      expect(output).toDeepEqualSubset(expected);
    });
  });

  describe('findTagEnd', () => {
    describe('inline tags', () => {
      it('in a heading', () => {
        const example = `# Testing {% #foo.bar baz=1 %}`;
        const end = findTagEnd(example, 0);
        expect(end).toEqual(28);
        expect(example[end]).toEqual('%');
      });

      it('with string', () => {
        const example = `# Testing {% #foo.bar baz="example" test=true %}`;
        const end = findTagEnd(example, 0);
        expect(end).toEqual(46);
        expect(example[end]).toEqual('%');
      });

      it('with object literal attribute value', () => {
        const example = `# Testing {% #foo.bar baz={test: 1, foo: {test: "asdf{"}} %}`;
        const end = findTagEnd(example, 0);
        expect(end).toEqual(58);
        expect(example[end]).toEqual('%');
      });

      it('in a simple container', () => {
        const end = findTagEnd('{% foo %}');
        expect(end).toEqual(7);
      });

      it('in a container with shortcuts', () => {
        const end = findTagEnd('{% foo .bar.baz#test %}');
        expect(end).toEqual(21);
      });

      it('in a container with a string attribute', () => {
        const end = findTagEnd('{% foo test="this is a test" %}');
        expect(end).toEqual(29);
      });

      it('for an invalid container', () => {
        const end = findTagEnd('{% foo .bar#baz');
        expect(end).toBeNull();
      });

      it('in a complex container', () => {
        const end = findTagEnd(
          '{% #foo .bar .baz test="this} is \\"{test}\\" a test" %} this is a test',
        );
        expect(end).toEqual(52);
      });
    });

    describe('multiline tags', () => {
      it('simple', () => {
        const example = `
        {% test #foo.bar
              baz=1 %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(46);
        expect(example[end]).toEqual('%');
      });

      it('with string', () => {
        const example = `
        {% test #foo.bar
              baz="this is a test"
              example=1 %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(85);
        expect(example[end]).toEqual('%');
      });

      it('with string and escaped quote', () => {
        const example = `
        {% test #foo.bar
              baz="this \\"is a test"
              example=1 %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(87);
        expect(example[end]).toEqual('%');
      });

      it('with string that has an opening brace', () => {
        const example = `
        {% test #foo.bar
              baz="this {is a test"
              example=1 %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(86);
        expect(example[end]).toEqual('%');
      });

      it('with string that has escapes and braces', () => {
        const example = `
        {% test #foo.bar
              baz="th\\"is {is a \\\\te\\"st"
              example=1 %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(92);
        expect(example[end]).toEqual('%');
      });

      it('with an object literal attribute value', () => {
        const example = `
        {% test #foo.bar
              foo={testing: "this } is a test", bar: {baz: 1}}
              example=1 another="test}" %}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(129);
        expect(example[end]).toEqual('%');
      });

      it('with an invalid object literal attribute value', () => {
        const example = `
        {test #foo.bar
              foo={testing: "this } is a test", bar: {baz: 1}
              example=1 another="test}"}
        `;

        const end = findTagEnd(example, 0);
        expect(end).toEqual(null);
      });
    });
    it("shouldn't hang when {% is included in code block", () => {
      const example = '```\n{%a %b %c}\n```';

      const output = parseTags(example);
      expect(output).toEqual([
        {
          type: 'text',
          start: 0,
          end: 17,
          content: '```\n{%a %b %c}\n```',
        },
      ]);
    });

    describe('with an unterminated string attribute', () => {
      it('generates an error token', () => {
        const example = 'a {% quote content="test /%} b';
        const output = parseTags(example);
        expect(output).toEqual([
          { type: 'text', start: 0, end: 1, content: 'a ' },
          {
            type: 'error',
            map: [1, 2],
            position: { start: 3, end: 29 },
            start: 2,
            end: 27,
            info: '{% quote content="test /%}',
            meta: {
              error: {
                message: 'Unterminated string in tag attribute',
                location: {
                  start: { line: 1, character: 3 },
                  end: { line: 1, character: 29 },
                },
              },
            },
          },
          { type: 'text', start: 28, end: 29, content: ' b' },
        ]);
      });

      it('leaves {% as text when there is no closing delimiter', () => {
        const example = '{% foo bar="test"';
        const output = parseTags(example);
        expect(output).toEqual([
          { type: 'text', start: 0, end: 16, content: example },
        ]);
      });

      it('parses valid tags after the malformed one', () => {
        const example = '{% bad content="oops /%} {% good /%}';
        const output = parseTags(example);
        expect(output.map((token) => token.type)).toEqual([
          'text',
          'error',
          'text',
          'tag',
          'text',
        ]);
        expect(output[3]).toDeepEqualSubset({
          type: 'tag',
          info: '{% good /%}',
          meta: { tag: 'good' },
        });
      });

      it('keeps line numbers accurate when the error spans lines', () => {
        const example = '{% foo bar="x\ny %}\n{% good /%}';
        const output = parseTags(example, 4);
        const error = output.find((token) => token.type === 'error');
        const tag = output.find((token) => token.type === 'tag');
        expect(error?.map).toEqual([5, 7]);
        expect(error?.meta.error.location).toEqual({
          start: { line: 5, character: 1 },
          end: { line: 6, character: 5 },
        });
        expect(tag?.map).toEqual([7, 8]);
      });
    });
  });
});
