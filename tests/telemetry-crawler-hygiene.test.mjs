import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PUBLIC_DIR = path.join(ROOT, 'public_site');
const ORIGIN = 'https://art-appraisers-directory.appraisily.com';
const TELEMETRY_PATH = path.join(PUBLIC_DIR, 'assets', 'appraisily-directory-telemetry-20261001-v3.js');

function runTelemetry({ url, userAgent }) {
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="en"><head></head><body>
      <a id="ins" href="https://appraisily.com/insurance?utm_source=directory&utm_medium=intent_chooser&utm_campaign=chicago&utm_content=insurance" data-gtm-event="directory_cta" data-cta-kind="insurance">insurance</a>
      <a id="start" href="https://appraisily.com/start?utm_source=directory&utm_medium=header&utm_content=start" data-gtm-event="directory_cta" data-cta-kind="signed_report">Start</a>
      <a id="screener" href="https://appraisily.com/screener">Check free</a>
      <a id="city" href="/location/chicago/">Chicago</a>
    </body></html>`,
    { url, runScripts: 'outside-only' }
  );
  const fetchCalls = [];
  Object.defineProperty(dom.window.navigator, 'userAgent', { value: userAgent, configurable: true });
  dom.window.fetch = async (input, init) => {
    fetchCalls.push({ input: String(input), init });
    return { ok: true, status: 204, text: async () => '', json: async () => ({}) };
  };
  Object.defineProperty(dom.window, 'crypto', {
    value: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    configurable: true,
  });

  const code = fs.readFileSync(TELEMETRY_PATH, 'utf8');
  const script = new vm.Script(code, { filename: 'appraisily-directory-telemetry-20261001-v3.js' });
  script.runInContext(dom.getInternalVMContext());

  return {
    document: dom.window.document,
    fetchCalls,
  };
}

test('art directory telemetry bootstrap does NOT append journey_id or fire analytics beacons for Googlebot', () => {
  const { document, fetchCalls } = runTelemetry({
    url: `${ORIGIN}/location/chicago/`,
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  });

  const ins = document.getElementById('ins');
  const start = document.getElementById('start');
  const screener = document.getElementById('screener');
  assert.equal(ins.getAttribute('href').includes('journey_id'), false, 'Googlebot must never see journey_id on /insurance');
  assert.equal(start.getAttribute('href').includes('journey_id'), false, 'Googlebot must never see journey_id on /start');
  assert.equal(screener.getAttribute('href').includes('journey_id'), false, 'Googlebot must never see journey_id on /screener');
  assert.match(ins.getAttribute('rel') || '', /\bnofollow\b/);
  assert.match(start.getAttribute('rel') || '', /\bnofollow\b/);
  assert.match(screener.getAttribute('rel') || '', /\bnofollow\b/);
  assert.equal(fetchCalls.length, 0, 'Googlebot must not trigger /api/public/analytics/collect');
});

test('art directory telemetry bootstrap still stamps journey_id and fires first-party arrival for real users and synthetic QA', () => {
  const human = runTelemetry({
    url: `${ORIGIN}/location/chicago/`,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
  });
  const humanIns = new URL(human.document.getElementById('ins').getAttribute('href'));
  assert.equal(humanIns.searchParams.get('journey_id'), '11111111-2222-4333-8444-555555555555');
  assert.equal(humanIns.searchParams.get('seo_site'), 'art_directory');
  assert.equal(humanIns.searchParams.get('ref_path'), '/location/chicago/');
  assert.match(human.document.getElementById('ins').getAttribute('rel') || '', /\bnofollow\b/);
  assert.ok(human.fetchCalls.some((c) => c.input.includes('/api/public/analytics/collect')));

  const qa = runTelemetry({
    url: `${ORIGIN}/location/chicago/?appraisily_synthetic=synthetic_browser`,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/128.0.0.0 Safari/537.36',
  });
  const qaIns = new URL(qa.document.getElementById('ins').getAttribute('href'));
  assert.equal(qaIns.searchParams.get('journey_id'), '11111111-2222-4333-8444-555555555555');
  assert.equal(qaIns.searchParams.get('appraisily_synthetic'), 'synthetic_browser');
});
