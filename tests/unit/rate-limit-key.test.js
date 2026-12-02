/**
 * @jest-environment node
 */

const { rateLimitKey } = require('../../services/shared/rate-limit-key.js');

const from = (address) => ({
  headers: new Map(address === undefined ? [] : [['CF-Connecting-IP', address]]),
});
// Map#get is what the Workers call, as Headers#get.

describe('the key a Worker rate-limits a request by', () => {
  it('is an IPv4 address as it is', () => {
    expect(rateLimitKey(from('203.0.113.9'))).toBe('203.0.113.9');
    expect(rateLimitKey(from('203.0.113.10'))).toBe('203.0.113.10');
  });

  // A home connection gets a whole /64, and a client could send every request from a new address.
  it('is the /64 of an IPv6 address, however it is written', () => {
    const key = rateLimitKey(from('2001:db8:85a3:42::1'));
    expect(key).toBe('2001:0db8:85a3:0042::/64');
    for (const address of [
      '2001:db8:85a3:42:ffff:ffff:ffff:ffff',
      '2001:0DB8:85A3:0042:0:0:0:2',
      '2001:db8:85a3:42:1234:5678:9abc:def0',
      '2001:db8:85a3:42::1%eth0',
    ]) {
      expect(rateLimitKey(from(address))).toBe(key);
    }
    expect(rateLimitKey(from('2001:db8:85a3:43::1'))).not.toBe(key);
    expect(rateLimitKey(from('::1'))).toBe('0000:0000:0000:0000::/64');
    expect(rateLimitKey(from('2001:db8::'))).toBe('2001:0db8:0000:0000::/64');
  });

  it('is the IPv4 address of a client reached over IPv6', () => {
    expect(rateLimitKey(from('::ffff:203.0.113.9'))).toBe('203.0.113.9');
  });

  it('is the address as it came when it is not one', () => {
    expect(rateLimitKey(from('2001:db8::1::2'))).toBe('2001:db8::1::2');
    expect(rateLimitKey(from('1:2:3:4:5:6:7:8:9'))).toBe('1:2:3:4:5:6:7:8:9');
    expect(rateLimitKey(from('64:ff9b::256.1.1.1'))).toBe('64:ff9b::256.1.1.1');
  });

  it('is "unknown" without one', () => {
    expect(rateLimitKey(from(undefined))).toBe('unknown');
    expect(rateLimitKey(from(''))).toBe('unknown');
  });
});

describe('every Worker keys its limiter by it', () => {
  const request = (address) =>
    new Request('https://example.test/v1/ping', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': address },
    });

  it('the usage counter', async () => {
    const { isWithinRateLimit } = require('../../services/usage-counter/src/index.js');
    const limit = jest.fn(async () => ({ success: true }));
    await isWithinRateLimit(request('2001:db8:1:2::a'), { PING_LIMITER: { limit } });
    await isWithinRateLimit(request('2001:db8:1:2::b'), { PING_LIMITER: { limit } });
    expect(limit.mock.calls).toEqual([
      [{ key: '2001:0db8:0001:0002::/64' }],
      [{ key: '2001:0db8:0001:0002::/64' }],
    ]);
  });

  it('Cloud Sync', async () => {
    const { isWithinRateLimit } = require('../../cloud-sync-service/src/rate-limit.js');
    const limit = jest.fn(async () => ({ success: true }));
    await isWithinRateLimit(
      request('2001:db8:1:2::a'),
      { AUTH_LIMITER: { limit } },
      '/v1/auth/start'
    );
    expect(limit).toHaveBeenCalledWith({ key: '2001:0db8:0001:0002::/64' });
  });

  it('donations', async () => {
    const { handleRequest } = require('../../services/donations/src/index.js');
    const limit = jest.fn(async () => ({ success: false }));
    const response = await handleRequest(
      new Request('https://example.test/v1/checkout', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '2001:db8:1:2::a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 5 }),
      }),
      { CHECKOUT_LIMITER: { limit } }
    );
    expect(response.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: '2001:0db8:0001:0002::/64' });
  });
});
