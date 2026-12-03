import {
  animations,
  black,
  brand,
  brandDark,
  brandGradient,
  gray,
  primaryGradient,
  typography,
  warmCream,
  warmCreamMuted,
  white,
} from './colors';
import { breakpoints } from './breakpoints';

export type ThemeMode = 'light' | 'normal' | 'dark';

export type Theme = {
  mode: ThemeMode;
  typography: typeof typography;
  animations: typeof animations;
  colors: {
    primary: string;
    primaryHover: string;
    primaryActive: string;
    primaryBgSubtle: string;
    primaryBorderSubtle: string;
    primaryTextEmphasis: string;
    secondary: string;
    secondaryHover: string;
    secondaryActive: string;
    secondaryBgSubtle: string;
    secondaryBorderSubtle: string;
    secondaryTextEmphasis: string;
    success: string;
    successHover: string;
    successActive: string;
    successBgSubtle: string;
    successBorderSubtle: string;
    successTextEmphasis: string;
    danger: string;
    dangerHover: string;
    dangerActive: string;
    dangerBgSubtle: string;
    dangerBorderSubtle: string;
    dangerTextEmphasis: string;
    warning: string;
    warningHover: string;
    warningActive: string;
    warningBgSubtle: string;
    warningBorderSubtle: string;
    warningTextEmphasis: string;
    info: string;
    infoHover: string;
    infoActive: string;
    infoBgSubtle: string;
    infoBorderSubtle: string;
    infoTextEmphasis: string;
    accentPaw: string;
    accentSky: string;
    accentLeaf: string;
    gradientPrimary: string;
    gradientBrand: string;
  };
  // Fixed colours for content over photos, scrims and fixed-colour bands (the
  // client navbar and hero). Identical in every theme: unlike text.inverse,
  // these never flip in dark mode.
  onMedia: {
    text: string;
    textMuted: string;
    surfaceSubtle: string;
    surface: string;
    scrimSubtle: string;
    scrim: string;
    scrimStrong: string;
  };
  // Brand roses that do not flip in dark mode, for fixed-colour bands (the
  // client navbar and hero) where the band itself never changes with the
  // theme. Matches colors.gradientPrimary, which is also fixed.
  brandFixed: {
    primary: string;
    primaryHover: string;
    primaryActive: string;
    primaryDeep: string;
    accentGold: string;
  };
  // Categorical data-series colours for charts. Identical in every theme.
  chart: {
    1: string;
    2: string;
    3: string;
    4: string;
    5: string;
    6: string;
    7: string;
    8: string;
  };
  size: {
    touchTarget: string;
    topNav: string;
    bottomNav: string;
  };
  gray: {
    100: string;
    200: string;
    300: string;
    400: string;
    500: string;
    600: string;
    700: string;
    800: string;
    900: string;
  };
  text: {
    primary: string;
    secondary: string;
    tertiary: string;
    muted: string;
    disabled: string;
    inverse: string;
    link: string;
    linkHover: string;
    danger: string;
    success: string;
    warning: string;
    info: string;
  };
  background: {
    body: string;
    surface: string;
    muted: string;
    inverse: string;
    overlay: string;
    disabled: string;
    danger: string;
    success: string;
    warning: string;
    info: string;
  };
  border: {
    focusOffset: string;
    width: {
      thin: string;
      base: string;
      thick: string;
    };
    radius: {
      sm: string;
      base: string;
      lg: string;
      xl: string;
      '2xl': string;
      pill: string;
    };
    color: {
      default: string;
      muted: string;
      strong: string;
      focus: string;
      danger: string;
      success: string;
      warning: string;
      info: string;
    };
  };
  shadows: {
    none: string;
    sm: string;
    base: string;
    lg: string;
    xl: string;
    inner: string;
    focus: string;
    focusDanger: string;
  };
  spacing: {
    0: string;
    1: string;
    2: string;
    3: string;
    4: string;
    5: string;
    6: string;
    7: string;
    8: string;
  };
  transitions: {
    none: string;
    fast: string;
    base: string;
    slow: string;
  };
  breakpoints: {
    xs: string;
    sm: string;
    md: string;
    lg: string;
    xl: string;
    '2xl': string;
  };
  zIndex: {
    base: number;
    docked: number;
    dropdown: number;
    sticky: number;
    overlay: number;
    modal: number;
    popover: number;
    toast: number;
    tooltip: number;
  };
};

const baseColors = {
  primary: brand.primary,
  primaryHover: brand.primaryHover,
  primaryActive: brand.primaryActive,
  primaryBgSubtle: brand.primaryBgSubtle,
  primaryBorderSubtle: brand.primaryBorderSubtle,
  primaryTextEmphasis: brand.primaryTextEmphasis,
  secondary: brand.secondary,
  secondaryHover: brand.secondaryHover,
  secondaryActive: brand.secondaryActive,
  secondaryBgSubtle: brand.secondaryBgSubtle,
  secondaryBorderSubtle: brand.secondaryBorderSubtle,
  secondaryTextEmphasis: brand.secondaryTextEmphasis,
  success: brand.success,
  successHover: brand.successHover,
  successActive: brand.successActive,
  successBgSubtle: brand.successBgSubtle,
  successBorderSubtle: brand.successBorderSubtle,
  successTextEmphasis: brand.successTextEmphasis,
  danger: brand.danger,
  dangerHover: brand.dangerHover,
  dangerActive: brand.dangerActive,
  dangerBgSubtle: brand.dangerBgSubtle,
  dangerBorderSubtle: brand.dangerBorderSubtle,
  dangerTextEmphasis: brand.dangerTextEmphasis,
  warning: brand.warning,
  warningHover: brand.warningHover,
  warningActive: brand.warningActive,
  warningBgSubtle: brand.warningBgSubtle,
  warningBorderSubtle: brand.warningBorderSubtle,
  warningTextEmphasis: brand.warningTextEmphasis,
  info: brand.info,
  infoHover: brand.infoHover,
  infoActive: brand.infoActive,
  infoBgSubtle: brand.infoBgSubtle,
  infoBorderSubtle: brand.infoBorderSubtle,
  infoTextEmphasis: brand.infoTextEmphasis,
  accentPaw: brand.accentPaw,
  accentSky: brand.accentSky,
  accentLeaf: brand.accentLeaf,
  gradientPrimary: primaryGradient,
  gradientBrand: brandGradient,
};

const baseTheme = {
  typography,
  animations,
  gray,
  onMedia: {
    text: '#FFFFFF',
    textMuted: 'rgb(255 255 255 / 0.85)',
    surfaceSubtle: 'rgb(255 255 255 / 0.12)',
    surface: 'rgb(255 255 255 / 0.2)',
    scrimSubtle: 'rgb(0 0 0 / 0.35)',
    scrim: 'rgb(0 0 0 / 0.55)',
    scrimStrong: 'rgb(0 0 0 / 0.85)',
  },
  brandFixed: {
    primary: brand.primary,
    primaryHover: brand.primaryHover,
    primaryActive: brand.primaryActive,
    primaryDeep: brand.primaryTextEmphasis,
    accentGold: '#FFD700',
  },
  chart: {
    1: '#3B82F6',
    2: '#8B5CF6',
    3: '#10B981',
    4: '#F59E0B',
    5: '#06B6D4',
    6: '#EF4444',
    7: '#EC4899',
    8: '#F97316',
  },
  size: {
    touchTarget: '2.75rem',
    topNav: '3.5rem',
    bottomNav: '3.5rem',
  },
  border: {
    focusOffset: '2px',
    width: {
      thin: '1px',
      base: '2px',
      thick: '4px',
    },
    radius: {
      sm: '0.25rem',
      base: '0.5rem',
      lg: '0.75rem',
      xl: '1rem',
      '2xl': '1.5rem',
      pill: '9999px',
    },
  },
  spacing: {
    0: '0',
    1: '0.25rem',
    2: '0.5rem',
    3: '1rem',
    4: '1.5rem',
    5: '2rem',
    6: '3rem',
    7: '4rem',
    8: '6rem',
  },
  transitions: {
    none: 'none',
    fast: '150ms cubic-bezier(0.4, 0, 0.2, 1)',
    base: '300ms cubic-bezier(0.4, 0, 0.2, 1)',
    slow: '500ms cubic-bezier(0.4, 0, 0.2, 1)',
  },
  breakpoints,
  zIndex: {
    base: 0,
    docked: 10,
    dropdown: 1000,
    sticky: 1100,
    overlay: 1300,
    modal: 1400,
    popover: 1500,
    toast: 1700,
    tooltip: 1800,
  },
};

// Focus rings are solid: a translucent ring blends into the surface behind it
// and misses the 3:1 a focus indicator needs (the 40% rose measured ~1.7:1 on
// white). The dark theme uses its lighter rose and red for the same reason.
const lightShadows = {
  none: 'none',
  sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  base: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
  focus: `0 0 0 3px ${brand.primary}`,
  focusDanger: `0 0 0 3px ${brand.dangerHover}`,
};

const darkShadows = {
  none: 'none',
  sm: '0 1px 2px 0 rgb(0 0 0 / 0.2)',
  base: '0 1px 3px 0 rgb(0 0 0 / 0.25), 0 1px 2px -1px rgb(0 0 0 / 0.25)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.3), 0 4px 6px -4px rgb(0 0 0 / 0.3)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.3), 0 8px 10px -6px rgb(0 0 0 / 0.3)',
  inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.15)',
  focus: `0 0 0 3px ${brandDark.primary}`,
  focusDanger: '0 0 0 3px #F87171',
};

export const lightTheme: Theme = {
  ...baseTheme,
  mode: 'light',
  colors: baseColors,
  text: {
    primary: gray[900],
    secondary: gray[700],
    // ADS-1326: gray[600] measured ~4.76:1 on this theme's white body — just
    // over 4.5:1 AA with no margin, and axe-core's smoke gate caught it
    // failing outright on the `normal` theme's cream body (~4.49:1). Bumped
    // to gray[700] (~7.6:1 on white, ~7.15:1 on cream) for a real margin.
    tertiary: gray[700],
    muted: gray[500],
    disabled: gray[400],
    inverse: white,
    link: brand.infoHover,
    linkHover: brand.infoActive,
    danger: brand.dangerHover,
    success: brand.successHover,
    warning: brand.warningHover,
    info: brand.infoHover,
  },
  background: {
    body: white,
    surface: white,
    muted: gray[100],
    inverse: gray[900],
    overlay: 'rgb(0 0 0 / 0.5)',
    disabled: gray[200],
    danger: brand.dangerBgSubtle,
    success: brand.successBgSubtle,
    warning: brand.warningBgSubtle,
    info: brand.infoBgSubtle,
  },
  border: {
    ...baseTheme.border,
    color: {
      default: gray[300],
      muted: gray[200],
      strong: gray[400],
      focus: brand.primary,
      danger: brand.dangerBorderSubtle,
      success: brand.successBorderSubtle,
      warning: brand.warningBorderSubtle,
      info: brand.infoBorderSubtle,
    },
  },
  shadows: lightShadows,
};

// "Normal" — the warm-cream cosy default. Same contrast posture as light, but
// with a softer body/muted surface tinted toward cream. Matches the warm
// surface from the design system's logo lockup.
export const normalTheme: Theme = {
  ...baseTheme,
  mode: 'normal',
  colors: baseColors,
  text: {
    primary: gray[900],
    secondary: gray[700],
    // ADS-1326: see lightTheme's tertiary for why this is gray[700] now,
    // not gray[600] — this theme's warm-cream body is where axe-core's
    // smoke gate actually caught the failure (~4.49:1, under 4.5:1 AA).
    tertiary: gray[700],
    muted: gray[500],
    disabled: gray[400],
    inverse: white,
    // One step darker than the light theme: infoHover measures ~4.36:1 on this
    // theme's cream background.muted.
    link: brand.infoActive,
    linkHover: brand.infoTextEmphasis,
    danger: brand.dangerHover,
    success: brand.successHover,
    warning: brand.warningHover,
    info: brand.infoHover,
  },
  background: {
    body: warmCream,
    surface: white,
    muted: warmCreamMuted,
    inverse: gray[900],
    overlay: 'rgb(0 0 0 / 0.5)',
    disabled: gray[200],
    danger: brand.dangerBgSubtle,
    success: brand.successBgSubtle,
    warning: brand.warningBgSubtle,
    info: brand.infoBgSubtle,
  },
  border: {
    ...baseTheme.border,
    color: {
      default: gray[300],
      muted: gray[200],
      strong: gray[400],
      focus: brand.primary,
      danger: brand.dangerBorderSubtle,
      success: brand.successBorderSubtle,
      warning: brand.warningBorderSubtle,
      info: brand.infoBorderSubtle,
    },
  },
  shadows: lightShadows,
};

export const darkTheme: Theme = {
  ...baseTheme,
  mode: 'dark',
  colors: { ...baseColors, ...brandDark },
  text: {
    primary: gray[100],
    secondary: gray[300],
    tertiary: gray[400],
    muted: gray[500],
    disabled: gray[600],
    inverse: gray[900],
    link: '#93C5FD',
    linkHover: '#BFDBFE',
    danger: '#F87171',
    success: '#4ADE80',
    warning: '#FBBF24',
    info: '#60A5FA',
  },
  background: {
    body: black,
    surface: gray[900],
    muted: gray[800],
    inverse: gray[100],
    overlay: 'rgb(0 0 0 / 0.7)',
    disabled: gray[800],
    danger: '#450A0A',
    success: '#052E16',
    warning: '#451A03',
    info: '#172554',
  },
  border: {
    ...baseTheme.border,
    color: {
      default: gray[800],
      muted: gray[800],
      strong: gray[700],
      focus: brand.primary,
      danger: '#7F1D1D',
      success: '#14532D',
      warning: '#78350F',
      info: '#1E3A8A',
    },
  },
  shadows: darkShadows,
};
