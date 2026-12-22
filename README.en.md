<p align="center"><img src="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/social-preview.png" alt="Better Voice — speak your thoughts, write them clearly" width="880"></p>

# Better Voice

[简体中文](https://github.com/haoran37/dsh-better-voice/blob/main/README.md) · [English](https://github.com/haoran37/dsh-better-voice/blob/main/README.en.md)

![Version](https://img.shields.io/npm/v/dsh-better-voice?color=52634E)
![Harness](https://img.shields.io/badge/Harness-0.2.2--rc.3-565A51)
[![Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-C76942)](https://github.com/haoran37/dsh-better-voice/blob/main/LICENSE)

**Voice input that fits naturally into [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).**

Uses the [native DeepSeek speech recognition API](https://api-docs.deepseek.com/guides/asr/) and your existing Harness models to turn speech into clear text. No local speech model download or separate recognition server. With a working DeepSeek Key and model configuration, install the plugin and start dictating.

- **Speak, then write clearly** — Clean up filler words, repetition and corrections; add punctuation, paragraphs and lists. AI understands the current utterance without manual mode switching.
- **Fits your composer** — A sound-driven waveform replaces the input area while your workspace, conversation information and attachments stay visible.
- **Text where it belongs** — Insert at the cursor or replace a selection, undo in one step, and keep ordinary dictation in the draft without auto-sending.
- **Long recordings and recovery** — Automatic splitting, retry on failure, and preservation of completed segments.
- **Your preferences** — Capture hotkeys, select models and reasoning, and manage a personal dictionary, insights and history in one plugin page.

▶ **See a complete dictation in about half a minute** — [Watch the narrated demo](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/dictation.mp4).

![Start recording, speak requirements, then insert the result into the draft](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/dictation.gif)

## Install / update

### Desktop: install through the UI (recommended)

Follow these steps directly in DeepSeek Harness desktop. Harness web uses the same plugin manager.

**1. Open Plugins in the sidebar, then click Add plugin.**

![Open Plugins, then Add plugin](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/install-entry.png)

**2. Enter `dsh-better-voice` in the package/address field, click Install, and follow the on-screen steps.**

<p align="center"><img src="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/install-package.png" alt="Enter the npm package name dsh-better-voice and click Install" width="720"></p>

**3. Once installed, click Better Voice in the plugin list to open its page.**

![Open Better Voice from the installed plugins](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/install-open.png)

Configure a valid **DeepSeek API Key** in Harness (credential name: `DEEPSEEK_API_KEY`). Optimization reuses your registered models and credentials; choose a model under **Plugins → Better Voice → 偏好 (Preferences)**. Check the plugin detail's version area for available updates and follow its prompts.

### Web and CLI

The web interface supports the same graphical installation above. If you manage a Web profile through the CLI, install using the npm package name:

```sh
dsh plugin --profile web add dsh-better-voice
```

Update to the latest version:

```sh
dsh plugin --profile web update dsh-better-voice@latest
```

Replace `web` with your profile. This release supports **Harness 0.3.0-rc.4**, the 0.2 line from **0.2.2-rc.3** (including 0.2.3 alphas), and the 0.3 line from **0.3.0-rc.1**. Follow your Harness version's Node.js requirements for CLI use.

<details>
<summary>Install a local package</summary>

Download `dsh-better-voice-1.0.4.tgz`, then run:

```sh
dsh plugin --profile web add ./dsh-better-voice-1.0.4.tgz
```

</details>

## 🎙️ Dictation in your composer

Click the microphone, or press and release **left Alt**, to start. Repeat the shortcut or click **■** to finish. **Esc / ×** cancels; **↑** explicitly sends after dictation. Shortcuts work inside Harness.

![The composer becomes a sound-driven waveform while recording](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/recording-dark.png)

After recognition and optimization, text is inserted once at the cursor or replaces the selected text. Ordinary dictation never auto-sends. If you edit the draft during processing, the result remains available for manual insertion or copying.

### Clear text from spoken thoughts

AI chooses the expression for the current utterance: paragraphs for narration, bullets for independent items, and numbering for ordered steps. Explicit translation and verbatim requests are recognized automatically.

For example, a spoken upload-feature request becomes the following draft. Numbers, negation and conditions such as “only allow sending after a successful upload” stay intact. Questions remain questions.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/result-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/result-light.png">
  <img src="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/result-dark.png" alt="A spoken upload request becomes four clear requirements with its conditions preserved" width="100%">
</picture>

### Keep talking when there is more to say

Long recordings split at pauses or low-volume points, then process in sequence and merge into one insertion. Retry recognition or optimization from the recovery notice or pending history entry. Successful segments are reused; an optimization failure retains the transcript.

## Plugin page

Open **Plugins → Better Voice**. Everyday dictation stays in the composer; other information is available when needed. The page uses Chinese tab labels:

| Tab | Contents |
| --- | --- |
| **洞察 / Insights** | Dictation count, estimated time saved, speed, duration and activity heatmap |
| **历史 / History** | Date groups, search, original transcript, copy, re-optimize and recovery |
| **词典 / Dictionary** | Canonical terms and recognition aliases, edited one entry at a time |
| **偏好 / Preferences** | Hotkeys, models, reasoning, enhancements, prompts and data retention |

## 📊 Insights

Four cards show dictated words/characters, estimated time saved, average dictation speed and total duration. Below them are active days, streaks and a 26-week activity heatmap. Click a day to see its history.

![Insights cards and activity heatmap](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/insights.png)

Statistics come from actual dictation. Time saved is an estimate, with an adjustable typing-speed baseline in Preferences.

## 🕘 History

Browse entries grouped by today, yesterday and date. Search or filter all, completed and pending entries; expand the transcript, copy text or re-optimize. Failed items can resume recognition or optimization. Saved recordings can be downloaded as WAV.

![Date-grouped history with the original transcript available on demand](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/history.png)

## 📖 Dictionary

Maintain canonical terms and multiple recognition aliases, with search, individual editing and deletion. Conflicting aliases are flagged. The dictionary starts empty for you to populate.

<p align="center"><img src="https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/dictionary.png" alt="Edit one canonical term and its recognition aliases" width="620"></p>

## ⚙️ Preferences

- **Hotkeys** — Click and press the keys to bind them. Supports left/right Ctrl, Alt, Shift, Win / ⌘ and combinations; defaults to left Alt.
- **Models and reasoning** — Choose from your configured Harness models. Off, Low, High and Max are offered according to model capabilities; Low is the default.
- **Enhancements** — Math, conversation context, proper-name correction and adaptation to the current text, with explanations behind info icons.
- **Prompts** — Edit or reset the optimization prompt, preview it, and try a sample in the advanced section. Trials never write into the chat draft.

![Hotkey, model, reasoning and enhancement preferences](https://raw.githubusercontent.com/haoran37/dsh-better-voice/main/media/preferences.png)

| Enhancement | Purpose |
| --- | --- |
| Math | Convert explicitly dictated formulas into LaTeX |
| Context | Reference relevant text in the current conversation to clarify terms and references |
| Proper names | Correct spelling, capitalization and names using the dictionary and current text |
| Adaptation | Adjust tone and detail using this utterance and the surrounding draft |

## Data and permissions

- Audio goes to **native DeepSeek ASR**. Text and enabled reference information go to the selected model. Keys are used only by the Harness host.
- Text history stays on this device for **30 days** by default. Saving successful recordings is off by default; enable it to retain and download audio alongside history.
- Adjust retention or clear history, audio, statistics or all local data in Preferences.

Allow microphone access when prompted by the desktop application. The web interface needs HTTPS or `localhost` and browser microphone permission. API calls use your provider allowance.

<details>
<summary>Build from source</summary>

```sh
npm ci
npm run build
npm pack
```

</details>

[Apache License 2.0](https://github.com/haoran37/dsh-better-voice/blob/main/LICENSE)
