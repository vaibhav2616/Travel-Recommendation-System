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
    this.consoleLogs = [];
    this.pageErrors = [];
    this.networkErrors = [];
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
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map(a => a.value || a.description || JSON.stringify(a)).join(' ');
        this.consoleLogs.push({ type: msg.params.type, text });
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const text = msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || '');
        this.pageErrors.push(text);
        console.error(`[Browser Exception]`, text);
      } else if (msg.method === 'Network.responseReceived') {
        if (msg.params.response.status >= 400) {
          this.networkErrors.push(`${msg.params.response.status} ${msg.params.response.url}`);
          console.warn(`[Network Error ${msg.params.response.status}]`, msg.params.response.url);
        }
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
    console.log(`✓ Saved 1920x1080 photo: ${path.basename(outputPath)} (${(buffer.length / 1024).toFixed(1)} KB)`);
  }

  async scrollToElement(selector) {
    await this.evaluate(`
      (function() {
        const el = document.querySelector('${selector}');
        if (el) {
          el.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
      })()
    `);
    await sleep(700);
  }

  async scrollToY(y) {
    await this.evaluate(`window.scrollTo({ top: ${y}, behavior: 'instant' })`);
    await sleep(700);
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function run() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const tempProfile = path.join(process.env.TEMP || 'C:\\temp', 'chrome_cdp_inspect_' + Date.now());
  const screenshotsDir = path.resolve(__dirname, '..', 'screenshots');
  if (!fs.existsSync(screenshotsDir)) fs.mkdirSync(screenshotsDir, { recursive: true });

  console.log('Spawning Chrome 1920x1080 headless...');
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

    const pages = await fetchJson('http://127.0.0.1:9222/json/list');
    let pageTarget = pages.find(p => p.type === 'page');
    const client = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await client.connect();

    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Network.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false
    });

    console.log('Navigating to http://127.0.0.1:8000 ...');
    await client.send('Page.navigate', { url: 'http://127.0.0.1:8000' });
    await sleep(2500);

    // Ensure recommendations are loaded
    console.log('Waiting for recommendation content to settle...');
    await client.evaluate(`
      new Promise((resolve) => {
        if (document.querySelector('#destName') && document.querySelector('#destName').textContent.trim() !== '') {
          return resolve(true);
        }
        document.querySelector('#generateBtn')?.click();
        setTimeout(resolve, 2000);
      })
    `);
    await sleep(1500);

    const metrics = await client.evaluate(`
      ({
        title: document.title,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.body.scrollWidth,
        scrollHeight: document.body.scrollHeight,
        hasHorizontalOverflow: document.body.scrollWidth > window.innerWidth,
        destTitle: document.querySelector('#destName')?.textContent,
        packageTiers: Array.from(document.querySelectorAll('.package-card h4')).map(e => e.textContent)
      })
    `);
    console.log('Page Metrics & Diagnostics:\n', JSON.stringify(metrics, null, 2));

    // 1. Hero & Multi-level Filter Dashboard (Default Monsoon)
    console.log('\n[1/13] Capturing Hero and Filters...');
    await client.scrollToY(0);
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '01_hero_and_filters_monsoon.png'));

    // 2. Destination Banner Card & Editorial Story
    console.log('[2/13] Capturing Destination Banner & Expedition Narrative...');
    await client.scrollToElement('#destBanner');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '02_destination_banner_and_narrative.png'));

    // 3. Highway Microclimate Simulator (On-Device Deep Neural Network)
    console.log('[3/13] Capturing Highway Route Weather Simulator...');
    await client.scrollToElement('#mlSimulatorModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '03_highway_microclimate_simulator.png'));

    // 4. Scrub to Alpine Mountain Pass (Checkpoint 8: Solang Valley / Rohtang, 2480m)
    console.log('[4/13] Scrubbing route to Alpine High Pass...');
    await client.evaluate(`
      (function() {
        const ticks = document.querySelectorAll('.s-tick');
        if (ticks.length > 0) {
          ticks[ticks.length - 1].click();
        }
      })()
    `);
    await sleep(900);
    await client.captureScreenshot(path.join(screenshotsDir, '04_alpine_high_pass_scrubbed.png'));

    // 5. Climate & Reality Check Module
    console.log('[5/13] Capturing Climate & Reality Check...');
    await client.scrollToElement('#weatherModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '05_weather_climate_reality_check.png'));

    // 6. 3-Tier Indian Pricing Packages (Comfort Tier Active)
    console.log('[6/13] Capturing 3-Tier Pricing Packages (Comfort)...');
    await client.scrollToElement('#packagesModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '06_pricing_packages_three_tier.png'));

    // 7. Select Royal Luxury Tier
    console.log('[7/13] Switching to Royal Luxury Tier...');
    await client.evaluate(`
      (function() {
        const luxuryCard = document.querySelector('[data-tier="luxury"]');
        if (luxuryCard) luxuryCard.click();
      })()
    `);
    await sleep(900);
    await client.captureScreenshot(path.join(screenshotsDir, '07_pricing_packages_luxury_selected.png'));

    // 8. Highway Corridor Timeline & Dhabas
    console.log('[8/13] Capturing Highway Timeline & Dhabas...');
    await client.scrollToElement('#routeModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '08_highway_timeline_and_dhabas.png'));

    // 9. Detailed Day-by-Day Chronicle Itinerary
    console.log('[9/13] Capturing Detailed Itinerary...');
    await client.scrollToElement('#itineraryModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '09_day_by_day_itinerary.png'));

    // 10. Handpicked Stays & Authentic Diners
    console.log('[10/13] Capturing Stays & Diners...');
    await client.scrollToElement('#staysFoodModule');
    await sleep(600);
    await client.captureScreenshot(path.join(screenshotsDir, '10_handpicked_stays_and_dhabas.png'));

    // 11. Himalayan Winter Season Trigger (Barfani Chills & Snow)
    console.log('[11/13] Triggering Himalayan Winter Season...');
    await client.scrollToY(0);
    await client.evaluate(`
      (function() {
        const winterBtn = document.querySelector('[data-season="winter"]');
        if (winterBtn) winterBtn.click();
      })()
    `);
    await sleep(2500);
    await client.captureScreenshot(path.join(screenshotsDir, '11_season_himalayan_winter_snow.png'));

    // 12. Autumn Misty Foliage Season Trigger (Sharad & Falling Leaves)
    console.log('[12/13] Triggering Autumn Misty Season...');
    await client.evaluate(`
      (function() {
        const autumnBtn = document.querySelector('[data-season="autumn"]');
        if (autumnBtn) autumnBtn.click();
      })()
    `);
    await sleep(2500);
    await client.captureScreenshot(path.join(screenshotsDir, '12_season_autumn_mist_leaves.png'));

    // 13. Summer Sunshine Season Trigger (Grishma & Golden Dust Motes)
    console.log('[13/13] Triggering Summer Sunshine Season...');
    await client.evaluate(`
      (function() {
        const summerBtn = document.querySelector('[data-season="summer"]');
        if (summerBtn) summerBtn.click();
      })()
    `);
    await sleep(2500);
    await client.captureScreenshot(path.join(screenshotsDir, '13_season_summer_sunshine.png'));

    console.log('\n=== COMPLETE FLAW AUDIT SUMMARY ===');
    console.log('Console Errors:', client.pageErrors.length === 0 ? 'None (Clean)' : client.pageErrors);
    console.log('Network 4xx/5xx Errors:', client.networkErrors.length === 0 ? 'None (Clean)' : client.networkErrors);
    console.log('Horizontal Overflow:', metrics.hasHorizontalOverflow ? 'FAILED' : 'Passed (Clean 1920px)');
    console.log('Total Screenshots Saved:', 13);

    client.close();
  } finally {
    chrome.kill('SIGKILL');
  }
}

run().catch(err => {
  console.error('Inspect error:', err);
  process.exit(1);
});
