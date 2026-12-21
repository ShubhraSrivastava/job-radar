// @ts-check

/**
 * An in-memory stand-in for the DynamoDB document client.
 *
 * This is not a DynamoDB emulator. It implements exactly the operations this
 * project issues, and nothing else — the three `KeyConditionExpression` shapes
 * the reads use, and the one `UpdateExpression` the skill counters use. Anything
 * outside that throws rather than quietly returning the wrong answer, which is
 * the only way a fake like this stays trustworthy.
 *
 * It exists for two reasons: the local runner needs somewhere to put postings
 * without an AWS account, and the idempotency guarantee is a property of the
 * whole pipeline rather than of any one call, so it needs a store that actually
 * stores. `aws-sdk-client-mock` covers the complementary question of which
 * commands get sent.
 */

/**
 * @typedef {object} MemoryTable
 * @property {(command: any) => Promise<any>} send - the client surface handlers use
 * @property {Map<string, Record<string, any>>} items - every stored item, by `PK\u0000SK`
 * @property {OperationCounts} calls - how many of each operation were issued
 */

/**
 * @typedef {object} OperationCounts
 * @property {number} put - PutCommands issued
 * @property {number} get - GetCommands issued
 * @property {number} update - UpdateCommands issued
 * @property {number} query - QueryCommands issued
 * @property {number} delete - DeleteCommands issued
 */

/**
 * @param {Record<string, any>} item - a stored item
 * @returns {string} the map key
 */
function itemKey(item) {
  return `${item.PK}\u0000${item.SK}`;
}

/**
 * Create an in-memory table.
 *
 * @returns {MemoryTable} the fake client
 */
export function createMemoryTable() {
  /** @type {Map<string, Record<string, any>>} */
  const items = new Map();
  /** @type {OperationCounts} */
  const calls = { put: 0, get: 0, update: 0, query: 0, delete: 0 };

  /**
   * @param {any} command - a document-client command
   * @returns {Promise<any>} the result
   */
  // eslint-disable-next-line require-await -- it stands in for the SDK's client, whose send always returns a promise
  async function send(command) {
    const name = command?.constructor?.name;
    const input = command?.input ?? {};

    switch (name) {
      case 'PutCommand': {
        calls.put += 1;
        const key = itemKey(input.Item);
        if (input.ConditionExpression === 'attribute_not_exists(PK)' && items.has(key)) {
          const error = new Error('The conditional request failed');
          error.name = 'ConditionalCheckFailedException';
          throw error;
        }
        if (input.ConditionExpression && input.ConditionExpression !== 'attribute_not_exists(PK)') {
          throw new Error(
            `memory table does not implement condition: ${input.ConditionExpression}`,
          );
        }
        items.set(key, structuredClone(input.Item));
        return {};
      }

      case 'GetCommand': {
        calls.get += 1;
        const found = items.get(itemKey(input.Key));
        return found ? { Item: structuredClone(found) } : {};
      }

      case 'DeleteCommand': {
        calls.delete += 1;
        items.delete(itemKey(input.Key));
        return {};
      }

      case 'UpdateCommand': {
        calls.update += 1;
        return applyUpdate(items, input);
      }

      case 'QueryCommand': {
        calls.query += 1;
        return runQuery(items, input);
      }

      default:
        throw new Error(`memory table does not implement ${name ?? 'an unknown command'}`);
    }
  }

  return { send, items, calls };
}

/**
 * Apply the one UpdateExpression shape this project uses.
 *
 * @param {Map<string, Record<string, any>>} items - the store
 * @param {Record<string, any>} input - the command input
 * @returns {{ Attributes: Record<string, any> }} the updated item
 */
function applyUpdate(items, input) {
  const expression = String(input.UpdateExpression ?? '');
  const names = input.ExpressionAttributeNames ?? {};
  const values = input.ExpressionAttributeValues ?? {};

  const addMatch = /ADD\s+(.+?)(?=\s+SET\s|$)/i.exec(expression);
  const setMatch = /SET\s+(.+)$/i.exec(expression);
  if (!addMatch && !setMatch) {
    throw new Error(`memory table does not implement update: ${expression}`);
  }

  const key = itemKey(input.Key);
  const item = items.get(key) ?? { ...input.Key };

  if (addMatch?.[1]) {
    for (const clause of addMatch[1].split(',')) {
      const [rawName, rawValue] = clause.trim().split(/\s+/);
      const attribute = names[rawName ?? ''] ?? rawName;
      const amount = values[rawValue ?? ''];
      if (typeof amount !== 'number') {
        throw new Error(`memory table can only ADD numbers, got ${typeof amount}`);
      }
      item[attribute] = (typeof item[attribute] === 'number' ? item[attribute] : 0) + amount;
    }
  }

  if (setMatch?.[1]) {
    for (const clause of setMatch[1].split(',')) {
      const [rawName, rawValue] = clause.split('=').map((part) => part.trim());
      const attribute = names[rawName ?? ''] ?? rawName;
      item[/** @type {string} */ (attribute)] = values[rawValue ?? ''];
    }
  }

  items.set(key, item);
  return { Attributes: structuredClone(item) };
}

/**
 * Run the three KeyConditionExpression shapes this project uses.
 *
 * @param {Map<string, Record<string, any>>} items - the store
 * @param {Record<string, any>} input - the command input
 * @returns {{ Items: Record<string, any>[] }} the matching items, sorted by SK
 */
function runQuery(items, input) {
  const condition = String(input.KeyConditionExpression ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const values = input.ExpressionAttributeValues ?? {};
  const partition = values[':pk'];

  /** @type {(item: Record<string, any>) => boolean} */
  let matchesSort;
  if (condition === '#pk = :pk') {
    matchesSort = () => true;
  } else if (condition === '#pk = :pk AND #sk BETWEEN :from AND :to') {
    matchesSort = (item) => String(item.SK) >= values[':from'] && String(item.SK) <= values[':to'];
  } else if (condition === '#pk = :pk AND begins_with(#sk, :prefix)') {
    matchesSort = (item) => String(item.SK).startsWith(values[':prefix']);
  } else {
    throw new Error(`memory table does not implement key condition: ${condition}`);
  }

  const matched = [...items.values()]
    .filter((item) => item.PK === partition && matchesSort(item))
    .sort((a, b) => String(a.SK).localeCompare(String(b.SK)))
    .map((item) => structuredClone(item));

  return { Items: matched };
}

/**
 * Collect the objects a fake S3 client is asked to write.
 *
 * @returns {{ send: (command: any) => Promise<any>, objects: Map<string, string> }} the fake client
 */
export function createMemoryBucket() {
  /** @type {Map<string, string>} */
  const objects = new Map();

  return {
    objects,
    // eslint-disable-next-line require-await -- as above: the real S3 client's send returns a promise
    async send(command) {
      const name = command?.constructor?.name;
      if (name !== 'PutObjectCommand') {
        throw new Error(`memory bucket does not implement ${name ?? 'an unknown command'}`);
      }
      objects.set(String(command.input.Key), String(command.input.Body));
      return {};
    },
  };
}
