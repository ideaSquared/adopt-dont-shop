#!/usr/bin/env node
// Lets docker.yml skip re-booting the production stack when ship.yml verifies a commit that changed
// nothing an image or the smoke test is made from (docs, CI scripts, other workflows, ...) since the
// commit live on staging. Such a commit's images would be byte-for-byte that commit's, so its
// production smoke test passing still holds. (Copying unchanged images to the new commit's tag is scripts/image-keys.mjs's job.)
//
//   node scripts/smoke-reuse.mjs decide   writes reuse=true|false to GITHUB_OUTPUT
//
// It also lets a full run build each service image once. After the smoke test passes, the smoke job
// pushes the images it built and booted as service-<name>:<SHA>-candidate; once the Trivy scans have
// also passed, the publish job promotes them to service-<name>:<SHA> and signs them, instead of
// building them again. A candidate tag is never deployable: deploy.yml only pulls :<SHA> with a valid
// signature. Services the smoke job reused by content key (unchanged inputs) have no candidate.
//
//   node scripts/smoke-reuse.mjs push-candidates   tags and pushes service-<name>:smoke as :<SHA>-candidate for
//                                                  each BUILT_SERVICES image ('all' or unset: all 12) and outputs the
//                                                  pushed digests (candidate_refs)
//   node scripts/smoke-reuse.mjs promote           copies the digests (CANDIDATE_REFS) of the MISSING_SERVICES
//                                                  images that have one to :<SHA>, writes them to REFS_FILE to
//                                                  sign and outputs the promoted images (promoted)
//   node scripts/smoke-reuse.mjs targets           bakes MISSING (JSON list) minus PROMOTED (space-separated):
//                                                  outputs targets (comma-separated bake targets) and promoted
//
// Any doubt (an image or smoke input changed, the previous smoke test did not pass, a failed lookup)
// means the full build and boot, never a skipped one.

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Same list as the `services` target in docker-bake.hcl (a test keeps them in step).
export const SERVICES = [
  'gateway',
  'auth',
  'notifications',
  'pets',
  'rescue',
  'applications',
  'chat',
  'moderation',
  'matching',
  'audit',
  'cms',
  'ops',
];

const SMOKE_CHECK = 'Production Image Smoke (boot)';
const PREFIX = 'ghcr.io/ideasquared/adopt-dont-shop';

const short = sha => sha.slice(0, 7);

export const reuseDecision = ({ event, ref, imageChanged, deployChanged, before, checkRuns }) => {
  if (event !== 'workflow_dispatch' || ref !== 'refs/heads/main') {
    return { reuse: false, reason: 'not a deploy run on main: running the full smoke test' };
  }
  if (imageChanged === 'true' || deployChanged === 'true') {
    return {
      reuse: false,
      reason: 'an image or smoke-test input changed: running the full smoke test',
    };
  }
  if (!before || /^0+$/.test(before)) {
    return { reuse: false, reason: 'no deployed commit to reuse: running the full smoke test' };
  }
  const latest = checkRuns?.check_runs?.[0];
  if (latest?.status !== 'completed' || latest.conclusion !== 'success') {
    return {
      reuse: false,
      reason: `the smoke test did not pass on ${short(before)}: running the full smoke test`,
    };
  }
  return {
    reuse: true,
    reason: `no image or smoke-test input changed since ${short(before)}, whose smoke test passed: reusing it`,
  };
};

export const retagPairs = ({ prefix = PREFIX, from, to, services = SERVICES }) =>
  services.map(svc => ({
    src: `${prefix}/service-${svc}:${from}`,
    dst: `${prefix}/service-${svc}:${to}`,
  }));

// `repo/image:tag` or `repo/image@digest` without the tag or digest (a registry port is not a tag).
const imageOf = ref => {
  const at = ref.indexOf('@');
  if (at !== -1) return ref.slice(0, at);
  const colon = ref.lastIndexOf(':');
  return colon > ref.lastIndexOf('/') ? ref.slice(0, colon) : ref;
};

const DIGEST_REF = /@sha256:[0-9a-f]+$/;

// The immutable `image@digest` docker recorded when it pushed `taggedRef` (from `docker inspect`'s RepoDigests).
export const pushedDigestRef = (repoDigests, taggedRef) => {
  const image = imageOf(taggedRef);
  const ref = repoDigests.find(d => imageOf(d) === image && DIGEST_REF.test(d));
  if (ref === undefined) throw new Error(`no pushed digest for ${taggedRef}`);
  return ref;
};

// Promote each tested digest to `image:<sha>` and sign that same digest. A tag is never a source: a tag can be
// moved after the smoke test, a digest cannot.
export const promotionPlan = (testedRefs, sha, services = SERVICES) =>
  services.map(svc => {
    const ref = testedRefs.find(r => imageOf(r).endsWith(`/service-${svc}`));
    if (ref === undefined || !DIGEST_REF.test(ref)) {
      throw new Error(`no tested digest for service-${svc}`);
    }
    return { src: ref, dst: `${imageOf(ref)}:${sha}`, sign: ref };
  });

const fetchCheckRuns = async ({ repo, sha, token }) => {
  const url = `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(SMOKE_CHECK)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  return res.ok ? res.json() : undefined;
};

const writeOutput = line => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
};

const decide = async () => {
  const env = process.env;
  const needsLookup = env.IMAGE_CHANGED !== 'true' && env.DEPLOY_CHANGED !== 'true' && env.BEFORE;
  const checkRuns = needsLookup
    ? await fetchCheckRuns({
        repo: env.GITHUB_REPOSITORY,
        sha: env.BEFORE,
        token: env.GH_TOKEN,
      }).catch(() => undefined)
    : undefined;
  const { reuse, reason } = reuseDecision({
    event: env.EVENT,
    ref: env.REF,
    imageChanged: env.IMAGE_CHANGED,
    deployChanged: env.DEPLOY_CHANGED,
    before: env.BEFORE,
    checkRuns,
  });
  console.log(reason);
  writeOutput(`reuse=${reuse}`);
};

// `service-auth service-pets` -> ['auth', 'pets'] (unset or 'all' -> all 12).
export const servicesFrom = list =>
  list === undefined || list === 'all'
    ? SERVICES
    : list
        .split(/\s+/)
        .map(image => image.replace(/^service-/, ''))
        .filter(svc => SERVICES.includes(svc));

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

const pushCandidates = () => {
  const refs = retagPairs({
    from: 'smoke',
    to: `${process.env.SHA}-candidate`,
    services: servicesFrom(process.env.BUILT_SERVICES),
  }).map(({ src, dst }) => {
    console.log(`${src} -> ${dst}`);
    run('docker', ['tag', src, dst]);
    run('docker', ['push', dst]);
    const repoDigests = JSON.parse(
      execFileSync('docker', ['inspect', '--format', '{{json .RepoDigests}}', dst], {
        encoding: 'utf8',
      })
    );
    return pushedDigestRef(repoDigests, dst);
  });
  writeOutput(`candidate_refs=${JSON.stringify(refs)}`);
  writeOutput('candidates=true');
};

const promote = () => {
  const tested = JSON.parse(process.env.CANDIDATE_REFS ?? '[]');
  const withCandidate = servicesFrom(process.env.MISSING_SERVICES ?? '').filter(svc =>
    tested.some(r => imageOf(r).endsWith(`/service-${svc}`))
  );
  const plan = promotionPlan(tested, process.env.SHA, withCandidate);
  plan.forEach(({ src, dst }) => {
    console.log(`${src} -> ${dst}`);
    run('docker', ['buildx', 'imagetools', 'create', '--tag', dst, src]);
  });
  writeFileSync(process.env.REFS_FILE, plan.map(p => `${p.sign}\n`).join(''));
  writeOutput(`promoted=${withCandidate.map(svc => `service-${svc}`).join(' ')}`);
};

// The bake targets for the images still missing after the promotion: a promoted image is signed from
// the promotion's refs, so baking it as well would push and sign it twice. Names match whole words.
export const buildTargets = (missing, promoted) => {
  const done = promoted.split(/\s+/).filter(Boolean);
  return missing
    .filter(name => !done.includes(name))
    .map(name => (name.startsWith('app-') ? `release-${name}` : name));
};

const targets = () => {
  const promoted = process.env.PROMOTED ?? '';
  const build = buildTargets(JSON.parse(process.env.MISSING ?? '[]'), promoted).join(',');
  console.log(`Building: ${build || 'nothing'}`);
  writeOutput(`targets=${build}`);
  writeOutput(`promoted=${promoted}`);
};

const MODES = { decide, 'push-candidates': pushCandidates, promote, targets };

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = MODES[process.argv[2]];
  if (mode === undefined) {
    console.error(`usage: smoke-reuse.mjs ${Object.keys(MODES).join('|')}`);
    process.exit(2);
  }
  await mode();
}
