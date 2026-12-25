// An in-memory passkey device. It answers the server's options with real,
// correctly signed WebAuthn responses (ES256, "none" attestation), so the
// tests run the same verification a browser's answer goes through.

import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

type Ceremony = { origin?: string; userVerified?: boolean };
type RegistrationOptions = { challenge: string; rp: { id?: string }; user: { id: string } };
type LoginOptions = { challenge: string; rpId?: string };

const ORIGIN = 'http://localhost:3000';
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_HAS_CREDENTIAL = 0x40;

const sha256 = (data: string | Buffer): Buffer => createHash('sha256').update(data).digest();

// The little CBOR this needs: ints, byte strings, text and maps.
type Cbor = number | string | Buffer | Map<number | string, Cbor>;

const cborHead = (major: number, value: number): Buffer => {
  const prefix = major << 5;
  if (value < 24) {
    return Buffer.from([prefix | value]);
  }
  if (value < 256) {
    return Buffer.from([prefix | 24, value]);
  }
  return Buffer.from([prefix | 25, value >> 8, value & 0xff]);
};

const cbor = (value: Cbor): Buffer => {
  if (typeof value === 'number') {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === 'string') {
    return Buffer.concat([cborHead(3, Buffer.byteLength(value)), Buffer.from(value)]);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([cborHead(2, value.length), value]);
  }
  const entries = [...value].flatMap(([key, item]) => [cbor(key), cbor(item)]);
  return Buffer.concat([cborHead(5, value.size), ...entries]);
};

export function createSoftwareAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x = '', y = '' } = publicKey.export({ format: 'jwk' });
  const credentialId = randomBytes(16);
  const id = credentialId.toString('base64url');
  let userHandle = '';

  // COSE key: kty EC2, alg ES256, crv P-256, x, y.
  const coseKey = cbor(
    new Map<number, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(x, 'base64url')],
      [-3, Buffer.from(y, 'base64url')],
    ])
  );

  const clientData = (type: string, challenge: string, origin = ORIGIN): Buffer =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  // Signature counter 0, as synced passkeys report.
  const authenticatorData = (rpId: string, userVerified: boolean, extraFlags = 0): Buffer =>
    Buffer.concat([
      sha256(rpId),
      Buffer.from([FLAG_USER_PRESENT | (userVerified ? FLAG_USER_VERIFIED : 0) | extraFlags]),
      Buffer.alloc(4),
    ]);

  const credential = (response: Record<string, unknown>): string =>
    JSON.stringify({
      id,
      rawId: id,
      type: 'public-key',
      response,
      clientExtensionResults: {},
    });

  return {
    create(optionsJson: string, { origin, userVerified = true }: Ceremony = {}): string {
      const options: RegistrationOptions = JSON.parse(optionsJson);
      userHandle = options.user.id;
      const authData = Buffer.concat([
        authenticatorData(options.rp.id ?? '', userVerified, FLAG_HAS_CREDENTIAL),
        Buffer.alloc(16), // AAGUID
        Buffer.from([0, credentialId.length]),
        credentialId,
        coseKey,
      ]);
      const attestation = cbor(
        new Map<string, Cbor>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ])
      );
      return credential({
        clientDataJSON: clientData('webauthn.create', options.challenge, origin).toString(
          'base64url'
        ),
        attestationObject: attestation.toString('base64url'),
        transports: ['internal'],
      });
    },

    get(optionsJson: string, { origin, userVerified = true }: Ceremony = {}): string {
      const options: LoginOptions = JSON.parse(optionsJson);
      const data = clientData('webauthn.get', options.challenge, origin);
      const authData = authenticatorData(options.rpId ?? '', userVerified);
      const signature = createSign('SHA256')
        .update(Buffer.concat([authData, sha256(data)]))
        .sign(privateKey);
      return credential({
        clientDataJSON: data.toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: signature.toString('base64url'),
        userHandle,
      });
    },
  };
}
