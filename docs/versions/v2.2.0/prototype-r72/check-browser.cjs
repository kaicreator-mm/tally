// Optional Playwright carrier for browser-check.js. Uses disposable contexts.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
async function run() {
  const browser = await chromium.launch();
  try {
    const url = pathToFileURL(path.join(__dirname,'Tally-v2.2.0-Engineering.html')).href;
    const check = fs.readFileSync(path.join(__dirname,'browser-check.js'),'utf8');
    for (const width of [1440,1280,768,390,375]) {
      const context = await browser.newContext({viewport:{width,height:844},offline:true});
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
      await page.goto(url);
      const result = await page.evaluate(check);
      assert.equal(result.width,width);
      assert.deepEqual(result.overflow,[]);
      assert.deepEqual(errors,[]);
      console.log(result);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
