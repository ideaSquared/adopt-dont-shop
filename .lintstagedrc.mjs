// ADS-905: lint-staged config extracted from package.json so the lint step
// can use the function form (not expressible in package.json's plain JSON).
//
// Lint runs through `turbo run lint`, so only the packages a commit touches
// are linted (turbo's package graph and cache), with the same root
// `.oxlintrc.json` CI uses.
export default {
  '**/*.{ts,tsx}': files => [
    `prettier --write ${files.map(f => JSON.stringify(f)).join(' ')}`,
    // No surrounding quotes: lint-staged (string-argv + tinyexec) spawns this
    // command without a shell, so quotes are never stripped and are passed
    // to turbo literally (`--filter='"...[HEAD]"'`), breaking every
    // pre-commit run. No shell also means no glob risk from `[HEAD]`, so the
    // quotes were unnecessary as well as broken.
    'pnpm exec turbo run lint --filter=...[HEAD] --continue',
  ],
  '**/*.{js,mjs,jsx,json,md,css}': ['prettier --write'],
};
