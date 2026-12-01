import type { MigrationBuilder } from 'node-pg-migrate';

// Per-rescue website-embed settings. Embedding is opt-in: every existing and
// future row defaults to embed_enabled = false. embed_theme is colours only,
// as { primary, background, text }; NULL until a rescue first picks colours.
// The service validates the colours before writing; the CHECK is a backstop so
// anything other than a strict 6-digit hex value (#RRGGBB) can never be stored
// by any other path, since the theme is later injected into third-party pages.

const HEX_COLOUR = "'^#[0-9A-Fa-f]{6}$'";

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('rescue_settings', {
    embed_enabled: { type: 'boolean', notNull: true, default: false },
    embed_theme: { type: 'jsonb' },
  });
  pgm.addConstraint('rescue_settings', 'rescue_settings_embed_theme_check', {
    check: `embed_theme IS NULL OR (
      jsonb_typeof(embed_theme) = 'object'
      AND embed_theme ?& array['primary', 'background', 'text']
      AND (embed_theme - 'primary' - 'background' - 'text') = '{}'::jsonb
      AND jsonb_typeof(embed_theme->'primary') = 'string'
      AND jsonb_typeof(embed_theme->'background') = 'string'
      AND jsonb_typeof(embed_theme->'text') = 'string'
      AND embed_theme->>'primary' ~ ${HEX_COLOUR}
      AND embed_theme->>'background' ~ ${HEX_COLOUR}
      AND embed_theme->>'text' ~ ${HEX_COLOUR}
    )`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropConstraint('rescue_settings', 'rescue_settings_embed_theme_check');
  pgm.dropColumns('rescue_settings', ['embed_enabled', 'embed_theme']);
};
