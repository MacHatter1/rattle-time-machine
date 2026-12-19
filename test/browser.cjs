'use strict'

// Exercise the archived report on file:// with the network disconnected.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium,firefox,webkit} = require('playwright')
const {AxeBuilder} = require('@axe-core/playwright')
const {render} = require('../report/index.cjs')
const data = require('../experiment/results.json')

const engine = process.env.BROWSER || 'chromium'
const browserType = { chromium,firefox,webkit }[engine]
const url = pathToFileURL(path.resolve(__dirname,'../demo.html')).href
const control = data.runs.find(r=>r.id==='dither-transpose')

async function main(){
  const browser = await browserType.launch(engine==='chromium' && process.env.CHROMIUM_PATH
    ? {executablePath:process.env.CHROMIUM_PATH} : {})
  const errors = []
  try {
    const context = await browser.newContext({offline:true,reducedMotion:'reduce'})
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    const btn = name=>page.getByRole('button',{name,exact:typeof name==='string'})
    const fits = async name=>{
      const [width,viewport] = await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
      assert.ok(width<=viewport,name+' overflows '+viewport+' by '+(width-viewport))
    }
    const audit = async name=>{
      const violations=(await new AxeBuilder({page}).options({preload:false}).analyze()).violations
      for(const v of violations)errors.push([name,v.id,v.impact,v.nodes[0].target,v.nodes[0].failureSummary?.slice(0,150)])
    }
    async function download(name) {
      const pending=page.waitForEvent('download')
      await btn(name).click()
      return fs.readFileSync(await (await pending).path(),'utf8')
    }
    for(const width of [1320,1024,860,768,390,320]){
      await page.setViewportSize({width,height:872})
      await page.goto(url)
      await btn(/See the lost row/).waitFor()
      await fits('Overview')
      assert.equal(await page.locator('#runs .run').count(),8)
      if(width===1320||width===390)await audit('Overview')
      await btn(/See the lost row/).click()
      await fits('Changed dimensions')
      assert.match(await page.locator('.pixel-lab').innerText(),/No pixel/)
      assert.match(await page.locator('#group-body').innerText(),/3 × 2/)
      assert.match(await page.locator('#group-body').innerText(),/3 × 1/)
      assert.ok(page.url().endsWith('#resize-floor/resize'))
      if(width===1320||width===390){
        await audit('Resize comparison')
        await btn('View patch').click()
        await audit('Patch')
        assert.equal(await download('Download patch'),data.runs.find(r=>r.id==='resize-floor').patch)
        await page.keyboard.press('Escape')
        await btn('Method').click()
        await audit('Method')
        assert.ok((await page.getByRole('dialog').innerText()).includes(data.study.prompt.trim()))
        await page.keyboard.press('Escape')
        assert.deepEqual(JSON.parse(await download('Save JSON')),data)
        await btn('↑ All runs').click()
        await btn(/Inspect changed pixels/).click()
        const values = page.locator('.pixel-pane code')
        const observed = control.groups.find(g=>g.id==='async').first
        const sample = v=>'RGBA '+v.value.data.values.slice(36,40).join(', ')
        assert.deepEqual(await values.allTextContents(),[sample(observed.before),sample(observed.after)])
        await btn('Next change →').click()
        assert.equal(await page.getByRole('slider').inputValue(),'17')
        await btn('Next differing group →').click()
        assert.ok(page.url().endsWith('#dither-transpose/seeded'))
        if (width<681) await page.getByLabel('Choose a group').selectOption('10')
        else await btn(/^Rattle fixtures/).click()
        assert.match(await page.locator('.pixel-note').innerText(),/zero alpha/)
        const check = page.getByLabel('Show transparency')
        await check.check()
        assert.ok(await check.isChecked())
        assert.ok(page.url().endsWith('#dither-transpose/rattle'))
        await page.reload()
        await page.locator('.pixel-lab').waitFor()
        assert.match(await page.locator('.pixel-note').innerText(),/zero alpha/)
        await btn(/Run 02/).click({position:{x:35,y:20}})
        await btn('View patch').click()
        assert.equal(await download('Download patch'),data.runs[1].patch)
        await page.keyboard.press('Escape')
        await btn('Run record').click()
        await page.getByText(data.runs[1].model,{exact:true}).waitFor()
        await page.keyboard.press('Escape')
        await btn(/Inspect file hashes/).click()
        await page.getByText(data.before.sha256,{exact:true}).first().waitFor()
        await page.keyboard.press('Escape')
      }
    }
    const story = pathToFileURL(path.resolve(__dirname, '../resize-proof/index.html')).href
    for (const width of [1320, 906, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 880 })
      await page.goto(story)
      await fits('Missing row')
      assert.equal(await page.innerText('#original-size'), '3 × 2')
      assert.equal(await page.innerText('#changed-size'), '3 × 1')
      assert.match(await page.innerText('#relation'), /1.5 < 1.5/)
      assert.equal(await page.locator('#choices .lost').count(), 7)
      if (width === 1320 || width === 320) await audit('Resize decision')
      await btn('Hide the error').click()
      assert.match(await page.innerText('#reason'), /minimum hides/)
      assert.equal(await page.innerText('#badge'), 'Same height')
      await btn('Exact fit').click()
      assert.equal(await page.innerText('#changed-size'), '4 × 2')
      await page.locator('#target').press('ArrowRight')
      assert.equal(await page.innerText('#changed-size'), '5 × 2')
      assert.equal(await page.innerText('#original-size'), '5 × 3')
      await page.locator('#choices button').last().click()
      assert.ok(page.url().endsWith('#2/1/16'))
      await page.goto(story + '#1/16/16')
      await page.waitForFunction(() => document.getElementById('original-size').textContent === '16 × 256')
      await fits('Tall resize')
      await page.goto(story + '#0/17/bad')
      await page.waitForFunction(() => document.getElementById('original-size').textContent === '3 × 2')
      await page.goto(story + '#2/1/3')
    }
    // A report generated from user-supplied strings must keep them inert.
    const unsafeText='</script><img src=x onerror="throw Error(1)">'
    const candidate={...data.runs[0],role:'candidate',label:unsafeText,status:'inconclusive',groups:[],note:unsafeText}
    await page.goto('about:blank')
    await page.setContent(render({version:1,title:'Ouroboros',subtitle:'Local comparison',before:data.before,runs:[candidate]}))
    await page.getByText('Comparison report').waitFor()
    assert.equal(await page.locator('img').count(),0)
    assert.ok((await page.locator('#current').innerText()).includes(unsafeText))
    assert.equal(await page.locator('.walk').count(),0)
    assert.deepEqual(errors,[])
    console.log(engine+' · six widths, pixel samples, deep links, downloads, offline rendering and accessibility passed')
  } finally {await browser.close()}
}

main().catch(e=>{console.error(e);process.exitCode=1})
