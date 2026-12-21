// @ts-check

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { adzunaCredentials, clearCredentialCache, secureString } from './params.js';

beforeEach(() => {
  clearCredentialCache();
});

/**
 * An SSM stand-in.
 *
 * @param {Record<string, string>} values - parameter name to value
 * @returns {{ send: ((command: any) => Promise<any>) & { mock: { calls: any[][] } } }} the client
 */
function ssmWith(values) {
  return {
    send: vi.fn(async (/** @type {any} */ command) => ({
      Parameters: (command.input.Names ?? [])
        .filter((/** @type {string} */ name) => name in values)
        .map((/** @type {string} */ name) => ({ Name: name, Value: values[name] })),
    })),
  };
}

describe('adzunaCredentials', () => {
  it('reads both parameters, decrypted', async () => {
    const ssm = ssmWith({
      '/job-radar/adzuna/app-id': 'the-id',
      '/job-radar/adzuna/app-key': 'the-key',
    });

    await expect(adzunaCredentials('/job-radar/adzuna', { ssm })).resolves.toEqual({
      appId: 'the-id',
      appKey: 'the-key',
    });
    expect(ssm.send.mock.calls[0]?.[0].input.WithDecryption).toBe(true);
  });

  it('asks for both in one call', async () => {
    const ssm = ssmWith({
      '/job-radar/adzuna/app-id': 'the-id',
      '/job-radar/adzuna/app-key': 'the-key',
    });
    await adzunaCredentials('/job-radar/adzuna', { ssm });

    expect(ssm.send).toHaveBeenCalledTimes(1);
    expect(ssm.send.mock.calls[0]?.[0].input.Names).toEqual([
      '/job-radar/adzuna/app-id',
      '/job-radar/adzuna/app-key',
    ]);
  });

  it('caches, so a warm Lambda does not call SSM on every invocation', async () => {
    const ssm = ssmWith({
      '/job-radar/adzuna/app-id': 'the-id',
      '/job-radar/adzuna/app-key': 'the-key',
    });

    await adzunaCredentials('/job-radar/adzuna', { ssm });
    await adzunaCredentials('/job-radar/adzuna', { ssm });
    await adzunaCredentials('/job-radar/adzuna', { ssm });

    expect(ssm.send).toHaveBeenCalledTimes(1);
  });

  it('names the missing parameter, and not its value', async () => {
    const ssm = ssmWith({ '/job-radar/adzuna/app-id': 'the-id' });

    await expect(adzunaCredentials('/job-radar/adzuna', { ssm })).rejects.toThrow(
      'missing SSM parameters: /job-radar/adzuna/app-key',
    );
  });

  it('does not cache a failure', async () => {
    const empty = ssmWith({});
    await expect(adzunaCredentials('/job-radar/adzuna', { ssm: empty })).rejects.toThrow(/missing/);

    const full = ssmWith({
      '/job-radar/adzuna/app-id': 'the-id',
      '/job-radar/adzuna/app-key': 'the-key',
    });
    await expect(adzunaCredentials('/job-radar/adzuna', { ssm: full })).resolves.toMatchObject({
      appId: 'the-id',
    });
  });

  it('keeps different prefixes apart', async () => {
    const ssm = ssmWith({
      '/a/app-id': 'a-id',
      '/a/app-key': 'a-key',
      '/b/app-id': 'b-id',
      '/b/app-key': 'b-key',
    });

    await expect(adzunaCredentials('/a', { ssm })).resolves.toMatchObject({ appId: 'a-id' });
    await expect(adzunaCredentials('/b', { ssm })).resolves.toMatchObject({ appId: 'b-id' });
  });
});

describe('secureString', () => {
  it('reads one parameter', async () => {
    const ssm = ssmWith({ '/job-radar/api-secret': 'shhh' });
    await expect(secureString('/job-radar/api-secret', { ssm })).resolves.toBe('shhh');
  });

  it('caches it', async () => {
    const ssm = ssmWith({ '/job-radar/api-secret': 'shhh' });
    await secureString('/job-radar/api-secret', { ssm });
    await secureString('/job-radar/api-secret', { ssm });

    expect(ssm.send).toHaveBeenCalledTimes(1);
  });

  it('names a missing parameter', async () => {
    await expect(secureString('/job-radar/api-secret', { ssm: ssmWith({}) })).rejects.toThrow(
      'missing SSM parameter: /job-radar/api-secret',
    );
  });
});
