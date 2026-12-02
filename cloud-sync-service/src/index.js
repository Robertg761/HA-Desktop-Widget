// HA Desktop Widget Cloud Sync: a Cloudflare Worker that stores each user's
// sync file behind a Google or GitHub sign-in, with a subscription.

import { handleDeleteAccount, handleGetAccount, handleSignOut } from './accounts.js';
import {
  cancelSubscription,
  acquireBillingLock,
  releaseBillingLock,
  expirePendingCheckout,
  handleBillingDone,
  handleCheckout,
  handlePortal,
  handleWebhook,
  isBillingConfigured,
  reconcileCheckout,
} from './billing.js';
import { handleListDevices, handleSignOutDevice, handleSignOutOtherDevices } from './devices.js';
import {
  handleAuthCallback,
  handleAuthStart,
  handleAuthToken,
  listConfiguredProviders,
} from './oauth.js';
import { handleGetProfile, handlePutProfile } from './profile.js';
import { isWithinRateLimit } from './rate-limit.js';
import { errorResponse, htmlPage, json } from './util.js';

function defaultDeps() {
  return { fetch: (...args) => fetch(...args), crypto, now: () => Date.now() };
}

/**
 * Routes a request. `deps` supplies fetch, Web Crypto and the clock, so tests
 * can run the whole service without a network or real time.
 */
export async function handleRequest(request, env, deps = defaultDeps()) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  try {
    // A production Worker can be deployed before its public route is moved
    // from the sandbox. Keep every account and billing endpoint closed until
    // the 4.0 release is ready. The sandbox omits this setting.
    if (
      env.LAUNCH_MODE &&
      env.LAUNCH_MODE !== 'public' &&
      env.LAUNCH_MODE !== 'private' &&
      pathname !== '/v1/health'
    ) {
      return errorResponse(503, 'not_launched', 'Cloud Sync is not available yet.');
    }
    if (!(await isWithinRateLimit(request, env, pathname))) {
      // The browser shows sign-in pages, so answer those with a page; the app reads JSON.
      if (method === 'GET' && pathname.startsWith('/v1/auth/')) {
        const page = htmlPage(
          'Too many sign-in attempts',
          'Wait a minute, then start signing in again from HA Desktop Widget.',
          429
        );
        page.headers.set('Retry-After', '60');
        return page;
      }
      return errorResponse(429, 'rate_limited', 'Too many requests. Wait a minute and try again.', {
        'Retry-After': '60',
      });
    }
    if (pathname === '/' && method === 'GET') {
      return htmlPage(
        'HA Desktop Widget Cloud Sync',
        'Keeps your HA Desktop Widget settings in sync across your computers. Sign in from the app under Settings, then Profile Syncing.'
      );
    }
    if (pathname === '/v1/health' && method === 'GET') return json({ ok: true });
    if (pathname === '/v1/config' && method === 'GET') {
      return json({
        providers: listConfiguredProviders(env),
        billingAvailable: isBillingConfigured(env),
        entitlementMode: env.ENTITLEMENT_MODE === 'open' ? 'open' : 'subscription',
      });
    }
    if (pathname === '/v1/auth/start' && method === 'GET') {
      return await handleAuthStart(request, env, deps);
    }
    const callback = /^\/v1\/auth\/callback\/([a-z]+)$/.exec(pathname);
    if (callback && method === 'GET') {
      return await handleAuthCallback(request, env, deps, callback[1]);
    }
    if (pathname === '/v1/auth/token' && method === 'POST') {
      return await handleAuthToken(request, env, deps);
    }
    if (pathname === '/v1/auth/signout' && method === 'POST') {
      return await handleSignOut(request, env, deps);
    }
    if (pathname === '/v1/account' && method === 'GET') {
      return await handleGetAccount(request, env, deps, { reconcileCheckout });
    }
    if (pathname === '/v1/account' && method === 'DELETE') {
      return await handleDeleteAccount(request, env, deps, {
        cancelSubscription,
        acquireBillingLock,
        releaseBillingLock,
        expirePendingCheckout,
      });
    }
    if (pathname === '/v1/devices' && method === 'GET') {
      return await handleListDevices(request, env, deps);
    }
    if (pathname === '/v1/devices/sign-out-others' && method === 'POST') {
      return await handleSignOutOtherDevices(request, env, deps);
    }
    const device = /^\/v1\/devices\/([^/]+)$/.exec(pathname);
    if (device && method === 'DELETE') {
      return await handleSignOutDevice(request, env, deps, device[1]);
    }
    if (pathname === '/v1/profile' && method === 'GET') {
      return await handleGetProfile(request, env, deps);
    }
    if (pathname === '/v1/profile' && method === 'PUT') {
      return await handlePutProfile(request, env, deps);
    }
    if (pathname === '/v1/billing/checkout' && method === 'POST') {
      return await handleCheckout(request, env, deps);
    }
    if (pathname === '/v1/billing/portal' && method === 'POST') {
      return await handlePortal(request, env, deps);
    }
    if (pathname === '/v1/billing/webhook' && method === 'POST') {
      return await handleWebhook(request, env, deps);
    }
    if (pathname === '/billing/done' && method === 'GET') return handleBillingDone(request);
    return errorResponse(404, 'not_found', 'Not found.');
  } catch (error) {
    console.error('Request failed', method, pathname, error);
    return errorResponse(500, 'server_error', 'Something went wrong. Try again shortly.');
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
