import {
  getAccessTokenExpiresAt,
  getCurrentAccessToken,
  isCurrent,
  getSessionGeneration,
  refreshAccessToken,
} from '@_linked/auth/utils/authClient';

type Send = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Sends a request the way `Server.call` does, for requests that cannot go through it (multipart
 * uploads): an expired token is refreshed first, and a 401 is refreshed and sent once more.
 *
 * The request belongs to the session it was started in. When the user signs out or changes while
 * it is prepared it is not sent (rejects), and a 401 is not sent again: the file must never land
 * in another person's account.
 *
 * @param getToken the caller's token; without one the httpOnly cookie authenticates the request
 */
export async function sessionFetch(
  send: Send,
  url: string,
  init: RequestInit,
  getToken: () => Promise<string | undefined>
): Promise<Response> {
  const generation = getSessionGeneration();
  const sendWith = (token: string | undefined) =>
    send(url, {
      ...init,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  const ownToken = await getToken();
  const expiresAt = getAccessTokenExpiresAt();
  if (expiresAt !== undefined && Date.now() >= expiresAt)
    await refreshAccessToken();
  if (!isCurrent(generation)) throw new Error('Session changed');

  const sentToken = getCurrentAccessToken() ?? ownToken;
  const response = await sendWith(sentToken);
  if (response.status !== 401 || !isCurrent(generation)) return response;

  // Another call may have refreshed while this one was under way: then only send it again.
  const newToken = getCurrentAccessToken();
  const alreadyRefreshed = newToken !== undefined && newToken !== sentToken;
  if (!alreadyRefreshed && !(await refreshAccessToken())) return response;
  if (!isCurrent(generation)) return response;
  return sendWith(getCurrentAccessToken());
}
