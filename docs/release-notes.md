# 更好的语音输入 1.0.1

本次补丁完善 npm Trusted Publisher 自动发布流程。

使用 DeepSeek 原生语音识别 API，把口述变成清晰的文字。复用 Harness 凭据与模型，无需下载本地模型或部署额外语音服务。采用 Apache License 2.0。

点击麦克风，说话，再点击结束。自动清理口误、组织段落与列表，文字回到光标位置；附件保留，普通听写不自动发送。支持长录音分段、失败重试、个人词典、本地历史与使用洞察。

## 从 npm 安装

桌面版和网页版均可在 **插件 → 添加插件** 中填入包名 `dsh-better-voice`，点击安装。README 提供完整配图引导。

命令行安装：

```sh
dsh plugin --profile web add dsh-better-voice
```

适配 Harness **0.2.2-rc.3**，需要有效的 `DEEPSEEK_API_KEY`。命令行方式需要 Node.js **≥ 22.12**，将 `web` 换成自己的 profile。

附件同时提供 `.tgz` 本地安装包、源码 ZIP 和 SHA-256 校验值。使用与配置见 README。
