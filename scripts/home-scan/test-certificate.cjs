// Opt-in developer test. Nothing is installed in any trust store. The temporary
// issuer signs one IP certificate and its private key is discarded immediately.
const { execFileSync } = require('node:child_process');
const { X509Certificate, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isIPv4 } = require('node:net');

function makeTestCertificate(address) {
  if (!isIPv4(address)) throw new Error('Choose a private Wi-Fi address with HADW_SCAN_ADDRESS.');
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hadw-phone-'));
  const file = (name) => path.join(parent, name);
  const serial = randomBytes(12).toString('hex');
  const issuer = '3D Home test ' + serial.slice(0, 8);
  const run = (...args) =>
    execFileSync('openssl', args, { cwd: parent, stdio: ['ignore', 'ignore', 'pipe'] });
  const cleanup = () => fs.rmSync(parent, { recursive: true, force: true });
  try {
    fs.writeFileSync(
      file('capture.cnf'),
      [
        '[req]',
        'prompt = no',
        'distinguished_name = dn',
        '[dn]',
        'CN = ' + issuer,
        '[root]',
        'basicConstraints = critical,CA:TRUE,pathlen:0',
        'keyUsage = critical,keyCertSign,cRLSign',
        'subjectKeyIdentifier = hash',
        '[leaf]',
        'basicConstraints = critical,CA:FALSE',
        'keyUsage = critical,digitalSignature,keyEncipherment',
        'extendedKeyUsage = serverAuth',
        'subjectAltName = IP:' + address,
        'subjectKeyIdentifier = hash',
        'authorityKeyIdentifier = keyid',
      ].join('\n') + '\n'
    );
    const keyArgs = ['-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', 'capture.cnf'];
    run(
      'req',
      '-x509',
      ...keyArgs,
      '-extensions',
      'root',
      '-days',
      '1',
      '-keyout',
      'issuer.key',
      '-out',
      'issuer.pem'
    );
    run(
      'req',
      '-new',
      ...keyArgs,
      '-subj',
      '/CN=' + address,
      '-keyout',
      'server.key',
      '-out',
      'server.csr'
    );
    run(
      'x509',
      '-req',
      '-sha256',
      '-days',
      '1',
      '-in',
      'server.csr',
      '-CA',
      'issuer.pem',
      '-CAkey',
      'issuer.key',
      '-set_serial',
      '0x' + serial,
      '-extfile',
      'capture.cnf',
      '-extensions',
      'leaf',
      '-out',
      'server.pem'
    );
    fs.unlinkSync(file('issuer.key'));
    run('verify', '-CAfile', 'issuer.pem', 'server.pem');
    const publicRoot = new X509Certificate(fs.readFileSync(file('issuer.pem')));
    const share = file('3D-Home-Test.cer');
    fs.writeFileSync(share, publicRoot.raw);
    // Reveal a folder containing only the public certificate. Keep the
    // server key in memory and remove the signing material before returning.
    const tls = {
      cert: fs.readFileSync(file('server.pem')),
      key: fs.readFileSync(file('server.key')),
      minVersion: 'TLSv1.2',
    };
    for (const name of ['server.pem', 'server.key', 'server.csr', 'capture.cnf', 'issuer.pem'])
      fs.unlinkSync(file(name));
    return {
      address,
      share,
      tls,
      issuer,
      cleanup,
      fingerprint: publicRoot.fingerprint256,
      expiresAt: Date.parse(publicRoot.validTo),
    };
  } catch (error) {
    cleanup();
    if (error.code === 'ENOENT')
      throw new Error('Install OpenSSL or supply an existing trusted certificate and key.', {
        cause: error,
      });
    throw error;
  }
}

module.exports = { makeTestCertificate };
