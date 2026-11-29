# Statsig Feature Flags Integration

This document explains how to use Statsig feature flags directly in your React components.

## Preferred hook: `useFeatureGate`

For a simple on/off gate, use `useFeatureGate` from `@adopt-dont-shop/lib.feature-flags`. **It
returns an object `{ value: boolean }`, not a bare boolean** — destructure it, or the gate reads as
permanently on:

```tsx
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';

function MyComponent() {
  const { value: enabled } = useFeatureGate('search_v2');
  return enabled ? <SearchV2 /> : <LegacySearch />;
}
```

Use the `useStatsig` hook below only as the imperative escape hatch — when you also need to log
events or fetch experiments alongside a gate check.

## Quick Start

### 1. Import the hook

```tsx
import { useStatsig } from '@/hooks/useStatsig';
```

### 2. Use feature gates

```tsx
function MyComponent() {
  const { checkGate, logEvent } = useStatsig();

  // Check if a feature is enabled
  const showNewFeature = checkGate('new_feature_enabled');

  return (
    <div>
      {showNewFeature && (
        <div>
          <h2>New Feature!</h2>
          <button onClick={() => logEvent('new_feature_used')}>Use Feature</button>
        </div>
      )}
    </div>
  );
}
```

## Available Feature Gates

### Currently Used Gates:

None. No app evaluates a gate or dynamic config today, so a missing client key or an empty Statsig
project changes nothing a visitor sees. Settings that do not change at runtime belong in code, not
Statsig: add a gate only for a feature you need to switch without a deploy, and remove it once the
rollout is done.

### Setting up new gates in Statsig Console:

1. Go to your Statsig console
2. Navigate to "Feature Gates"
3. Create new gates with descriptive names
4. Set targeting rules (user groups, rollout percentage, etc.)
5. Use the gate names in your code with `checkGate()`

## Advanced Usage

### Experiments (A/B Testing)

```tsx
const { getExperiment } = useStatsig();

const buttonExperiment = getExperiment('button_color_test');
const buttonColor = buttonExperiment?.get('color', 'blue') || 'blue';

return <button style={{ backgroundColor: buttonColor }}>Click me</button>;
```

### Dynamic Configuration

No dynamic config is read today. The imperative `useStatsig` form, if one is needed:

```tsx
const { getDynamicConfig } = useStatsig();
const config = getDynamicConfig('some_config');
const value = config?.get('some_key', 10) ?? 10;
```

### Event Logging

```tsx
const { logEvent } = useStatsig();

// Simple event
logEvent('button_clicked');

// Event with value
logEvent('file_uploaded', fileSize);

// Event with metadata
logEvent('feature_used', 1, {
  feature_name: 'pdf_viewer',
  user_type: 'premium',
  file_size: '2.5MB',
});
```

## Best Practices

1. **Use descriptive gate names**: `pdf_viewer_enabled` instead of `feature_1`
2. **Always provide fallbacks**: Use default values for experiments and configs
3. **Log feature usage**: Track when features are used for analytics
4. **Test both states**: Ensure your app works with features on AND off
5. **Group related flags**: Use prefixes like `chat_*`, `admin_*`, etc.

## Examples in the Codebase

None today. Use `useFeatureGate` from `@adopt-dont-shop/lib.feature-flags` for a new gate; the
`useStatsig` hook is the imperative escape hatch for places that need to log events or fetch
experiments alongside a gate check.

## Troubleshooting

- **Gates always return false**: Check if Statsig client is initialized and gates are created in console
- **TypeScript errors**: Make sure you're importing from the correct path
- **Performance concerns**: `checkGate()` calls are cached and optimized by Statsig

For more information, see the [Statsig React documentation](https://docs.statsig.com/client/jsClientSDK).
