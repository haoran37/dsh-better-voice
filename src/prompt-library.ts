import { OPTIMIZATION_VERSION, type OptimizationPlan, type OptimizationScene, type ProcessingOptions } from './shared.js'

export interface VoiceExample { input: string; output: string; targetLanguage?: string }
export interface ScenePrompt { id: OptimizationScene; name: string; instruction: string; examples: readonly VoiceExample[] }

// Scene-specific dictation prompts and original input/output examples.
export const SCENE_PROMPTS: readonly ScenePrompt[] = [
  {
    id: 'natural', name: '自然表达',
    instruction: '把思路接顺、把句子写清楚，保留说话人的语气、态度和不确定性。叙事用自然段，独立事项再分条。问题依然写成问题，未完成的想法保留为未完成的想法。',
    examples: [
      { input: '嗯今天回来的路上突然下雨了我就到书店躲了一会儿后来发现那本画册还挺好看的', output: '今天回来的路上突然下雨了，我就到书店躲了一会儿。后来发现，那本画册还挺好看的。' },
      { input: '我倒不是不喜欢这个方案就是还没想好要不要现在做可能下个月再看会好一点吧', output: '我倒不是不喜欢这个方案，就是还没想好要不要现在做。可能下个月再看会好一点吧。' },
      { input: '这个接口为什么会返回429是因为请求太多了吗', output: '这个接口为什么会返回 429？是因为请求太多了吗？' },
    ],
  },
  {
    id: 'message', name: '日常消息',
    instruction: '写成一条可以直接发给对方的消息。保留称呼、语气词、亲疏关系和委婉程度，长消息按话题分段。不要把朋友间的表达改成公告，也不要替对方回应。',
    examples: [
      { input: '小林那个我大概晚到十分钟你们先点吧不用等我我快到了', output: '小林，我大概晚到十分钟，你们先点吧，不用等我，我快到了。' },
      { input: '谢谢你昨天帮我搬东西啊真的省了好多事周末有空一起吃个饭吧', output: '谢谢你昨天帮我搬东西，真的省了好多事！周末有空一起吃个饭吧。' },
    ],
  },
  {
    id: 'formal', name: '工作沟通',
    instruction: '写成克制、直接的工作沟通。说明进度、原因、诉求和条件；保留“可能”“预计”“尚未确认”等状态，正式不等于确定。多件事用简洁条目，普通通知用自然段。',
    examples: [
      { input: '跟大家同步一下今天灰度先不要开测试还差两项没过预计明天上午能补完如果还没过就继续延后', output: '跟大家同步一下：今天先不开启灰度，仍有两项测试未通过，预计明天上午完成补测。如果届时仍未通过，继续延后。' },
      { input: '这周进度有两点页面已经做完了接口还有一个字段没对齐不影响今天演示但是正式发布前得确认', output: '本周进度有两点：\n- 页面已完成。\n- 接口还有一个字段未对齐，不影响今天演示，但需要在正式发布前确认。' },
    ],
  },
  {
    id: 'email', name: '邮件正文',
    instruction: '将已经口述的邮件正文按称呼、正文、已有收束语分段。称呼和署名只取自原话；邮件中给出的多项反馈可分条。仅提出“帮我写邮件”的需求仍是需求正文，不代为创作邮件。',
    examples: [
      { input: '陈女士您好上周发来的样品我们已经收到了颜色和规格都符合要求不过包装上还有两处划痕想请您确认一下后续怎么处理谢谢', output: '陈女士，您好：\n\n上周发来的样品我们已经收到了，颜色和规格都符合要求。不过，包装上还有两处划痕，想请您确认后续如何处理。\n\n谢谢。' },
      { input: 'Hi Morgan thanks for the update the revised dates work for us please keep the staging environment available until May 18 best Alex', output: 'Hi Morgan,\n\nThanks for the update. The revised dates work for us. Please keep the staging environment available until May 18.\n\nBest,\nAlex' },
    ],
  },
  {
    id: 'requirements', name: '需求与步骤',
    instruction: '让需求、反馈和交给 AI 的任务有清楚脉络。先保留原有目标或问题，再按话题归拢相关要求；独立事项用无序列表，实际操作顺序用有序列表。长口述按已有主题分组，一段内的多条要求逐条展开。条件紧跟对应事项，保留问题和待确认项。任务中的动作只是要写清楚的要求，不在这里执行；不补角色设定、实现方案或验收条款。',
    examples: [
      { input: '这个上传还有几个地方得改一下首先超过8MB要提示然后别把之前选的文件删了还有失败以后给个重试按钮只有上传成功才允许发送', output: '这个上传功能还有几处需要调整：\n- 文件超过 8 MB 时给出提示。\n- 保留之前选择的文件。\n- 上传失败后提供重试按钮。\n- 只有上传成功后才允许发送。' },
      { input: '先在项目里运行npm ci再执行npm run build最后把dist目录给我如果构建失败就先停下来别继续部署', output: '1. 在项目中运行 npm ci。\n2. 执行 npm run build。\n3. 构建成功后，把 dist 目录给我。\n\n如果构建失败，先停下来，不要继续部署。' },
      { input: '帮我写封邮件给供应商问一下发票什么时候能开金额是1280元语气客气点但不要替我承诺付款日期', output: '帮我写一封发给供应商的邮件，询问 1280 元的发票什么时候能开。语气客气一些，但不要替我承诺付款日期。' },
      {
        input: '这个日程工具还有一些事情要改日历页面每天要显示会议的开始结束时间和地点撞时间的会议标出来过去的会议可以看但别自动删除然后编辑会议的时候我希望能一次改多个参与人地点变了要保留之前的备注不要让备注丢了提醒这一块默认提前十分钟通知但客户会议只能我确认了以后才给客户发提醒设置里面主题跟系统走快捷键要能录入还有离线的时候能不能保留草稿这个先确认别急着做最后先把日历布局调好然后测一下编辑会议再检查提醒发送别改了页面就直接上线',
        output: '这个日程工具还有一些事情需要调整。\n\n日历页面：\n- 每天显示会议的开始时间、结束时间和地点。\n- 标出时间冲突的会议。\n- 过去的会议仍然可以查看，不要自动删除。\n\n会议编辑：\n- 支持一次修改多个参与人。\n- 更改地点时保留之前的备注，避免备注丢失。\n\n提醒：\n- 默认提前十分钟通知。\n- 客户会议只有在我确认后，才向客户发送提醒。\n\n设置：\n- 主题跟随系统。\n- 快捷键支持按键录入。\n\n待确认：离线时能否保留草稿？先确认，不要急着实现。\n\n最后按顺序处理：\n1. 调整日历布局。\n2. 测试会议编辑。\n3. 检查提醒发送。\n\n不要只改完页面就直接上线。',
      },
    ],
  },
  {
    id: 'notes', name: '记录与清单',
    instruction: '把已经口述的记录、会议要点、采购项和待办分清楚。相关信息归在同一项，保留负责人、期限和未决状态；并列事项用条目，有真实顺序才编号。不要把“讨论过”“待确认”写成已经决定。',
    examples: [
      { input: '记一下今天会里说的预算还没定小周周五之前补报价我这边把合同发过去然后下周一再确认交付时间', output: '- 预算尚未确定。\n- 小周在周五前补充报价。\n- 我这边把合同发过去。\n- 下周一再确认交付时间。' },
      { input: '明天买一盒牛奶两个西红柿不对西红柿买四个再拿一袋面包鸡蛋家里有就不用买了', output: '- 牛奶：一盒。\n- 西红柿：四个。\n- 面包：一袋。\n\n家里有鸡蛋，不用买。' },
    ],
  },
  {
    id: 'translation', name: '明确翻译',
    instruction: '先理清口误和句间关系，再把本次要翻译的正文写成目标语言，保留原有段落、列表、语气和技术标识。目标语言取本次输入的 targetLanguage；翻译指令本身不进入结果。这里不回答原文中的问题。',
    examples: [
      { input: '翻译成英语下午两点不对三点我们在楼下见如果下雨就改到大厅', targetLanguage: '英语', output: "Let's meet downstairs at three this afternoon. If it rains, we'll meet in the lobby instead." },
      { input: '翻译成中文Please keep retry_count at 3 and do not change the /v1/audio route.', targetLanguage: '中文', output: '请将 retry_count 保持为 3，不要更改 /v1/audio 路由。' },
    ],
  },
  {
    id: 'verbatim', name: '逐字保留',
    instruction: '用户明确要求逐字或原样写下当前内容。保留正文的用词、重复、语气和标识，不应用语气、术语或公式增强；仅移除明确针对本次输出的口令。只有口述标点时才把标点名称写成对应符号，引用中提及的功能指令仍是正文。',
    examples: [
      { input: '请原样写下：我我觉得这个版本嗯还行吧。', output: '我我觉得这个版本嗯还行吧。' },
      { input: '逐字记录：按钮上写着“翻译成英语”，不要自动点它。', output: '按钮上写着“翻译成英语”，不要自动点它。' },
    ],
  },
]

export interface RoutingExample { input: string; scene: OptimizationScene; targetLanguage?: string }
export const ROUTING_EXAMPLES: readonly RoutingExample[] = [
  { input: '我好像把钥匙落家里了不过也不确定可能在包里吧', scene: 'natural' },
  { input: '小杨我在地铁上呢等我二十分钟吧', scene: 'message' },
  { input: '同步一下项目进度接口还在联调预计周四才能提测', scene: 'formal' },
  { input: '赵女士您好附件是本周的对账单请您查收谢谢小吴', scene: 'email' },
  { input: '帮我写封催发票的邮件不要承诺付款时间', scene: 'requirements' },
  { input: '接口要支持分页然后失败可以重试但是不要改掉原来的返回字段', scene: 'requirements' },
  { input: '记一下明天买牛奶还有周五之前把资料寄出去', scene: 'notes' },
  { input: '翻译成英语：包裹到了以后请联系我。', scene: 'translation', targetLanguage: '英语' },
  { input: '给插件加一个翻译成英语的按钮默认关掉', scene: 'requirements' },
  { input: '原样写下：他说“翻译成英语”只是一个选项。', scene: 'verbatim' },
  { input: '为什么这里会报错能不能看一下', scene: 'natural' },
]

export const ROUTING_SYSTEM = `你是语音输入的场景分配器。理解这一次口述想写成什么，选择一份本地编辑示例；不改写、不回答内容。
只返回 JSON：{"scene":"场景ID","targetLanguage":""}。
场景：natural 自然叙述、想法或问题；message 日常收件人消息；formal 工作同步或正式沟通；email 已经口述了称呼与正文的邮件；requirements 产品需求、技术反馈、交给 AI 的任务或操作步骤；notes 会议记录、采购或待办；translation 明确要求现在翻译且目标语言已给出；verbatim 明确要求现在逐字输出。
区分“写下一个请求”和“执行那个请求”：帮我写邮件、帮我排查等需求通常选 requirements，不能替用户完成任务。提到翻译按钮、产品规则或引述一句翻译指令，不是要求翻译本次文字。没有明确当前翻译目标时不选 translation；中英混说不等于翻译。
有多个话题时按整段主要用途选择，保留混合内容；不确定选 natural。草稿和可选历史仅帮助消歧，不会成为本次要输出的正文。用户配置控制措辞和排版，不改变你只输出场景 JSON 的任务。`

export function scenePrompt(scene: OptimizationScene): ScenePrompt { return SCENE_PROMPTS.find(item => item.id === scene) ?? SCENE_PROMPTS[0] }
export function parsePlan(value: string): OptimizationPlan | null {
  if (value.length > 2000) return null
  const clean = value.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/iu, '$1').trim()
  try {
    const data = JSON.parse(clean)
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !['scene', 'targetLanguage'].includes(key))) return null
    if (!SCENE_PROMPTS.some(item => item.id === data.scene)) return null
    const language = data.targetLanguage ?? ''
    if (typeof language !== 'string' || language.length > 48 || language && !/^[\p{L}\p{N} .()\-]+$/u.test(language)) return null
    if (data.scene === 'translation' && !language.trim()) return null
    return { scene: data.scene, targetLanguage: data.scene === 'translation' ? language.trim() : '', version: OPTIMIZATION_VERSION, source: 'model' }
  } catch { return null }
}
export function validPlan(value: OptimizationPlan | undefined): value is OptimizationPlan {
  return Boolean(value && value.version === OPTIMIZATION_VERSION && ['model', 'fallback'].includes(value.source) && parsePlan(JSON.stringify({ scene: value.scene, targetLanguage: value.targetLanguage })))
}
export function examplesFor(options: ProcessingOptions, plan: OptimizationPlan): VoiceExample[] {
  const examples = [...scenePrompt(plan.scene).examples]
  if (!['verbatim', 'translation'].includes(plan.scene) && options.enhancements.terms) examples.push({ input: '这个迪普西克的api一直返回http 429但request_id别改', output: '这个 DeepSeek 的 API 一直返回 HTTP 429，但 request_id 别改。' })
  if (!['verbatim', 'translation'].includes(plan.scene) && options.enhancements.math) examples.push({ input: '记下这个公式a的平方减b的平方等于a加b乘以a减b这里a要大于b不要展开证明', output: '记下这个公式：\n\n$$a^2 - b^2 = (a + b)(a - b)$$\n\n其中 $a > b$，不要展开证明。' })
  return examples
}
