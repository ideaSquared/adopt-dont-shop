import baseConfig from '@adopt-dont-shop/eslint-config-base';

export default [
  ...baseConfig,
  // openapi-typescript output (`pnpm openapi:generate`), committed verbatim.
  { ignores: ['src/generated/'] },
];
