import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChannelCode, planJoin, shareCodeFor } from '../../agents/web/channel-codes.ts';
import { createKey, needsCode } from '../../agents/web/channel-keys.ts';
import { ClearTextGuard } from '../../agents/web/clear-text.ts';
import { privacyText } from '../../agents/web/conversations.ts';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import { PUBLIC_OPEN_KEY, PublicNotice, isPublic } from '../../agents/web/public-open.ts';
import { SendRules } from '../../agents/web/send-rules.ts';
import { memoryStore, savePublicKey } from './public-key.ts';

const ME = 'node-0000000000000001';
const PEER = 'node-0000000000000002';
const TEAM = 0x9c41e2a7;

/** The app as it opens on what a store holds, as after a restart. */
function open(store = memoryStore()) {
  const vault = new EncryptionVault(store);
  const guard = new ClearTextGuard(store);
  const notice = new PublicNotice(store);
  return { store, vault, guard, notice, rules: new SendRules(vault, guard, notice) };
}

test('only Public itself is open, not direct messages sent over it', () => {
  assert.equal(isPublic('broadcast', 0), true);
  assert.equal(isPublic(undefined, 0), true);
  assert.equal(isPublic(PEER, 0), false);
  assert.equal(isPublic('broadcast', TEAM), false);
});

test('Public sends in the clear without asking anyone who never had a key for it', () => {
  const { rules, guard } = open();
  assert.equal(rules.encrypts('broadcast', 0), false);
  assert.equal(rules.clearTextBlock('broadcast', 0), undefined);
  // Someone else's encrypted message can't close it.
  guard.sawEncrypted(0);
  assert.equal(rules.clearTextBlock('broadcast', 0), undefined);
});

test('no key for Public can be made, taken in or given out', () => {
  const { store, vault, guard } = open();
  const code = savePublicKey(memoryStore());
  assert.throws(() => vault.generate(0), /open to everyone/);
  assert.throws(() => createKey(0, vault, guard), /open to everyone/);
  assert.throws(() => vault.importBundle(code, 0), /open to everyone/);
  assert.throws(() => vault.importBundle(code, 0, true), /open to everyone/);
  assert.throws(() => parseChannelCode(code), /key for Public/);
  assert.throws(
    () => planJoin({ id: 0, name: null, keyOnly: true }, [{ slot: 0, id: 0, name: 'Public' }]),
    /key for Public/,
  );
  assert.equal(vault.hasKey(0), false);

  savePublicKey(store);
  const old = open(store).vault;
  assert.equal(old.hasKey(0), true);
  assert.throws(() => old.exportBundle(0), /open to everyone/);
  assert.equal(shareCodeFor({ id: 0, name: 'Public' }, old), null);
});

test('someone with an old Public key is told once, and nothing goes out on Public before that', () => {
  for (const required of [true, false]) {
    const store = memoryStore();
    savePublicKey(store, { required });
    assert.equal(open(store).rules.clearTextBlock('broadcast', 0), 'public');
    // Closing the notice changes nothing, and neither does a restart.
    const app = open(store);
    assert.equal(app.rules.clearTextBlock('broadcast', 0), 'public');
    app.notice.acknowledge();
    assert.equal(app.rules.clearTextBlock('broadcast', 0), undefined);
    assert.equal(app.rules.encrypts('broadcast', 0), false);
    assert.equal(open(store).rules.clearTextBlock('broadcast', 0), undefined);
    // The key is still there for reading.
    assert.equal(open(store).vault.hasKey(0), true);
  }
});

test('the notice is needed while a PIN hides the key, and asked again if it could not be saved', () => {
  const store = memoryStore();
  savePublicKey(store);
  new EncryptionVault(store).setPin('1234', '1234');
  const locked = open(store);
  assert.equal(locked.vault.hasKey(0), false);
  assert.equal(locked.rules.clearTextBlock('broadcast', 0), 'public');

  const full = {
    getItem: store.getItem,
    setItem(key: string, value: string) {
      if (key === PUBLIC_OPEN_KEY) throw new Error('quota');
      store.setItem(key, value);
    },
  };
  const notice = new PublicNotice(full);
  notice.acknowledge();
  assert.equal(notice.due(true), false);
  assert.equal(new PublicNotice(full).due(true), true);
});

test('direct messages keep the protection the old Public key gave them', () => {
  const store = memoryStore();
  const code = savePublicKey(store);
  const peerStore = memoryStore();
  savePublicKey(peerStore, { key: code });
  const mine = open(store);
  const theirs = open(peerStore);
  // With or without the notice, since it is only about Public.
  for (let i = 0; i < 2; i++) {
    assert.equal(mine.rules.encrypts(PEER, 0), true);
    assert.equal(mine.rules.clearTextBlock(PEER, 0), undefined);
    mine.notice.acknowledge();
  }
  const sent = mine.vault.encrypt('meet at 5', 0, ME, PEER);
  assert.equal(theirs.vault.decrypt(sent, 0, ME, PEER).text, 'meet at 5');
  assert.equal(open(store).vault.decrypt(sent, 0, ME, PEER).text, 'meet at 5');
});

test('without the key, a direct message still never goes out in the clear by accident', () => {
  const { store, rules, guard } = open();
  assert.equal(rules.clearTextBlock(PEER, 0), undefined);
  guard.sawEncrypted(0);
  assert.equal(rules.clearTextBlock(PEER, 0), 'encrypted');
  assert.equal(open(store).rules.clearTextBlock(PEER, 0), 'encrypted');
  guard.allow(0);
  assert.equal(open(store).rules.clearTextBlock(PEER, 0), undefined);
});

test('encrypted Public messages stay readable with the old key, saved or from an older app', () => {
  const store = memoryStore();
  const code = savePublicKey(store);
  const olderStore = memoryStore();
  savePublicKey(olderStore, { key: code });
  const older = new EncryptionVault(olderStore).encrypt('hello', 0, PEER, 'broadcast');
  const app = open(store);
  app.notice.acknowledge();
  assert.equal(open(store).vault.decrypt(older, 0, PEER, 'broadcast').text, 'hello');
  assert.equal(open().vault.decrypt(older, 0, PEER, 'broadcast').state, 'key-needed');
});

test('a message that was encrypted is never offered again in the clear', () => {
  const store = memoryStore();
  savePublicKey(store);
  const { rules, notice, vault } = open(store);
  notice.acknowledge();
  const encrypted = { channel: 0, payloadHex: '00' };
  assert.equal(rules.canSendAgain({ ...encrypted, destination: 'broadcast' }), false);
  assert.equal(rules.canSendAgain({ destination: 'broadcast', channel: 0 }), true);
  assert.equal(rules.canSendAgain({ ...encrypted, destination: PEER }), true);
  vault.reset(0);
  assert.equal(rules.canSendAgain({ ...encrypted, destination: PEER }), false);
});

test('private channels keep their rules', () => {
  const { rules, vault, guard } = open();
  assert.equal(rules.clearTextBlock('broadcast', TEAM), 'unconfirmed');
  guard.sawEncrypted(TEAM);
  assert.equal(needsCode(TEAM, vault, guard), true);
  assert.equal(rules.clearTextBlock('broadcast', TEAM), 'encrypted');
  vault.generate(TEAM);
  assert.equal(rules.encrypts('broadcast', TEAM), true);
  assert.equal(rules.clearTextBlock('broadcast', TEAM), undefined);
});

test('Public says plainly who can read it', () => {
  const open = { self: false, encrypted: false, others: true, allowed: true, hasKey: false };
  assert.equal(privacyText({ ...open, open: true }), 'Open: anyone nearby can read this');
  assert.equal(
    privacyText({ ...open, open: true, team: 'Ridge' }),
    'Open: everyone on Ridge can read this',
  );
});
