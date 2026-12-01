import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './019_add_rescue_embed_settings.js';

function makePgm() {
  const addColumns = vi.fn();
  const addConstraint = vi.fn();
  const dropColumns = vi.fn();
  const dropConstraint = vi.fn();
  const pgm = {
    addColumns,
    addConstraint,
    dropColumns,
    dropConstraint,
  } as unknown as MigrationBuilder;
  return { pgm, addColumns, addConstraint, dropColumns, dropConstraint };
}

describe('019_add_rescue_embed_settings', () => {
  it('adds embed_enabled defaulting to false and not null, so every existing rescue is not embeddable', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addColumns).toHaveBeenCalledWith('rescue_settings', {
      embed_enabled: { type: 'boolean', notNull: true, default: false },
      embed_theme: { type: 'jsonb' },
    });
  });

  it('constrains every theme colour to a strict 6-digit hex value', async () => {
    const m = makePgm();
    await up(m.pgm);
    const [table, name, options] = m.addConstraint.mock.calls[0] as [
      string,
      string,
      { check: string },
    ];
    expect(table).toBe('rescue_settings');
    expect(name).toBe('rescue_settings_embed_theme_check');
    for (const key of ['primary', 'background', 'text']) {
      expect(options.check).toContain(`embed_theme->>'${key}' ~ '^#[0-9A-Fa-f]{6}$'`);
    }
  });

  it('down removes the constraint before the columns', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropConstraint).toHaveBeenCalledWith(
      'rescue_settings',
      'rescue_settings_embed_theme_check'
    );
    expect(m.dropColumns).toHaveBeenCalledWith('rescue_settings', ['embed_enabled', 'embed_theme']);
  });
});
