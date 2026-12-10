# luma-mcp

**零 API Key、零无头浏览器的纯 HTTP Luma (`lu.ma` & `luma.com`) CLI、ESM SDK 与本地 Stdio MCP 服务器。**

[![npm version](https://img.shields.io/npm/v/%40buffq%2Fluma-mcp.svg)](https://www.npmjs.com/package/@buffq/luma-mcp)
[![CI](https://github.com/buffq/luma-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/buffq/luma-mcp/actions/workflows/ci.yml)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Zero Browser](https://img.shields.io/badge/runtime-pure--HTTP%20%7C%20zero%20browser-0ea5e9.svg)](#实测性能对比)
[![Glama MCP Server](https://glama.ai/mcp/servers/buffq/luma-mcp/badges/score.svg)](https://glama.ai/mcp/servers/buffq/luma-mcp)

[English](./README.md) | [简体中文](./README_CN.md)

支持全球 **87 个城市枢纽** 与 **12 大官方分类** 的 Luma 活动实时发现与深度解析：自动解锁**隐藏分票档报名人数**、无损遍历 **ProseMirror AST** 活动正文、规范化主办方与 Host 的 **CRM 级社媒链接**、提取 **Stripe / Luma Plus 商业付费信号**，并通过带 SSRF 防护与域名缓存的 1-hop 流式 `htmlparser2` 扫描精准发现**高价值 B2B 商务联系邮箱**——无需任何 API Key，5 秒本地即刻运行。

---

## 系统架构

```mermaid
flowchart LR
    U["AI Agent / Claude / Cursor / CLI / SDK"] --> M["零依赖 Stdio MCP Server 与 CLI"]
    M --> C["纯 HTTP LumaClient (87 城市 · 12 分类)"]
    C --> API["api.lu.ma JSON 接口 (/discover, /url, /calendar)"]
    API --> P["事件解析器 (ProseMirror AST · 隐藏人数求和 · 票价归一化)"]
    P --> W["1-Hop WebsiteEmailMiner (SSRF 防护 · 域名缓存)"]
    W --> H["流式 htmlparser2 + Cloudflare XOR 解码 + IANA TLD 清洗"]
    P --> Z["严格 Zod LumaRecordSchema + V8 堆内存控制器"]
    H --> Z
    Z --> O["校验输出 JSON / CSV / Table / MCP structuredContent"]
```

---

## 实测性能对比

基于真实 `api.lu.ma` 的 50 场活动详情富化 + 1-hop 主办方官网邮箱发现实测数据：

| 指标 | **`luma-mcp`（纯 HTTP + 流式 `htmlparser2`）** | 传统无头浏览器方案（Playwright / Puppeteer） |
|---|---|---|
| **50 场富化耗时** | **15.1 秒** | 90–180 秒 |
| **峰值内存（RSS）** | **78.9 MB** | 850 MB – 2.5 GB |
| **有效 B2B 邮箱命中率** | **48%**（简介 + 正文 + 官网首页 & `/contact` + Cloudflare XOR） | 0% – 15%（常夹杂 `@2x.png` / Sentry 噪点） |
| **隐藏报名人数** | **自动解锁**（汇总 `ticket_types[].num_guests`） | 公开列表隐藏时直接显示 `0` |
| **API Key / 账号依赖** | **完全不需要（0）** | 通常需云端 Token 或代理配置 |
| **运行时依赖** | **仅 2 个**（`htmlparser2`, `zod`） | 300+ MB Chromium 二进制与浏览器驱动 |

---

## 5 秒快速开始

仅需 **Node.js >= 20**，零配置、零令牌、零浏览器下载：

```bash
# 离线查看全部 87 个全球城市枢纽与 12 个官方分类
npx -y @buffq/luma-mcp hubs

# 发现旧金山 & 纽约 AI 活动，并开启 1-hop 主办方官网邮箱提取
npx -y @buffq/luma-mcp search --cities sf,nyc --categories ai --limit 10 --emails --format table

# 解析单场活动（无缝兼容 lu.ma、luma.com 与裸 slug）
npx -y @buffq/luma-mcp event https://lu.ma/finc-demoday --emails

# 抓取任意社区/主办方日历的未来或历史活动
npx -y @buffq/luma-mcp calendar https://lu.ma/fdotinc --period future --limit 10 --format json
```

也可以全局或项目内安装：

```bash
npm install -g @buffq/luma-mcp
# 或作为项目 SDK 安装
npm install @buffq/luma-mcp
```

---

## 本地 MCP 服务器配置（Claude Desktop / Cursor / Windsurf）

`luma-mcp serve` 内置**零第三方 SDK 依赖的 JSON-RPC 2.0 stdio MCP 服务器**（兼容 `2024-11-05` 与 `2025-03-26`），100% 本地纯 HTTP 运行，**无需任何 API Key**。

在 Claude Desktop（`claude_desktop_config.json`）或 Cursor（`.cursor/mcp.json`）中加入：

```json
{
  "mcpServers": {
    "luma": {
      "command": "npx",
      "args": ["-y", "@buffq/luma-mcp", "serve"]
    }
  }
}
```

### 内置 4 个 MCP 工具

| 工具名称 | 功能说明 | 核心参数 |
|---|---|---|
| `discover_luma_events` | 按城市、分类、关键词、票价与线上/线下发现并富化 Luma 活动 | `cities`, `categories`, `keywords`, `pricingFilter`, `locationType`, `maxItems`, `includeDetails`, `extractWebsiteEmails` |
| `get_luma_event` | 解析单场活动的 ProseMirror 正文、隐藏报名人数、票价与主办方邮箱 | `urlOrSlug`, `extractWebsiteEmails` |
| `get_luma_calendar_events` | 拉取主办方/社区日历的 `future`、`past` 或 `both` 活动列表 | `calendarUrlOrSlug`, `period`, `maxItems`, `includeDetails`, `extractWebsiteEmails` |
| `list_luma_hubs_and_categories` | 毫秒级离线查询全部 87 个城市枢纽与 12 大分类 | `continent`（`all\|na\|europe\|apac\|sa\|africa`）, `search` |

---

## CLI 常用命令

```bash
# 搜索付费科技/AI 活动并直接导出 RFC 4180 CSV（可直接导入 Clay / HubSpot / Apollo）
luma-mcp search --cities sf,london,singapore --categories ai,tech --pricing paid --limit 25 --emails --format csv > leads.csv

# 全球关键词检索
luma-mcp search --keywords "hackathon" --limit 15 --format table

# 以可读表格查看单场活动详情
luma-mcp event https://luma.com/posthog-review-demos --emails --format table

# 抓取社区日历的全部未来+历史活动
luma-mcp calendar fdotinc --period both --limit 20 --format json

# 按大洲查看支持的城市枢纽
luma-mcp hubs --continent apac
```

---

## ESM SDK 用法

```javascript
import {
  discoverEvents,
  getEvent,
  getCalendarEvents,
  extractCleanEmailsFromHtml
} from '@buffq/luma-mcp';

// 1. 发现并富化旧金山与纽约的付费 AI 活动
const { events, stats, websiteEmailDiscovery } = await discoverEvents({
  cities: ['sf', 'nyc'],
  categories: ['ai'],
  pricingFilter: 'paid',
  maxItems: 10,
  includeDetails: true,
  extractWebsiteEmails: true
});

for (const ev of events) {
  console.log(ev.title, ev.registeredGuestsCount, ev.primaryContactEmail, ev.organizerLinkedinUrl);
}

// 2. 获取单场活动完整详情
const demoDay = await getEvent('https://lu.ma/finc-demoday', { extractWebsiteEmails: true });

// 3. 获取主办方日历活动
const { calendar, events: upcoming } = await getCalendarEvents('fdotinc', {
  period: 'future',
  maxItems: 10
});

// 4. 独立调用流式 HTML 邮箱清洗工具
const emails = extractCleanEmailsFromHtml(
  '<a href="mailto:founder@acme.ai">Contact</a> hero@2x.webp noreply@lu.ma',
  { siteUrl: 'https://acme.ai' }
);
// => ['founder@acme.ai']
```

---

## 核心工程特性

- **解锁隐藏报名人数**：当主办方关闭公开宾客名单（`guest_count: 0`）时，自动汇总 `ticket_types[].num_guests` 还原真实注册人数。
- **无损 ProseMirror AST 遍历**：直接解析 Luma `description_mirror` 富文本树，保留加粗/斜体/超链接行内拼接不丢空格，同时抽取所有外链与 `mailto:`。
- **全币种票价与有效档期过滤**：准确转换美元/欧元（2 位小数）、日元/韩元/越南盾（0 位小数）和第纳尔（3 位小数）对象票价，并自动排除已过期的早鸟票档。
- **流式 `htmlparser2` 邮箱清洗**：单遍流式扫描（~1 MB 内存开销 vs ~30 MB DOM 树），支持 Cloudflare `data-cfemail` XOR 解码、全量 1,435 个 IANA 顶级域名校验、SSRF 重定向拦截，以及针对视网膜切图（`@2x.webp`）、Sentry DSN、占位符与 `noreply@` 的严格过滤。
- **V8 堆内存控制器**：固定软上限 GC 调度，确保大规模多城抓取全程内存平稳不漂移。

---

## 本地开发与测试

```bash
git clone https://github.com/buffq/luma-mcp.git
cd luma-mcp
npm install

# 运行 180 项离线确定性单元测试与真实 stdio MCP 测试（< 1 秒，零网络依赖）
npm test

# 运行真实 api.lu.ma 纯 HTTP 冒烟测试（验证 Zod 校验与 RSS < 200 MB）
npm run test:live
```

---

## 开源协议

MIT © 2026 [buffq](https://github.com/buffq)

---

> **Open-Core 说明：** `luma-mcp` 基于 MIT 协议完全开源，无需任何 API Key 即可免费在本地运行。如需免运维云端定时调度、托管代理与跨次增量去重服务，也可按需选用托管于 [Apify](https://apify.com/clearbid-data/luma-events-organizers-leads-scraper) 的云端版本。
