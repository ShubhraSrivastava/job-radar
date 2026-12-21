// @ts-check

import { describe, expect, it } from 'vitest';

import {
  aliasKey,
  aliasPattern,
  allSkills,
  compileDictionary,
  defaultDictionary,
  skillCategory,
  skillsDictionarySchema,
} from './dictionary.js';

describe('skills.json', () => {
  it('validates against the dictionary schema', () => {
    expect(skillsDictionarySchema.safeParse(defaultDictionary.dictionary).success).toBe(true);
  });

  it('defines a useful number of skills', () => {
    expect(allSkills().length).toBeGreaterThanOrEqual(100);
  });

  it('seeds the skills the brief named, across every category', () => {
    const skills = new Set(allSkills());
    for (const expected of [
      'JavaScript',
      'TypeScript',
      'Python',
      'Java',
      'Go',
      'Rust',
      'C#',
      'C++',
      'Kotlin',
      'Swift',
      'PHP',
      'Ruby',
      'SQL',
      'React',
      'Next.js',
      'Redux',
      'Vue',
      'Angular',
      'Svelte',
      'HTML',
      'CSS',
      'Tailwind',
      'Webpack',
      'Vite',
      'GraphQL',
      'Jest',
      'Cypress',
      'Playwright',
      'Node.js',
      'Express',
      'NestJS',
      'Fastify',
      'Spring Boot',
      'Django',
      'FastAPI',
      'REST',
      'gRPC',
      'WebSockets',
      'Microservices',
      'Event-driven',
      'AWS',
      'Lambda',
      'DynamoDB',
      'S3',
      'SQS',
      'SNS',
      'EventBridge',
      'API Gateway',
      'ECS',
      'EKS',
      'CloudFormation',
      'CDK',
      'Terraform',
      'Azure',
      'GCP',
      'Serverless',
      'PostgreSQL',
      'MySQL',
      'MongoDB',
      'Redis',
      'Elasticsearch',
      'Kafka',
      'RabbitMQ',
      'Snowflake',
      'Spark',
      'Airflow',
      'Docker',
      'Kubernetes',
      'CI/CD',
      'GitHub Actions',
      'Jenkins',
      'Datadog',
      'Prometheus',
      'Grafana',
      'Observability',
      'LLM',
      'GenAI',
      'RAG',
      'Prompt Engineering',
      'LangChain',
      'AI Agents',
      'Bedrock',
      'OpenAI',
      'Vector Database',
      'MLOps',
      'System Design',
      'TDD',
      'Agile',
      'Mentoring',
      'Technical Leadership',
    ]) {
      expect(skills, `missing seeded skill: ${expected}`).toContain(expected);
    }
  });

  it('gives every skill a known category', () => {
    for (const skill of allSkills()) {
      expect(skillCategory(skill), skill).toBeDefined();
    }
  });

  it('deliberately omits "R": a one-letter alias cannot be disambiguated safely', () => {
    expect(allSkills()).not.toContain('R');
  });

  it('never lets two skills claim the same alias', () => {
    // compileDictionary throws on a clash, so reaching here means it is clean;
    // this asserts the alias map covers every alias exactly once.
    const declared = defaultDictionary.dictionary.skills.flatMap((entry) => [
      ...entry.aliases,
      ...(entry.guarded ?? []).map((guard) => guard.alias),
    ]);
    expect(new Set(declared.map(aliasKey)).size).toBe(declared.length);
  });
});

describe('compileDictionary', () => {
  const entry = (/** @type {string} */ canonical, /** @type {string[]} */ aliases) => ({
    canonical,
    category: 'language',
    aliases,
  });

  it('rejects a dictionary with the wrong shape', () => {
    expect(() => compileDictionary({ version: 1 })).toThrow();
    expect(() => compileDictionary({ version: 0, skills: [entry('X', ['x'])] })).toThrow();
    expect(() => compileDictionary({ version: 1, skills: [] })).toThrow();
  });

  it('rejects an unknown category', () => {
    expect(() =>
      compileDictionary({
        version: 1,
        skills: [{ canonical: 'X', category: 'nonsense', aliases: ['x'] }],
      }),
    ).toThrow();
  });

  it('rejects unknown keys, so a typo is not silently ignored', () => {
    expect(() =>
      compileDictionary({
        version: 1,
        skills: [{ canonical: 'X', category: 'language', aliases: ['x'], alias: ['y'] }],
      }),
    ).toThrow();
  });

  it('rejects an alias claimed by two skills', () => {
    expect(() =>
      compileDictionary({ version: 1, skills: [entry('X', ['shared']), entry('Y', ['shared'])] }),
    ).toThrow(/maps to both/);
  });

  it('rejects a duplicate canonical name', () => {
    expect(() =>
      compileDictionary({ version: 1, skills: [entry('X', ['a']), entry('X', ['b'])] }),
    ).toThrow(/duplicate canonical/);
  });

  it('rejects an alias that is both plain and guarded', () => {
    expect(() =>
      compileDictionary({
        version: 1,
        skills: [
          {
            canonical: 'X',
            category: 'language',
            aliases: ['x'],
            guarded: [{ alias: 'x', requiredAfter: ['dev'], requiredBefore: [], deniedAfter: [] }],
          },
        ],
      }),
    ).toThrow(/also a plain alias/);
  });

  it('orders aliases longest-first so the longer term wins', () => {
    const compiled = compileDictionary({
      version: 1,
      skills: [entry('Node.js', ['node.js', 'node']), entry('Java', ['java'])],
    });
    const match = 'node.js developer'.match(compiled.plainPattern);
    expect(match?.[0]).toBe('node.js');
  });
});

describe('aliasKey', () => {
  it('folds separators so "Spring-Boot" and "spring  boot" agree', () => {
    expect(aliasKey('Spring-Boot')).toBe('spring boot');
    expect(aliasKey('spring  boot')).toBe('spring boot');
    expect(aliasKey('GitHub_Actions')).toBe('github actions');
  });
});

describe('aliasPattern', () => {
  /** @param {string} alias @param {string} text */
  const matches = (alias, text) => new RegExp(aliasPattern(alias)).test(text);

  it('matches aliases that end in punctuation', () => {
    expect(matches('c++', 'we use c++ here')).toBe(true);
    expect(matches('c#', 'c# and .net')).toBe(true);
  });

  it('allows a version digit after a punctuation-ending alias', () => {
    expect(matches('c++', 'c++17 experience')).toBe(true);
  });

  it('matches aliases that begin with punctuation only at a real boundary', () => {
    expect(matches('.net', 'built with .net 8')).toBe(true);
    expect(matches('.net', 'visit example.net today')).toBe(false);
  });

  it('matches aliases containing a slash', () => {
    expect(matches('ci/cd', 'strong ci/cd practice')).toBe(true);
  });

  it('does not match inside a longer word', () => {
    expect(matches('java', 'javascript developer')).toBe(false);
    expect(matches('sql', 'mysql and postgresql')).toBe(false);
    expect(matches('vite', 'vitest runner')).toBe(false);
    expect(matches('rust', 'a rusty pipeline')).toBe(false);
  });

  it('allows a version digit after a word alias', () => {
    expect(matches('java', 'java8 experience')).toBe(true);
  });

  it('treats spaces in an alias as any separator run', () => {
    expect(matches('spring boot', 'spring-boot service')).toBe(true);
    expect(matches('spring boot', 'spring   boot service')).toBe(true);
    expect(matches('spring boot', 'springboot service')).toBe(false);
  });
});
