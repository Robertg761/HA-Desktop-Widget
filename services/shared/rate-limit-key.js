// How every Worker asks its rate limiter about a request: who is asking, as far as a limit can
// tell, and what happens when the limiter itself fails.
//
// An IPv4 address is one client. An IPv6 home connection is usually given a whole /64, 2^64
// addresses, and a client can send every request from a new one, so keyed on its full address it
// got a fresh limit each time. It is keyed on its /64 instead, which a home or office shares.
//
// The key is only handed to the limiter; it is never stored or logged.

/**
 * The eight 16-bit groups of an IPv6 address, or null for anything else.
 * @param {string} address
 * @returns {number[]|null}
 */
function ipv6Groups(address) {
  let text = address.toLowerCase();
  // A zone (fe80::1%eth0) is not part of the address.
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(text)) return null;
  // An embedded IPv4 tail (::ffff:192.0.2.1) is two groups.
  const ipv4Tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Tail) {
    const octets = ipv4Tail.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) return null;
    const tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    text = text.slice(0, ipv4Tail.index) + tail.map((group) => group.toString(16)).join(':');
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(missing).fill('0'), ...tail];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

/**
 * The limiter key for `request`: its IPv4 address, or its IPv6 /64.
 * @param {Request} request
 * @returns {string}
 */
export function rateLimitKey(request) {
  const address = (request.headers.get('CF-Connecting-IP') || '').trim();
  if (!address) return 'unknown';
  if (!address.includes(':')) return address;
  const groups = ipv6Groups(address);
  if (!groups) return address;
  // An IPv4 client reached over IPv6 (::ffff:192.0.2.1) is still that one IPv4 client.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.');
  }
  const prefix = groups.slice(0, 4).map((group) => group.toString(16).padStart(4, '0'));
  return `${prefix.join(':')}::/64`;
}

/**
 * True when `request` is within `limiter`'s limit, or when there is no limiter (tests, or a copy
 * deployed without the binding). A limiter that fails lets the request through: an outage of the
 * limiter should not take sign-in, pings or donations down with it.
 * @param {{limit(options: {key: string}): Promise<{success: boolean}>}|null|undefined} limiter
 * @param {Request} request
 * @returns {Promise<boolean>}
 */
export async function isWithinLimit(limiter, request) {
  if (!limiter) return true;
  try {
    const { success } = await limiter.limit({ key: rateLimitKey(request) });
    return success !== false;
  } catch (error) {
    console.error('Rate limiter failed', error);
    return true;
  }
}
