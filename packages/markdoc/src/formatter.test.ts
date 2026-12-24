import { diff } from 'jest-diff';
import { describe, expect, it } from 'vitest';

import Markdoc from '../index';
import format, { formatMarkdown } from './formatter';

const source = `---


title: What is Markdoc?

---

# {% $markdoc.frontmatter.title %} {% #overview %}

Markdoc is a **Markdown**-based \`syntax\` and _toolchain_ for creating ~~custom~~ documentation sites. Stripe created Markdoc to power [our public docs](http://stripe.com/docs).

> Blockquote {% .special %}

---

[Link](/href   "title")
    ![Alt](/image   "title")

{% callout #id   .class  .class2   a="check" b={"e":{"with space": 5}} c=8 d=[1,    "2",true,  null] %}
Markdoc is open-source—check out it's [source](http://github.com/markdoc/markdoc) to see how it works.
{% /callout %}

\`\`\`js {% .class #id x="test"   render=false %}
Code!
\`\`\`

## How is {% markdoc("test", 1) %} different? {% .classname %}

foo\\
baz

Soft 
 break
Markdoc uses…
`;

const expected = `---
title: What is Markdoc?
---

# {% $markdoc.frontmatter.title %} {% #overview %}

Markdoc is a **Markdown**-based \`syntax\` and _toolchain_ for creating ~~custom~~ documentation sites. Stripe created Markdoc to power [our public docs](http://stripe.com/docs).

> Blockquote {% .special %}

---

[Link](/href "title")
![Alt](/image "title")

{% callout
   #id
   .class
   .class2
   a="check"
   b={e: {"with space": 5}}
   c=8
   d=[1, "2", true, null] %}
Markdoc is open-source—check out it's [source](http://github.com/markdoc/markdoc) to see how it works.
{% /callout %}

\`\`\`js {% .class #id x="test" render=false %}
Code!
\`\`\`

## How is {% markdoc("test", 1) %} different? {% .classname %}

foo\\
baz

Soft
break
Markdoc uses…
`;

const tokenizer = new Markdoc.Tokenizer({ allowComments: true });

function check(source, expected, options = {}) {
  const a = expected?.trimStart();
  const b = format(Markdoc.parse(tokenizer.tokenize(source)), options);
  // console.log(a, b);
  const d = diff(a, b);
  if (d?.includes('Compared values have no visual difference.')) return;
  throw d;
}

function stable(source, options?) {
  return check(source, source, options);
}

describe('Formatter', () => {
  it('empty', () => {
    expect(format(null)).toBe('');
    check('', '');
    check('\n\n\t\n   \n  \n\n', '');
    stable('\n\n\t\n   \n  \n\n');
  });

  it('basics', () => {
    check(source, expected);
    stable(expected);
  });

  it('comments', () => {
    const source = `<!--
    comment -->

<!-- comment
   with more
  than one
line  -->
`;
    const expected = `<!-- comment -->
<!-- comment
   with more
  than one
line -->
`;

    check(source, expected);
  });

  it('frontmatter', () => {
    const source = `---
title: Title
subtitle: Subtitle
---

`;
    stable(source);
    stable(source);
  });

  it('escape markdown content', () => {
    const source = `
regular_word_with_underscores

\\* List item

\\> Blockquote

Text > not a blockquote

\\# Heading

\\### Heading

#Not a heading

**/docs/\\***

~~**a \\_sentence\\_ with \\_underscores**~~

- Item with [brackets]

-not a list item

\`\`\`
\\*\\_[\\[]
\`\`\`

{% table %}
- <https://autolink.com>
- **[Link](https://example.com?q=()**
- **[Link](https://example.com?q=\\()**
- **[Link](https://example.com?q=\\(\\))**
- ![Image](https://example.com?q=()
- ![Image](https://example.com?q=\\()
- ![Image](https://example.com?q=\\(\\))
{% /table %}

paragraph 1

&nbsp;

paragraph 2
`;

    stable(source);
  });

  it('escapes only the first run of heading marks', () => {
    const examples = {
      'a ## b': 'a \\## b',
      'C# and C# again': 'C\\# and C# again',
      '##x ## y': '##x \\## y',
      'Issue #': 'Issue #',
    };

    for (const [content, expected] of Object.entries(examples)) {
      const ast = new Markdoc.Ast.Node('paragraph', {}, [
        new Markdoc.Ast.Node('text', { content }),
      ]);
      expect(Markdoc.format(ast).trim()).toEqual(expected);
    }
  });

  it('escapes long runs of heading marks in linear time', () => {
    const content = '#'.repeat(100_000) + 'x';
    const ast = new Markdoc.Ast.Node('paragraph', {}, [
      new Markdoc.Ast.Node('text', { content }),
    ]);

    const start = performance.now();
    expect(Markdoc.format(ast).trim()).toEqual(content);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('emphasis marks', () => {
    const examples = [
      '*foo* bar baz',
      '**foo** bar baz',
      '_foo_ bar baz',
      '__foo__ bar baz',
      'foo*bar*baz',
      'foo_bar_baz',
    ];

    examples.forEach((example) => {
      const ast = Markdoc.parse(example.trim());
      const out = Markdoc.format(ast);
      expect(example).toEqual(out.trim());
    });
  });

  it('complex attributes', () => {
    const source = `{% if $gates["<string_key>"].test["@var"] id="id with space" class="class with space" /%}`;
    const expected = `{% if
   $gates["<string_key>"].test["@var"]
   id="id with space"
   class="class with space" /%}
`;
    check(source, expected);
  });

  it('attribute edge cases', () => {
    const source = `{% key id=$user.name class=default($y, "test") %}Child{% /key %}`;
    const expected = `
{% key id=$user.name class=default($y, "test") %}Child{% /key %}
`;

    check(source, expected);
    stable(expected);
  });

  it('variables', () => {
    const source = `
{% tag "complex primary" /%}
{% if $primary %}
X
{% /if %}
{% $user.name %}
{% key x=$user.name y=$flag z=$array[5] /%}
`;
    const expected = `
{% tag "complex primary" /%}

{% if $primary %}
X
{% /if %}

{% $user.name %}

{% key x=$user.name y=$flag z=$array[5] /%}
`;

    check(source, expected);
    stable(expected);
  });

  it('functions', () => {
    const source = `
{% markdoc("test", 1) %}
{% key x=default($x, 1) /%}
`;
    const expected = `{% markdoc("test", 1) %}
{% key x=default($x, 1) /%}
`;

    check(source, expected);
    stable(expected, expected);
  });

  it('tags', () => {
    const source = `
{% key /%}

{% a %}{% /a %}

{% a %}
{% /a %}

{% a %}

{% /a %}
  
{% checkout %}
  {% if true %}
  Yes!
  {% /if %}
{% /checkout %}
    `;
    const expected = `
{% key /%}

{% a /%}

{% a /%}

{% a /%}

{% checkout %}
{% if true %}
Yes!
{% /if %}
{% /checkout %}
`;
    check(source, expected);
    stable(expected);
  });

  it('long tags', () => {
    const source = `
{% tag a=true b="My very long text well over 80 characters in total" c=123456789 d=false /%}
    `;
    const expected = `
{% tag
   a=true
   b="My very long text well over 80 characters in total"
   c=123456789
   d=false /%}
`;
    check(source, expected);
    stable(expected);
  });

  it('long inline tags', () => {
    const source = `{% button type="button" href="https://example.com/a-very-long-inline-tag" %}A very long inline tag{% /button %}
`;
    stable(source);

    const inlineParent = `### {% image src="/src" alt="A very long alt text to test if the tag wraps or not" /%}
`;
    check(inlineParent, inlineParent);
  });

  it('long tags with maxTagOpeningWidth=Infinity', () => {
    const source = `
{% tag a=true b="My very long text well over 80 characters in total" c=123456789 d=false /%}
`;
    stable(source, { maxTagOpeningWidth: Infinity });
  });

  it('long tags at the maxTagOpeningWidth boundary', () => {
    const source = `
{% tag a="An opening that is exactly 80 characters wide is kept on one line." %}
Child
{% /tag %}

{% tag a="A self-closing tag exactly 80 characters wide is kept on one line" /%}

{% tag a="An opening that is 81 characters wide is wrapped onto several lines" %}
Child
{% /tag %}
`;
    const expected = `
{% tag a="An opening that is exactly 80 characters wide is kept on one line." %}
Child
{% /tag %}

{% tag a="A self-closing tag exactly 80 characters wide is kept on one line" /%}

{% tag
   a="An opening that is 81 characters wide is wrapped onto several lines" %}
Child
{% /tag %}
`;
    check(source, expected);
    stable(expected);
  });

  it('nested tags — allowIndentation: true', () => {
    const source = `
{% checkout %}
  {% if true %}
  Yes!
  {% /if %}
{% /checkout %}
    `;

    const expected = `
{% checkout %}
  {% if true %}
    Yes!
  {% /if %}
{% /checkout %}
`;

    check(source, expected, { allowIndentation: true });
    stable(expected, { allowIndentation: true });
  });

  it('tables', () => {
    const source = `
| Syntax      | Description |
| ------ | ---- |
| Header      | Title  |
| Paragraph        | Text        |

{% table %}

- One {% align="middle" %}
- Two


---
- Three
- Four {% align="end" %}

---

* **Five**
*
  A bunch of words
  
  And more words

{% /table %}

{% table %}
---
- H1
- H2
{% /table %}
    `;
    const expected = `
| Syntax    | Description |
| --------- | ----------- |
| Header    | Title       |
| Paragraph | Text        |

{% table %}
- One {% align="middle" %}
- Two
---
- Three
- Four {% align="end" %}
---
- **Five**
- A bunch of words

  And more words
{% /table %}

{% table %}
---
- H1
- H2
{% /table %}
`;

    check(source, expected);
    stable(expected);
  });

  it('tables with tags', () => {
    const source = `
{% table %}
* H1
* H2
{% if $var %}
---
* H3
* H4
{% /if %}
{% /table %}
    `;
    const expected = `
{% table %}
- H1
- H2
{% if $var %}
---
- H3
- H4
{% /if %}
{% /table %}
`;

    check(source, expected);
    stable(expected);
  });

  it('lists', () => {
    const source = `
- [Install Markdoc](/docs/getting-started)
- [Try it out online](/sandbox)

3. One {% align="left" %}
4. Two
5. Three

- A
- B
  - B2
- C`;
    const expected = `
- [Install Markdoc](/docs/getting-started)
- [Try it out online](/sandbox)

3. One {% align="left" %}
1. Two
1. Three

- A
- B
  - B2
- C
`;
    check(source, expected);
    stable(expected);
  });

  it('preserving list marker', () => {
    const source = `
- foo
- bar
* baz
* qux


7) foo
1) bar
1) baz
3. foo
1. bar
1. baz
1) foo
4) bar
9) baz
`;
    const expected = `
- foo
- bar

* baz
* qux

7) foo
1) bar
1) baz

3. foo
1. bar
1. baz

1) foo
1) bar
1) baz
`;
    check(source, expected);
    stable(expected);
  });

  it('ordered lists with incrementing numbers', () => {
    const source = `
- foo
- bar
* baz
* qux


7) foo
1) bar
1) baz
3. foo
1. bar
1. baz
1) foo
4) bar
9) baz
`;
    const expected = `
- foo
- bar

* baz
* qux

7) foo
8) bar
9) baz

3. foo
4. bar
5. baz

1) foo
2) bar
3) baz
`;
    const options = { orderedListMode: 'increment' };
    check(source, expected, options);
    stable(expected, options);
  });

  it('"loose" lists', () => {
    const source = `
- a

- b

---

- One

  My first paragraph
  Test

  {% tag %} 
    Indented tag
  {% /tag %} 

  \`\`\`
  {% $code %}
  \`\`\`
- Two

  My second paragraph
  
  ---
  
  ## Indented header

  > Indented blockquote`;
    const expected = `
- a

- b

---

- One

  My first paragraph
  Test

  {% tag %}
  Indented tag
  {% /tag %}

  \`\`\`
  {% $code %}
  \`\`\`

- Two

  My second paragraph

  ---

  ## Indented header

  > Indented blockquote
`;

    check(source, expected);
    stable(expected);
  });

  it('loose lists with direct inline children', () => {
    const source = `
- List
  {% list %}
  One
  {% /list %}
  Inline text:
  {% list %}
  Two
  {% /list %}
`;

    stable(source);
  });

  it('complicated nested lists', () => {
    const source = `
* Create your CNAME record

  1. Click **Add record**.

     \`\`\`json
     {
       "nested": "code block"
     }
     \`\`\`
  
  1. Enter these values in the form that opens:

      {% table %}
      * Field
      * Value to enter
      * Description
      ---
      * Type
      * Select \`CNAME\` from the dropdown
      * What kind of DNS record this is.
      ---
      * Target
      * If your custom subdomain is checkout.powdur.me, enter \`checkout\`
      * For CNAME records, this field is the first part of your subdomain (the part leading up to the first period).
      ---
      * Value
      * {% code %}hosted-checkout.stripecdn.com{% /code %}
      * This is what the new subdomain record points to-in this case, Stripe Checkout.
      ---
      * TTL
      * \`5 min\`
      * An expiration of 5 minutes (300 seconds) is OK.
      ---
      * Proxy status
      * \`Off\`
      * Set the proxy status to \`off\` to avoid issues during setup.
      {% /table %}
    1. foo\\
       baz
    
       Soft 
         break
       Markdoc uses…`;

    const expected = `
* Create your CNAME record

  1. Click **Add record**.

     \`\`\`json
     {
       "nested": "code block"
     }
     \`\`\`

  1. Enter these values in the form that opens:

     {% table %}
     - Field
     - Value to enter
     - Description
     ---
     - Type
     - Select \`CNAME\` from the dropdown
     - What kind of DNS record this is.
     ---
     - Target
     - If your custom subdomain is checkout.powdur.me, enter \`checkout\`
     - For CNAME records, this field is the first part of your subdomain (the part leading up to the first period).
     ---
     - Value
     - {% code %}hosted-checkout.stripecdn.com{% /code %}
     - This is what the new subdomain record points to-in this case, Stripe Checkout.
     ---
     - TTL
     - \`5 min\`
     - An expiration of 5 minutes (300 seconds) is OK.
     ---
     - Proxy status
     - \`Off\`
     - Set the proxy status to \`off\` to avoid issues during setup.
     {% /table %}

  1. foo\\
     baz

     Soft
     break
     Markdoc uses…
`;

    check(source, expected);
    stable(expected);
  });

  it('lists with annotated items', () => {
    const source = `
- attributes: An object literal with key-value pairs that describe the attributes accepted by the tag. {% #id %}
    - localizable: A boolean value (or an array) indicating whether the attribute’s value is translatable. {% #localizable %}
        - Defaults to \`false\`
    - description: A documentation string that describes the purpose of the attribute {% align="center" %}`;

    const expected = `
- attributes: An object literal with key-value pairs that describe the attributes accepted by the tag. {% #id %}
  - localizable: A boolean value (or an array) indicating whether the attribute’s value is translatable. {% #localizable %}
    - Defaults to \`false\`
  - description: A documentation string that describes the purpose of the attribute {% align="center" %}
`;

    check(source, expected);
    stable(expected);
  });

  it('lists with complex items', () => {
    const source = `
* **One {% colspan=1 %}**
* **Two {% colspan=2 %}**
* **Three {% colspan=3 %}**
`;

    const expected = `
* **One**{% colspan=1 %}
* **Two**{% colspan=2 %}
* **Three**{% colspan=3 %}
`;

    check(source, expected);
    stable(expected);
  });

  it('fences with block level tags', () => {
    const source = `{% tab %}
\`\`\`json {% filename="package.json" %}
{
  "dependencies": {
    ...
    {% highlight type="remove" %}
    "beta": "1.2.3",
    {% /highlight %}
    {% highlight type="add" %}
    "main": "1.2.4",
    {% /highlight %}
    ...
  }
}
\`\`\`
{% /tab %}
`;

    stable(source);
  });

  it('fences with no language', () => {
    const source = `
\`\`\`{% filename="package.json" %}
Package.json
\`\`\`
`;

    const expected = `
\`\`\` {% filename="package.json" %}
Package.json
\`\`\`
`;

    check(source, expected);
  });

  it('nested fences', () => {
    const source = `
${'`'.repeat(4)}

${'`'.repeat(3)}
Fence within a fence
${'`'.repeat(3)}


${'`'.repeat(4)}
`;

    stable(source);
  });
  it('multi-paragraph blockquotes', () => {
    const source = `
> Blockquote {% .class %}
>
> with two paragraphs`;

    const expected = `
> Blockquote {% .class %}
> 
> with two paragraphs
`;

    check(source, expected);
    stable(expected);
  });
  it('lists in blockquotes', () => {
    const source = `
> Intro:
>
> - One
> - Two
>
> 1. First
> 2. Second
>
> After`;

    const expected = `
> Intro:
> 
> - One
> - Two
> 
> 1. First
> 1. Second
> 
> After
`;

    check(source, expected);
    stable(expected);
  });
  it('nested blocks in blockquotes', () => {
    const source = `
> - One
>   - Nested
> - Two
> 
> > Inner
> > quote
> 
> \`\`\`js
> code();
> \`\`\`
`;

    stable(source);
  });
  it('blockquotes with lists inside list items', () => {
    const source = `
- Item

  > Quote
  > 
  > - One
  > - Two
`;

    stable(source);
  });
  it('skips over undefined variables', () => {
    const sourceNode = new Markdoc.Ast.Node(
      'tag',
      {
        undefinedAttribute: undefined,
        validAttribute: true,
      },
      [],
      'tag',
    );

    const expected = `{% tag validAttribute=true /%}`;

    const b = format(sourceNode);
    const d = diff(expected, b.trim());
    if (d?.includes('Compared values have no visual difference.')) return;
  });

  it('makes sure fences are formatted correctly if content has no ending newline', () => {
    const node = new Markdoc.Ast.Node('fence', { content: 'foo' });
    expect(format(node)).toEqual('```\nfoo\n```\n');
  });
});

describe('Markdown output formatter', () => {
  const { Node, Variable } = Markdoc.Ast;
  const text = (content: string) => new Node('text', { content });
  const paragraph = (...children) =>
    new Node('paragraph', {}, [new Node('inline', {}, children)]);

  it('escapes literal text that format leaves unescaped', () => {
    const node = paragraph(text('[a](b) `c` <d> | e'));
    expect(format(node)).toEqual('[a](b) `c` <d> | e\n');
    expect(formatMarkdown(node)).toEqual('\\[a\\](b) \\`c\\` \\<d> \\| e\n');
  });

  it('chooses inline code delimiters', () => {
    const code = (content: string) =>
      formatMarkdown(paragraph(new Node('code', { content })));
    expect(code('a')).toEqual('`a`\n');
    expect(code('a`b')).toEqual('``a`b``\n');
    expect(code('`a`` b')).toEqual('``` `a`` b ```\n');
    expect(code(' a ')).toEqual('`  a  `\n');
    expect(code('  ')).toEqual('`  `\n');
  });

  it('emits compact tables where format pads columns', () => {
    const cell = (type: 'th' | 'td', content: string) =>
      new Node(type, {}, [new Node('inline', {}, [text(content)])]);
    const table = new Node('table', {}, [
      new Node('thead', {}, [
        new Node('tr', {}, [cell('th', 'Name'), cell('th', 'V')]),
      ]),
      new Node('tbody', {}, [
        new Node('tr', {}, [cell('td', 'a'), cell('td', 'long value')]),
      ]),
    ]);
    expect(format(table)).toEqual(
      '| Name | V          |\n| ---- | ---------- |\n| a    | long value |\n',
    );
    expect(formatMarkdown(table)).toEqual(
      '| Name | V |\n| --- | --- |\n| a | long value |\n',
    );
  });

  it('increments ordered list markers', () => {
    const item = (content: string) =>
      new Node('item', {}, [new Node('inline', {}, [text(content)])]);
    const list = new Node('list', { ordered: true, start: 2 }, [
      item('a'),
      item('b'),
    ]);
    expect(format(list)).toEqual('2. a\n1. b\n');
    expect(formatMarkdown(list)).toEqual('2. a\n3. b\n');
  });

  it('rejects Markdoc-only syntax', () => {
    expect(() => formatMarkdown(new Node('tag', {}, [], 'callout'))).toThrow();
    expect(() =>
      formatMarkdown(new Node('text', { content: new Variable(['x']) })),
    ).toThrow();
    expect(() =>
      formatMarkdown(new Node('comment', { content: 'x' })),
    ).toThrow();
  });
});
