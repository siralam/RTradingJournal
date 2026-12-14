<p align="center">
  <img src="assets/logo.png" alt="R Trading Journal logo" width="84" height="84" />
</p>

<h1 align="center">R Trading Journal</h1>

<p align="center">
  <strong>記錄每一筆 trade，睇清自己真實 performance。</strong><br />
  股票、crypto、唔同 currency，全部 trade 放喺同一本 journal。用 R 管理 risk，同大市 ETF 比較 return。
</p>

<p align="center">
  <a href="../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml/badge.svg" alt="Backend CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml/badge.svg" alt="Web CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml/badge.svg" alt="Shared CI" /></a>
</p>

<p align="center">
  <a href="../README.md">English</a> · <strong>廣東話</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/dashboard-zh-TW-light.png" />
    <img alt="R Trading Journal dashboard preview" src="images/dashboard-zh-TW-light.png" width="100%" />
  </picture>
</p>

---

## 點解要整呢個 Project

我自己最初學投資嘅時候係 2020 年，未有 AI。我有一個需求係唔同嘅券商、資產，我都想統一管理，睇到加埋嚟嘅 performance 究竟好唔好，同大市（SPY）相比如何。當時只係自己手動 maintain 一張 Google Sheet，亦都難以做到每一日嘅歷史 P&L，難以管理唔同貨幣之間嘅匯率，難以獲取 crypto 嘅價格等等問題。於是喺 AI 出嚟之後，我就用工餘時間整咗呢個 R Trading Journal。

當初整嘅時候都係 based on 假設有超過 1,000 個 active user 咁樣去設計，所以花咗唔少心思處理 rate limiting、scalability 同 performance，但係後來發現身邊有類似需求嘅用戶非常非常少，所以最後我都係摺埋咗個 server，deploy 落自己屋企部 MacBook server 就算。然後同時決定 open source 咗佢，有需要嘅人都可以自己 clone 落嚟用，反正而家有 AI，要踢著佢都好容易。

如果你唔想或者唔識自己 maintain 一部 server，但又對呢個 application 有興趣、想用，而且唔介意每個月俾少少 subscription fee（~US$5？），希望你可以填一填[呢張 Google Form](https://forms.gle/o9SEzjFBtLK79TKbA)話俾我知。如果人數累積到超過 100 人，我可能就真係正正經經做個 web app。

---

## 點樣 Setup

Clone 咗個 repo 之後，喺你用緊嘅 AI coding agent（Claude Code、Cursor、Antigravity、Codex 等）開呢個 folder，直接行：

```text
/setup
```

Repo 內置咗 [setup skill](../.agent/skills/setup/SKILL.md)，AI agent 會自動幫你搞掂大部分步驟——無論你想喺**自己部機 local 行**（完全唔需要任何 API key），定係用 **Docker Compose self-host** 都得。

> 如果你個 AI agent 唔 support slash command，直接同佢講就得：
> `Follow .agent/skills/setup/SKILL.md to set up this project for me.`

---

## 主要 Features

*專為 spreadsheet 已經唔夠用嘅 trader 同長線投資人而設。*

### 你有冇跑贏大市 ETF？

將你嘅 portfolio return（support money-weighted XIRR 同 time-weighted TWRR）同 SPY、QQQ 等主要 benchmark 比較。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/benchmarks-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/benchmarks-zh-TW-light.png" />
    <img alt="Benchmark comparison preview" src="images/benchmarks-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用 Tag 睇 Exposure 同 Return

幫每個投資 idea 或者 strategy 加 tag，一眼睇晒每個 tag 佔 portfolio 幾多 exposure，同埋各自 performance 點樣。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/tags-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/tags-zh-TW-light.png" />
    <img alt="Exposure and return by tag preview" src="images/tags-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用 R 衡量每一筆 Trade

將 1R set 做 NAV 嘅固定百分比，用同一把尺睇 position size、stop loss 同最終 result。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/risk-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/risk-zh-TW-light.png" />
    <img alt="R-unit risk preview" src="images/risk-zh-TW-light.png" width="680" />
  </picture>
</p>

### 股票、Crypto，其他資產都 Track 到

所有資產集中放埋一齊 track——就算係要自己手動入價嘅 custom asset（例如收藏品）都冇問題。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/assets-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/assets-zh-TW-light.png" />
    <img alt="Asset types preview" src="images/assets-zh-TW-light.png" width="520" />
  </picture>
</p>

### 同一隻股，唔同 Strategy 分開計

長揸嘅 NVDA 同 swing trade 嘅 NVDA 可以完全分開 track，各有各嘅 entry、stop loss、tag、benchmark 同 P&L。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/strategies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/strategies-zh-TW-light.png" />
    <img alt="Multiple strategies per ticker preview" src="images/strategies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### Support 7 種以上 Currency，P&L 同 NAV 自動轉做 Base Currency

Cash 同 position 保留原本 currency（USD、HKD、JPY、EUR 等），系統會跟即時同歷史匯率幫你自動轉做 base currency 嘅 NAV 同 P&L。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/currencies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/currencies-zh-TW-light.png" />
    <img alt="Multi-currency positions preview" src="images/currencies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 舊 Spreadsheet 直接掉入嚟，AI 幫你搞掂

Upload 券商 export 出嚟嘅 CSV 或者 Excel file，同 AI assistant confirm 晒 parse 出嚟嘅 trade，一鍵 import 就搞掂。（就算唔用 AI key，標準 CSV import 一樣用到。）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/import-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/import-zh-TW-light.png" />
    <img alt="AI trade import preview" src="images/import-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 其他實用功能

- **Privacy Mode** — 頂部一鍵隱藏哂所有銀碼同數量，喺街睇都唔怕俾人望到。
- **多語言同自訂 Theme** — Support 英文同繁體中文 UI、Light / Dark mode，亦可以自由 switch「綠升紅跌」或者「紅升綠跌」。
- **手機都用到** — Mobile-friendly responsive UI（import file 喺電腦做，其餘全部功能用手機都順暢操作）。

---

## Tech Stack 同 Architecture

| Layer | Tech Stack |
| --- | --- |
| **Monorepo** | 單一 repo 包含 `r_trading_journal_backend/`、`r_trading_journal_web/`（連獨立 `admin/`）同 shared package `@rtj/shared`（`packages/shared/`） |
| **Frontend** | React 19、TypeScript 5（strict）、Vite 6、Tailwind CSS 4、shadcn/ui（Radix UI）、TanStack Query、Recharts、React Router、Framer Motion、i18next |
| **Backend** | Node.js 22、TypeScript（strict）、NestJS 11 on Fastify、Prisma 5、class-validator、Swagger / OpenAPI |
| **Database & Cache** | PostgreSQL 17 + TimescaleDB（用 hypertable 儲每日 price、FX 同 NAV history）、Redis 7（live price、FX cache 同 distributed rate limiting） |
| **Decimal Precision** | 全端共用 `decimal.js` 精確十進制運算（precision 50、`ROUND_HALF_UP`，完全唔用 IEEE-754 float） |
| **Infra & Deploy** | Docker Compose、Caddy（reverse proxy 同 auto-HTTPS）、Cloudflare Tunnel、GitHub Actions CI、GPG 加密自動 backup |
| **Optional Integrations** | Yahoo Finance / Finnhub（股票同 benchmark 報價）、CoinGecko（crypto）、OpenRouter（AI import）、Google Identity Services（OAuth login）、Resend（email OTP / reset password）、Cloudflare Turnstile（CAPTCHA） |

---

## License

呢個 project 採用 [MIT License](../LICENSE)。
