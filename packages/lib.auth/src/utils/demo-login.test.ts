import { describe, expect, it } from 'vitest';

import { readDemoLogin, withoutDemoLogin } from './demo-login';

const EMAIL = 'demo-a1b2c3d4e5@example.com';
const hash = (params: Record<string, string>) => `#${new URLSearchParams(params).toString()}`;
const at = (hostname: string, fragment: string) => ({ hostname, hash: fragment });

describe('reading a demo sign-in from the address bar', () => {
  it('reads the email and password the simulator put after the #', () => {
    expect(
      readDemoLogin(
        at(
          'staging-rescue.adoptdontshop.app',
          hash({ 'demo-email': EMAIL, 'demo-password': 'p&ss=#word' })
        )
      )
    ).toEqual({ email: EMAIL, password: 'p&ss=#word' });
  });

  it('works on each staging app', () => {
    const fragment = hash({ 'demo-email': EMAIL, 'demo-password': 'pw' });
    ['staging.adoptdontshop.app', 'staging-admin.adoptdontshop.app'].forEach((host) =>
      expect(readDemoLogin(at(host, fragment))).not.toBeNull()
    );
  });

  it('is ignored anywhere but staging, production included', () => {
    const fragment = hash({ 'demo-email': EMAIL, 'demo-password': 'pw' });
    ['adoptdontshop.app', 'admin.adoptdontshop.app', 'localhost'].forEach((host) =>
      expect(readDemoLogin(at(host, fragment))).toBeNull()
    );
  });

  it('signs in only as a generated demo account', () => {
    expect(
      readDemoLogin(
        at(
          'staging.adoptdontshop.app',
          hash({ 'demo-email': 'someone@adoptdontshop.app', 'demo-password': 'pw' })
        )
      )
    ).toBeNull();
  });

  it('needs both an email and a password', () => {
    expect(
      readDemoLogin(at('staging.adoptdontshop.app', hash({ 'demo-email': EMAIL })))
    ).toBeNull();
    expect(readDemoLogin(at('staging.adoptdontshop.app', ''))).toBeNull();
  });
});

describe('removing the demo sign-in from the address', () => {
  it('drops only the demo fields and keeps the path and query', () => {
    expect(
      withoutDemoLogin({
        pathname: '/login',
        search: '?redirect=%2Fpets',
        hash: hash({ 'demo-email': EMAIL, 'demo-password': 'pw' }),
      })
    ).toBe('/login?redirect=%2Fpets');
  });
});
