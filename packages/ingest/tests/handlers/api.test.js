// @ts-check

import { describe, expect, it } from 'vitest';

import { handleRequest, postingIdFromPath, secretsMatch } from '../../src/handlers/api.js';
import { createMemoryTable } from '../../src/local/memory-store.js';
import { FIXED_NOW } from '../helpers/fixtures.js';

const SECRET = 'a-shared-secret-value';
const tableName = 'JobRadar-test';

/**
 * @returns {{ info: (e: Record<string, unknown>) => void, warn: (e: Record<string, unknown>) => void, error: (e: Record<string, unknown>) => void, events: Record<string, unknown>[] }} a recording logger
 */
function logger() {
  /** @type {Record<string, unknown>[]} */
  const events = [];
  const push = (/** @type {Record<string, unknown>} */ event) => {
    events.push(event);
  };
  return { events, info: push, warn: push, error: push };
}

/**
 * Send a request to the handler.
 *
 * @param {object} request - the request
 * @param {string} request.method - HTTP method
 * @param {string} request.path - the path
 * @param {unknown} [request.body] - a JSON body
 * @param {string | null} [request.secret] - the x-api-key to present; null omits it
 * @param {ReturnType<typeof createMemoryTable>} [request.documents] - the table
 * @returns {Promise<{ status: number, body: any, headers: Record<string, string>, documents: ReturnType<typeof createMemoryTable> }>} the response
 */
async function call({ method, path, body, secret = SECRET, documents = createMemoryTable() }) {
  const response = await handleRequest(
    {
      rawPath: path,
      requestContext: { http: { method } },
      headers: secret === null ? {} : { 'x-api-key': secret },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    {
      documents,
      tableName,
      secret: SECRET,
      allowedOrigin: 'https://radar.example',
      now: FIXED_NOW,
      logger: logger(),
    },
  );

  return {
    status: response.statusCode,
    headers: response.headers,
    body: response.body ? JSON.parse(response.body) : null,
    documents,
  };
}

describe('secretsMatch', () => {
  it('accepts the right secret', () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
  });

  it('rejects the wrong secret', () => {
    expect(secretsMatch('wrong', SECRET)).toBe(false);
  });

  it('rejects a secret of a different length without throwing', () => {
    // timingSafeEqual throws on a length mismatch, which would itself leak the
    // length if it escaped.
    expect(() => secretsMatch('short', SECRET)).not.toThrow();
    expect(secretsMatch('short', SECRET)).toBe(false);
    expect(secretsMatch(`${SECRET}x`, SECRET)).toBe(false);
  });

  it('rejects an empty presented value', () => {
    expect(secretsMatch('', SECRET)).toBe(false);
  });

  it('compares a very long presented value without throwing or hanging', () => {
    // The comparison is over two SHA-256 digests, so the presented length no
    // longer reaches timingSafeEqual at all.
    expect(secretsMatch('x'.repeat(100_000), SECRET)).toBe(false);
  });

  it('treats a secret that differs only in its last byte as wrong', () => {
    expect(secretsMatch(`${SECRET.slice(0, -1)}X`, SECRET)).toBe(false);
  });

  it('does not accept a value that merely hashes alongside the real one', () => {
    expect(secretsMatch(SECRET.toUpperCase(), SECRET)).toBe(false);
  });
});

describe('postingIdFromPath', () => {
  it('reads the posting id, colon and all', () => {
    expect(postingIdFromPath('/saved/adzuna:4812993110')).toBe('adzuna:4812993110');
  });

  it('decodes a percent-encoded id, which is what a browser sends', () => {
    expect(postingIdFromPath('/saved/adzuna%3A4812993110')).toBe('adzuna:4812993110');
  });

  it('returns null for a path with no id', () => {
    expect(postingIdFromPath('/saved')).toBeNull();
    expect(postingIdFromPath('/saved/')).toBeNull();
    expect(postingIdFromPath('/')).toBeNull();
  });

  it('returns null for an undecodable id rather than throwing', () => {
    expect(postingIdFromPath('/saved/%E0%A4%A')).toBeNull();
  });
});

describe('authentication', () => {
  it('refuses a request with no key', async () => {
    const response = await call({ method: 'GET', path: '/saved', secret: null });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'unauthorized' });
  });

  it('refuses a request with the wrong key', async () => {
    expect((await call({ method: 'GET', path: '/saved', secret: 'nope' })).status).toBe(401);
  });

  it('never writes the presented key to the log', async () => {
    const events = logger();
    await handleRequest(
      {
        rawPath: '/saved',
        requestContext: { http: { method: 'GET' } },
        headers: { 'x-api-key': 'a-guessed-secret' },
      },
      {
        documents: createMemoryTable(),
        tableName,
        secret: SECRET,
        allowedOrigin: '*',
        now: FIXED_NOW,
        logger: events,
      },
    );

    expect(JSON.stringify(events.events)).not.toContain('a-guessed-secret');
    expect(events.events[0]).toMatchObject({ event: 'api.unauthorized', path: '/saved' });
  });

  it('refuses before touching DynamoDB', async () => {
    const documents = createMemoryTable();
    await call({ method: 'GET', path: '/saved', secret: null, documents });
    expect(documents.calls.query).toBe(0);
  });

  it('answers a preflight without a key, since the browser cannot send one', async () => {
    const response = await call({ method: 'OPTIONS', path: '/saved', secret: null });
    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('https://radar.example');
  });
});

describe('GET /saved', () => {
  it('returns an empty list when nothing is saved', async () => {
    const response = await call({ method: 'GET', path: '/saved' });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ saved: [] });
  });

  it('returns what was saved', async () => {
    const documents = createMemoryTable();
    await call({ method: 'PUT', path: '/saved/adzuna:1', body: { status: 'applied' }, documents });

    const response = await call({ method: 'GET', path: '/saved', documents });
    expect(response.body.saved).toEqual([
      {
        postingId: 'adzuna:1',
        status: 'applied',
        note: null,
        updatedAt: '2026-12-20T10:00:00.000Z',
      },
    ]);
  });

  it('is never cached, unlike the published JSON', async () => {
    const response = await call({ method: 'GET', path: '/saved' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

describe('PUT /saved/{id}', () => {
  it('stores a status', async () => {
    const response = await call({
      method: 'PUT',
      path: '/saved/adzuna:1',
      body: { status: 'saved' },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ postingId: 'adzuna:1', status: 'saved', note: null });
  });

  it('stores a note alongside it', async () => {
    const response = await call({
      method: 'PUT',
      path: '/saved/adzuna:1',
      body: { status: 'applied', note: 'referred by Asha' },
    });
    expect(response.body.note).toBe('referred by Asha');
  });

  it('refuses a status that is not one of the three', async () => {
    const response = await call({
      method: 'PUT',
      path: '/saved/adzuna:1',
      body: { status: 'maybe' },
    });
    expect(response.status).toBe(400);
  });

  it('refuses a body that is not JSON', async () => {
    const response = await handleRequest(
      {
        rawPath: '/saved/adzuna:1',
        requestContext: { http: { method: 'PUT' } },
        headers: { 'x-api-key': SECRET },
        body: 'not json',
      },
      {
        documents: createMemoryTable(),
        tableName,
        secret: SECRET,
        allowedOrigin: '*',
        now: FIXED_NOW,
        logger: logger(),
      },
    );

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: 'body must be JSON' });
  });

  it('reads a base64 body, which is how Lambda sends binary-ish payloads', async () => {
    const response = await handleRequest(
      {
        rawPath: '/saved/adzuna:1',
        requestContext: { http: { method: 'PUT' } },
        headers: { 'x-api-key': SECRET },
        body: Buffer.from(JSON.stringify({ status: 'saved' })).toString('base64'),
        isBase64Encoded: true,
      },
      {
        documents: createMemoryTable(),
        tableName,
        secret: SECRET,
        allowedOrigin: '*',
        now: FIXED_NOW,
        logger: logger(),
      },
    );

    expect(response.statusCode).toBe(200);
  });

  it('refuses a note longer than the schema allows', async () => {
    const response = await call({
      method: 'PUT',
      path: '/saved/adzuna:1',
      body: { status: 'saved', note: 'x'.repeat(3000) },
    });
    expect(response.status).toBe(400);
  });
});

describe('DELETE /saved/{id}', () => {
  it('clears the state', async () => {
    const documents = createMemoryTable();
    await call({ method: 'PUT', path: '/saved/adzuna:1', body: { status: 'saved' }, documents });

    const response = await call({ method: 'DELETE', path: '/saved/adzuna:1', documents });
    expect(response.status).toBe(204);

    const after = await call({ method: 'GET', path: '/saved', documents });
    expect(after.body.saved).toEqual([]);
  });
});

describe('routing', () => {
  it('404s an unknown path', async () => {
    expect((await call({ method: 'GET', path: '/postings' })).status).toBe(404);
  });

  it('405s a method the route does not support', async () => {
    expect((await call({ method: 'POST', path: '/saved/adzuna:1' })).status).toBe(405);
  });

  it('sets the configured CORS origin on every answer', async () => {
    for (const path of ['/saved', '/saved/adzuna:1', '/nope']) {
      const response = await call({ method: 'GET', path });
      expect(response.headers['access-control-allow-origin'], path).toBe('https://radar.example');
    }
  });
});

describe('posting id validation', () => {
  // Every case here was accepted with HTTP 200 before the id was validated, and
  // each one was written straight into the user's partition as a sort key.
  const rejected = [
    ['a path-shaped id', '../../etc/passwd'],
    ['five thousand characters', 'A'.repeat(5000)],
    ['a single space', ' '],
    ['no source prefix', '12345'],
    ['an empty external id', 'greenhouse:'],
    ['an uppercase source', 'Greenhouse:12345'],
    ['a newline', 'greenhouse:12\n345'],
  ];

  for (const [what, id] of rejected) {
    it(`rejects ${what} with a 400`, async () => {
      const { status } = await call({
        method: 'PUT',
        path: `/saved/${encodeURIComponent(id)}`,
        body: { status: 'saved' },
      });
      expect(status).toBe(400);
    });

    it(`writes nothing for ${what}`, async () => {
      const { documents } = await call({
        method: 'PUT',
        path: `/saved/${encodeURIComponent(id)}`,
        body: { status: 'saved' },
      });
      expect([...documents.items.keys()]).toHaveLength(0);
    });
  }

  const accepted = [
    ['an Adzuna numeric id', 'adzuna:4812993110'],
    ['a Greenhouse numeric id', 'greenhouse:8258587'],
    ['a Lever UUID', 'lever:ad208490-4052-4f91-a57e-433f2d1e484b'],
  ];

  for (const [what, id] of accepted) {
    it(`accepts ${what}, which is what the live sources emit`, async () => {
      const { status, body } = await call({
        method: 'PUT',
        path: `/saved/${encodeURIComponent(id)}`,
        body: { status: 'saved' },
      });
      expect(status).toBe(200);
      expect(body.postingId).toBe(id);
    });
  }

  it('still 404s a path that is not under /saved/', async () => {
    const { status } = await call({ method: 'PUT', path: '/nope', body: { status: 'saved' } });
    expect(status).toBe(404);
  });

  it('rejects a bad id on DELETE too, not only on PUT', async () => {
    const { status } = await call({ method: 'DELETE', path: '/saved/not-an-id' });
    expect(status).toBe(400);
  });
});

describe('responses', () => {
  it('sends no body with a 204, because 204 means no content', async () => {
    const response = await handleRequest(
      {
        rawPath: '/saved/greenhouse:8258587',
        requestContext: { http: { method: 'DELETE' } },
        headers: { 'x-api-key': SECRET },
      },
      {
        documents: createMemoryTable(),
        tableName,
        secret: SECRET,
        allowedOrigin: 'https://radar.example',
        now: FIXED_NOW,
        logger: logger(),
      },
    );

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect(response.headers).not.toHaveProperty('content-type');
  });

  it('caches the preflight but never the data', async () => {
    const { headers } = await call({ method: 'OPTIONS', path: '/saved' });
    expect(headers['access-control-max-age']).toBe('600');
    expect(headers['cache-control']).toBe('no-store');
  });
});
