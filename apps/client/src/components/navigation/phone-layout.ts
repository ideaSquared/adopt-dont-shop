import { media } from '@adopt-dont-shop/lib.components/theme';

// The compact "phone" layout (bottom tab bar, short navbar) applies to narrow screens and also to
// a phone held sideways, which is wider than `md` but only about 390px high.
export const phoneLayout = `${media.down('md')}, screen and (max-height: 500px) and (orientation: landscape)`;
