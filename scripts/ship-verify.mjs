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
// reused. workflow_dispatch can only target a branch, so a run can be started only while the commit
// is still main's head. If main moves on before every workflow has a run on this commit, this stops
// without deploying and the newer commit's own Ship run deploys. Once they all have one, a newer
// push no longer matters: this commit is verified and deployed, and the newer one follows in the
// next run. (Giving up whenever main moved meant nothing deployed while merges kept landing.)
//
// CI and Docker are started with `base`, the commit live on staging, so they verify what merged
// since the last deploy and skip what that range cannot affect (a docs-only range skips the E2E
// suite, the image builds and the stack boot). Without a usable base they run everything.
//
// Env: GITHUB_REPOSITORY, GITHUB_SHA, GH_TOKEN (actions: write), SHIP_VERIFY_MINUTES (default 90).

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The workflows behind ship.yaml's `checks`.
export const WORKFLOWS = ['ci.yml', 'docker.yml', 'schema-equivalence.yml', 'lib-test-guard.yml'];

// The ones that take `base`.
const RANGE_AWARE = ['ci.yml', 'docker.yml'];

const BRANCH = 'main';
const BASE_ENVIRONMENT = 'staging';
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
  const missing = workflows.filter(workflow => states[workflow] === 'missing');
  // A run can no longer be started on this commit (or one just started landed on the newer one).
  if (missing.length > 0 && !isHead) return { action: 'superseded' };
  const toStart = missing.filter(workflow => !dispatched.includes(workflow));
  if (toStart.length > 0) return { action: 'dispatch', workflows: toStart };
  return { action: 'wait' };
};

// `deployments` is an environment's deployments, newest first, each with its latest status' state.
// A deployment a newer one replaced is `inactive`, so the first `success` is what is live.
export const liveSha = deployments =>
  deployments.find(deployment => deployment.state === 'success')?.sha;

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

// The commit live on staging, when this commit is ahead of it; undefined (verify everything) in
// any doubt.
const baseFor = async sha => {
  try {
    const deployments = await api(`/deployments?environment=${BASE_ENVIRONMENT}&per_page=10`);
    const states = await Promise.all(
      deployments.map(async ({ id, sha: deployed }) => ({
        sha: deployed,
        state: (await api(`/deployments/${id}/statuses?per_page=1`))[0]?.state,
      }))
    );
    const live = liveSha(states);
    if (live === undefined) return undefined;
    const { status } = await api(`/compare/${live}...${sha}`);
    return status === 'ahead' ? live : undefined;
  } catch (error) {
    console.warn(`Could not find the commit live on ${BASE_ENVIRONMENT}: ${error.message}`);
    return undefined;
  }
};

const start = (workflow, base) =>
  api(`/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({
      ref: BRANCH,
      ...(base !== undefined && RANGE_AWARE.includes(workflow) ? { inputs: { base } } : {}),
    }),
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

  const base = await baseFor(sha);
  console.log(
    base === undefined
      ? 'No usable deployed commit to diff against: verifying everything.'
      : `Verifying what changed since ${base.slice(0, 7)}, live on ${BASE_ENVIRONMENT}.`
  );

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
      await Promise.all(step.workflows.map(workflow => start(workflow, base)));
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
