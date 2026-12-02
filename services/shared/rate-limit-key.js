// The key a Worker hands its rate limiter for a request: who is asking, as far as a limit can tell.
//
// An IPv4 address is one client. An IPv6 home connection is usually given a whole /64, 2^64
// addresses, and a client can send every request from a new one, so keyed on its full address it
// got a fresh limit each time. It is keyed on its /64 instead, which a home or office shares.
//
// The key is only handed to the limiter; it is never stored or logged.

/** The /64 an IPv6 address belongs to, as eight hex digits per half, or '' for anything else. */
function ipv6Prefix64(address) {
  let text = address.trim().toLowerCase();
  // A zone (fe80::1%eth0) is not part of the address.
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(text) || !text.includes(':')) return '';
  // An embedded IPv4 tail (::ffff:192.0.2.1) is two groups.
  const ipv4Tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Tail) {
    const octets = ipv4Tail.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) return '';
    const groups = [
      ((octets[0] << 8) | octets[1]).toString(16),
      ((octets[2] << 8) | octets[3]).toString(16),
    ];
    text = text.slice(0, ipv4Tail.index) + groups.join(':');
  }
  const halves = text.split('::');
  if (halves.length > 2) return '';
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return '';
  const groups = [...head, ...Array(missing).fill('0'), ...tail];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return '';
  return `${groups
    .slice(0, 4)
    .map((group) => group.padStart(4, '0'))
    .join(':')}::/64`;
}

/** The limiter key for `request`: its IPv4 address, or its IPv6 /64. */
export function rateLimitKey(request) {
  const address = (request.headers.get('CF-Connecting-IP') || '').trim();
  if (!address) return 'unknown';
  if (!address.includes(':')) return address;
  // An IPv4 client reached over IPv6 is still that one IPv4 client.
  const mappedIpv4 = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mappedIpv4) return mappedIpv4[1];
  return ipv6Prefix64(address) || address;
}
