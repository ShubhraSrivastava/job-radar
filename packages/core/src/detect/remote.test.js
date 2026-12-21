// @ts-check

import { describe, expect, it } from 'vitest';

import { detectRemote } from './remote.js';

describe('detectRemote: remote', () => {
  it.each([
    ['remote in the title', { title: 'Remote Backend Engineer', location: 'India' }],
    ['remote in the location', { title: 'Backend Engineer', location: 'Remote, India' }],
    ['remote-first in the body', { location: 'Pune', description: 'We are remote-first.' }],
    ['work from home', { location: 'Pune', description: 'Work from home is supported.' }],
    ['wfh', { location: 'Pune', description: 'WFH allowed on request.' }],
    ['work from anywhere', { location: 'Pune', description: 'Work from anywhere in the world.' }],
    ['anywhere in india', { location: 'India', description: 'Hire from anywhere in India.' }],
    ['distributed team', { location: 'Pune', description: 'We are a distributed team.' }],
    ['telecommute', { location: 'Pune', description: 'Telecommute friendly.' }],
  ])('%s', (_label, input) => {
    expect(detectRemote(input)).toBe(true);
  });
});

describe('detectRemote: not remote', () => {
  it.each([
    ['hybrid', { location: 'Bengaluru', description: 'Hybrid working model.' }],
    ['days in office', { location: 'Bengaluru', description: '3 days a week from office.' }],
    ['on-site', { location: 'Hyderabad', description: 'This is an on-site role.' }],
    ['onsite, unhyphenated', { location: 'Hyderabad', description: 'Onsite position.' }],
    ['in-office', { location: 'Gurgaon', description: 'In-office culture.' }],
    ['work from office', { location: 'Noida', description: 'Work from office required.' }],
    ['wfo', { location: 'Noida', description: 'WFO mandatory.' }],
    ['in person', { location: 'Chennai', description: 'Collaboration happens in person.' }],
  ])('%s', (_label, input) => {
    expect(detectRemote(input)).toBe(false);
  });

  it.each([
    ['this is not a remote role', 'This is not a remote role.'],
    ['not remote', 'The position is not remote.'],
    ['not a fully remote role', 'It is not a fully remote role.'],
    ['no remote', 'No remote work available.'],
    ['remote work is not', 'Remote work is not offered for this team.'],
  ])('an explicit denial wins: %s', (_label, description) => {
    expect(detectRemote({ location: 'Remote', description })).toBe(false);
  });
});

describe('detectRemote: unknown', () => {
  it.each([
    ['nothing is said', { title: 'Backend Engineer', location: 'Delhi NCR' }],
    ['no fields at all', {}],
    ['empty strings', { title: '', location: '', description: '' }],
    ['null fields', { title: null, location: null, description: null }],
  ])('%s', (_label, input) => {
    expect(detectRemote(input)).toBeNull();
  });

  it('does not read "remote" out of a longer word', () => {
    expect(
      detectRemote({ location: 'Pune', description: 'Operate a remotely piloted fleet.' }),
    ).toBeNull();
  });
});

describe('detectRemote: contradictions', () => {
  it('trusts a remote location over office boilerplate in the body', () => {
    expect(
      detectRemote({
        title: 'Backend Engineer',
        location: 'Remote',
        description: 'We also have a lovely Bengaluru office; hybrid is available if you prefer.',
      }),
    ).toBe(true);
  });

  it('treats a city location plus hybrid language as not remote', () => {
    expect(
      detectRemote({
        location: 'Bengaluru',
        description: 'Remote-friendly during onboarding, then hybrid.',
      }),
    ).toBe(false);
  });

  it('lets a denial override even a remote location and title', () => {
    expect(
      detectRemote({
        title: 'Remote Engineer',
        location: 'Remote',
        description: 'Correction: this is not a remote role.',
      }),
    ).toBe(false);
  });

  it('does not call a role remote when the headline itself says onsite', () => {
    expect(detectRemote({ title: 'Engineer (Onsite)', location: 'Remote hiring team' })).toBe(
      false,
    );
  });
});
