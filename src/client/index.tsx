import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import contribution from '../../lib/typert.remote-client.js'
import { DictationButton, DictationOverlay, type RecorderServices } from './Recorder.js'
import { VoiceCenter } from './VoiceCenter.js'
import { VoiceClient, type Api } from './session.js'
export const inject = ['remote', 'slots']
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const withdraw = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.betterVoice', 'slots'], scope => {
    const api: Api = {
      status: async () => { const r = await scope.remote.betterVoice.status(); if (!r.ok) throw r.error; return r.value },
      configure: async (prefs, revision) => { const r = await scope.remote.betterVoice.configure(prefs, revision); if (!r.ok) throw r.error },
      models: async () => { const r = await scope.remote.betterVoice.models(); if (!r.ok) throw r.error; return r.value },
      capabilities: async (provider, model, signal) => { const r = await scope.remote.betterVoice.capabilities(provider, model, signal); if (!r.ok) throw r.error; return r.value },
      prepare: async (context, signal) => { const r = await scope.remote.betterVoice.prepare(context, signal); if (!r.ok) throw r.error; return r.value },
      transcribe: async (audio, signal) => { const r = await scope.remote.betterVoice.transcribe(audio, signal); if (!r.ok) throw r.error; return r.value },
      analyze: async (text, context, signal, options) => { const r = await scope.remote.betterVoice.analyze({ text, context, options: options ?? client.options() }, signal); if (!r.ok) throw r.error; return r.value },
      polish: async (text, context, signal, options, plan) => { const r = await scope.remote.betterVoice.polish({ text, context, options: options ?? client.options(), ...(plan ? { plan } : {}) }, signal); if (!r.ok) throw r.error; return r.value },
    }
    const historyScope = `${location.origin}:${scope.remote.$host.home ?? 'local'}`
    const client = new VoiceClient(api, historyScope)
    let overlaySequence = 0
    const services: RecorderServices = {
      client,
      overlay: (sessionId, operation) => scope.slots.register({
        name: 'conversation.input.overlay', id: `better-voice-recording-${++overlaySequence}`,
      }, props => props.sessionId === sessionId ? <DictationOverlay operation={operation}/> : null),
    }
    scope.effect(() => () => { client.dispose() })
    scope.slots.inject('conversation.input.activity', () => scope.slots.register({
      name: 'conversation.input.activity', inject: () => services,
    }, DictationButton))
    scope.slots.inject('plugins.bundle.config', () => scope.slots.register({ name: 'plugins.bundle.config', key: 'dsh-better-voice' }, () => <VoiceCenter client={client} shortcuts={scope.get('shortcuts')}/>))
  })
  try { await ui } catch (error) { await ui.dispose(); await withdraw(); throw error }
  return async () => { await ui.dispose(); await withdraw() }
}
