# Manchu Mitra (మంచు మిత్ర)

**Frost and cold-wave alerts for small farmers, in their own language.**

Built for WeMakeDevs × AWS Winter Hacks (Bharat Builds Tour), Dec 17–20, 2026.

## The problem

Cold nights and frost in winter damage crops like tomato, chilli and groundnut. Small farmers rarely get a timely, local warning, and when they do, it is generic, in English, and says nothing about what to do for *their* crop.

## What it does

1. A farmer opens the Telegram bot and picks a language (Telugu, Hindi or English).
2. They share their farm location and pick their crop.
3. Every few hours, Manchu Mitra checks the night forecast for that exact location.
4. If a cold night is coming, the farmer gets an alert *before* it happens, with 2–3 practical, crop-specific tips written by Amazon Bedrock in their language.

## Architecture

```
Farmer (Telegram) ──► Lambda Function URL ──► Lambda: bot_webhook ──► DynamoDB: Farmers
EventBridge Scheduler ──► Lambda: frost_checker ──► Open-Meteo forecast
                                 │
                                 ├─► Amazon Bedrock (crop advice in farmer's language)
                                 └─► Telegram alert + DynamoDB: Alerts
Amplify Hosting ──► dashboard (farmers, alerts, demo trigger)
```

## AWS services used

| Service | Used for |
|---|---|
| AWS Lambda | Telegram webhook, frost checker |
| Amazon DynamoDB | Farmers and alerts |
| Amazon EventBridge Scheduler | Periodic forecast checks |
| Amazon Bedrock | Crop-specific advice in Telugu / Hindi / English |
| AWS Amplify Hosting | Live dashboard (`dashboard/index.html`) |
| Lambda Function URLs | Telegram webhook endpoint, dashboard API |
| Amazon CloudWatch | Logs |

## Setup

_(to be completed)_

## AI tools used

- Claude (Anthropic): planning, code scaffolding, translations review

## Status

- [x] Day 1: Telegram registration bot (language → location → crop)
- [x] Day 2: Frost checker + Bedrock advice + alerts + demo mode (/simulate)
- [x] Day 3: Live dashboard (dashboard_api Lambda + Amplify page)
- [ ] End-to-end testing
- [ ] Day 4: Demo video and submission
