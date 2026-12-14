<p align="center">
  <img src="docs/assets/logo.png" alt="R Trading Journal logo" width="84" height="84" />
</p>

<h1 align="center">R Trading Journal</h1>

<p align="center">
  <strong>Know your real results. Then trade better.</strong><br />
  One journal for every trade, every asset, every currency. Risk in R, returns against the ETFs.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/backend-ci.yml/badge.svg" alt="Backend CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/web-ci.yml/badge.svg" alt="Web CI" /></a>
  <a href="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml"><img src="https://github.com/siralam/RTradingJournal/actions/workflows/shared-ci.yml/badge.svg" alt="Shared CI" /></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="docs/README.zh-HK.md">廣東話</a> · <a href="docs/README.zh-TW.md">繁體中文</a> · <a href="docs/README.zh-CN.md">简体中文</a>
</p>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/dashboard-en-light.png" />
    <img alt="R Trading Journal dashboard preview" src="docs/images/dashboard-en-light.png" width="100%" />
  </picture>
</p>

---

## What Is This For

I first started learning how to invest back in 2020, before AI was around. I had a simple need: I wanted to manage holdings across different brokers and asset classes in one place, see how my combined performance actually looked, and compare it against the market (SPY). Back then I was maintaining a Google Sheet by hand, which made it hard to track daily historical P&L, handle exchange rates across multiple currencies, pull crypto prices, and so on. So once AI came along, I built **R Trading Journal** in my spare time.

When I originally built it, I designed it assuming there would be over 1,000 active users — so I put a lot of effort into rate limiting, scalability, and performance. Later on, I realized very, very few people around me actually share this need. In the end, I shut down the cloud server and just deployed it onto a MacBook server at home. At the same time, I decided to open-source it so anyone who needs something like this can clone it and run it themselves — after all, with AI today, getting it up and running is pretty easy.

If you don't want to (or don't know how to) maintain your own server, but you're interested in using this app and wouldn't mind paying a small monthly subscription (~US$5?), please let me know by filling out [this Google Form](https://forms.gle/o9SEzjFBtLK79TKbA). If interest reaches over 100 people, I might actually launch it properly as a hosted web app.

---

## How to Setup

Clone the repo, open it in your AI coding agent (Claude Code, Cursor, Antigravity, Codex, etc.), and run:

```text
/setup
```

The built-in [setup skill](.agent/skills/setup/SKILL.md) lets your AI agent handle almost everything autonomously — whether you want a **local run on your computer** (zero external API keys required) or a **self-hosted Docker Compose deployment**.

> If your AI agent doesn't recognize slash commands, just tell it:
> `Follow .agent/skills/setup/SKILL.md to set up this project for me.`

---

## Key Features

*For active traders and long-term investors who outgrew their spreadsheet.*

### Are you beating the ETFs?

Compare your portfolio return (both money-weighted XIRR and time-weighted TWRR) against SPY, QQQ, and other major benchmarks over any timeframe.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/benchmarks-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/benchmarks-en-light.png" />
    <img alt="Benchmark comparison chart preview" src="docs/images/benchmarks-en-light.png" width="600" />
  </picture>
</p>

### See exposure and returns by tag

Tag your ideas, themes, or setups. See how much of your NAV each tag holds, and track how every tag performs against your overall portfolio and the market.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/tags-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/tags-en-light.png" />
    <img alt="Exposure and returns by tag preview" src="docs/images/tags-en-light.png" width="600" />
  </picture>
</p>

### You can measure every trade in R

Set 1R as a fixed slice of your portfolio's NAV. Track position sizing, stops, and closed-trade results on one fair scale.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/risk-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/risk-en-light.png" />
    <img alt="R-unit risk and performance preview" src="docs/images/risk-en-light.png" width="680" />
  </picture>
</p>

### Stocks, crypto, and everything else

Track stocks, crypto, and custom assets in one place — even collectibles or illiquid holdings you price yourself.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/assets-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/assets-en-light.png" />
    <img alt="Stocks, crypto, and custom assets preview" src="docs/images/assets-en-light.png" width="520" />
  </picture>
</p>

### One ticker, many strategies

Track your long-term NVDA and your swing-trade NVDA separately — each with its own entry, stop, tags, benchmark comparison, and P&L.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/strategies-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/strategies-en-light.png" />
    <img alt="Multiple strategies per ticker preview" src="docs/images/strategies-en-light.png" width="100%" />
  </picture>
</p>

### Assets in 7+ currencies, P&L and NAV in yours

Cash and positions stay in their native currency (USD, HKD, JPY, EUR, and more). Portfolio NAV, exposure, and P&L convert automatically at current and historical exchange rates.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/currencies-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/currencies-en-light.png" />
    <img alt="Multi-currency positions preview" src="docs/images/currencies-en-light.png" width="100%" />
  </picture>
</p>

### Bring your spreadsheet. AI does the rest.

Upload a CSV or Excel export from your broker, review the parsed trades with the AI assistant, confirm, and you're done. (Standard CSV import also works without any AI key.)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/import-en-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/import-en-light.png" />
    <img alt="AI trade import preview" src="docs/images/import-en-light.png" width="100%" />
  </picture>
</p>

### Plus the everyday details

- **Privacy mode** — One-click toggle in the header to mask all monetary amounts and quantities.
- **Multiple languages & color schemes** — English & Traditional Chinese UI, light/dark mode, and customizable green-up / red-up price colors.
- **Works on phone** — Mobile-first responsive interface (importing runs on desktop; everything else works smoothly on mobile).

---

## Tech Stack & Architecture

| Layer | Technology |
| --- | --- |
| **Monorepo** | Single repository with `r_trading_journal_backend/`, `r_trading_journal_web/` (+ separate `admin/` app), and shared `@rtj/shared` (`packages/shared/`) |
| **Frontend** | React 19, TypeScript 5 (strict), Vite 6, Tailwind CSS 4, shadcn/ui (Radix UI), TanStack Query, Recharts, React Router, Framer Motion, i18next |
| **Backend** | Node.js 22, TypeScript (strict), NestJS 11 on Fastify, Prisma 5, class-validator, Swagger / OpenAPI |
| **Database & Cache** | PostgreSQL 17 + TimescaleDB (hypertables for daily price, FX & NAV history), Redis 7 (live prices, FX cache, distributed rate limiting) |
| **Financial Math** | Arbitrary-precision decimals end-to-end via shared `decimal.js` (precision 50, `ROUND_HALF_UP`, zero IEEE-754 floats) |
| **Infrastructure** | Docker Compose, Caddy (reverse proxy & auto-HTTPS), Cloudflare Tunnel, GitHub Actions CI, automated GPG-encrypted backups |
| **Optional Integrations** | Yahoo Finance / Finnhub (stocks & benchmarks), CoinGecko (crypto), OpenRouter (AI import), Google Identity Services (OAuth), Resend (email OTP / reset), Cloudflare Turnstile (CAPTCHA) |

---

## License

This project is licensed under the [MIT License](LICENSE).
