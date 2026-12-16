import { describe, expect, it } from 'vitest';
import Tokenizer from '.';

function links(source: string, linkify = true) {
  return new Tokenizer({ linkify })
    .tokenize(source)
    .flatMap((token) => token.children ?? [])
    .filter((token) => token.type === 'link_open')
    .map((token) => token.attrs?.find(([name]) => name === 'href')?.[1]);
}

describe('URL autolinking', () => {
  it.each([
    'https://api_stage.example.com/financial-connections',
    'https://api_stage.example.com/financial-connections/supported-institutions',
    'http://api_stage.example.com:8080/path?q=a_b#section',
    'https://one_two.three_four.example.com/path_(details)',
    'https://_service.example.com/path',
    'https://service_.example.com/path',
    'https://docs.example.com/financial-connections',
    'https://box--docs-proxy.example.com/path',
  ])('links the complete URL without surrounding punctuation: %s', (url) => {
    expect(links(`See (${url}), then continue.`)).toEqual([url]);
  });

  it('keeps inline code, unsafe schemes, and non-URLs unlinked', () => {
    expect(
      links(
        '`https://api_stage.example.com/path` javascript://api_stage.example.com/path some_identifier',
      ),
    ).toEqual([]);
  });

  it('respects disabled autolinking', () => {
    expect(links('https://api_stage.example.com/path', false)).toEqual([]);
  });

  it('keeps schemeless URL detection disabled while linking email domains', () => {
    expect(links('api_stage.example.com person@api_stage.example.com')).toEqual(
      ['mailto:person@api_stage.example.com'],
    );
  });
});
