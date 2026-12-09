// The account's signed-in devices. Each device is one session: a sign-in on one computer,
// named by what the app sent when it signed in. Any signed-in device can list the others and
// sign any of them out, so a lost or sold computer can be cut off without deleting the account.
// No fresh sign-in is asked for first: whoever holds a signed-in computer already has its
// settings, and the worst they can do with this is sign the owner out, which signing in undoes.

import { authenticate, SESSION_IDLE_LIMIT_MS, unauthorized } from './accounts.js';
import { errorResponse, json } from './util.js';

const SESSION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export async function handleListDevices(request, env, deps) {
  const session = await authenticate(request, env, deps);
  if (!session) return unauthorized();
  // A session idle past the limit no longer works, so it is not a signed-in device.
  const idleSince = deps.now() - SESSION_IDLE_LIMIT_MS;
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND last_used_at < ?')
    .bind(session.userId, idleSince)
    .run();
  // A session made by the service as it was before sessions had ids (in the moments between the
  // migration that added them and this code going live) has none, and could be neither listed
  // nor signed out on its own. It gets one here, the way the migration gave the older ones theirs.
  await env.DB.prepare(
    'UPDATE sessions SET id = lower(hex(randomblob(16))) WHERE user_id = ? AND id IS NULL'
  )
    .bind(session.userId)
    .run();
  const rows = await env.DB.prepare(
    'SELECT id, token_hash, device_name, created_at, last_used_at FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC, created_at DESC'
  )
    .bind(session.userId)
    .all();
  return json({
    devices: (rows.results || []).map((row) => ({
      id: row.id,
      name: row.device_name || '',
      signedInAt: row.created_at,
      lastUsedAt: row.last_used_at,
      // By the token, not the id: the asking session may be one that only just got its id.
      current: row.token_hash === session.tokenHash,
    })),
  });
}

export async function handleSignOutDevice(request, env, deps, deviceId) {
  const session = await authenticate(request, env, deps);
  if (!session) return unauthorized();
  if (!SESSION_ID_PATTERN.test(deviceId)) {
    return errorResponse(404, 'device_not_found', 'That device is already signed out.');
  }
  const removed = await env.DB.prepare(
    'DELETE FROM sessions WHERE id = ? AND user_id = ? RETURNING id'
  )
    .bind(deviceId, session.userId)
    .first();
  if (!removed) {
    return errorResponse(404, 'device_not_found', 'That device is already signed out.');
  }
  return json({ ok: true, current: deviceId === session.sessionId });
}

/**
 * Signs out every device but the one asking. A sign-in still on its way back to the app is
 * cancelled too, so nothing signed in before this moment survives it.
 */
export async function handleSignOutOtherDevices(request, env, deps) {
  const session = await authenticate(request, env, deps);
  if (!session) return unauthorized();
  const [removed] = await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(
      session.userId,
      session.tokenHash
    ),
    env.DB.prepare('DELETE FROM handoff_codes WHERE user_id = ?').bind(session.userId),
  ]);
  return json({ ok: true, signedOut: Number(removed?.meta?.changes) || 0 });
}
