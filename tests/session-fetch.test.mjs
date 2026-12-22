// Runs against the built lib and the installed @_linked/auth, so an export auth no longer has fails here.
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {
  bumpSessionGeneration,
  resetAuthClient,
  setAccessToken,
  setRefreshHandler,
  setSignedOut,
} from '@_linked/auth/utils/authClient';
import {sessionFetch} from '../lib/esm/components/sessionFetch.js';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (name, expiresInSeconds = 600) => {
  const now = Math.floor(Date.now() / 1000);
  return `${encode({alg: 'none'})}.${encode({name, iat: now - 900, exp: now + expiresInSeconds})}.x`;
};

let sent;
let refreshes;
let removeHandler;
const body = new FormData();

/** Answers with the given statuses in turn and records the Authorization header of each request. */
const sender = (...statuses) => async (url, init) => {
  assert.equal(url, '/upload');
  assert.equal(init.method, 'POST');
  assert.equal(init.body, body);
  sent.push(init.headers.Authorization);
  return new Response(null, {status: statuses.shift()});
};
const upload = (send) => sessionFetch(send, '/upload', {method: 'POST', body});
const refreshTo = (next) => {
  removeHandler = setRefreshHandler(async () => {
    refreshes++;
    if (next) setAccessToken(next);
    return Boolean(next);
  });
};

beforeEach(() => {
  sent = [];
  refreshes = 0;
  resetAuthClient();
});
afterEach(() => {
  removeHandler?.();
  removeHandler = undefined;
  setSignedOut(false);
  resetAuthClient(); // also stops the scheduled refresh, so the test process can end
});

test('sends once with the current token', async () => {
  const current = token('a');
  setAccessToken(current);
  assert.equal((await upload(sender(200))).status, 200);
  assert.deepEqual(sent, [`Bearer ${current}`]);
});

test('sends without a header when the cookie authenticates', async () => {
  assert.equal((await upload(sender(200))).status, 200);
  assert.deepEqual(sent, [undefined]);
});

test('refreshes an expired token before sending', async () => {
  const next = token('new');
  setAccessToken(token('old', -5));
  refreshTo(next);
  assert.equal((await upload(sender(200))).status, 200);
  assert.equal(refreshes, 1);
  assert.deepEqual(sent, [`Bearer ${next}`]);
});

test('refreshes and sends once more after a 401', async () => {
  const [current, next] = [token('a'), token('b')];
  setAccessToken(current);
  refreshTo(next);
  assert.equal((await upload(sender(401, 200))).status, 200);
  assert.deepEqual(sent, [`Bearer ${current}`, `Bearer ${next}`]);
});

test('returns a second 401 instead of looping', async () => {
  setAccessToken(token('a'));
  refreshTo(token('b'));
  assert.equal((await upload(sender(401, 401))).status, 401);
  assert.equal(sent.length, 2);
  assert.equal(refreshes, 1);
});

test('returns the 401 when the refresh fails', async () => {
  setAccessToken(token('a'));
  refreshTo(undefined);
  assert.equal((await upload(sender(401))).status, 401);
  assert.equal(sent.length, 1);
});

test('only sends again when another call refreshed meanwhile', async () => {
  const [current, next] = [token('a'), token('b')];
  setAccessToken(current);
  refreshTo(token('c'));
  const answer = sender(401, 200);
  const send = async (url, init) => {
    const response = await answer(url, init);
    setAccessToken(next);
    return response;
  };
  assert.equal((await upload(send)).status, 200);
  assert.deepEqual(sent, [`Bearer ${current}`, `Bearer ${next}`]);
  assert.equal(refreshes, 0);
});

test('does not send when the user changes during the refresh', async () => {
  setAccessToken(token('a', -5));
  removeHandler = setRefreshHandler(async () => {
    bumpSessionGeneration();
    setAccessToken(token('someone-else'));
    return true;
  });
  await assert.rejects(upload(sender(200)), /Your session changed/);
  assert.deepEqual(sent, []);
});

test('does not send again as another user after a 401', async () => {
  setAccessToken(token('a'));
  refreshTo(token('b'));
  const answer = sender(401, 200);
  const send = async (url, init) => {
    const response = await answer(url, init);
    bumpSessionGeneration();
    setAccessToken(token('someone-else'));
    return response;
  };
  assert.equal((await upload(send)).status, 401);
  assert.equal(sent.length, 1);
  assert.equal(refreshes, 0);
});

test('does not send again when the user signs out during the refresh', async () => {
  setAccessToken(token('a'));
  removeHandler = setRefreshHandler(async () => {
    setSignedOut(true);
    return true;
  });
  assert.equal((await upload(sender(401, 200))).status, 401);
  assert.equal(sent.length, 1);
});
