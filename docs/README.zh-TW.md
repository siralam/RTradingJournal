<p align="center">
  <img src="assets/logo.png" alt="R Trading Journal logo" width="84" height="84" />
</p>

<h1 align="center">R Trading Journal</h1>

<p align="center">
  <strong>紀錄每一筆交易，讓績效不斷進步。</strong><br />
  股票、加密貨幣、各種幣別，所有交易都記在同一本日誌。用 R 控管風險，拿 ETF 檢驗報酬。
</p>

<p align="center">
  <a href="../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml/badge.svg" alt="Backend CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml/badge.svg" alt="Web CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml/badge.svg" alt="Shared CI" /></a>
</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-HK.md">廣東話</a> · <strong>繁體中文</strong> · <a href="README.zh-CN.md">简体中文</a>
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

## 這個專案是做什麼的

我最初學投資的時候是 2020 年，那時候還沒有 AI。當時我有一個需求：我想把不同券商、不同資產統一管理，看看全部加起來的績效究竟好不好、跟大盤（SPY）比起來如何。當時只能自己手動維護一張 Google 試算表，很難做到每日歷史損益（P&L），也很難管理不同幣別之間的匯率、抓加密貨幣價格等等。於是 AI 出現之後，我就利用下班後的空餘時間做了這個 R Trading Journal。

當初開發的時候，我是以超過 1,000 位活躍使用者的規模來設計的，所以在限流（rate limiting）、擴展性（scalability）與效能上花了不少心思。不過後來發現，身邊有類似需求的人其實非常非常少，最後我還是把雲端伺服器關了，直接部署到自己家裡的 MacBook 伺服器上算了。同時也決定把它開源，有需要的人都可以自己 clone 下來用——反正現在有 AI，要把它跑起來也很容易。

如果你不想或不會自己維護一台伺服器，但又對這個應用程式有興趣、想使用，而且不介意每個月付一點小額訂閱費（約 US$5？），歡迎填寫[這份 Google 表單](https://forms.gle/o9SEzjFBtLK79TKbA)讓我知道。如果累積超過 100 人，說不定我就會真的正正經經做一個託管版的網頁應用。

---

## 如何安裝與設定

Clone 專案後，在你使用的 AI 程式開發代理（Claude Code、Cursor、Antigravity、Codex 等）中打開資料夾並執行：

```text
/setup
```

內建的 [setup skill](../.agent/skills/setup/SKILL.md) 會讓 AI 代理自主完成絕大部分步驟——無論你是想在**本機電腦運行**（完全不需要任何外部 API 金鑰），還是以 **Docker Compose 自架部署**。

> 如果你的 AI 工具不支援斜線指令，直接輸入這句話即可：
> `Follow .agent/skills/setup/SKILL.md to set up this project for me.`

---

## 核心功能

*給試算表已經不夠用的交易者與長期投資人。*

### 你有打敗大盤 ETF 嗎？

拿你的投資組合報酬（同時支援資金加權 XIRR 與時間加權 TWRR）和 SPY、QQQ 等主要基準指標比一比。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/benchmarks-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/benchmarks-zh-TW-light.png" />
    <img alt="大盤指標對比預覽" src="images/benchmarks-zh-TW-light.png" width="600" />
  </picture>
</p>

### 用標籤看曝險和報酬

幫每個投資想法貼上標籤，一眼看出各標籤占投資組合多少部位，以及各自的績效表現。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/tags-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/tags-zh-TW-light.png" />
    <img alt="依標籤查看曝險與報酬預覽" src="images/tags-zh-TW-light.png" width="600" />
  </picture>
</p>

### 你可以用 R 衡量每一筆交易

把 1R 設成資產淨值（NAV）的固定比例，風險控管、停損與交易成果都用同一把尺來看。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/risk-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/risk-zh-TW-light.png" />
    <img alt="以 R 單位管理風險預覽" src="images/risk-zh-TW-light.png" width="680" />
  </picture>
</p>

### 股票、加密貨幣，其他資產也能記

所有資產集中在一起管理——就算是需要自己手動估價的自訂資產（例如收藏品）也沒問題。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/assets-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/assets-zh-TW-light.png" />
    <img alt="多元資產類型預覽" src="images/assets-zh-TW-light.png" width="520" />
  </picture>
</p>

### 同一檔股票，不同策略分開記

長抱的 NVDA 和波段操作的 NVDA 各算各的——各自擁有獨立的進場成本、停損、標籤、基準對比與損益。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/strategies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/strategies-zh-TW-light.png" />
    <img alt="同一檔股票分策略管理預覽" src="images/strategies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 支援 7 種以上幣別，損益與淨值以本幣呈現

現金和部位維持原本幣別（USD、HKD、JPY、EUR 等），系統會依最新與歷史匯率自動換算為你的基礎幣別。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/currencies-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/currencies-zh-TW-light.png" />
    <img alt="多幣別部位預覽" src="images/currencies-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 舊的試算表直接丟進來，AI 幫你整理好

上傳券商匯出的 CSV 或 Excel 檔案，透過 AI 助理檢查預覽並確認，就完成了。（不設定 AI 金鑰時，標準 CSV 匯入一樣可正常使用。）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/import-zh-TW-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="images/import-zh-TW-light.png" />
    <img alt="AI 匯入交易紀錄預覽" src="images/import-zh-TW-light.png" width="100%" />
  </picture>
</p>

### 更多日常細節

- **隱私模式** — 頁首一鍵遮蔽所有金額與數量。
- **多國語言與漲跌配色** — 支援英文與繁體中文介面、淺色／深色模式，並可自訂「綠漲紅跌」或「紅漲綠跌」。
- **手機也能用** — 行動裝置優先的響應式設計（匯入需在電腦操作，其餘功能皆可在手機順暢使用）。

---

## 主要技術棧與架構

| 層級 | 技術選型 |
| --- | --- |
| **Monorepo** | 單一倉庫包含 `r_trading_journal_backend/`、`r_trading_journal_web/`（含獨立 `admin/` 管理後台）及共用套件 `@rtj/shared`（`packages/shared/`） |
| **前端** | React 19、TypeScript 5（strict）、Vite 6、Tailwind CSS 4、shadcn/ui（Radix UI）、TanStack Query、Recharts、React Router、Framer Motion、i18next |
| **後端** | Node.js 22、TypeScript（strict）、NestJS 11 on Fastify、Prisma 5、class-validator、Swagger / OpenAPI |
| **資料庫與快取** | PostgreSQL 17 + TimescaleDB（以 hypertable 儲存每日價格、匯率與淨值歷史）、Redis 7（即時報價、匯率快取與分散式限流） |
| **金融數值精度** | 全端採用共用 `decimal.js` 任意精度十進制運算（50 位有效數字、`ROUND_HALF_UP`，完全不使用 IEEE-754 浮點數） |
| **基礎設施** | Docker Compose、Caddy（反向代理與自動 HTTPS）、Cloudflare Tunnel、GitHub Actions CI、GPG 加密自動備份 |
| **可選整合** | Yahoo Finance / Finnhub（股票與基準報價）、CoinGecko（加密貨幣）、OpenRouter（AI 匯入）、Google Identity Services（OAuth 登入）、Resend（信箱驗證碼／重設密碼）、Cloudflare Turnstile（CAPTCHA） |

---

## 授權條款

本專案採用 [MIT 授權條款](../LICENSE)。
