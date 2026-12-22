import {
  getAccessTokenExpiresAt,
  getCurrentAccessToken,
  isCurrent,
  getSessionGeneration,
  refreshAccessToken,
} from '@_linked/auth/utils/authClient';

type Send = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Sends a request with auth's token and session rules, for multipart uploads that cannot go
 * through `Server.call`: an expired token is refreshed first, and a 401 is refreshed and sent
 * once more. Without a token in memory the httpOnly cookie authenticates the request.
 *
 * The request belongs to the session it was started in: when the user signs out or changes
 * meanwhile it is not sent (rejects), or not sent again (returns the 401).
 */
export async function sessionFetch(
  send: Send,
  url: string,
  init: RequestInit
): Promise<Response> {
  const generation = getSessionGeneration();
  const sendWith = (token: string | undefined) =>
    send(url, {
      ...init,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  const expiresAt = getAccessTokenExpiresAt();
  if (expiresAt !== undefined && Date.now() >= expiresAt)
    await refreshAccessToken();
  if (!isCurrent(generation))
    throw new Error('Your session changed. Please try again.');

  const sentToken = getCurrentAccessToken();
  const response = await sendWith(sentToken);
  if (response.status !== 401 || !isCurrent(generation)) return response;

  // Another call may have refreshed while this one was under way: then only send it again.
  const newToken = getCurrentAccessToken();
  const alreadyRefreshed = newToken !== undefined && newToken !== sentToken;
  if (!alreadyRefreshed && !(await refreshAccessToken())) return response;
  if (!isCurrent(generation)) return response;
  return sendWith(getCurrentAccessToken());
}
