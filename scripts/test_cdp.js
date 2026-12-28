const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.callbacks = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });

    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.callbacks.has(msg.id)) {
        const { resolve, reject } = this.callbacks.get(msg.id);
        this.callbacks.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const reqId = this.id++;
      this.callbacks.set(reqId, { resolve, reject });
      this.ws.send(JSON.stringify({ id: reqId, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime evaluation failed');
    }
    return res.result ? res.result.value : undefined;
  }

  async captureScreenshot(outputPath) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(res.data, 'base64');
    fs.writeFileSync(outputPath, buffer);
    console.log(`Saved screenshot: ${outputPath} (${buffer.length} bytes)`);
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function main() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const tempProfile = path.join(process.env.TEMP || 'C:\\temp', 'chrome_cdp_' + Date.now());
  
  console.log('Launching headless Chrome with remote debugging on port 9222...');
  const chrome = spawn(chromePath, [
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${tempProfile}`,
    '--window-size=1920,1080',
    'about:blank'
  ]);

  chrome.on('error', (err) => console.error('Chrome spawn error:', err));

  try {
    let version = null;
    for (let i = 0; i < 20; i++) {
      try {
        version = await fetchJson('http://127.0.0.1:9222/json/version');
        if (version && version.webSocketDebuggerUrl) break;
      } catch (e) {
        await sleep(500);
      }
    }

    if (!version) {
      throw new Error('Failed to connect to Chrome debugging endpoint');
    }
    console.log('Connected to Chrome:', version.Browser);

    // Create a new target page for 127.0.0.1:8000
    const pages = await fetchJson('http://127.0.0.1:9222/json/list');
    let pageTarget = pages.find(p => p.type === 'page');
    if (!pageTarget) {
      throw new Error('No target page found in Chrome');
    }

    const client = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await client.connect();
    console.log('WebSocket connected to target page');

    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false
    });

    console.log('Navigating to http://127.0.0.1:8000 ...');
    await client.send('Page.navigate', { url: 'http://127.0.0.1:8000' });
    await sleep(2000);

    const title = await client.evaluate('document.title');
    console.log('Page Title:', title);

    const testShotPath = path.resolve(__dirname, '..', 'screenshots', '00_test_initial.png');
    await client.captureScreenshot(testShotPath);

    client.close();
  } finally {
    chrome.kill('SIGKILL');
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
