const { chromium } = require('@playwright/test');

(async () => {
  let loginRes = await fetch('http://localhost:8000/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin2026' }),
  });
  if (loginRes.status === 429) {
    console.log('login rate limited, waiting 60s');
    await new Promise((r) => setTimeout(r, 61000));
    loginRes = await fetch('http://localhost:8000/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Admin2026' }),
    });
  }
  console.log('login', loginRes.status);
  const tokens = await loginRes.json();

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(([a, r]) => {
    localStorage.setItem('visionops-auth-token', a);
    localStorage.setItem('visionops-auth-refresh-token', r);
    localStorage.setItem('visionops-auth', 'true');
  }, [tokens.access_token, tokens.refresh_token]);
  const page = await context.newPage();

  const streamResponses = [];
  page.on('response', (res) => {
    const url = res.url();
    if (url.includes('/stream/')) {
      streamResponses.push(`${res.status()} ${url.replace(/token=[^&]+/, 'token=...')}`);
    }
  });
  page.on('pageerror', (err) => console.log('PAGEERROR', err.message));

  await page.goto('http://localhost:5173/live');
  await page.waitForSelector('#live-camera');
  await page.waitForTimeout(1000);

  async function snap(label) {
    const info = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('.live-feed-grid img.video-stream'));
      const cards = Array.from(document.querySelectorAll('.live-feed-grid > .card'));
      return {
        gridClass: document.querySelector('.live-feed-grid')?.className,
        imgs: imgs.map((i) => ({
          alt: i.getAttribute('alt'),
          src: i.getAttribute('src')?.replace(/token=[^&]+/, 'token=...'),
          naturalWidth: i.naturalWidth,
          naturalHeight: i.naturalHeight,
        })),
        failedText: document.querySelector('.live-feed-grid')?.textContent?.includes('Start the worker') ?? false,
        authFailed: document.querySelector('.live-feed-grid')?.textContent?.includes('Could not authorize') ?? false,
        cardWidths: cards.map((c) => Math.round(c.getBoundingClientRect().width)),
      };
    });
    console.log(label, JSON.stringify(info));
    return info;
  }

  await page.selectOption('#live-camera', 'camera_1');
  await page.waitForTimeout(1800);
  let s = await snap('single camera_1');
  if (s.imgs.length !== 1 || !s.imgs[0].naturalWidth) throw new Error('single feed did not load');

  await page.selectOption('#live-secondary-camera', 'camera_2');
  await page.waitForTimeout(1800);
  s = await snap('dual camera_1 + camera_2');
  if (s.imgs.length !== 2 || s.imgs.some((i) => !i.naturalWidth)) throw new Error('dual feeds did not load');
  if (s.gridClass.includes('is-single')) throw new Error('is-single should not be set for dual');

  await page.selectOption('#live-secondary-camera', '');
  await page.waitForTimeout(600);
  s = await snap('back to single');
  if (!s.gridClass.includes('is-single')) throw new Error('is-single missing for single');

  // Rapidly switch main and secondary, including invalid overlaps.
  for (let i = 0; i < 30; i++) {
    await page.selectOption('#live-camera', i % 2 === 0 ? 'camera_2' : 'camera_1');
    if (i % 3 === 0) {
      await page.selectOption('#live-secondary-camera', i % 2 === 0 ? 'camera_1' : 'camera_2');
    }
    await page.waitForTimeout(i % 5 === 0 ? 0 : 30);
  }

  await page.selectOption('#live-secondary-camera', '');
  await page.selectOption('#live-camera', 'camera_1');
  await page.waitForTimeout(2000);
  s = await snap('after rapid switching, camera_1');
  if (s.imgs.length !== 1 || !s.imgs[0].naturalWidth || s.failedText || s.authFailed) {
    throw new Error('feed broken after rapid switching');
  }

  await page.selectOption('#live-secondary-camera', 'camera_2');
  await page.waitForTimeout(2000);
  s = await snap('after rapid switching, dual');
  if (s.imgs.length !== 2 || s.imgs.some((i) => !i.naturalWidth) || s.failedText || s.authFailed) {
    throw new Error('dual feeds broken after rapid switching');
  }

  console.log('stream responses', streamResponses);
  await browser.close();
  console.log('PASS');
})().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
