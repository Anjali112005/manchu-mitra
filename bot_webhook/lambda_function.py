"""
Manchu Mitra - bot_webhook Lambda
Telegram webhook: registers farmers (language -> farm location -> crop) in DynamoDB.

Runtime: Python 3.12 (no extra packages needed; boto3 is built in)
Env vars:
  BOT_TOKEN       Telegram bot token from @BotFather
  WEBHOOK_SECRET  Random string, also passed to Telegram's setWebhook (secret_token)
  FARMERS_TABLE   DynamoDB table name (default: Farmers)
"""

import base64
import json
import os
import time
import urllib.error
import urllib.request
from decimal import Decimal

import boto3

BOT_TOKEN = os.environ["BOT_TOKEN"]
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "")
TABLE = boto3.resource("dynamodb").Table(os.environ.get("FARMERS_TABLE", "Farmers"))
FROST_CHECKER = os.environ.get("FROST_CHECKER_FUNCTION", "frost_checker")
lambda_client = boto3.client("lambda")
API = f"https://api.telegram.org/bot{BOT_TOKEN}"

LANGS = {"en": "English", "te": "తెలుగు", "hi": "हिंदी"}

# Rabi-season crops common in Andhra Pradesh / South India
CROPS = {
    "paddy":     {"en": "Paddy",     "te": "వరి",          "hi": "धान"},
    "groundnut": {"en": "Groundnut", "te": "వేరుశనగ",      "hi": "मूंगफली"},
    "chickpea":  {"en": "Chickpea",  "te": "శనగ",          "hi": "चना"},
    "maize":     {"en": "Maize",     "te": "మొక్కజొన్న",    "hi": "मक्का"},
    "tomato":    {"en": "Tomato",    "te": "టమాటా",        "hi": "टमाटर"},
    "chilli":    {"en": "Chilli",    "te": "మిరప",         "hi": "मिर्च"},
}

WELCOME = (
    "🌾 Manchu Mitra – frost alerts for farmers\n"
    "మంచు మిత్ర – రైతులకు చలి హెచ్చరికలు\n"
    "मंचु मित्र – किसानों के लिए पाला चेतावनी\n\n"
    "Choose your language / భాష ఎంచుకోండి / भाषा चुनें:"
)

T = {
    "en": {
        "simulating": "🧪 Simulating a cold night ({temp}°C). Your alert will arrive in a few seconds…",
        "ask_location": "📍 Please share your farm location so I can check the weather for your village.\n\nTap the button below (best while you are at or near your farm).",
        "location_button": "📍 Share my location",
        "loc_saved": "📍 Location saved.",
        "ask_crop": "🌱 Which crop are you growing now?",
        "done": "✅ You're registered!\nCrop: {crop}\nI'll alert you before cold nights that can harm your crop.\n\nCommands:\n/status – your details\n/stop – stop alerts\n/start – register again",
        "status": "📋 Your details\nCrop: {crop}\nLocation: {lat:.3f}, {lon:.3f}\nAlerts: {alerts}",
        "on": "ON",
        "off": "OFF",
        "stopped": "🔕 Alerts stopped. Send /start anytime to turn them back on.",
        "not_registered": "You're not registered yet. Send /start to begin.",
        "need_location": "Please use the 📍 button to share your location.",
        "unknown": "Send /start to register or /status to see your details.",
    },
    "te": {
        "simulating": "🧪 చలి రాత్రిని అనుకరిస్తున్నాం ({temp}°C). కొన్ని సెకన్లలో మీ హెచ్చరిక వస్తుంది…",
        "ask_location": "📍 మీ గ్రామ వాతావరణం చూడటానికి మీ పొలం లొకేషన్ పంపండి.\n\nకింద ఉన్న బటన్ నొక్కండి (పొలం దగ్గర ఉన్నప్పుడు నొక్కితే మంచిది).",
        "location_button": "📍 నా లొకేషన్ పంపండి",
        "loc_saved": "📍 లొకేషన్ సేవ్ అయింది.",
        "ask_crop": "🌱 ఇప్పుడు మీరు ఏ పంట వేశారు?",
        "done": "✅ మీ నమోదు పూర్తయింది!\nపంట: {crop}\nమీ పంటకు నష్టం కలిగించే చలి రాత్రులకు ముందే మీకు హెచ్చరిక పంపుతాను.\n\nకమాండ్స్:\n/status – మీ వివరాలు\n/stop – హెచ్చరికలు ఆపండి\n/start – మళ్ళీ నమోదు",
        "status": "📋 మీ వివరాలు\nపంట: {crop}\nలొకేషన్: {lat:.3f}, {lon:.3f}\nహెచ్చరికలు: {alerts}",
        "on": "ఆన్",
        "off": "ఆఫ్",
        "stopped": "🔕 హెచ్చరికలు ఆపబడ్డాయి. మళ్ళీ మొదలు పెట్టడానికి /start పంపండి.",
        "not_registered": "మీరు ఇంకా నమోదు కాలేదు. మొదలు పెట్టడానికి /start పంపండి.",
        "need_location": "దయచేసి 📍 బటన్ నొక్కి మీ లొకేషన్ పంపండి.",
        "unknown": "నమోదు కోసం /start, మీ వివరాల కోసం /status పంపండి.",
    },
    "hi": {
        "simulating": "🧪 ठंडी रात का अनुकरण ({temp}°C)। कुछ सेकंड में आपकी चेतावनी आएगी…",
        "ask_location": "📍 अपने गाँव का मौसम देखने के लिए अपने खेत की लोकेशन भेजें।\n\nनीचे दिया बटन दबाएँ (खेत पर या उसके पास रहते हुए दबाना बेहतर है)।",
        "location_button": "📍 मेरी लोकेशन भेजें",
        "loc_saved": "📍 लोकेशन सेव हो गई।",
        "ask_crop": "🌱 अभी आप कौन सी फसल उगा रहे हैं?",
        "done": "✅ आपका पंजीकरण हो गया!\nफसल: {crop}\nफसल को नुकसान पहुँचाने वाली ठंडी रातों से पहले मैं आपको चेतावनी भेजूँगा।\n\nकमांड:\n/status – आपकी जानकारी\n/stop – चेतावनी बंद करें\n/start – फिर से पंजीकरण",
        "status": "📋 आपकी जानकारी\nफसल: {crop}\nलोकेशन: {lat:.3f}, {lon:.3f}\nचेतावनी: {alerts}",
        "on": "चालू",
        "off": "बंद",
        "stopped": "🔕 चेतावनी बंद कर दी गई है। फिर से शुरू करने के लिए /start भेजें।",
        "not_registered": "आपका पंजीकरण अभी नहीं हुआ है। शुरू करने के लिए /start भेजें।",
        "need_location": "कृपया 📍 बटन दबाकर अपनी लोकेशन भेजें।",
        "unknown": "पंजीकरण के लिए /start और अपनी जानकारी के लिए /status भेजें।",
    },
}


# ---------- Telegram helpers ----------

def tg(method, payload):
    req = urllib.request.Request(
        f"{API}/{method}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        print(f"Telegram {method} failed: {e.code} {e.read().decode(errors='ignore')}")
    except Exception as e:  # network error etc.
        print(f"Telegram {method} error: {e!r}")
    return None


def send(chat_id, text, markup=None):
    payload = {"chat_id": chat_id, "text": text}
    if markup:
        payload["reply_markup"] = markup
    return tg("sendMessage", payload)


def lang_keyboard():
    return {"inline_keyboard": [[{"text": name, "callback_data": f"lang:{code}"} for code, name in LANGS.items()]]}


def crop_keyboard(lang):
    keys = list(CROPS.keys())
    rows = [keys[i:i + 2] for i in range(0, len(keys), 2)]
    return {"inline_keyboard": [[{"text": CROPS[k][lang], "callback_data": f"crop:{k}"} for k in row] for row in rows]}


def location_keyboard(lang):
    return {
        "keyboard": [[{"text": T[lang]["location_button"], "request_location": True}]],
        "resize_keyboard": True,
        "one_time_keyboard": True,
    }


# ---------- DynamoDB helpers ----------

def get_farmer(chat_id):
    return TABLE.get_item(Key={"chat_id": chat_id}).get("Item")


def update_farmer(chat_id, **fields):
    fields["updated_at"] = int(time.time())
    names = {f"#{k}": k for k in fields}
    values = {f":{k}": v for k, v in fields.items()}
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in fields)
    TABLE.update_item(
        Key={"chat_id": chat_id},
        UpdateExpression=expr,
        ExpressionAttributeNames=names,
        ExpressionAttributeValues=values,
    )


# ---------- Bot flow ----------

def handle_message(msg):
    chat_id = str(msg["chat"]["id"])
    text = (msg.get("text") or "").strip()
    farmer = get_farmer(chat_id)
    lang = (farmer or {}).get("language", "en")

    if text.startswith("/start"):
        TABLE.put_item(Item={
            "chat_id": chat_id,
            "name": msg.get("from", {}).get("first_name", ""),
            "step": "ASK_LANG",
            "active": False,
            "created_at": int(time.time()),
        })
        send(chat_id, WELCOME, lang_keyboard())

    elif text.startswith("/status"):
        if not farmer or farmer.get("step") != "DONE":
            send(chat_id, T[lang]["not_registered"])
        else:
            send(chat_id, T[lang]["status"].format(
                crop=CROPS[farmer["crop"]][lang],
                lat=float(farmer["lat"]),
                lon=float(farmer["lon"]),
                alerts=T[lang]["on"] if farmer.get("active") else T[lang]["off"],
            ))

    elif text.startswith("/simulate"):
        # Demo mode: pretend tonight will be cold and send a real alert right now
        if not farmer or farmer.get("step") != "DONE":
            send(chat_id, T[lang]["not_registered"])
            return
        parts = text.split()
        try:
            temp = float(parts[1]) if len(parts) > 1 else 2.0
        except ValueError:
            temp = 2.0
        send(chat_id, T[lang]["simulating"].format(temp=temp))
        lambda_client.invoke(
            FunctionName=FROST_CHECKER,
            InvocationType="Event",  # async: reply to Telegram fast, alert arrives a few seconds later
            Payload=json.dumps({"simulate": {"chat_id": chat_id, "min_temp": temp}}).encode(),
        )

    elif text.startswith("/stop"):
        if farmer:
            update_farmer(chat_id, active=False)
        send(chat_id, T[lang]["stopped"])

    elif "location" in msg:
        if not farmer or "language" not in farmer:
            send(chat_id, T[lang]["not_registered"])
            return
        loc = msg["location"]
        update_farmer(
            chat_id,
            lat=Decimal(str(loc["latitude"])),
            lon=Decimal(str(loc["longitude"])),
            step="ASK_CROP",
        )
        send(chat_id, T[lang]["loc_saved"], {"remove_keyboard": True})
        send(chat_id, T[lang]["ask_crop"], crop_keyboard(lang))

    else:
        if farmer and farmer.get("step") == "ASK_LOCATION":
            send(chat_id, T[lang]["need_location"], location_keyboard(lang))
        else:
            send(chat_id, T[lang]["unknown"])


def handle_callback(cb):
    chat_id = str(cb["message"]["chat"]["id"])
    data = cb.get("data", "")
    tg("answerCallbackQuery", {"callback_query_id": cb["id"]})
    farmer = get_farmer(chat_id)
    if not farmer:
        send(chat_id, T["en"]["not_registered"])
        return

    if data.startswith("lang:"):
        lang = data.split(":", 1)[1]
        if lang not in LANGS:
            return
        update_farmer(chat_id, language=lang, step="ASK_LOCATION")
        send(chat_id, T[lang]["ask_location"], location_keyboard(lang))

    elif data.startswith("crop:"):
        lang = farmer.get("language", "en")
        crop = data.split(":", 1)[1]
        if crop not in CROPS:
            return
        if "lat" not in farmer:
            send(chat_id, T[lang]["need_location"], location_keyboard(lang))
            return
        update_farmer(chat_id, crop=crop, step="DONE", active=True)
        send(chat_id, T[lang]["done"].format(crop=CROPS[crop][lang]))


# ---------- Lambda entry point ----------

def lambda_handler(event, context):
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if WEBHOOK_SECRET and headers.get("x-telegram-bot-api-secret-token") != WEBHOOK_SECRET:
        return {"statusCode": 403, "body": "forbidden"}

    body = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode()

    try:
        update = json.loads(body)
        if "callback_query" in update:
            handle_callback(update["callback_query"])
        elif "message" in update:
            handle_message(update["message"])
    except Exception as e:
        # Log and still return 200, otherwise Telegram keeps retrying the same update
        print(f"ERROR handling update: {e!r}")

    return {"statusCode": 200, "body": "ok"}
