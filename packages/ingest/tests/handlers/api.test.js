// @ts-check

import { describe, expect, it } from 'vitest';

import { handleRequest, postingIdFromPath, routePath } from '../../src/handlers/api.js';
import { createMemoryTable } from '../../src/local/memory-store.js';
import { FIXED_NOW } from '../helpers/fixtures.js';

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
 * @param {ReturnType<typeof createMemoryTable>} [request.documents] - the table
 * @returns {Promise<{ status: number, body: any, headers: Record<string, string>, documents: ReturnType<typeof createMemoryTable> }>} the response
 */
async function call({ method, path, body, documents = createMemoryTable() }) {
  const response = await handleRequest(
    {
      rawPath: path,
      requestContext: { http: { method } },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    {
      documents,
      tableName,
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
        body: 'not json',
      },
      {
        documents: createMemoryTable(),
        tableName,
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
        body: Buffer.from(JSON.stringify({ status: 'saved' })).toString('base64'),
        isBase64Encoded: true,
      },
      {
        documents: createMemoryTable(),
        tableName,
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

  it('sends no CORS headers at all', async () => {
    // Same-origin needs none, and their absence is what stops another site
    // writing here: a cross-origin PUT carrying JSON always preflights, and a
    // preflight with no allow-origin in the reply never becomes a request.
    const { headers } = await call({ method: 'GET', path: '/api/saved' });

    for (const name of Object.keys(headers)) {
      expect(name.startsWith('access-control-')).toBe(false);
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
      },
      {
        documents: createMemoryTable(),
        tableName,
        now: FIXED_NOW,
        logger: logger(),
      },
    );

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect(response.headers).not.toHaveProperty('content-type');
  });

  it('never lets the saved state be cached', async () => {
    const { headers } = await call({ method: 'GET', path: '/api/saved' });
    expect(headers['cache-control']).toBe('no-store');
  });
});

describe('routePath', () => {
  // CloudFront forwards the path it matched, so the /api/* behaviour delivers
  // /api/saved rather than /saved. Getting this wrong means every request 404s
  // once deployed while every test still passes.
  const cases = [
    ['/api/saved', '/saved'],
    ['/api/saved/greenhouse:8258587', '/saved/greenhouse:8258587'],
    ['/api', '/'],
    ['/saved', '/saved'],
    ['/saved/greenhouse:8258587', '/saved/greenhouse:8258587'],
    ['/', '/'],
  ];

  for (const [given, expected] of cases) {
    it(`maps ${given} to ${expected}`, () => {
      expect(routePath(given)).toBe(expected);
    });
  }

  it('does not strip a path that merely starts with the letters api', () => {
    expect(routePath('/apidocs')).toBe('/apidocs');
  });

  it('strips only the first segment', () => {
    expect(routePath('/api/api/saved')).toBe('/api/saved');
  });
});

describe('requests as CloudFront delivers them', () => {
  it('lists saved state at /api/saved', async () => {
    const { status, body } = await call({ method: 'GET', path: '/api/saved' });
    expect(status).toBe(200);
    expect(body).toEqual({ saved: [] });
  });

  it('stores saved state at /api/saved/{id}', async () => {
    const { status, body } = await call({
      method: 'PUT',
      path: '/api/saved/greenhouse%3A8258587',
      body: { status: 'saved' },
    });
    expect(status).toBe(200);
    expect(body.postingId).toBe('greenhouse:8258587');
  });

  it('clears saved state at /api/saved/{id}', async () => {
    const { status } = await call({
      method: 'DELETE',
      path: '/api/saved/greenhouse%3A8258587',
    });
    expect(status).toBe(204);
  });

  it('still 404s an unknown path under the prefix', async () => {
    const { status } = await call({ method: 'GET', path: '/api/nope' });
    expect(status).toBe(404);
  });

  it('round-trips a save and a read through the prefixed paths', async () => {
    const documents = createMemoryTable();
    await call({
      method: 'PUT',
      path: '/api/saved/lever%3Aad208490-4052-4f91-a57e-433f2d1e484b',
      body: { status: 'applied', note: 'referred by a friend' },
      documents,
    });
    const { body } = await call({ method: 'GET', path: '/api/saved', documents });

    expect(body.saved).toEqual([
      {
        postingId: 'lever:ad208490-4052-4f91-a57e-433f2d1e484b',
        status: 'applied',
        note: 'referred by a friend',
        updatedAt: FIXED_NOW.toISOString(),
      },
    ]);
  });
});
