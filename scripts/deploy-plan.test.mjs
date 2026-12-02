import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { IMAGES } from './image-keys.mjs';
import { callGraph, encodePlan, rollbackSet, transitiveCallers, tiers } from './deploy-plan.mjs';

// a calls b, b calls c, c and d call each other (a cycle), e calls nothing.
const GRAPH = {
  a: ['b'],
  b: ['c'],
  c: ['d'],
  d: ['c'],
  e: [],
};

describe('tiers', () => {
  it('puts every server before the images that call it', () => {
    expect(tiers(GRAPH)).toEqual([['c', 'd', 'e'], ['b'], ['a']]);
  });

  it('keeps images that call each other in the same tier', () => {
    const tier = tiers(GRAPH).find(t => t.includes('c'));
    expect(tier).toContain('d');
  });
});

describe('transitiveCallers', () => {
  it('lists everything that calls an image, directly or through another image', () => {
    expect(transitiveCallers(GRAPH)).toMatchObject({
      c: ['a', 'b', 'd'],
      b: ['a'],
      a: [],
      e: [],
    });
  });
});

describe('rollbackSet', () => {
  const callers = transitiveCallers(GRAPH);

  it('rolls back the failed image and the callers changed in this deploy', () => {
    expect(rollbackSet('c', callers, ['a', 'c', 'e'])).toEqual(['a', 'c']);
  });

  it('leaves unchanged callers and unrelated images alone', () => {
    expect(rollbackSet('b', callers, ['b', 'e'])).toEqual(['b']);
  });
});

describe('encodePlan', () => {
  it('writes tiers and callers in a shape bash can split', () => {
    expect(encodePlan(GRAPH)).toEqual({
      tiers: 'c d e|b|a',
      callers: 'a=;b=a;c=a,b,d;d=a,b,c;e=',
    });
  });
});

describe('the real call graph', () => {
  const graph = callGraph(join(import.meta.dirname, '..'));
  const order = tiers(graph);
  const tierOf = image => order.findIndex(t => t.includes(image));

  it('places every deployable image exactly once', () => {
    expect(order.flat().sort()).toEqual([...IMAGES].sort());
  });

  it('ships the gateway after every service it calls, and the apps after the gateway', () => {
    graph['service-gateway'].forEach(callee =>
      expect(tierOf(callee)).toBeLessThan(tierOf('service-gateway'))
    );
    expect(tierOf('app-client')).toBeGreaterThan(tierOf('service-gateway'));
  });

  it('rolls the staging-only simulator out after the gateway, on staging only', () => {
    const staging = tiers(callGraph(join(import.meta.dirname, '..'), 'staging'));
    const stagingTierOf = image => staging.findIndex(t => t.includes(image));
    expect(stagingTierOf('app-dev')).toBeGreaterThan(stagingTierOf('service-gateway'));
    expect(order.flat()).not.toContain('app-dev');
  });

  it('reads service-to-service calls from the source', () => {
    expect(graph['service-notifications']).toEqual(
      expect.arrayContaining(['service-auth', 'service-rescue'])
    );
  });
});
