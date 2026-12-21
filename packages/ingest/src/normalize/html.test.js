// @ts-check

import { describe, expect, it } from 'vitest';

import { decodeEntities, htmlToText } from './html.js';
import { loadFixture } from '../../tests/helpers/fixtures.js';

describe('decodeEntities', () => {
  it('decodes the named entities HTML job descriptions actually use', () => {
    expect(decodeEntities('AT&amp;T &lt;b&gt;x&lt;/b&gt; &quot;y&quot; &apos;z&apos;')).toBe(
      'AT&T <b>x</b> "y" \'z\'',
    );
  });

  it('decodes numeric and hex entities', () => {
    expect(decodeEntities('you&#39;re &#x2014; here')).toBe("you're — here");
  });

  it('turns a non-breaking space into a plain one', () => {
    expect(decodeEntities('a&nbsp;b')).toBe('a b');
  });

  it('leaves an unknown entity alone rather than eating it', () => {
    expect(decodeEntities('&notarealentity; &amp;')).toBe('&notarealentity; &');
  });

  it('leaves an out-of-range code point alone', () => {
    expect(decodeEntities('&#x7FFFFFFF;')).toBe('&#x7FFFFFFF;');
    expect(decodeEntities('&#0;')).toBe('&#0;');
  });

  it('decodes double-escaped markup, which Greenhouse really sends', () => {
    expect(decodeEntities('&amp;lt;p&amp;gt;Hello&amp;lt;/p&amp;gt;')).toBe('<p>Hello</p>');
  });

  it('stops after a bounded number of passes', () => {
    // &amp;amp;amp;amp;amp; would need five passes; three are allowed, so some
    // escaping survives rather than the function looping on crafted input.
    expect(decodeEntities('&amp;amp;amp;amp;amp;')).toBe('&amp;amp;');
  });
});

describe('htmlToText', () => {
  it('returns an empty string for nothing', () => {
    expect(htmlToText(null)).toBe('');
    expect(htmlToText(undefined)).toBe('');
    expect(htmlToText('   ')).toBe('');
  });

  it('strips tags and keeps the words', () => {
    expect(htmlToText('<p>We use <strong>React</strong> and Node.js.</p>')).toBe(
      'We use React and Node.js.',
    );
  });

  it('separates list items so two skills do not fuse into one word', () => {
    const text = htmlToText('<ul><li>AWS</li><li>Node.js</li></ul>');
    expect(text).not.toContain('AWSNode');
    expect(text).toContain('- AWS');
    expect(text).toContain('- Node.js');
  });

  it('turns block ends into paragraph breaks', () => {
    expect(htmlToText('<p>One</p><p>Two</p>')).toBe('One\n\nTwo');
  });

  it('turns <br> into a single newline', () => {
    expect(htmlToText('a<br>b<br/>c')).toBe('a\nb\nc');
  });

  it('drops script and style content entirely', () => {
    expect(
      htmlToText('<p>Keep</p><script>var secret = 1;</script><style>.a{color:red}</style>'),
    ).toBe('Keep');
  });

  it('collapses runs of whitespace and blank lines', () => {
    expect(htmlToText('<p>a</p><p></p><p></p><p>b</p>')).toBe('a\n\nb');
  });

  it('decodes before stripping, so escaped markup is handled as markup', () => {
    expect(htmlToText('&lt;p&gt;Senior&lt;/p&gt;&lt;p&gt;Engineer&lt;/p&gt;')).toBe(
      'Senior\n\nEngineer',
    );
  });

  describe('against the recorded Figma board', () => {
    const fixture = /** @type {{ jobs: Array<{ content: string, title: string }> }} */ (
      loadFixture('greenhouse-jobs.json')
    );
    const content = fixture.jobs[0]?.content ?? '';

    it('leaves no tags behind', () => {
      const text = htmlToText(content);
      expect(text).not.toMatch(/<[a-z/][^>]*>/i);
    });

    it('leaves no entities behind', () => {
      expect(htmlToText(content)).not.toMatch(/&(?:[a-z]+|#x?[0-9a-f]+);/i);
    });

    it('keeps the prose, and a lot less of the markup', () => {
      const text = htmlToText(content);
      expect(text).toContain('Figma');
      expect(text.length).toBeLessThan(content.length);
      expect(text.length).toBeGreaterThan(500);
    });
  });
});
