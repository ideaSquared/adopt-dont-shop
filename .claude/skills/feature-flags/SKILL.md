---
name: feature-flags
description: >
  How to gate code with Statsig feature flags via lib.feature-flags. Apply when
  introducing a new feature toggle or A/B test, when tempted to put a setting in
  Statsig, or when working with useFeatureGate.
---

# Feature Flags (Statsig via lib.feature-flags)

Feature flags are managed through **Statsig**, accessed via
`@adopt-dont-shop/lib.feature-flags`. The library provides the shared
`StatsigWrapper` provider and one hook, `useFeatureGate`.

The backend-managed feature flag system was removed — Statsig is the only path.

**Three gates are read today**, all in app.client: `adopter_check_in_page`, the
rollout of the adopter check-in page (`/check-ins/:checkInId`),
`rescue_recruitment_forms`, the rollout of the foster and volunteer forms on
rescue pages (`/rescues/:id/apply/:kind`), and `visit_self_booking`, the rollout
of adopters booking their own visits on `/applications/:id`. No app reads a dynamic config. A
missing client key or an empty Statsig project hides all three and changes nothing
else a visitor sees.

## Code first, Statsig only when needed

A value that does not need to change without a deploy belongs in code: a
constant, the gateway's config, or a database setting. Add a Statsig gate only
for a feature you must switch on or off without deploying (a staged rollout, a
kill switch for a risky feature, an experiment), and remove it once that is over.

Statsig is not a settings store. The old `application_settings`,
`system_settings` and `moderation_settings` dynamic configs were only displayed
on an admin page and enforced by nothing, and they were removed for that reason.

## useFeatureGate

`useFeatureGate(name)` returns `{ value: boolean }`. **Destructure it**:
`const x = useFeatureGate(...)` is always truthy, so the gate reads as
permanently on.

```typescript
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';

// One constant per gate, next to the feature, so a typo cannot silently read false.
const SEARCH_V2_GATE = 'search_v2';

const PetSearchEntry = () => {
  const { value: searchV2 } = useFeatureGate(SEARCH_V2_GATE);
  return searchV2 ? <SearchV2 /> : <LegacySearch />;
};
```

A gate that does not exist in Statsig, a missing client key and the moment
before the SDK has loaded all read as `false`.

When adding a gate:

1. Create it in the Statsig project for each environment (staging and
   production are separate projects).
2. Reference it through one named constant in the code.
3. Plan its removal: note in the PR when the rollout ends.

## Flag patterns

### Simple toggle

```typescript
const { value: showCenter } = useFeatureGate(NOTIFICATION_CENTER_GATE);
return showCenter ? <NotificationCenter /> : null;
```

### Gated route

```typescript
import { Navigate } from 'react-router';

const ReportsRoute = () => {
  const { value: enabled } = useFeatureGate(REPORTS_V2_GATE);
  if (!enabled) return <Navigate to="/dashboard" replace />;
  return <ReportsV2Page />;
};
```

### Gated server call

Don't roll your own backend gate — pass the flag to the API and let the backend
decide:

```typescript
const { value: includeBeta } = useFeatureGate(BETA_LISTINGS_GATE);
const { data } = usePets({ ...filters, beta: includeBeta });
```

The backend should accept the parameter and act on it. Backend code MUST NOT
re-check Statsig — only the frontend evaluates user-targeted gates.

## Fallback safety

Every flag check needs a safe default. Ask: "if Statsig is down, what should
the user see?" — usually the existing behaviour, not the new one. Frame gates as
"show the new thing", never "hide the new thing", so `false` is the safe state:

```typescript
// GOOD — feature is off when the SDK is down or slow
const { value: showBeta } = useFeatureGate(SHOW_BETA_GATE);
return showBeta ? <Experimental /> : <Stable />;

// BAD — an outage shows experimental UI to everyone
const { value: hideBeta } = useFeatureGate(HIDE_BETA_GATE);
return hideBeta ? <Stable /> : <Experimental />;
```

## Don't gate forever

Once a feature is fully rolled out:

1. Remove the gate and the losing branch from the code
2. Archive the gate in Statsig

Leftover flags create dead code paths, confuse developers, and the gated branch
drifts from the code around it.

## What NOT to flag

- Permission/auth decisions — those are RBAC, not feature flags
- Schema/validation rules — those are versioned, not flagged
- Settings and limits — those are code or config, not flags
- Anything that needs server-side enforcement — flags are advisory, not security
- Maintenance mode — use the gateway's file switch (`docs/runbooks/maintenance-mode.md`)

If a user shouldn't be able to do something, the backend RBAC must enforce it
(see the `permissions-frontend` and field-permissions skills). A frontend flag
is bypassable.

## Testing flagged code

Mock the hook in tests and test both branches — the off branch is the rollback
path:

```typescript
vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({ useFeatureGate: vi.fn() }));

import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';

it('renders legacy when flag off', () => {
  vi.mocked(useFeatureGate).mockReturnValue({ value: false });
  renderWithProviders(<PetSearchEntry />);
  expect(screen.getByTestId('legacy-search')).toBeInTheDocument();
});

it('renders v2 when flag on', () => {
  vi.mocked(useFeatureGate).mockReturnValue({ value: true });
  renderWithProviders(<PetSearchEntry />);
  expect(screen.getByTestId('search-v2')).toBeInTheDocument();
});
```

## Common mistakes

- Putting a setting in Statsig instead of code → nothing enforces it, and it drifts
- Repeating a gate's name as a string literal → a typo silently reads false
- Defaulting to the new behaviour when Statsig is down → outage = experimental
  UI for everyone
- Backend re-evaluating the same gate → frontend evaluates, server accepts a parameter
- Flag left in code after full rollout → dead code, confused readers
- Using flags for permission gates → bypassable, use RBAC instead
- Not destructuring `useFeatureGate` — `{ value }`, never the bare object

Canonical doc: [`packages/lib.feature-flags/README.md`](../../../packages/lib.feature-flags/README.md).
