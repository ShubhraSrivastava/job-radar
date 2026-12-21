// @ts-check

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Tests for the one piece of real logic in the template.
 *
 * The rest of `template.yaml` is declarative and `sam validate --lint` has an
 * opinion on it. `SpaRouterFunction` is different: it is code, it runs on a
 * runtime that is not Node and cannot be installed here, and it decides whether
 * every dashboard link works. It replaced a `CustomErrorResponses` rule that
 * looked right for a year's worth of tutorials and silently turned the API's own
 * 403s and 404s into `200 OK` with a page of HTML.
 *
 * So the code is lifted out of the YAML and run. That is not the CloudFront
 * runtime, and this proves nothing about ES5 support there — which is exactly
 * why the function is written in ES5 — but it does prove the routing itself.
 */

const templatePath = join(dirname(fileURLToPath(import.meta.url)), '..', 'template.yaml');
const template = readFileSync(templatePath, 'utf8');

/**
 * The function body, lifted out of the template's literal block.
 *
 * Read with a regex rather than a YAML parser so that `infra/` needs no
 * dependency of its own. A literal block scalar is unambiguous enough: every
 * line is indented by exactly eight spaces until the block ends.
 *
 * @returns {string} the JavaScript source
 */
function functionCode() {
  const match = /\n {6}FunctionCode: \|\n((?: {8}.*\n|\n)+)/.exec(template);
  if (!match?.[1]) {
    throw new Error('could not find FunctionCode in template.yaml');
  }
  return match[1].replace(/^ {8}/gm, '');
}

/**
 * The extracted function, as something callable.
 *
 * @returns {(event: { request: { uri: string } }) => { uri: string }} the handler
 */
function loadHandler() {
  // `new Function` on this repository's own template, read from disk in a test.
  return new Function(`${functionCode()}\nreturn handler;`)();
}

describe('SpaRouterFunction', () => {
  it('is declared in the template', () => {
    expect(template).toContain('SpaRouterFunction:');
    expect(template).toContain('Runtime: cloudfront-js-2.0');
  });

  it('is attached to the default behaviour as a viewer-request function', () => {
    expect(template).toContain('EventType: viewer-request');
    expect(template).toContain(
      'FunctionARN: !GetAtt SpaRouterFunction.FunctionMetadata.FunctionARN',
    );
  });

  it('no longer rewrites errors distribution-wide', () => {
    // The bug this replaced. A CustomErrorResponses block here would apply to
    // /api/* as well and hand the browser HTML with a 200 in place of the API's
    // real status.
    //
    // Matched as a YAML key, not as text: the template names the setting in a
    // comment explaining why it is gone, and the first version of this test
    // failed on that comment.
    const keys = template.replace(/^\s*#.*$/gm, '');
    expect(keys).not.toMatch(/^\s*CustomErrorResponses:/m);
  });

  describe('routing', () => {
    const handler = loadHandler();

    /** @type {[string, string][]} */
    const routes = [
      ['/', '/index.html'],
      ['/postings', '/index.html'],
      ['/postings/', '/index.html'],
      ['/gaps', '/index.html'],
      ['/trends/react', '/index.html'],
    ];

    for (const [uri, expected] of routes) {
      it(`serves the app for ${uri}`, () => {
        expect(handler({ request: { uri } }).uri).toBe(expected);
      });
    }

    /** @type {string[]} */
    const passedThrough = [
      '/index.html',
      '/favicon.ico',
      '/assets/app-a1b2c3.js',
      '/assets/app-a1b2c3.css',
      '/data/postings.json',
      '/data/trends.json',
      '/data/meta.json',
    ];

    for (const uri of passedThrough) {
      it(`leaves ${uri} alone`, () => {
        expect(handler({ request: { uri } }).uri).toBe(uri);
      });
    }

    it('returns the request object itself, as the runtime requires', () => {
      const request = { uri: '/postings' };
      expect(handler({ request })).toBe(request);
    });
  });
});
