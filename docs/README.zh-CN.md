<p align="center">
  <img src="assets/logo.png" alt="R Trading Journal logo" width="84" height="84" />
</p>

<h1 align="center">R Trading Journal</h1>

<p align="center">
  <strong>记录每一笔交易，让绩效不断进步。</strong><br />
  股票、加密货币、各种币别，所有交易都记在同一本日志。用 R 控管风险，拿 ETF 检验回报。
</p>

<p align="center">
  <a href="../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml/badge.svg" alt="Backend CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml/badge.svg" alt="Web CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml/badge.svg" alt="Shared CI" /></a>
</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-HK.md">廣東話</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong>简体中文</strong>
</p>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/dashboard-zh-TW-light.png" />
    <img alt="R Trading Journal 仪表盘预览" src="images/dashboard-zh-TW-light.png" width="100%" />
  </picture>
</p>

---

## 这个项目是做什么的

我最初学投资的时候是 2020 年，那时候还没有 AI。当时我有一个需求：我想把不同券商、不同资产统一管理，看看全部合在一起的绩效到底好不好、和大盘（SPY）比起来如何。当时只能自己手动维护一张 Google 表格，很难做到每日历史盈亏（P&L），也很难管理不同币种之间的汇率、获取加密货币价格等等。于是 AI 出现之后，我就利用业余时间做了这个 R Trading Journal。

当初开发的时候，我是按超过 1,000 名活跃用户的规模来设计的，所以在限流（rate limiting）、可扩展性（scalability）和性能上花了不少心思。但后来发现，身边有类似需求的人其实非常非常少，最后我还是把云服务器关了，直接部署到自己家里的 MacBook 服务器上算了。同时也决定把它开源，有需要的人都可以自己 clone 下来用——反正现在有 AI，要把它跑起来也很容易。

如果你不想或不会自己维护一台服务器，但又对这个应用感兴趣、想使用，而且不介意每个月付一点小额订阅费（约 US$5？），欢迎填写[这份 Google 表单](https://forms.gle/o9SEzjFBtLK79TKbA)告诉我。如果累计超过 100 人，说不定我就真的会正正经经做一个托管版的 Web 应用。

---

## 如何安装与配置

Clone 仓库后，在你使用的 AI 编程代理（Claude Code、Cursor、Antigravity、Codex 等）中打开目录并运行：

```text
/setup
```

内置的 [setup skill](../.agent/skills/setup/SKILL.md) 会让 AI 代理自主完成绝大部分步骤——无论你想在**本地电脑运行**（完全不需要任何外部 API 密钥），还是用 **Docker Compose 自托管部署**。

> 如果你的 AI 工具不支持斜杠命令，直接对它说这句话即可：
> `Follow .agent/skills/setup/SKILL.md to set up this project for me.`

---

## 核心功能

*给表格已经不够用的交易者与长期投资者。*

### 你跑赢大盘 ETF 了吗？

拿你的投资组合回报（同时支持资金加权 XIRR 与时间加权 TWRR）和 SPY、QQQ 等主流基准指数对比。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/benchmarks-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/benchmarks-zh-TW-light.png" />
    <img alt="大盘基准对比预览" src="images/benchmarks-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用标签查看敞口和回报

给每个投资想法贴上标签，一眼看出各标签占投资组合多少仓位，以及各自的绩效表现。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/tags-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/tags-zh-TW-light.png" />
    <img alt="按标签查看敞口与回报预览" src="images/tags-zh-TW-light.png" width="600" />
  </picture>
</p>

### 你可以用 R 衡量每一笔交易

把 1R 设为资产净值（NAV）的固定比例，风险控制、止损和交易结果都用同一把尺来衡量。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/risk-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/risk-zh-TW-light.png" />
    <img alt="以 R 单位管理风险预览" src="images/risk-zh-TW-light.png" width="680" />
  </picture>
</p>

### 股票、加密货币，其他资产也能记

所有资产集中在一处管理——即使是需要手动估价的自定义资产（如收藏品）也没问题。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/assets-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/assets-zh-TW-light.png" />
    <img alt="多元资产类型预览" src="images/assets-zh-TW-light.png" width="520" />
  </picture>
</p>

### 同一只股票，不同策略分开记

长线持有的 NVDA 和波段操作的 NVDA 各算各的——各自拥有独立的成本、止损、标签、基准对比和盈亏。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/strategies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/strategies-zh-TW-light.png" />
    <img alt="同一标的按策略拆分管理预览" src="images/strategies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 支持 7 种以上币别，盈亏与净值以本币呈现

现金和持仓保持原有币种（USD、HKD、JPY、EUR 等），系统会按最新与历史汇率自动换算为你的基础币种。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/currencies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/currencies-zh-TW-light.png" />
    <img alt="多币种持仓预览" src="images/currencies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 旧的表格直接丢进来，AI 帮你整理好

上传券商导出的 CSV 或 Excel 文件，通过 AI 助手检查预览并确认即可完成。（不配置 AI 密钥时，标准 CSV 导入同样可正常使用。）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/import-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/import-zh-TW-light.png" />
    <img alt="AI 导入交易记录预览" src="images/import-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 更多日常细节

- **隐私模式** — 顶部一键隐藏所有金额和数量。
- **多语言与涨跌配色** — 支持英文与繁体中文界面、浅色／深色主题，并可自定义“绿涨红跌”或“红涨绿跌”。
- **手机也能用** — 移动优先的响应式设计（导入需在电脑端操作，其余功能均可在手机流畅使用）。

---

## 主要技术栈与架构

| 层级 | 技术选型 |
| --- | --- |
| **Monorepo** | 单一仓库包含 `r_trading_journal_backend/`、`r_trading_journal_web/`（含独立 `admin/` 管理后台）及共享包 `@rtj/shared`（`packages/shared/`） |
| **前端** | React 19、TypeScript 5（strict）、Vite 6、Tailwind CSS 4、shadcn/ui（Radix UI）、TanStack Query、Recharts、React Router、Framer Motion、i18next |
| **后端** | Node.js 22、TypeScript（strict）、NestJS 11 on Fastify、Prisma 5、class-validator、Swagger / OpenAPI |
| **数据库与缓存** | PostgreSQL 17 + TimescaleDB（使用 hypertable 存储每日价格、汇率与净值历史）、Redis 7（实时行情、汇率缓存与分布式限流） |
| **金融数值精度** | 全栈使用共享 `decimal.js` 任意精度十进制运算（50 位有效数字、`ROUND_HALF_UP`，完全不使用 IEEE-754 浮点数） |
| **基础设施** | Docker Compose、Caddy（反向代理与自动 HTTPS）、Cloudflare Tunnel、GitHub Actions CI、GPG 加密自动备份 |
| **可选集成** | Yahoo Finance / Finnhub（股票与基准行情）、CoinGecko（加密货币）、OpenRouter（AI 导入）、Google Identity Services（OAuth 登录）、Resend（邮箱验证码／重置密码）、Cloudflare Turnstile（CAPTCHA） |

---

## 开源协议

本项目采用 [MIT 协议](../LICENSE)。
