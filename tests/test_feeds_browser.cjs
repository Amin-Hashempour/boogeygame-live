// Requires Playwright and Chromium (available in the development environment).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  try {
    const page = await browser.newPage();
    const script = fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
    await page.addScriptTag({content:script.slice(script.indexOf('function feedURL('),script.indexOf('// Bound each transport'))});
    const result = await page.evaluate(() => {
      const items = parseFeed(`<rss><channel>
        <item><title>Without image</title><link>https://vigiato.net/r/one</link><description><![CDATA[<p>News text</p>]]></description></item>
        <item><title>With image</title><link>https://vigiato.net/r/two</link><description><![CDATA[<img data-src="/cover.jpg">]]></description></item>
        <item><title>No link</title><description>No link</description></item>
      </channel></rss>`, 'https://vigiato.net');
      return {items,empty:feedURL('', 'https://vigiato.net'),spaces:feedURL('  ', 'https://vigiato.net')};
    });
    assert.equal(result.empty,''); assert.equal(result.spaces,'');
    assert.equal(result.items.length,2);
    assert.equal(result.items[0].image,'');
    assert.equal(result.items[1].image,'https://vigiato.net/cover.jpg');
    console.log('PASS: missing RSS image/link stays empty; relative image preserved; missing link excluded');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
