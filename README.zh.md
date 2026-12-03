# PR Northstar

PR Northstar 是一个 DeepSeek Harness 插件，用来检视 GitHub 与 GitCode 上的 Pull Request。它同时看两件事：**这次改动本身**，以及**这次改动要加入的仓库**。

它不是又一个只盯着 diff 的 lint 机器人。它会构建一份有预算的仓库档案（README、路线图与架构决策类文档、Release、最近合入与回滚的 PR、未关闭 Issue、最近提交，以及缓存的仓库走向摘要），运行两个聚焦的模型 pass，逐条核对每个主张的引文，然后为每个 PR 维护**一条置顶评论**。核对不通过的主张会被丢弃，而不是被发布出去。

## 核心理念

每次检视回答两个问题：

1. **这份代码可以合入吗？** 正确性、安全性、数据完整性、API 兼容性、性能、测试，以及具体的维护成本。代码问题必须引用 diff 中新增行的原文。
2. **它属于这里、属于现在吗？** 方向一致性、是否有人尝试过或被回滚过、文档/契约漂移、仓库明确写下的政策、发布纪律、维护成本，以及维护者在合入前最该问作者的问题。方向判断必须引用它所依赖的仓库上下文原文。

第二个问题才是差异所在。现有工具大多有能力建代码图、接一堆 linter，但很少去读路线图、记住一次 revert，或者发现一个 PR 悄悄推翻了文档里写明的非目标。PR Northstar 把这种“仓库记忆”当作一等输入。

## 特性

- **双 pass、证据约束。** 代码 pass + 仓库方向 pass；缺少引文的问题和方向判断会被确定性校验删除。
- **一条置顶评论。** 隐藏标记让下一次检视更新同一条评论，而不是每次 push 发一条新评论。
- **带增量的记忆。** 已检视的 head SHA、上次结论、问题指纹、评论 id、仓库走向摘要都保存在一个小而可检查的 JSON 文件里。
- **功能可选。** 代码检视、方向检视、记忆、安全范围、测试充分性范围、覆盖率说明均可独立开关。
- **默认安全。** 自动检视需要按仓库显式开启；评论默认 dry run；跳过 draft、带跳过标签的 PR 和机器人作者；不存在 approve 或 merge 动作。
- **安装即建立基线。** 安装时已存在的 PR 只记录不评论；除非设置 `reviewExistingOnStart`，否则只检视安装后发生变化的 PR。
- **上下文有预算。** 文件数、单文件 patch 大小、diff 总量、仓库档案大小、每日检视次数、单 PR 检视次数都有限制。
- **GitHub 与 GitCode。** 同一套 Provider 接口，两个适配各自真实的 API 差异（GitCode 的 GitLab 风格 v5 API、header 分页、仅 approve、命名空间编码）。
- **仓库策略文件。** `.github/pr-northstar.json` 允许维护者收紧检视策略、忽略路径或跳过标签；它从默认分支读取，因此 PR 无法修改用来审查自己的策略。

## 在线演示

[PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1) 是一个故意带有缺陷的演示 PR。PR Northstar 自动检视了它，发布了一条评论，并在后续提交修复其中一个问题后更新了同一条评论。那条评论是本次发布的真实输出，不是模拟图。

## 安装

PR Northstar 是一个 DSH bundle。在本地 checkout 中：

```sh
pnpm install
pnpm build
```

然后在 DSH 的 **Plugins** → **Add plugin** 中选择本目录，或通过 Plugin Manager 使用包的绝对路径安装。bundle 会插入一个 `pr-northstar` 行，默认关闭自动检视且没有配置仓库，因此安装本身不会发布任何评论。

插件没有运行时 npm 依赖。它使用 DSH profile 已经提供的模型服务和工具注册表，`@deepseek-ai/cordis`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-tools` 仍由 Harness 自己管理。

## 配置

编辑插件行的 config（或在 checkout 中修改 bundle patch）：

```yaml
- insert:
    - id: pr-northstar
      name: dsh-pr-northstar
      config:
        model:
          provider: deepseek-official
          model: deepseek-flash
        language: auto
        features:
          code: true
          direction: true
          memory: true
          security: true
          tests: true
          coverage: true
        review:
          maxFindings: 6
          minConfidence: 0.6
          minimumSeverity: minor
          maxFiles: 30
          maxDiffChars: 120000
          quietWhenClean: false
        autoReview:
          enabled: true
          intervalSeconds: 300
          reviewExistingOnStart: false
          comment: true
          dryRun: true
        repositories:
          - provider: github
            owner: LeeonDaa
            repo: dsh-pr-northstar
            tokenEnv: GITHUB_TOKEN
            autoReview:
              enabled: true
              comment: true
              dryRun: false
```

### Token

在启动 DSH 的进程中设置 `tokenEnv` 指定的环境变量（默认 `GITHUB_TOKEN` / `GITCODE_TOKEN`），或使用 `tokenFile` 指向仓库之外的文件：

```yaml
          - provider: gitcode
            owner: your-namespace
            repo: your-project
            tokenFile: ~/.config/dsh/gitcode.token
```

Token 需要有读取仓库和写入 Issue 评论的权限。GitHub 使用具备 `repo`（或 `public_repo`）的 classic token 即可。PR Northstar 不会把 token 写入状态文件或日志；错误信息和对外评论都会脱敏配置中的 token，并在发布前扫描常见 token 形态。

### 手动使用

插件注册两个工具：

- `pr_northstar_review` —— 检视已配置的 PR。默认 dry run，不发布；`post: true` 发布或更新置顶评论；`force: true` 允许对未变化的 head 重新检视。
- `pr_northstar_status` —— 查看配置仓库、自动检视状态、每日预算、最近扫描错误、进行中的检视，以及缓存的仓库走向摘要。不访问网络。

### 仓库策略

维护者可以在默认分支添加 `.github/pr-northstar.json`：

```json
{
  "language": "auto",
  "features": { "security": true },
  "maxFindings": 4,
  "minConfidence": 0.75,
  "minimumSeverity": "major",
  "ignorePaths": ["**/generated/**"],
  "skipLabels": ["dependencies"]
}
```

该文件只能收紧设置：降低问题数量、提高置信度或严重级别门槛、关闭某个功能、增加忽略路径、增加跳过标签。它不能添加凭据、开启自动检视、关闭 dry run 或绕过插件配置。策略文件非法时检视会明确失败，而不是静默回退。

## 设计源流

PR Northstar 借鉴了已有检视系统中真正有用的部分：Qodo PR-Agent 的预算化持久检视、CodeRabbit 的增量与分类输出、Graphite 的“问题 / 影响 / 修复”结构，以及 reviewdog 只检视变更行的坚持。它补上这些工具普遍缺失的“仓库方向”平面，并要求关于该平面的每个判断都引用来源。

对比、刻意没有照搬的部分，以及背后的提示注入教训，见 [docs/PRIOR_ART.md](docs/PRIOR_ART.md)。

## 一次检视是如何生成的

```text
轮询 provider
   │
   ├─ 新安装的仓库建立基线（不评论）
   ├─ 跳过 draft、指定标签、机器人作者、未变化的 head、预算耗尽的仓库
   ▼
收集上下文（请求数量有上限）
   ├─ PR 元数据 + 变更文件 + 裁剪后的 diff
   ├─ 仓库档案：README、文档、Release、最近合入/回滚的 PR、
   │  未关闭 Issue、最近提交、相关搜索、上一次仓库走向摘要
   └─ 上次检视：head、结论、摘要、问题指纹
   ▼
代码 pass ────────────────┐
方向 pass ────────────────┤  两次模型调用，严格 JSON 输出
   ▼                       ▼
确定性校验
   ├─ 问题引文 → 该文件 patch 中新增行（行号由 hunk 计算）
   ├─ 方向引文 → 必须精确出现在它声明的仓库来源中
   ├─ 置信度 / 严重级别 / 严重级别门槛 / 重复 / 数量上限
   ▼
渲染一条 Markdown 评论
   ▼
更新已有置顶评论，或创建它
```

代码 pass 看 diff、仓库上下文和上次检视。方向 pass 看仓库档案、diff、文件列表和上次检视。两个 pass 都没有工具调用、shell 或写权限，除了最终评论正文之外不能写任何东西。

### “证据约束”的含义

- 代码问题如果没有出现在新增行上的原文引用，会被丢弃并计入 `suppressed`。
- 方向信号如果在指定来源中找不到原文，会被丢弃；如果一个 `misaligned` 结论没有存活信号，会降级为 `insufficient_context`。
- 如果 diff 或仓库上下文被截断，干净的检视会返回 `insufficient_context`，而不是 `no_concerns`。
- 发布的评论总会说明检视了多少变更文件、跳过了多少、以及原因。

## 安全与信任

- **不执行代码。** 插件从不 checkout 或运行 PR。
- **不可信输入有明确标记。** PR 标题、正文、diff 和仓库文档在两个 prompt 中都被包成不可信数据；策略文件只从默认分支读取，绝不从 PR head 读取。
- **不会静默 approve。** 没有 approve、request changes、merge 或打标签动作。唯一的写操作是评论。
- **评论去重是持久的。** 状态文件保存评论 id 和已检视 head，重启不会产生第二条置顶评论。状态无法持久化时，自动检视会被禁用，而不是在没有去重锚点的情况下发布。
- **密钥不外泄。** token 在检视时读取，本项目不会把它写进 bundle 配置；错误和对外评论都会脱敏。
- **有预算。** 每日/单 PR 检视上限和上下文上限让成本可预期。

## 配置项

| 字段 | 默认值 | 含义 |
|---|---|---|
| `model.provider` / `model.model` | `deepseek-official` / `deepseek-flash` | 两个 pass 使用的 DSH 模型路由。 |
| `model.reasoningEffort` | 未设置 | 可选的路由推理强度。 |
| `model.temperature` / `model.maxTokens` | `0.2` / `4096` | 每次 pass 的采样参数和输出上限。 |
| `language` | `auto` | `auto`、`en`、`zh`；auto 根据 PR 文本中的中文字符判断。 |
| `features.code` | `true` | 代码检视 pass。 |
| `features.direction` | `true` | 仓库方向 pass。 |
| `features.memory` | `true` | 复用并更新缓存的仓库走向摘要。 |
| `features.security` | `true` | 允许代码 pass 报告安全问题。 |
| `features.tests` | `true` | 允许测试充分性问题。 |
| `features.coverage` | `true` | 发布覆盖率和省略说明。 |
| `review.maxFindings` | `6` | 校验后的最终问题上限。 |
| `review.minConfidence` | `0.6` | 低于此置信度的问题被丢弃。 |
| `review.minimumSeverity` | `minor` | `blocker`、`major`、`minor` 或 `nit`。 |
| `review.maxFiles` / `maxFilePatchChars` / `maxDiffChars` | `30` / `14000` / `120000` | diff 预算。 |
| `review.maxDossierChars` | `60000` | 仓库上下文字符预算。 |
| `review.timeoutSeconds` | `240` | 单次模型调用超时。 |
| `review.quietWhenClean` | `false` | 无问题时是否抑制新评论（已有置顶评论仍会更新）。 |
| `autoReview.enabled` | `false` | watcher 总开关。 |
| `autoReview.intervalSeconds` | `300` | 最小 30。 |
| `autoReview.reviewExistingOnStart` | `false` | false 时首次扫描只建立基线，不检视。 |
| `autoReview.comment` | `true` | 自动检视时是否发布置顶评论。 |
| `autoReview.dryRun` | `true` | 安全默认值；必须显式设为 false 才会自动发布。 |
| `autoReview.perPrLimit` / `perDayLimit` | `6` / `20` | 检视成本限制。 |
| `autoReview.skipDrafts` | `true` | 跳过 draft PR。 |
| `autoReview.skipLabels` | `wip`、`dependencies`、`no-ai-review`、`skip-review` | 大小写不敏感的跳过标签。 |
| `autoReview.requireLabels` | `[]` | 若设置，必须包含全部标签。 |
| `repositories[].tokenEnv` | `GITHUB_TOKEN` / `GITCODE_TOKEN` | token 来源环境变量。 |
| `repositories[].tokenFile` | 未设置 | 检视时读取的 token 文件。 |
| `repositories[].baseUrl` | provider 默认值 | GitHub Enterprise 或兼容的 GitCode 主机。 |
| `repositories[].repoConfigPath` | `.github/pr-northstar.json` | 仓库策略文件。 |
| `stateDir` | `$DSH_HOME/pr-northstar` | 持久状态目录。 |

## GitCode 说明

GitCode 不是 GitHub 兼容 API。适配器遵循 v5 API：

- Base URL `https://api.gitcode.com/api/v5`，Bearer token。
- PR 列表在 `/repos/{owner}/{repo}/pulls`，分页信息在 `total_page` header。
- 含 `/` 的命名空间会被编码为单个 owner 路径段。
- diff 在 `pulls/{number}/files` 的 `patch.diff` 中；没有 PR 级 `.diff`。
- 评论是 `pulls/{number}/comments` 下的平铺 note；适配器优先使用状态中保存的评论 id 更新，丢失时用列表接口恢复。
- Review 只有 approve，没有 request-changes 事件；PR Northstar 从不 approve，所有关注点只写在评论里。
- 仓库元数据接口即使对公开仓库也要求 token。

适配器有基于官方响应结构的单元测试。其开放 PR 列表、PR 详情、文件/diff、评论列表路径已在一个公开 GitCode 仓库上做过线上验证。GitCode 的线上写行为（评论创建/更新权限、`position` 语义）在拿到 GitCode token 前属于未验证项；GitHub 自动检视与评论发布已在 [PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1) 端到端验证。

## 安装时行为与限制

- 自动检视没有 webhook，延迟由 `intervalSeconds` 决定。
- GitHub / GitCode API 限流适用。客户端对 429/5xx 做有界退避重试，并在宿主提供时记录 request id。
- v0.1 发布一条摘要评论，不发布 inline review thread 或 suggestion block。评论中带有行号，能人工定位；inline 锚定在路线图中。
- 方向 pass 只能基于预算内抓取到的文档和历史推理。如果仓库没有写下来的方向，它返回 `insufficient_context`，而不是编造。
- 机器人不能证明代码正确。它只能给出有证据的关注点；合入决策仍由维护者负责。

## 开发

```sh
pnpm install
pnpm typecheck
pnpm test        # 构建 lib/ 并运行 node:test
```

CI 会运行 typecheck、测试，并检查提交的 `lib/` 是否与源码同步。

## 许可证

MIT，详见 [LICENSE](LICENSE)。
