<p align="center">
  <img src="assets/logo.png" alt="R Trading Journal logo" width="84" height="84" />
</p>

<h1 align="center">R Trading Journal</h1>

<p align="center">
  <strong>記錄每一筆交易，令績效越做越好。</strong><br />
  股票、加密貨幣、唔同幣別，全部交易放喺同一本日誌。用 R 控管風險，同大市 ETF 比較回報。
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
    <img alt="R Trading Journal 儀表板預覽" src="images/dashboard-zh-TW-light.png" width="100%" />
  </picture>
</p>

---

## 點解要整呢個項目

我自己最初學投資嘅時候係 2020 年，未有 AI。我有一個需求係唔同嘅券商、資產，我都想統一管理，睇到加埋嚟嘅 performance 究竟好唔好，同大市（SPY）相比如何。當時只係自己手動 maintain 一張 Google Sheet，亦都難以做到每一日嘅歷史 P&L，難以管理唔同貨幣之間嘅匯率，難以獲取 crypto 嘅價格等等問題。於是喺 AI 出嚟之後，我就用工餘時間整咗呢個 R Trading Journal。

當初整嘅時候都係 based on 假設有超過 1,000 個 active user 咁樣去設計，所以花咗唔少心思處理 rate limiting、scalability 同 performance，但係後來發現身邊有類似需求嘅用戶非常非常少，所以最後我都係摺埋咗個 server，deploy 落自己屋企部 MacBook server 就算。然後同時決定 open source 咗佢，有需要嘅人都可以自己 clone 落嚟用，反正而家有 AI，要踢著佢都好容易。

如果你唔想或者唔識自己 maintain 一部 server，但又對呢個 application 有興趣、想用，而且唔介意每個月俾少少 subscription fee（~US$5？），希望你可以填一填[呢張 Google Form](https://forms.gle/o9SEzjFBtLK79TKbA)話俾我知。如果人數累積到超過 100 人，我可能就真係正正經經做個 web app。

---

## 點樣安裝同啟動

Clone 咗個 repo 之後，喺你用緊嘅 AI coding agent（Claude Code、Cursor、Antigravity、Codex 等）打開呢個資料夾，直接行：

```text
/setup
```

Repo 內置咗 [setup skill](../.agent/skills/setup/SKILL.md)，AI agent 會自動幫你搞掂大部分步驟——無論你想喺**自己部電腦本地行**（完全唔需要任何外部 API key），定係用 **Docker Compose 自架 server** 都得。

> 如果你個 AI agent 唔支援 slash command，直接同佢講就得：
> `Follow .agent/skills/setup/SKILL.md to set up this project for me.`

---

## 主要功能

*專為已經唔夠用 spreadsheet 嘅交易者同長線投資人而設。*

### 你有冇跑贏大市 ETF？

拎你嘅投資組合回報（支援資金加權 XIRR 同時間加權 TWRR）同 SPY、QQQ 等主要大市指標對比。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/benchmarks-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/benchmarks-zh-TW-light.png" />
    <img alt="大市基準對比圖預覽" src="images/benchmarks-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用標籤睇曝險同回報

幫每個投資想法或策略貼標籤，一眼睇晒每個標籤佔總資產幾多，同埋單獨表現點樣。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/tags-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/tags-zh-TW-light.png" />
    <img alt="依標籤檢視曝險與回報預覽" src="images/tags-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用 R 衡量每一筆交易

將 1R 設定做資產淨值（NAV）嘅固定百分比，用同一把尺衡量倉位風險、止蝕位同最終成果。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/risk-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/risk-zh-TW-light.png" />
    <img alt="R 單位風險管理預覽" src="images/risk-zh-TW-light.png" width="680" />
  </picture>
</p>

### 股票、加密貨幣，其他資產都記到

所有資產集中放埋一齊管理——就算係要自己手動入價嘅自訂資產（例如收藏品）都冇問題。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/assets-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/assets-zh-TW-light.png" />
    <img alt="多元資產類型預覽" src="images/assets-zh-TW-light.png" width="520" />
  </picture>
</p>

### 同一隻股票，唔同策略分開記

長揸嘅 NVDA 同波段操作嘅 NVDA 可以完全分開計，各有各嘅入場價、止蝕、標籤同盈虧。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/strategies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/strategies-zh-TW-light.png" />
    <img alt="單一標的拆分多策略預覽" src="images/strategies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 支援 7 種以上幣別，損益同淨值自動換算本幣

現金同持倉保留原本幣別（USD、HKD、JPY、EUR 等），系統會按即時同歷史匯率幫你統一計成主幣別淨值。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/currencies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/currencies-zh-TW-light.png" />
    <img alt="多幣別持倉預覽" src="images/currencies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 舊試算表直接掉入嚟，AI 幫你執靚

上傳券商匯出嘅 CSV 或 Excel 檔案，同 AI 助手確認好解析出嚟嘅交易紀錄，一鍵匯入就搞掂。（就算唔用 AI key，標準 CSV 匯入一樣用到。）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/import-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/import-zh-TW-light.png" />
    <img alt="AI 匯入交易紀錄預覽" src="images/import-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 其他實用細節

- **隱私模式** — 頂部一鍵隱藏所有銀碼同數量，喺街睇都唔怕俾人望到。
- **多語言及自訂色系** — 支援英文同繁體中文介面、淺色/深色主題，亦可以自由切換「綠升紅跌」或者「紅升綠跌」。
- **手機都用到** — 響應式介面設計（匯入檔案喺電腦做，其餘全部功能用手機都順暢操作）。

---

## 主要技術棧與架構

| 層級 | 技術選型 |
| --- | --- |
| **Monorepo** | 單一倉庫包含 `r_trading_journal_backend/`、`r_trading_journal_web/`（含獨立 `admin/` 後台）及共用套件 `@rtj/shared`（`packages/shared/`） |
| **前端** | React 19、TypeScript 5（strict）、Vite 6、Tailwind CSS 4、shadcn/ui（Radix UI）、TanStack Query、Recharts、React Router、Framer Motion、i18next |
| **後端** | Node.js 22、TypeScript（strict）、NestJS 11 on Fastify、Prisma 5、class-validator、Swagger / OpenAPI |
| **資料庫與快取** | PostgreSQL 17 + TimescaleDB（以 hypertable 儲存每日價格、匯率與淨值歷史）、Redis 7（即時報價、匯率快取與分散式 rate limiting） |
| **金融數值精度** | 全端採用共用 `decimal.js` 任意精度十進制運算（50 位有效數字、`ROUND_HALF_UP`，完全唔用 IEEE-754 浮點數） |
| **基礎設施** | Docker Compose、Caddy（反向代理與自動 HTTPS）、Cloudflare Tunnel、GitHub Actions CI、GPG 加密自動備份 |
| **可選整合** | Yahoo Finance / Finnhub（股票與基準報價）、CoinGecko（加密貨幣）、OpenRouter（AI 匯入）、Google Identity Services（OAuth 登入）、Resend（電郵驗證碼／重設密碼）、Cloudflare Turnstile（CAPTCHA） |

---

## 授權條款

本專案採用 [MIT 授權條款](../LICENSE)。
