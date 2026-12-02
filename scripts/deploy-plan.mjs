#!/usr/bin/env node
// The order deploy.yml rolls images out in, and what rolls back together.
//
// The call graph is read from the source, so it cannot drift: a service calls
// another when its non-test code reads that service's <NAME>_GRPC_URL. The
// frontends call the gateway over HTTP.
//
// Tiers: every image ships after the images it calls (servers before
// clients), so a new client never talks to an old server. Images that call
// each other (a cycle, e.g. pets <-> rescue) share a tier and ship together.
// A proto change must still be backward compatible for the old clients that
// run until their own tier ships; CI's `buf breaking` check enforces that.
//
// Callers: when an image fails its health check, deploy.yml rolls back that
// image and every image that calls it, directly or not, that changed in the
// same deploy (a new caller may depend on the new server's contract).
//
//   ENVIRONMENT=staging node scripts/deploy-plan.mjs   writes tiers= and callers= to GITHUB_OUTPUT
//     tiers   'img img|img|img'           tiers in rollout order, '|'-separated
//     callers 'img=c1,c2;img=;...'        every image's transitive callers

import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { APPS, SERVICES, STAGING_ONLY_APPS } from './image-keys.mjs';

const sourceFiles = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return /\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name) ? [path] : [];
  });

// `environment` adds the staging-only apps on staging; they are not in the production compose file.
export const callGraph = (root, environment) => {
  const services = Object.fromEntries(
    SERVICES.map(svc => {
      const text = sourceFiles(join(root, 'services', svc, 'src'))
        .map(file => readFileSync(file, 'utf8'))
        .join('\n');
      const callees = [...new Set([...text.matchAll(/\b([A-Z]+)_GRPC_URL\b/g)].map(m => m[1]))]
        .map(name => name.toLowerCase())
        .filter(name => name !== svc && SERVICES.includes(name))
        .sort()
        .map(name => `service-${name}`);
      return [`service-${svc}`, callees];
    })
  );
  const apps = Object.fromEntries(
    [...APPS, ...(environment === 'staging' ? STAGING_ONLY_APPS : [])].map(app => [
      `app-${app}`,
      ['service-gateway'],
    ])
  );
  return { ...services, ...apps };
};

// Strongly connected components (Tarjan), so a cycle is treated as one node.
const components = graph => {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const result = [];
  let counter = 0;
  const connect = node => {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    (graph[node] ?? []).forEach(next => {
      if (!index.has(next)) {
        connect(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), index.get(next)));
      }
    });
    if (low.get(node) !== index.get(node)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    result.push(component.sort());
  };
  Object.keys(graph)
    .sort()
    .forEach(node => {
      if (!index.has(node)) connect(node);
    });
  return result;
};

export const tiers = graph => {
  const comps = components(graph);
  const compOf = new Map(comps.flatMap((c, i) => c.map(n => [n, i])));
  const level = new Map();
  // Tarjan emits components callees-first, so each callee's level is known.
  comps.forEach((comp, i) => {
    const callees = comp
      .flatMap(n => graph[n] ?? [])
      .map(n => compOf.get(n))
      .filter(c => c !== i);
    level.set(i, callees.length === 0 ? 0 : 1 + Math.max(...callees.map(c => level.get(c))));
  });
  const depth = Math.max(...level.values());
  return Array.from({ length: depth + 1 }, (_, l) =>
    comps
      .filter((_, i) => level.get(i) === l)
      .flat()
      .sort()
  );
};

export const transitiveCallers = graph => {
  const direct = node =>
    Object.keys(graph).filter(other => other !== node && graph[other].includes(node));
  const walk = (pending, seen) => {
    if (pending.length === 0) return seen;
    const [next, ...rest] = pending;
    const fresh = direct(next).filter(n => !seen.has(n));
    return walk([...rest, ...fresh], new Set([...seen, ...fresh]));
  };
  return Object.fromEntries(
    Object.keys(graph).map(node => [
      node,
      [...walk([node], new Set())].filter(n => n !== node).sort(),
    ])
  );
};

export const rollbackSet = (failed, callers, changed) =>
  [failed, ...callers[failed].filter(c => changed.includes(c))].sort();

export const encodePlan = graph => {
  const callers = transitiveCallers(graph);
  return {
    tiers: tiers(graph)
      .map(t => t.join(' '))
      .join('|'),
    callers: Object.keys(callers)
      .sort()
      .map(node => `${node}=${callers[node].join(',')}`)
      .join(';'),
  };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const plan = encodePlan(callGraph(process.cwd(), process.env.ENVIRONMENT));
  const text = `tiers=${plan.tiers}\ncallers=${plan.callers}\n`;
  process.stdout.write(text);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
}
