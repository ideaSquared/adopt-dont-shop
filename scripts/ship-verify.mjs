#!/usr/bin/env node
// ship.yml's "verify this commit, then deploy it" step. A deploy checks the one commit it is about
// to ship: this starts CI, Docker, Schema Equivalence and Lib Test Guard on main's head (the checks
// in ship.yaml) and waits for all four, so the full E2E suite and the production image smoke test
// run once per deploy, however many pull requests merged since the last one. ship.yml's concurrency
// group keeps one deploy running and one queued, so merges that land meanwhile share the next run.
//
//   node scripts/ship-verify.mjs   writes verified=true|false to GITHUB_OUTPUT
//
// A workflow is started only when the commit has no run of it yet: a run that already passed (a
// redeploy) or is still going (Schema Equivalence and Lib Test Guard also run on the push) is
// reused. workflow_dispatch can only target a branch, so runs are started only while the commit is
// still main's head; once main has moved on, this stops without deploying and the newer commit's
// own Ship run deploys.
//
// Env: GITHUB_REPOSITORY, GITHUB_SHA, GH_TOKEN (actions: write), SHIP_VERIFY_MINUTES (default 90).

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The workflows behind ship.yaml's `checks`.
export const WORKFLOWS = ['ci.yml', 'docker.yml', 'schema-equivalence.yml', 'lib-test-guard.yml'];

const BRANCH = 'main';
const POLL_MS = 30_000;

// `runs` is one workflow's runs on the commit, newest first.
export const runState = runs => {
  const latest = runs[0];
  if (latest === undefined) return 'missing';
  if (latest.status !== 'completed') return 'running';
  if (latest.conclusion === 'success') return 'passed';
  // A push run cancelled while queued (a newer push took its place) never ran, so start one. A
  // cancelled run that this step, or a person, started is a result.
  if (latest.conclusion === 'cancelled' && latest.event === 'push') return 'missing';
  return 'failed';
};

// `states` maps workflow file to its runState; `dispatched` is the workflows this run already started.
export const nextStep = ({ states, dispatched, isHead }) => {
  const workflows = Object.keys(states);
  const failed = workflows.filter(workflow => states[workflow] === 'failed');
  if (failed.length > 0) return { action: 'fail', workflows: failed };
  if (workflows.every(workflow => states[workflow] === 'passed')) return { action: 'deploy' };
  if (!isHead) return { action: 'superseded' };
  const toStart = workflows.filter(
    workflow => states[workflow] === 'missing' && !dispatched.includes(workflow)
  );
  if (toStart.length > 0) return { action: 'dispatch', workflows: toStart };
  return { action: 'wait' };
};

const api = async (path, init = {}) => {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${res.status}`);
  return res.status === 204 ? undefined : res.json();
};

const runsOf = async (workflow, sha) =>
  (await api(`/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=${BRANCH}&per_page=5`))
    .workflow_runs;

const headOf = async () => (await api(`/git/ref/heads/${BRANCH}`)).object.sha;

const start = workflow =>
  api(`/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: BRANCH }),
  });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const finish = verified => {
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `verified=${verified}\n`);
};

const main = async () => {
  const sha = process.env.GITHUB_SHA;
  const short = sha.slice(0, 7);
  const deadline = Date.now() + Number(process.env.SHIP_VERIFY_MINUTES ?? 90) * 60_000;

  const poll = async dispatched => {
    const [head, ...runs] = await Promise.all([
      headOf(),
      ...WORKFLOWS.map(workflow => runsOf(workflow, sha)),
    ]);
    const states = Object.fromEntries(
      WORKFLOWS.map((workflow, i) => [workflow, runState(runs[i])])
    );
    const step = nextStep({ states, dispatched, isHead: head === sha });

    if (step.action === 'deploy') {
      console.log(`Every check passed on ${short}.`);
      return true;
    }
    if (step.action === 'superseded') {
      console.log(
        `${short} is no longer ${BRANCH}'s head (${head.slice(0, 7)}); not deploying it. The newer commit's Ship run deploys.`
      );
      return false;
    }
    if (step.action === 'fail') {
      throw new Error(
        `${step.workflows.join(', ')} did not pass on ${short}. Fix the code, or re-run the failed workflow and then re-run this one.`
      );
    }
    if (Date.now() > deadline) {
      throw new Error(`The checks on ${short} did not finish in time: ${JSON.stringify(states)}`);
    }
    if (step.action === 'dispatch') {
      console.log(`Starting ${step.workflows.join(', ')} on ${short}.`);
      await Promise.all(step.workflows.map(start));
      await sleep(POLL_MS);
      return poll([...dispatched, ...step.workflows]);
    }
    console.log(`Waiting: ${JSON.stringify(states)}`);
    await sleep(POLL_MS);
    return poll(dispatched);
  };

  finish(await poll([]));
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch(error => {
    console.error(`::error title=Deploy blocked::${error.message}`);
    process.exit(1);
  });
}
