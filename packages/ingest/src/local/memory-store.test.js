// @ts-check

import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { createMemoryBucket, createMemoryTable } from './memory-store.js';

const TableName = 'JobRadar-test';

describe('createMemoryTable', () => {
  it('stores and reads an item back', async () => {
    const table = createMemoryTable();
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: 'B', value: 1 } }));

    const response = await table.send(new GetCommand({ TableName, Key: { PK: 'A', SK: 'B' } }));
    expect(response.Item).toEqual({ PK: 'A', SK: 'B', value: 1 });
  });

  it('returns no Item for a key it does not hold', async () => {
    const table = createMemoryTable();
    const response = await table.send(new GetCommand({ TableName, Key: { PK: 'A', SK: 'B' } }));
    expect(response.Item).toBeUndefined();
  });

  it('refuses a conditional put when the item exists, with the SDK error name', async () => {
    const table = createMemoryTable();
    const command = () =>
      new PutCommand({
        TableName,
        Item: { PK: 'A', SK: 'B' },
        ConditionExpression: 'attribute_not_exists(PK)',
      });

    await table.send(command());
    await expect(table.send(command())).rejects.toMatchObject({
      name: 'ConditionalCheckFailedException',
    });
  });

  it('allows an unconditional overwrite', async () => {
    const table = createMemoryTable();
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: 'B', value: 1 } }));
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: 'B', value: 2 } }));

    const response = await table.send(new GetCommand({ TableName, Key: { PK: 'A', SK: 'B' } }));
    expect(response.Item?.value).toBe(2);
  });

  it('stores a copy, so a caller cannot mutate the table by accident', async () => {
    const table = createMemoryTable();
    const item = { PK: 'A', SK: 'B', skills: ['React'] };
    await table.send(new PutCommand({ TableName, Item: item }));
    item.skills.push('AWS');

    const response = await table.send(new GetCommand({ TableName, Key: { PK: 'A', SK: 'B' } }));
    expect(response.Item?.skills).toEqual(['React']);
  });

  it('accumulates an ADD on a counter', async () => {
    const table = createMemoryTable();
    const add = (/** @type {number} */ amount) =>
      new UpdateCommand({
        TableName,
        Key: { PK: 'SKILLCOUNT#React', SK: '2026-12-18' },
        UpdateExpression: 'ADD #count :count SET #skill = :skill',
        ExpressionAttributeNames: { '#count': 'count', '#skill': 'skill' },
        ExpressionAttributeValues: { ':count': amount, ':skill': 'React' },
      });

    await table.send(add(3));
    await table.send(add(4));

    const response = await table.send(
      new GetCommand({ TableName, Key: { PK: 'SKILLCOUNT#React', SK: '2026-12-18' } }),
    );
    expect(response.Item).toMatchObject({ count: 7, skill: 'React' });
  });

  it('queries one partition', async () => {
    const table = createMemoryTable();
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: '1' } }));
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: '2' } }));
    await table.send(new PutCommand({ TableName, Item: { PK: 'B', SK: '1' } }));

    const response = await table.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: '#pk = :pk',
        ExpressionAttributeNames: { '#pk': 'PK' },
        ExpressionAttributeValues: { ':pk': 'A' },
      }),
    );
    expect(response.Items?.map((/** @type {any} */ item) => item.SK)).toEqual(['1', '2']);
  });

  it('queries a sort-key range', async () => {
    const table = createMemoryTable();
    for (const SK of ['2026-12-17', '2026-12-18', '2026-12-19']) {
      await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK } }));
    }

    const response = await table.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :from AND :to',
        ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
        ExpressionAttributeValues: { ':pk': 'A', ':from': '2026-12-18', ':to': '2026-12-19' },
      }),
    );
    expect(response.Items?.map((/** @type {any} */ item) => item.SK)).toEqual([
      '2026-12-18',
      '2026-12-19',
    ]);
  });

  it('queries a sort-key prefix', async () => {
    const table = createMemoryTable();
    await table.send(new PutCommand({ TableName, Item: { PK: 'USER#me', SK: 'SAVED#a' } }));
    await table.send(new PutCommand({ TableName, Item: { PK: 'USER#me', SK: 'PROFILE' } }));

    const response = await table.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
        ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
        ExpressionAttributeValues: { ':pk': 'USER#me', ':prefix': 'SAVED#' },
      }),
    );
    expect(response.Items?.map((/** @type {any} */ item) => item.SK)).toEqual(['SAVED#a']);
  });

  it('refuses an operation it does not implement, rather than answering wrongly', async () => {
    // A fake that silently returns the wrong thing is worse than no fake at all.
    const table = createMemoryTable();
    await expect(table.send(new ScanCommand({ TableName }))).rejects.toThrow(
      /does not implement ScanCommand/,
    );
  });

  it('refuses a key condition it does not implement', async () => {
    const table = createMemoryTable();
    await expect(
      table.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: '#pk = :pk AND #sk > :sk',
          ExpressionAttributeValues: { ':pk': 'A', ':sk': '1' },
        }),
      ),
    ).rejects.toThrow(/does not implement key condition/);
  });

  it('refuses a condition expression it does not implement', async () => {
    const table = createMemoryTable();
    await expect(
      table.send(
        new PutCommand({
          TableName,
          Item: { PK: 'A', SK: 'B' },
          ConditionExpression: 'attribute_not_exists(SK)',
        }),
      ),
    ).rejects.toThrow(/does not implement condition/);
  });

  it('counts the operations it was asked to perform', async () => {
    const table = createMemoryTable();
    await table.send(new PutCommand({ TableName, Item: { PK: 'A', SK: 'B' } }));
    await table.send(new GetCommand({ TableName, Key: { PK: 'A', SK: 'B' } }));

    expect(table.calls).toMatchObject({ put: 1, get: 1, update: 0, query: 0, delete: 0 });
  });
});

describe('createMemoryBucket', () => {
  it('keeps what it was asked to write', async () => {
    const bucket = createMemoryBucket();
    await bucket.send(
      new PutObjectCommand({ Bucket: 'b', Key: 'data/meta.json', Body: '{"ok":true}' }),
    );

    expect(bucket.objects.get('data/meta.json')).toBe('{"ok":true}');
  });

  it('refuses anything but a write', async () => {
    const bucket = createMemoryBucket();
    await expect(bucket.send(new ScanCommand({ TableName }))).rejects.toThrow(/does not implement/);
  });
});
