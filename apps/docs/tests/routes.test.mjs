import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import Markdoc from '@markdoc/markdoc';

const require = createRequire(import.meta.url);
const appDir = fileURLToPath(new URL('..', import.meta.url));
const site = 'https://markdoc.dev';
const skillDiscovery = '</.well-known/skills/index.json>; rel="service-meta"';
const defaultDescription =
  'A powerful, flexible, Markdown-based authoring framework';
const files = (
  await readdir(path.join(appDir, 'app'), { recursive: true })
).filter((file) => path.basename(file) === 'page.md');
const pages = await Promise.all(
  files.map(async (file) => {
    const source = await readFile(path.join(appDir, 'app', file), 'utf8');
    return {
      route:
        `/${file.split(path.sep).join('/')}`.replace(/\/page\.md$/, '') || '/',
      metadata: yaml.load(source.match(/^---\n([\s\S]*?)\n---/)[1])
    };
  })
);

let server;
let origin;

before(async () => {
  server = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '--port', '0'],
    {
      cwd: appDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(
      () => reject(new Error(`Next.js did not start:\n${output}`)),
      20000
    );
    const collect = (chunk) => {
      output += chunk;
      if (output.includes('Ready in')) {
        const port = output.match(/localhost:(\d+)/)?.[1];
        if (port) {
          origin = `http://127.0.0.1:${port}`;
          clearTimeout(timeout);
          resolve();
        }
      }
    };
    server.stdout.on('data', collect);
    server.stderr.on('data', collect);
    server.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    server.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Next.js exited (${code}):\n${output}`));
    });
  });
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
});

function escapeHTML(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');
}

for (const { route, metadata } of pages) {
  test(`${route} renders its document and frontmatter metadata`, async () => {
    const response = await fetch(`${origin}${route}`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('link')?.includes(skillDiscovery));
    const html = await response.text();
    assert.ok(html.includes('<main'), 'page shell is server rendered');
    assert.ok(
      html.includes(`<link rel="describedby" href="${site}/llms.txt" type="text/markdown"`),
      'HTML pages advertise the agent documentation index'
    );
    assert.match(html, /<svg[^>]*aria-label="Markdoc"/);
    assert.match(html, /<svg[^>]*aria-label="Built by Stripe"/);
    assert.ok(html.includes('<article'), 'document is server rendered');
    const title = escapeHTML(
      `${route === '/' ? '' : 'Markdoc | '}${metadata.title}`
    );
    const description = escapeHTML(metadata.description || defaultDescription);
    assert.ok(html.includes(`<title>${title}</title>`));
    assert.ok(
      html.includes(`<meta name="description" content="${description}"`)
    );
    if (route.startsWith('/docs/')) {
      assert.ok(
        html.slice(html.indexOf('<main')).includes(escapeHTML(metadata.title)),
        'document title renders from frontmatter'
      );
    }
    assert.ok(
      html.includes(
        `<link rel="canonical" href="${site}${route === '/' ? '' : route}"`
      )
    );
    assert.ok(
      html.includes('<style id="__jsx-'),
      'Styled JSX styles are server rendered'
    );
    assert.ok(html.includes(`<meta property="og:title" content="${title}"`));
    assert.ok(
      html.includes(`<meta property="og:description" content="${description}"`)
    );
    assert.ok(
      html.includes(
        `<meta property="og:url" content="${site}${route === '/' ? '' : route}"`
      )
    );
    assert.ok(
      html.includes(
        `<meta property="og:image" content="${site}/images/share.png"`
      )
    );
    assert.ok(html.includes(`<meta name="twitter:title" content="${title}"`));
    assert.ok(html.includes('<meta name="twitter:card" content="summary"'));
  });
}

test('llms.txt serves the curated Markdown index for text and browser clients', async () => {
  const source = await readFile(path.join(appDir, 'public/llms.txt'), 'utf8');
  assert.match(source, /^# Markdoc Documentation\n\n> .+/);
  assert.equal([...source.matchAll(/^# /gm)].length, 1);
  assert.match(source, /^## Docs$/m);

  // The llms.txt format reserves H2 sections for lists of linked resources.
  const sections = source.split(/^## .+$/m).slice(1);
  assert.ok(sections.length > 0);
  for (const section of sections) {
    for (const line of section.trim().split('\n')) {
      assert.match(line, /^- \[[^\]]+\]\(https:\/\/[^)]+\)(?:: .+)?$/);
    }
  }

  for (const accept of ['text/plain', 'text/markdown', 'text/html']) {
    const response = await fetch(`${origin}/llms.txt`, {
      headers: { Accept: accept },
      redirect: 'manual'
    });
    assert.equal(response.status, 200, accept);
    assert.match(response.headers.get('content-type'), /^text\/markdown\b/);
    assert.ok(response.headers.get('link')?.includes(skillDiscovery));
    assert.equal(await response.text(), source);
  }

  const head = await fetch(`${origin}/llms.txt`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-type'), /^text\/markdown\b/);
  assert.ok(head.headers.get('link')?.includes(skillDiscovery));
  assert.equal(await head.text(), '');
});

test('llms.txt links to rendered Markdown guides and the published skills', async () => {
  const index = await fetch(`${origin}/llms.txt`);
  const links = [...(await index.text()).matchAll(/\]\((https:\/\/[^)]+)\)/g)]
    .map((match) => new URL(match[1]))
    .filter((url) => url.origin === site);
  assert.ok(links.some((url) => url.pathname.startsWith('/docs/')));
  assert.ok(links.some((url) => url.pathname.endsWith('/SKILL.md')));

  for (const url of links) {
    const response = await fetch(`${origin}${url.pathname}`, {
      headers: { Accept: 'text/markdown' },
      redirect: 'manual'
    });
    assert.equal(response.status, 200, url.href);
    assert.ok(response.headers.get('link')?.includes(skillDiscovery), url.href);
    const content = await response.text();
    assert.ok(content.trim().length > 0, url.href);
    assert.match(
      response.headers.get('content-type'),
      url.pathname.endsWith('.json') ? /^application\/json\b/ : /^text\/markdown\b/,
      url.href
    );

    if (url.pathname.startsWith('/docs/')) {
      assert.ok(url.pathname.endsWith('.md'), url.href);
      const route = url.pathname.slice(0, -3);
      assert.ok(pages.some((page) => page.route === route), url.href);
      const negotiated = await fetch(`${origin}${route}`, {
        headers: { Accept: 'text/markdown' }
      });
      assert.equal(negotiated.status, 200, route);
      assert.match(negotiated.headers.get('content-type'), /^text\/markdown\b/);
      for (const result of [response, negotiated]) {
        const links = result.headers.get('link');
        assert.ok(links?.includes(skillDiscovery), route);
        assert.ok(links.includes(`<${route}>; rel="canonical"`), route);
      }
      assert.ok(
        negotiated.headers.get('vary')?.toLowerCase().split(/\s*,\s*/).includes('accept'),
        route
      );
      assert.equal(await negotiated.text(), content, route);
    }
  }
});

test('links between Markdown guides stay in Markdown without an Accept header', async () => {
  const targets = new Set();
  for (const { route } of pages.filter(({ route }) => route.startsWith('/docs/'))) {
    const response = await fetch(`${origin}${route}.md`);
    assert.equal(response.status, 200, route);
    const ast = Markdoc.parse(await response.text());
    for (const node of ast.walk()) {
      if (node.type !== 'link') continue;
      const { href } = node.attributes;
      if (href.startsWith('#')) continue;
      const url = new URL(href, `${site}${route}.md`);
      if (url.origin !== site || !url.pathname.startsWith('/docs/')) continue;
      assert.ok(href.startsWith(`${site}/docs/`), href);
      assert.ok(url.pathname.endsWith('.md'), href);
      assert.ok(pages.some((page) => `${page.route}.md` === url.pathname), href);
      targets.add(url.pathname + url.search);
    }
  }
  assert.ok(targets.size > 0);
  for (const target of targets) {
    const response = await fetch(`${origin}${target}`, { redirect: 'manual' });
    assert.equal(response.status, 200, target);
    assert.match(response.headers.get('content-type'), /^text\/markdown\b/);
  }

  const guide = await fetch(`${origin}/docs/getting-started.md`);
  assert.ok((await guide.text()).includes('/* [config](/docs/config) */'),
    'URLs inside code examples are preserved');
  const html = await fetch(`${origin}/docs/getting-started`, {
    headers: { Accept: 'text/html' }
  });
  assert.ok((await html.text()).includes('href="/docs/syntax"'),
    'HTML navigation keeps its existing URLs');
});

test('homepage and direct Markdown routes retain canonical and skill discovery links', async () => {
  for (const [path, canonical] of [
    ['/index.md', '/'],
    ['/.md', '/'],
    ['/markdoc', '/'],
    ['/markdoc/docs/syntax', '/docs/syntax']
  ]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /^text\/markdown\b/);
    const links = response.headers.get('link');
    assert.ok(links?.includes(skillDiscovery), path);
    assert.ok(links.includes(`<${canonical}>; rel="canonical"`), path);
  }

  const homepage = await fetch(origin, { headers: { Accept: 'text/markdown' } });
  assert.match(homepage.headers.get('content-type'), /^text\/markdown\b/);
  assert.ok(homepage.headers.get('link')?.includes(skillDiscovery));
  assert.ok(homepage.headers.get('link')?.includes('</>; rel="canonical"'));
});

test('legacy docs and English URLs redirect to their existing destinations', async () => {
  for (const [from, to, status] of [
    ['/docs', '/docs/getting-started', 307],
    ['/en/docs/syntax', '/docs/syntax', 308],
    ['/en', '/', 308]
  ]) {
    const response = await fetch(`${origin}${from}`, { redirect: 'manual' });
    assert.equal(response.status, status);
    assert.equal(
      new URL(response.headers.get('location'), origin).pathname,
      to
    );
  }
});

test('spec rewrite and missing-page response still work', async () => {
  const spec = await fetch(`${origin}/spec`);
  assert.equal(spec.status, 200);
  assert.match(await spec.text(), /Markdoc/);
  const missing = await fetch(`${origin}/this-page-does-not-exist`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Page not found/);
});

test('sitemap and robots cover every content route and the specification', async () => {
  const response = await fetch(`${origin}/sitemap.xml`);
  assert.equal(response.status, 200);
  const sitemap = await response.text();
  const urls = Array.from(
    sitemap.matchAll(/<loc>(.*?)<\/loc>/g),
    (match) => match[1]
  );
  assert.deepEqual(
    urls.sort(),
    [...pages.map(({ route }) => `${site}${route}`), `${site}/spec`].sort()
  );
  const robots = await fetch(`${origin}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(
    await robots.text(),
    /Sitemap: https:\/\/markdoc.dev\/sitemap.xml/
  );
});

test('skill discovery serves the plugin skills and all supporting files', async () => {
  const response = await fetch(`${origin}/.well-known/skills/index.json`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const { skills } = await response.json();
  assert.deepEqual(skills.map(({ name }) => name).sort(), [
    'create-markdoc-tag',
    'setup-markdoc',
    'write-markdoc'
  ]);

  for (const skill of skills) {
    const directory = path.resolve(
      appDir, '../../plugins/markdoc/skills', skill.name
    );
    const source = await readFile(path.join(directory, 'SKILL.md'), 'utf8');
    const metadata = yaml.load(source.match(/^---\n([\s\S]*?)\n---/)[1]);
    assert.equal(skill.description, metadata.description);
    assert.deepEqual([...skill.files].sort(), ['SKILL.md', 'agents/openai.yaml']);

    for (const file of skill.files) {
      const result = await fetch(
        `${origin}/.well-known/skills/${skill.name}/${file}`
      );
      assert.equal(result.status, 200, `${skill.name}/${file}`);
      assert.deepEqual(
        Buffer.from(await result.arrayBuffer()),
        await readFile(path.join(directory, file))
      );
      if (file.endsWith('.md')) {
        assert.match(result.headers.get('content-type'), /text\/markdown/);
      }
    }
  }
});

test('skill routes reject unknown skills and unlisted files', async () => {
  for (const file of [
    'unknown/SKILL.md',
    'setup-markdoc/package.json',
    'setup-markdoc/references/rendering.md',
    'setup-markdoc/%2e%2e%2f%2e%2e%2fplugin.json'
  ]) {
    const response = await fetch(`${origin}/.well-known/skills/${file}`);
    assert.equal(response.status, 404, file);
  }
});

for (const route of ['/markdoc', '/markdoc/renderers/md']) {
  test(`${route} serves the Go module's go-import metadata`, async () => {
    const response = await fetch(`${origin}${route}?go-get=1`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(
      html.includes(
        '<meta name="go-import" content="markdoc.dev/markdoc git https://github.com/markdoc/markdoc packages/markdoc-go">'
      )
    );
  });
}
