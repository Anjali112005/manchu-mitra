# Manchu Mitra (మంచు మిత్ర)

**Frost and cold-night alerts for small farmers, in their own language.**

> **What does "Manchu Mitra" mean?** In Telugu, **మంచు (manchu)** means frost, dew or mist, and **మిత్ర (mitra)** means friend. So *Manchu Mitra* is **"Frost Friend"**: a friend who warns farmers before the frost comes.

Built on AWS for **WeMakeDevs × AWS Winter Hacks** (Bharat Builds Tour), Dec 17–20, 2026.

- 🤖 **Try the bot:** [t.me/manchu_mitra_bot](https://t.me/manchu_mitra_bot)
- 📊 **Live dashboard:** [manchu-mitra-dashboard.amplify.app](https://manchu-mitra-dashboard.amplify.app/)
- 🎬 **Demo video:** [https://youtu.be/NlrPqpSbtNE?si=cEB6js8f7BsxahWf](https://youtu.be/NlrPqpSbtNE?si=cEB6js8f7BsxahWf)

---

## The problem

Every winter, cold nights and frost damage crops like tomato, chilli, groundnut and chickpea across India. A single cold night can burn leaves, kill nursery seedlings and cut yields.

The protective steps are simple and cheap: a light evening irrigation, covering seedlings, light smoke before dawn. But they only work if the farmer acts **the evening before**. Small farmers rarely get a warning that is:

- **local** to their own field, not just the district,
- **in time**, before the cold night rather than after the damage,
- **in their language**, and
- **specific to their crop**, telling them what to actually do.

## What Manchu Mitra does

1. A farmer opens the **Telegram bot**, picks a language (Telugu, Hindi or English), shares their farm location with one tap, and chooses their crop.
2. Every 6 hours, Manchu Mitra checks the **next-24-hour forecast for that exact location**.
3. If a cold night is coming (forecast minimum ≤ 4°C), the farmer gets an alert **before it happens**, with the expected temperature and time and **3 practical, crop-specific tips written by Amazon Bedrock in their language**.
4. Each farm gets at most one alert per night, so there's no spam. Farmers can check their details with `/status` or turn alerts off with `/stop`.
5. A **live dashboard** (6 pages: Dashboard, Alerts, Farm Map, Analytics, How it works, About) shows registered farms on a map, every alert with filters and CSV export, and trends over 7, 14 or 30 days, for NGOs, agriculture officers or a farmer producer organisation.

### Example alert (Telugu)

```
❄️ చలి రాత్రి హెచ్చరిక
⚠️ మంచు ప్రమాదం – ఈరోజే జాగ్రత్తలు తీసుకోండి

మీ పొలం దగ్గర కనిష్ఠ ఉష్ణోగ్రత: 2.0°C (02:00 AM, 18 Dec సమయానికి)
మీ పంట: టమాటా

ఏం చేయాలి:
• సాయంత్రం తేలికపాటి నీరు పెట్టండి – తడి నేల వేడిని నిలుపుతుంది.
• నారుమడులు, చిన్న మొక్కలను రాత్రంతా గడ్డి, గోనె సంచులు లేదా ప్లాస్టిక్‌తో కప్పండి.
• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు గాలి వచ్చే వైపు తేలికపాటి పొగ పెట్టండి.
```

## Architecture

![Architecture](docs/architecture.png)

## Where AWS fits

| AWS service | What it does in Manchu Mitra |
|---|---|
| **AWS Lambda** (`bot_webhook`) | Receives Telegram messages through a **Lambda Function URL**, verifies Telegram's secret header, and runs the registration flow |
| **Amazon DynamoDB** (`Farmers`) | Stores each farm's location, crop, language and alert status |
| **Amazon EventBridge Scheduler** | Triggers the frost check every 6 hours |
| **AWS Lambda** (`frost_checker`) | Reads the forecast for every active farm, decides who needs an alert, sends it and logs it |
| **Amazon Bedrock** (Amazon Nova Lite) | Writes 3 short, low-cost, crop-specific tips in the farmer's language |
| **Amazon DynamoDB** (`Alerts`) | Logs every alert, and prevents duplicate alerts for the same farm on the same night |
| **AWS Lambda** (`dashboard_api`) | Read-only API for the dashboard. Locations are rounded to ~1 km, and no names or chat IDs are exposed |
| **AWS Amplify Hosting** | Hosts the live dashboard |
| **Amazon CloudWatch** | Logs from all functions, used for debugging |
| **AWS IAM** | Each function has its own least-privilege role (see `infra/`) |

Everything runs serverless on the AWS Free Tier.

## Design decisions

- **Telegram for the prototype.** SMS to Indian numbers needs DLT registration, and WhatsApp needs Meta business verification and approved templates. Neither fits a 4-day build. Telegram gives free, instant delivery, one-tap location sharing and buttons. The delivery step is a single function, so adding WhatsApp or SMS later doesn't change the rest of the system.
- **Neighbours share a forecast.** Farms are grouped on a ~1 km grid, so 100 farmers in one village means one weather call, not 100.
- **Bedrock calls are cached** per crop, language and temperature, so the same advice isn't generated twice in a run.
- **Always delivers.** If Bedrock is unavailable, the alert still goes out with built-in, crop-specific tips (6 crops × 3 languages) written into the code. A warning without AI tips is better than no warning.
- **Current status:** this new AWS account's Amazon Bedrock access is still pending with AWS Support ("Operation not allowed"), so live alerts currently use the built-in crop tips. The Bedrock call is already in the code and takes over automatically once access is enabled.
- **Demo mode.** `/simulate` (or `/simulate 0`) sends a real alert based on a simulated cold forecast, so the system can be demonstrated on any day. Demo alerts are clearly marked in the message and on the dashboard.
- **Privacy.** The public dashboard shows only rounded locations, crop and language.

## Bot commands

| Command | What it does |
|---|---|
| `/start` | Register (language → location → crop) |
| `/status` | Show your crop, location and alert status |
| `/stop` | Turn alerts off |
| `/simulate [temp]` | Demo: send an alert for a simulated cold night (default 2°C) |

## Repository layout

```
bot_webhook/      Lambda: Telegram webhook and registration
frost_checker/    Lambda: forecast check, Bedrock advice, alerts
dashboard_api/    Lambda: read-only JSON for the dashboard
dashboard/        Live dashboard: 6 pages (Dashboard, Alerts, Farm Map, Analytics,
                  How it works, About) + assets/ (config.js, app.js, style.css)
infra/            IAM policies for each Lambda
docs/             Architecture diagram
```

## Setup (deploy your own)

All in region **ap-south-1 (Mumbai)**, Python 3.12, no extra packages.

1. **Telegram:** create a bot with @BotFather and keep the token.
2. **DynamoDB:** create `Farmers` (partition key `chat_id`, String) and `Alerts` (partition key `chat_id`, sort key `alert_id`, both String).
3. **Lambda `bot_webhook`:** paste the code, set env vars `BOT_TOKEN`, `WEBHOOK_SECRET`, `FARMERS_TABLE=Farmers`, attach `infra/bot-webhook-policy.json`, create a Function URL (auth NONE).
4. **Telegram webhook:** `https://api.telegram.org/bot<TOKEN>/setWebhook?url=<FUNCTION_URL>&secret_token=<WEBHOOK_SECRET>`
5. **Lambda `frost_checker`:** paste the code, timeout 1 min, env vars `BOT_TOKEN`, `BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0`, `FROST_THRESHOLD=4`, attach `infra/frost-checker-policy.json`.
6. **EventBridge Scheduler:** rate `6 hours` → invoke `frost_checker` with payload `{}`.
7. **Lambda `dashboard_api`:** paste the code, attach `infra/dashboard-api-policy.json`, create a Function URL (auth NONE, CORS off).
8. **Dashboard:** set `API_URL` (and `BOT_USERNAME`) in `dashboard/assets/config.js`, zip the **contents** of the `dashboard` folder, and deploy with Amplify → Deploy without Git.

Replace `YOUR_ACCOUNT_ID` in the `infra/` policies with your AWS account ID.

## Limitations and what's next

- **Forecast-based, threshold-based.** The alert uses the 2 m air temperature forecast and a fixed threshold. Real frost also depends on humidity, wind and sky cover, so the next step is a frost-risk score using those, plus official IMD cold-wave warnings.
- **Advice is general guidance**, not a replacement for a local agriculture officer. Next: let Krishi Vigyan Kendras review and pin advice per crop and region.
- **WhatsApp, SMS and voice alerts** for farmers who don't use Telegram (voice alerts would also help farmers who can't read).
- **More crops and languages** (Kannada, Tamil, Marathi, Punjabi).
- **Morning check-in:** "Did you protect your crop?" to measure real impact.

## AI tools used

- **Claude (Anthropic):** planning, code scaffolding, debugging help, translation review and writing documentation.
- **Amazon Bedrock (Amazon Nova Lite):** inside the product, writes the crop advice in each alert.

## Credits

Forecast data: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Map data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, displayed with [Leaflet](https://leafletjs.com/).

---

## Hackathon

| | |
|---|---|
| **Event** | Winter Hacks, Event 03 of the **Bharat Builds Tour** |
| **Organised by** | [WeMakeDevs](https://www.wemakedevs.org/aws/winter) with **AWS Builder Center** |
| **Dates** | December 17–20, 2026 (online) |
| **Theme** | Build something on AWS that helps people through winter or makes the festive season more fun |
| **Team** | Solo |
| **Built during the event** | All code in this repository was written from December 17, 2026 onwards |

## Author

**NEELAM ANJALI**

- GitHub: [@Anjali112005](https://github.com/Anjali112005)
- LinkedIn: [Neelam Anjali](https://www.linkedin.com/in/anjali-neelam-a1a1422a6/)

Made with ❄️ for the farmers.
