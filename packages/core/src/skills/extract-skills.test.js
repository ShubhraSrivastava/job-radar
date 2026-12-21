// @ts-check

import { describe, expect, it } from 'vitest';

import { compileDictionary } from './dictionary.js';
import { extractSkills } from './extract-skills.js';

describe('extractSkills: aliases resolve to one canonical name', () => {
  it.each([
    ['React', ['React', 'react.js', 'ReactJS', 'react js']],
    ['JavaScript', ['JavaScript', 'JS', 'ECMAScript', 'ES6']],
    ['TypeScript', ['TypeScript', 'TS']],
    ['Node.js', ['Node.js', 'NodeJS', 'node js']],
    ['Kubernetes', ['Kubernetes', 'k8s', 'kubectl', 'Helm charts']],
    ['PostgreSQL', ['PostgreSQL', 'Postgres', 'psql']],
    ['CI/CD', ['ci/cd', 'CICD', 'CI-CD', 'continuous integration', 'continuous delivery']],
    ['Go', ['Golang', 'go lang']],
    ['AWS', ['AWS', 'Amazon Web Services']],
    ['GCP', ['GCP', 'Google Cloud', 'Google Cloud Platform']],
    ['Spring Boot', ['Spring Boot', 'springboot', 'Spring-Boot', 'Spring MVC']],
    ['.NET', ['.NET', 'dotnet', 'ASP.NET Core', 'Entity Framework']],
    ['AI Agents', ['AI agents', 'agentic workflows', 'multi-agent']],
    ['Vector Database', ['vector database', 'pgvector', 'embeddings', 'Pinecone']],
  ])('every alias of %s maps to it', (canonical, aliases) => {
    for (const alias of aliases) {
      expect(extractSkills(`Experience with ${alias} required.`), alias).toContain(canonical);
    }
  });

  it('reports a skill once however many aliases appear', () => {
    expect(extractSkills('React, react.js, ReactJS and React again')).toEqual(['React']);
  });

  it('returns results sorted and deduplicated', () => {
    const result = extractSkills('Node.js, AWS, React, aws, node');
    expect(result).toEqual(['AWS', 'Node.js', 'React']);
  });
});

describe('extractSkills: punctuation-heavy skill names', () => {
  it('matches the names the brief called out', () => {
    const text = 'Strong C++, C#, .NET, Node.js and CI/CD experience.';
    expect(extractSkills(text)).toEqual(['.NET', 'C#', 'C++', 'CI/CD', 'Node.js']);
  });

  it.each([
    ['C++ alone', 'We write C++ daily', 'C++'],
    ['C++ with a standard version', 'C++17 and C++20 codebase', 'C++'],
    ['C# alone', 'C# shop', 'C#'],
    ['C# with a version', 'C#12 features', 'C#'],
    ['.NET after a space', 'Migrating to .NET 8', '.NET'],
    ['.NET after a bracket', 'Backend (.NET) team', '.NET'],
    ['Node.js with a trailing full stop', 'We use Node.js.', 'Node.js'],
    ['ci/cd uppercase', 'Own the CI/CD pipeline', 'CI/CD'],
    ['Next.js', 'Next.js app router', 'Next.js'],
    ['socket.io', 'Realtime via socket.io', 'WebSockets'],
  ])('%s', (_label, text, expected) => {
    expect(extractSkills(text)).toContain(expected);
  });
});

describe('extractSkills: false positives', () => {
  it.each([
    ['"go" as a verb', 'You will go the extra mile and go above and beyond for users.'],
    ['"go" in go-to-market', 'Partner with the go-to-market team on go to market strategy.'],
    ['"go" in go live', 'We go live next month and then go public.'],
    ['"go" in go through', 'Things go wrong; you go through the logs and go over the design.'],
    ['"swift" as an adjective', 'We value swift decisions, swift delivery and a swift response.'],
    ['"swift" before a noun', 'Swift turnaround and swift execution are expected.'],
    ['"rest" as a noun', 'The rest of the team is remote. Rest assured, we support you.'],
    ['"rest" in rest of your career', 'Spend the rest of your career building things that last.'],
    ['"express" as a verb', 'Express yourself freely and express interest by email.'],
    ['"express" as delivery', 'We run an express delivery service for customers.'],
    ['"node" in Kubernetes', 'Manage node pools, node affinity and node failures in the cluster.'],
    ['"agents" as people', 'Support agents in our call centre handle customer queries.'],
    ['a letter on its own', 'Grade R applies. Contact R. Sharma. The R&D team is hiring.'],
    ['a domain name', 'Apply via careers@example.net or browse example.net for roles.'],
  ])('does not report a skill for %s', (_label, text) => {
    expect(extractSkills(text)).toEqual([]);
  });

  it.each([
    ['java inside javascript', 'We write JavaScript here.', 'Java'],
    ['sql inside mysql', 'We run MySQL.', 'SQL'],
    ['sql inside nosql', 'A NoSQL datastore.', 'SQL'],
    ['vite inside vitest', 'Tests run on Vitest.', 'Vite'],
    ['node inside nodejs', 'Manage node pools. NodeJS is not used.', 'Kubernetes'],
  ])('does not report %s', (_label, text, notExpected) => {
    expect(extractSkills(text)).not.toContain(notExpected);
  });

  it("maps GitHub to Git, which is the dictionary's deliberate choice", () => {
    expect(extractSkills('Hosted on GitHub.')).toEqual(['Git']);
  });

  it('still finds the shorter skill when it stands alone', () => {
    expect(extractSkills('Strong Java and SQL skills.')).toEqual(['Java', 'SQL']);
  });
});

describe('extractSkills: guarded aliases in genuine use', () => {
  it.each([
    ['Go after a preposition', 'Services are written in Go.', 'Go'],
    ['Go in a language list', 'Languages: Python, Go, Rust.', 'Go'],
    ['Go before a role noun', 'Go developers wanted for the platform team.', 'Go'],
    ['Go with a purpose clause', 'Experience in Go to build concurrent services.', 'Go'],
    ['Swift for iOS', 'Build iOS apps in Swift.', 'Swift'],
    ['Swift before a role noun', 'Swift engineers with Xcode experience.', 'Swift'],
    ['REST before api', 'Design and build REST APIs.', 'REST'],
    ['REST as restful', 'RESTful services behind a gateway.', 'REST'],
    ['Express after Node', 'Node.js with Express and Fastify.', 'Express'],
    ['Express before framework', 'The Express framework powers our API.', 'Express'],
    ['node after a preposition', 'Backend experience in Node and React.', 'Node.js'],
    ['node before a role noun', 'Node engineers wanted.', 'Node.js'],
    ['agents after AI', 'Building AI agents with tool use.', 'AI Agents'],
    ['bare Lambda in an AWS list', 'Deployed to AWS using Lambda, DynamoDB and SQS.', 'Lambda'],
    ['Lambda on its own', 'You will own our Lambda estate.', 'Lambda'],
  ])('%s is recognised', (_label, text, expected) => {
    expect(extractSkills(text)).toContain(expected);
  });

  it('separates the skill from the English word in one text', () => {
    const text =
      'We write our backend in Go. You will go the extra mile, and the rest of the team ' +
      'builds REST APIs with Express. Express yourself freely.';
    expect(extractSkills(text)).toEqual(['Express', 'Go', 'REST']);
  });

  it.each([
    ['a Java lambda expression', 'Comfortable with lambda expressions and streams.'],
    ['lambda calculus', 'A background in lambda calculus is welcome.'],
    ['lambda architecture', 'We moved off a lambda architecture last year.'],
  ])('a denial-only guard rejects %s', (_label, text) => {
    expect(extractSkills(text)).not.toContain('Lambda');
  });

  it('does not let one sentence veto the previous sentence', () => {
    // The guard window must stop at the full stop, or "yourself" in the second
    // sentence would reject the framework in the first.
    expect(extractSkills('Our API is built with Express. Express yourself freely.')).toEqual([
      'Express',
    ]);
  });

  it('short-circuits a guard once an unguarded alias has matched', () => {
    // "Golang" is unambiguous, so the bare "go" occurrences need no adjudicating.
    expect(extractSkills('Golang shop. Time to go home.')).toEqual(['Go']);
  });
});

describe('extractSkills: GitHub, which is an alias of Git', () => {
  it('counts a repository host as Git', () => {
    expect(extractSkills('We host our code on GitHub.')).toContain('Git');
    expect(extractSkills('Our repos live on GitLab.')).toContain('Git');
  });

  it('does not count GitHub Copilot as version control', () => {
    // Found in a real Twilio advert: "AI coding assistants (GitHub Copilot,
    // Anthropic Claude, or internal LLMs)" was being counted as Git experience.
    expect(extractSkills('Experience with GitHub Copilot and other AI assistants.')).not.toContain(
      'Git',
    );
    expect(
      extractSkills('Drive adoption of GitHub Copilot, Anthropic Claude, or internal LLMs.'),
    ).not.toContain('Git');
  });

  it('still recognises GitHub Actions as its own skill', () => {
    expect(extractSkills('CI runs on GitHub Actions.')).toContain('GitHub Actions');
  });
});

describe('extractSkills: edge cases', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty string', ''],
    ['whitespace only', '   \n\t  '],
    ['a number', 42],
    ['an object', {}],
  ])('returns an empty array for %s', (_label, value) => {
    expect(extractSkills(/** @type {never} */ (value))).toEqual([]);
  });

  it('finds nothing in text with no skills', () => {
    expect(extractSkills('We are looking for a friendly person who loves customers.')).toEqual([]);
  });

  it('is case-insensitive', () => {
    expect(extractSkills('REACT and NODE.JS and aws')).toEqual(['AWS', 'Node.js', 'React']);
  });

  it('handles typographic punctuation and non-breaking spaces', () => {
    expect(extractSkills('React\u00A0\u2014\u00A0Node.js \u2013 AWS')).toEqual([
      'AWS',
      'Node.js',
      'React',
    ]);
  });

  it('matches across line breaks in multi-word skills', () => {
    expect(extractSkills('Experience with spring\nboot services')).toContain('Spring Boot');
  });

  it('matches skills at the very start and end of the text', () => {
    expect(extractSkills('React')).toEqual(['React']);
    expect(extractSkills('We use React')).toEqual(['React']);
  });

  it('is not confused by repeated punctuation', () => {
    expect(extractSkills('Stack: React / Node.js / AWS -- all of it!')).toEqual([
      'AWS',
      'Node.js',
      'React',
    ]);
  });

  it('accepts a caller-supplied dictionary', () => {
    const custom = compileDictionary({
      version: 1,
      skills: [{ canonical: 'Cobol', category: 'language', aliases: ['cobol'] }],
    });
    expect(extractSkills('COBOL and React', { dictionary: custom })).toEqual(['Cobol']);
  });

  it('scans a realistic full-length description without choking', () => {
    const description = `
      We are hiring a Senior Fullstack Engineer in Bengaluru.
      You will build React and TypeScript interfaces on top of Node.js services,
      deployed to AWS using Lambda, DynamoDB, SQS and S3, defined in Terraform.
      Our CI/CD runs on GitHub Actions with Playwright smoke tests.
      Experience with PostgreSQL, Redis and Kafka is a plus, as is exposure to
      LLMs, RAG pipelines and Bedrock. You will mentor engineers and own system design.
    `.repeat(6);
    const start = performance.now();
    const skills = extractSkills(description);
    expect(performance.now() - start).toBeLessThan(250);
    expect(skills).toEqual(
      expect.arrayContaining([
        'AWS',
        'Bedrock',
        'CI/CD',
        'DynamoDB',
        'GitHub Actions',
        'Kafka',
        'LLM',
        'Lambda',
        'Mentoring',
        'Node.js',
        'Playwright',
        'PostgreSQL',
        'RAG',
        'React',
        'Redis',
        'S3',
        'SQS',
        'System Design',
        'Terraform',
        'TypeScript',
      ]),
    );
  });
});
