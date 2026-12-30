/** Handle Home Assistant discovery, endpoint selection and connection tests. */
const { net } = require('electron');
const { resolveActiveHomeAssistantUrl } = require('../ha-endpoints.cjs');
const { discoverHomeAssistantServers } = require('../ha-discovery.cjs');

function registerConnectionRoutes(runtime) {
  const { ipcRoutes, isPlaceholderOrEmptyToken, normalizeHomeAssistantBaseUrlForIpc } = runtime;

  function testHomeAssistantApiRoot(baseUrl, token, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const normalizedBaseUrl = normalizeHomeAssistantBaseUrlForIpc(baseUrl);
      const normalizedToken = typeof token === 'string' ? token.trim() : '';
      if (!normalizedBaseUrl || isPlaceholderOrEmptyToken(normalizedToken)) {
        resolve({ success: false, code: 'invalid-url' });
        return;
      }

      let completed = false;
      const request = net.request({
        method: 'GET',
        url: `${normalizedBaseUrl}/api/`,
        redirect: 'follow',
      });

      const finish = (result) => {
        if (completed) return;
        completed = true;
        clearTimeout(timeoutId);
        try {
          request.abort();
        } catch {
          /* noop */
        }
        resolve(result);
      };

      const timeoutId = setTimeout(() => {
        finish({ success: false, code: 'unreachable', error: 'Request timed out' });
      }, timeoutMs);

      request.setHeader('Authorization', `Bearer ${normalizedToken}`);
      request.setHeader('Accept', 'application/json');

      request.on('response', (response) => {
        const statusCode = Number(response.statusCode || 0);
        response.on('data', () => {});
        response.on('end', () => {
          if (statusCode >= 200 && statusCode < 300) {
            finish({ success: true, code: 'ok', status: statusCode, url: normalizedBaseUrl });
            return;
          }
          if (statusCode === 401 || statusCode === 403) {
            finish({ success: false, code: 'auth-failed', status: statusCode });
            return;
          }
          finish({ success: false, code: 'unreachable', status: statusCode });
        });
      });

      request.on('error', (error) => {
        finish({ success: false, code: 'unreachable', error: error?.message || String(error) });
      });

      try {
        request.end();
      } catch (error) {
        finish({ success: false, code: 'unreachable', error: error?.message || String(error) });
      }
    });
  }

  ipcRoutes.handle('set-active-ha-url', async (_sender, rawUrl) => {
    runtime.activeHomeAssistantUrl = resolveActiveHomeAssistantUrl(runtime.config, rawUrl);
    return { success: true, url: runtime.activeHomeAssistantUrl };
  });

  ipcRoutes.handle('discover-home-assistant', async () => {
    const fetchText = async (url, { timeoutMs = 2500 } = {}) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();
      try {
        const response = await net.fetch(url, {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
        });
        const body = await response.text();
        return { status: response.status, body };
      } finally {
        clearTimeout(timer);
      }
    };
    return discoverHomeAssistantServers({ fetchText });
  });

  ipcRoutes.handle('test-ha-connection', async (_sender, url, token) => {
    return testHomeAssistantApiRoot(url, token);
  });
}

module.exports = { registerConnectionRoutes };
