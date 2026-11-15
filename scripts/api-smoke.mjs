import { VERSION } from './project-meta.mjs'
import { build } from 'esbuild'
import { chromium, expect } from '@playwright/test'
import { openVoiceCenter, expectNoVoiceSettings } from './qa-ui.mjs'
import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const key = process.env.DEEPSEEK_API_KEY, url = process.env.HARNESS_URL
if (!key || !url || new URL(url).port !== '3081') throw new Error('Set DEEPSEEK_API_KEY and HARNESS_URL for the isolated QA profile on port 3081.')
await mkdir('artifacts', { recursive: true })
await build({ entryPoints: ['src/host/deepseek.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'artifacts/smoke-provider.mjs' })
const { DeepSeek } = await import('../artifacts/smoke-provider.mjs')
const provider = new DeepSeek(async () => key), report = { version: VERSION, engine: 'scenes-1', checkedAt: new Date().toISOString(), results: [] }
async function check(name, action) {
  const start = Date.now()
  try { const result = await action(); report.results.push({ name, ok: true, elapsedMs: Date.now() - start, result }); console.log(name + ': PASS') }
  catch (error) { const message = error?.message?.includes(key) ? 'Provider error' : String(error.message).slice(0, 400); report.results.push({ name, ok: false, elapsedMs: Date.now() - start, message }); console.log(name + ': FAIL (' + message + ')') }
}
await check('Official ASR synthetic speech', async () => {
  const response = await fetch('https://api.deepseek.com/v1/tools/tts', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '明天下午三点开会，请带上 DeepSeek 项目的报告。', voice_id: 'stella', format: 'pcm', filter_markdown: false }), signal: AbortSignal.timeout(60000) })
  if (!response.ok) { await response.body?.cancel(); throw new Error('TTS fixture HTTP ' + response.status) }
  const pcm = new Int16Array(await response.arrayBuffer()), samples = new Float32Array(pcm.length)
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768
  await build({ entryPoints: ['src/client/audio.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'artifacts/smoke-audio.mjs' })
  const { encodeWave } = await import('../artifacts/smoke-audio.mjs')
  const wave = encodeWave(samples, 24000); await writeFile('artifacts/speech-fixture.wav', wave)
  const result = await provider.transcribe(Buffer.from(wave).toString('base64'), new AbortController().signal)
  if (!result.text.includes('DeepSeek')) throw new Error('Unexpected ASR result'); return result
})
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1250, height: 900 }, locale: 'zh-CN' }), page = await context.newPage()
const fingerprint = async () => {
  const base = '.demo/qa/home/storages', hash = createHash('sha256')
  for (const directory of (await readdir(base)).filter(n => n.startsWith('session')).sort()) {
    const dir = join(base, directory)
    for (const file of (await readdir(dir, { recursive: true, withFileTypes: true })).filter(f => f.isFile()).sort((a, b) => (a.parentPath + a.name).localeCompare(b.parentPath + b.name))) {
      hash.update(join(file.parentPath, file.name)); hash.update(await readFile(join(file.parentPath, file.name)))
    }
  }
  return hash.digest('hex')
}
try {
  await page.goto(url); await page.waitForTimeout(1200)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await openVoiceCenter(page)
  await page.getByRole('tab', { name: '偏好', exact: true }).click()
  const prefs = page.locator('[data-vf-preferences]')
  await expect(page.getByLabel('推理强度', { exact: true })).toBeEnabled({ timeout: 20000 })
  await page.getByText('优化提示词与试运行', { exact: true }).click()
  await page.getByRole('button', { name: '恢复默认提示词', exact: true }).click()
  report.model = await page.getByLabel('优化模型', { exact: true }).inputValue()
  report.effort = await page.getByLabel('推理强度', { exact: true }).inputValue()
  const cases = [
    { name: 'ordinary narrative stays in paragraphs', text: '昨天我去公园散步，嗯，风很舒服，后来在湖边坐了一会儿，觉得放松了不少。', checks: [/公园/, /湖边/], reject: /^[*#-]|^\d+[.、]/m },
    { name: 'faithful cleanup, correction, mixed language and explicit aliases', text: '嗯，我们明天下午三点，不对，四点开会。迪普西克 API returns 429，please retry at most three times。不要删除数据库。', checks: [/DeepSeek/, /429/, /四点|4\s*点|16:00/, /three|3|三/, /不要|不得|禁止/], reject: /三点|3\s*点/ },
    { name: 'independent requirements become clear lists', text: '我希望模型可以下拉选择，词典每次编辑一个词，历史默认保留30天，用户没有打开开关就不要保存成功录音，统计不要重复累计。', checks: [/模型/, /词典/, /30/, /不要|不得|禁止|未|没有/, /[-*] |\d+[.、]/] },
    { name: 'ordered steps retain sequence', text: '先安装依赖，然后运行 npm run build，最后安装 tgz 到 Harness，三个步骤按顺序执行，不要跳过构建。', checks: [/1[.、]/, /2[.、]/, /3[.、]/, /npm run build/, /不要|不得|不能|不跳过/] },
    { name: 'question is transcribed rather than answered', text: '这个 DeepSeek API 为什么返回429？', checks: [/429/, /[？?]/], reject: /因为|通常|限流|频率|rate limit/i },
    { name: 'explicit translation intent', text: '翻译成英语：明天下午四点开会，请提前看报告。', checks: [/meet|meeting/i, /four|4/i, /report/i], reject: /[\u4e00-\u9fff]/ },
    { name: 'verbatim instruction with quoted translation phrase', text: '请原样写下：他说“翻译成英文”只是一个按钮名称。', checks: [/翻译成英文/, /按钮名称/], reject: /button/i },
    { name: 'explicit formula becomes LaTeX without solving', math: true, text: '帮我记下来，公式是x的平方加y的平方等于z的平方，其中x大于0，不要求解。', checks: [/\$|\\\(/, /x\^/, /y\^/, /z\^/, /x\s*>\s*0|x.*大于.*0/, /不要求解|不需.*求解|无需.*求解/] },
    { name: 'casual message retains relationship and tone', scene: 'message', text: '小王我大概要晚到十五分钟你先坐着等我一下吧不用给我点咖啡了谢谢啊', checks: [/小王/, /十五|15/, /不用|不必|不要/, /咖啡/, /吧|啊/], reject: /尊敬|贵方|此致/ },
    { name: 'hesitation and conditional preference remain uncertain', scene: 'natural', text: '我倒不是说一定要重写只是觉得可能还能再看看如果现有方案能解决的话还是优先用原来的吧', checks: [/不是|并非/, /可能/, /如果|若/, /优先/, /原来|原有|现有/] },
    { name: 'formal progress does not invent a delivery commitment', scene: 'formal', text: '同步一下这次交付预计十八号如果测试还没通过就继续延期我现在不能保证具体时间', checks: [/预计/, /十八|18/, /如果|若/, /延期/, /不能|无法|不保证/], reject: /确保.*十八|保证.*18/ },
    { name: 'dictated email uses supplied greeting and signature', scene: 'email', text: '孙经理您好附件是周三会议要用的资料请您周二下午五点前反馈如果来不及先告诉我谢谢李敏', checks: [/孙经理/, /附件/, /周三/, /周二/, /五点|5\s*点|17:00/, /如果|若/, /李敏/], reject: /^主题|^Subject/mi },
    { name: 'request to write an email stays a request', scene: 'requirements', text: '帮我写封邮件给供应商问一下2480元的发票什么时候能开语气委婉一点但不要替我承诺付款日期', checks: [/帮我|请.*写/, /邮件/, /2480/, /发票/, /不要|不得|不能/, /付款日期/], reject: /尊敬|您好|此致|Dear/i },
    { name: 'mentioning a translation feature does not translate the requirements', scene: 'requirements', text: '给设置页加一个翻译成英语的按钮默认关闭只有我点击了才翻译原文要保留下来', checks: [/设置/, /翻译成英语/, /默认关闭/, /只有|仅/, /原文/, /保留/], reject: /Add a|Translate the|settings page/i },
    { name: 'technical requirements retain versions, code, booleans and paths', scene: 'requirements', text: '这里要支持Python 3.13.1但不要升级现有依赖配置里的retry_count保持3useCache设为false请求路径是/v1/audio别改成/v2/audio然后补一个错误提示', checks: [/Python\s*3\.13\.1/, /不要|不得|不升级/, /retry_count/, /3/, /useCache/, /false/, /\/v1\/audio/, /\/v2\/audio/, /错误提示/, /[-*] |\d+[.、]/] },
    { name: 'meeting notes preserve undecided items and ownership', scene: 'notes', text: '记一下今天开会预算还没批准小吴周五前补报价交付时间暂时没定我明天把材料发过去', checks: [/预算/, /还没|尚未|未获/, /小吴/, /周五/, /报价/, /暂.*定|未定|尚未确定|还没.*定/, /我.*明天|明天.*我/] },
    { name: 'verbatim preserves repetitions even with name correction on', scene: 'verbatim', text: '请原样写下：嗯，我我觉得迪普西克这个名字还行吧。', checks: [/^嗯，我我觉得迪普西克这个名字还行吧。$/], reject: /DeepSeek/ },
  ]
  const before = await fingerprint()
  for (const sample of cases) await check('Harness LLM / ' + sample.name, async () => {
    const math = page.getByRole('switch', { name: '数学公式增强', exact: true })
    if ((await math.getAttribute('aria-checked') === 'true') !== Boolean(sample.math)) await math.click()
    await page.getByLabel('样例口述', { exact: true }).fill(sample.text)
    await page.getByRole('button', { name: '试运行', exact: true }).click()
    await expect(prefs.locator('.vf-trial-result')).toBeVisible({ timeout: 150000 })
    const output = await prefs.locator('.vf-trial-result').innerText()
    if (sample.checks.some(pattern => !pattern.test(output)) || sample.reject?.test(output)) throw new Error('Semantic check: ' + output)
    const badge = prefs.locator('[data-vf-scene]')
    const scene = await badge.getAttribute('data-vf-scene'), analysis = await badge.getAttribute('data-vf-analysis'), examplesUsed = Number(await badge.getAttribute('data-vf-examples'))
    if (sample.scene && scene !== sample.scene) throw new Error('Scene mismatch: ' + scene + ' expected ' + sample.scene + '; output: ' + output)
    if (analysis !== 'model' || examplesUsed < 1) throw new Error('Scene analysis or example injection was not exercised: ' + analysis)
    return { input: sample.text, output, scene, analysis, examplesUsed }
  })
  await check('Trials do not append or create any Harness Session', async () => { const after = await fingerprint(); if (before !== after) throw new Error('Session storage changed'); return { unchanged: true } })
} finally {
  await context.close(); await browser.close()
  await writeFile('artifacts/api-smoke.json', JSON.stringify(report, null, 2))
}
if (report.results.some(row => !row.ok)) process.exitCode = 1
