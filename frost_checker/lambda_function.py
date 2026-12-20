"""
Manchu Mitra - frost_checker Lambda
Checks the next-24h forecast for every registered farmer. If a cold night is coming,
asks Amazon Bedrock for crop-specific advice in the farmer's language and sends a
Telegram alert. Every alert is logged to the Alerts table.

Triggers:
  - EventBridge Scheduler (any event)        -> checks all active farmers
  - {"simulate": {"chat_id": "123", "min_temp": 2}}  -> demo alert for one farmer

Runtime: Python 3.12 (no extra packages; boto3 is built in)
Env vars:
  BOT_TOKEN          Telegram bot token
  BEDROCK_MODEL_ID   Model or inference-profile ID copied from the Bedrock console
  FARMERS_TABLE      default: Farmers
  ALERTS_TABLE       default: Alerts
  FROST_THRESHOLD    alert when forecast minimum is at or below this, in °C (default: 4)
"""

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Attr

BOT_TOKEN = os.environ["BOT_TOKEN"]
MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "")
THRESHOLD = float(os.environ.get("FROST_THRESHOLD", "4"))

ddb = boto3.resource("dynamodb")
FARMERS = ddb.Table(os.environ.get("FARMERS_TABLE", "Farmers"))
ALERTS = ddb.Table(os.environ.get("ALERTS_TABLE", "Alerts"))
bedrock = boto3.client("bedrock-runtime")

IST = timezone(timedelta(hours=5, minutes=30))
LANG_NAMES = {"en": "English", "te": "Telugu", "hi": "Hindi"}

CROPS = {
    "paddy":     {"en": "Paddy",     "te": "వరి",          "hi": "धान"},
    "groundnut": {"en": "Groundnut", "te": "వేరుశనగ",      "hi": "मूंगफली"},
    "chickpea":  {"en": "Chickpea",  "te": "శనగ",          "hi": "चना"},
    "maize":     {"en": "Maize",     "te": "మొక్కజొన్న",    "hi": "मक्का"},
    "tomato":    {"en": "Tomato",    "te": "టమాటా",        "hi": "टमाटर"},
    "chilli":    {"en": "Chilli",    "te": "మిరప",         "hi": "मिर्च"},
}

T = {
    "en": {
        "title": "❄️ COLD NIGHT ALERT",
        "severe": "⚠️ Frost risk – act today",
        "forecast": "Lowest temperature near your farm: {temp}°C around {time}",
        "crop": "Your crop: {crop}",
        "tips": "What to do:",
        "footer": "– Manchu Mitra 🌾  (/stop to turn off alerts)",
        "sim": "🧪 Demo alert (simulated forecast)",
        "fallback": "• Give a light irrigation in the evening – wet soil holds heat.\n• Cover nursery beds and young plants with straw, sacks or plastic overnight.\n• Make light smoke on the windward side of the field around midnight to early morning.",
    },
    "te": {
        "title": "❄️ చలి రాత్రి హెచ్చరిక",
        "severe": "⚠️ మంచు ప్రమాదం – ఈరోజే జాగ్రత్తలు తీసుకోండి",
        "forecast": "మీ పొలం దగ్గర కనిష్ఠ ఉష్ణోగ్రత: {temp}°C ({time} సమయానికి)",
        "crop": "మీ పంట: {crop}",
        "tips": "ఏం చేయాలి:",
        "footer": "– మంచు మిత్ర 🌾  (హెచ్చరికలు ఆపడానికి /stop)",
        "sim": "🧪 డెమో హెచ్చరిక (నమూనా వాతావరణ సూచన)",
        "fallback": "• సాయంత్రం తేలికపాటి నీరు పెట్టండి – తడి నేల వేడిని నిలుపుతుంది.\n• నారుమడులు, చిన్న మొక్కలను రాత్రంతా గడ్డి, గోనె సంచులు లేదా ప్లాస్టిక్‌తో కప్పండి.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు గాలి వచ్చే వైపు తేలికపాటి పొగ పెట్టండి.",
    },
    "hi": {
        "title": "❄️ ठंडी रात की चेतावनी",
        "severe": "⚠️ पाले का खतरा – आज ही उपाय करें",
        "forecast": "आपके खेत के पास न्यूनतम तापमान: {temp}°C ({time} के आसपास)",
        "crop": "आपकी फसल: {crop}",
        "tips": "क्या करें:",
        "footer": "– मंचु मित्र 🌾  (चेतावनी बंद करने के लिए /stop)",
        "sim": "🧪 डेमो चेतावनी (नमूना मौसम पूर्वानुमान)",
        "fallback": "• शाम को हल्की सिंचाई करें – गीली मिट्टी गर्मी बनाए रखती है।\n• नर्सरी और छोटे पौधों को रात भर पुआल, बोरी या प्लास्टिक से ढकें।\n• आधी रात से सुबह तक हवा की दिशा वाली तरफ हल्का धुआँ करें।",
    },
}


# Crop-specific backup tips, used whenever Bedrock is unavailable.
# Simple, low-cost steps a small farmer can take the evening before a cold night.
CROP_TIPS = {
    "tomato": {
        "en": "• Give a light irrigation this evening – moist soil releases heat at night.\n• Cover young tomato plants with straw, old sarees or plastic overnight; remove the cover in the morning.\n• Spread dry straw or leaves around the base of plants to keep the roots warm.",
        "te": "• ఈ సాయంత్రం తేలికపాటి నీరు పెట్టండి – తడి నేల రాత్రి వేడిని విడుదల చేస్తుంది.\n• చిన్న టమాటా మొక్కలను రాత్రంతా గడ్డి, పాత చీరలు లేదా ప్లాస్టిక్‌తో కప్పండి; ఉదయం తీసేయండి.\n• మొక్కల మొదళ్ల చుట్టూ ఎండు గడ్డి లేదా ఆకులు పరచండి – వేర్లు వెచ్చగా ఉంటాయి.",
        "hi": "• आज शाम हल्की सिंचाई करें – नम मिट्टी रात में गर्मी छोड़ती है।\n• छोटे टमाटर के पौधों को रात भर पुआल, पुरानी साड़ी या प्लास्टिक से ढकें; सुबह हटा दें।\n• पौधों की जड़ों के पास सूखा पुआल या पत्तियाँ बिछाएँ ताकि जड़ें गर्म रहें।",
    },
    "chilli": {
        "en": "• Give a light irrigation this evening so the soil stays warm overnight.\n• Cover chilli nursery beds and young plants with straw or plastic overnight; uncover in the morning.\n• Make light smoke on the windward side of the field from midnight to early morning.",
        "te": "• ఈ సాయంత్రం తేలికపాటి నీరు పెట్టండి – నేల రాత్రంతా వెచ్చగా ఉంటుంది.\n• మిరప నారుమడులు, చిన్న మొక్కలను రాత్రి గడ్డి లేదా ప్లాస్టిక్‌తో కప్పండి; ఉదయం తీసేయండి.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు గాలి వచ్చే వైపు తేలికపాటి పొగ పెట్టండి.",
        "hi": "• आज शाम हल्की सिंचाई करें ताकि मिट्टी रात भर गर्म रहे।\n• मिर्च की नर्सरी और छोटे पौधों को रात में पुआल या प्लास्टिक से ढकें; सुबह खोल दें।\n• आधी रात से सुबह तक हवा की दिशा वाली तरफ हल्का धुआँ करें।",
    },
    "groundnut": {
        "en": "• Give a light irrigation this evening – do not flood the field.\n• Make light smoke around the field edges from midnight to early morning.\n• If pods are already harvested, keep them covered and off the cold ground overnight.",
        "te": "• ఈ సాయంత్రం తేలికపాటి నీరు పెట్టండి – పొలంలో నీరు నిలవనివ్వకండి.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు పొలం గట్ల దగ్గర తేలికపాటి పొగ పెట్టండి.\n• కోసిన కాయలు ఉంటే రాత్రంతా కప్పి, చల్లని నేలకు తగలకుండా ఉంచండి.",
        "hi": "• आज शाम हल्की सिंचाई करें – खेत में पानी भरने न दें।\n• आधी रात से सुबह तक खेत की मेड़ों के पास हल्का धुआँ करें।\n• अगर फलियाँ तोड़ ली हैं तो रात भर उन्हें ढककर ठंडी ज़मीन से ऊपर रखें।",
    },
    "paddy": {
        "en": "• Keep a thin layer of standing water in the nursery and field overnight – water protects seedlings from cold.\n• Cover the paddy nursery with a plastic sheet at night and remove it in the morning.\n• Delay transplanting young seedlings until the cold spell passes.",
        "te": "• నారుమడిలో, పొలంలో రాత్రంతా కొద్దిగా నీరు నిలిపి ఉంచండి – నీరు నారును చలి నుండి కాపాడుతుంది.\n• రాత్రి వరి నారుమడిని ప్లాస్టిక్ షీట్‌తో కప్పండి; ఉదయం తీసేయండి.\n• చలి తగ్గే వరకు నాట్లు వేయడం వాయిదా వేయండి.",
        "hi": "• नर्सरी और खेत में रात भर पानी की पतली परत रखें – पानी पौध को ठंड से बचाता है।\n• रात में धान की नर्सरी को प्लास्टिक शीट से ढकें; सुबह हटा दें।\n• ठंड कम होने तक रोपाई टाल दें।",
    },
    "chickpea": {
        "en": "• Give only a light irrigation this evening – chickpea does not like waterlogged soil.\n• Make light smoke on the windward side of the field from midnight to early morning.\n• Check the crop in the morning; if leaves look burnt, avoid any spraying until the cold passes.",
        "te": "• ఈ సాయంత్రం కొద్దిగా మాత్రమే నీరు పెట్టండి – శనగకు నీరు నిలవడం నచ్చదు.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు గాలి వచ్చే వైపు తేలికపాటి పొగ పెట్టండి.\n• ఉదయం పంటను చూడండి; ఆకులు కాలినట్టు ఉంటే చలి తగ్గే వరకు ఏ పిచికారీ చేయకండి.",
        "hi": "• आज शाम केवल हल्की सिंचाई करें – चने को पानी भरी मिट्टी पसंद नहीं।\n• आधी रात से सुबह तक हवा की दिशा वाली तरफ हल्का धुआँ करें।\n• सुबह फसल देखें; पत्तियाँ झुलसी दिखें तो ठंड जाने तक कोई छिड़काव न करें।",
    },
    "maize": {
        "en": "• Give a light irrigation this evening to keep the soil warm.\n• Spread straw or crop residue between rows to hold heat in the soil.\n• Make light smoke around the field from midnight to early morning.",
        "te": "• నేల వెచ్చగా ఉండేందుకు ఈ సాయంత్రం తేలికపాటి నీరు పెట్టండి.\n• వరుసల మధ్య గడ్డి లేదా పంట వ్యర్థాలు పరచండి – నేలలో వేడి నిలుస్తుంది.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు పొలం చుట్టూ తేలికపాటి పొగ పెట్టండి.",
        "hi": "• मिट्टी गर्म रखने के लिए आज शाम हल्की सिंचाई करें।\n• कतारों के बीच पुआल या फसल अवशेष बिछाएँ ताकि मिट्टी में गर्मी बनी रहे।\n• आधी रात से सुबह तक खेत के चारों ओर हल्का धुआँ करें।",
    },
}


# ---------- Weather (Open-Meteo, free, no key) ----------

def night_minimum(lat, lon):
    """Return (min_temp_c, datetime_ist) of the lowest hourly temperature in the next 24 hours."""
    params = urllib.parse.urlencode({
        "latitude": lat,
        "longitude": lon,
        "hourly": "temperature_2m",
        "timezone": "Asia/Kolkata",
        "forecast_days": 2,
    })
    with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{params}", timeout=10) as r:
        data = json.loads(r.read())
    now = datetime.now(IST).replace(tzinfo=None)
    best = None
    for t, temp in zip(data["hourly"]["time"], data["hourly"]["temperature_2m"]):
        when = datetime.fromisoformat(t)
        if temp is None or not (now <= when <= now + timedelta(hours=24)):
            continue
        if best is None or temp < best[0]:
            best = (temp, when)
    return best


# ---------- Bedrock advice ----------

_advice_cache = {}

def get_advice(crop, lang, temp):
    band = round(temp)  # same crop + language + whole degree -> reuse the answer
    key = (crop, lang, band)
    if key in _advice_cache:
        return _advice_cache[key]
    advice = None
    if MODEL_ID:
        try:
            resp = bedrock.converse(
                modelId=MODEL_ID,
                system=[{"text": (
                    "You are a friendly agricultural extension officer in India. "
                    "Give practical, low-cost steps a small farmer can take tonight with what they already have. "
                    "Do not recommend specific chemical brands or doses. "
                    "Reply with exactly 3 bullet points starting with '• ', one short sentence each. "
                    f"Reply only in {LANG_NAMES[lang]}, in simple everyday words. No heading, no extra text."
                )}],
                messages=[{"role": "user", "content": [{"text": (
                    f"Tonight the lowest temperature at the farmer's field is expected to be about {band}°C. "
                    f"The crop is {CROPS[crop]['en']}. "
                    "Give 3 tips to protect this crop from cold and frost damage tonight."
                )}]}],
                inferenceConfig={"maxTokens": 400, "temperature": 0.3},
            )
            advice = resp["output"]["message"]["content"][0]["text"].strip()
        except Exception as e:
            print(f"Bedrock failed, using fallback tips: {e!r}")
    advice = advice or CROP_TIPS.get(crop, {}).get(lang) or T[lang]["fallback"]
    _advice_cache[key] = advice
    return advice


# ---------- Telegram ----------

def send_telegram(chat_id, text):
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
        data=json.dumps({"chat_id": chat_id, "text": text}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read()).get("ok", False)
    except urllib.error.HTTPError as e:
        print(f"Telegram failed for {chat_id}: {e.code} {e.read().decode(errors='ignore')}")
    except Exception as e:
        print(f"Telegram error for {chat_id}: {e!r}")
    return False


# ---------- Alert ----------

def build_message(farmer, temp, when, simulated):
    lang = farmer.get("language", "en")
    t = T[lang]
    lines = []
    if simulated:
        lines.append(t["sim"])
    lines.append(t["title"])
    if temp <= THRESHOLD - 2:
        lines.append(t["severe"])
    lines += [
        "",
        t["forecast"].format(temp=f"{temp:.1f}", time=when.strftime("%I:%M %p, %d %b")),
        t["crop"].format(crop=CROPS[farmer["crop"]][lang]),
        "",
        t["tips"],
        get_advice(farmer["crop"], lang, temp),
        "",
        t["footer"],
    ]
    return "\n".join(lines)


def alert_farmer(farmer, temp, when, simulated=False):
    chat_id = farmer["chat_id"]
    alert_id = f"sim#{int(time.time())}" if simulated else f"night#{when.date().isoformat()}"

    # One real alert per farmer per night
    if not simulated and "Item" in ALERTS.get_item(Key={"chat_id": chat_id, "alert_id": alert_id}):
        print(f"Already alerted {chat_id} for {alert_id}")
        return False

    text = build_message(farmer, temp, when, simulated)
    sent = send_telegram(chat_id, text)
    ALERTS.put_item(Item={
        "chat_id": chat_id,
        "alert_id": alert_id,
        "created_at": int(time.time()),
        "min_temp": Decimal(str(round(temp, 1))),
        "min_time": when.isoformat(),
        "crop": farmer["crop"],
        "language": farmer.get("language", "en"),
        "lat": farmer["lat"],
        "lon": farmer["lon"],
        "simulated": simulated,
        "delivered": sent,
        "message": text,
    })
    return sent


# ---------- Lambda entry point ----------

def lambda_handler(event, context):
    event = event or {}

    if "simulate" in event:
        sim = event["simulate"]
        farmer = FARMERS.get_item(Key={"chat_id": str(sim["chat_id"])}).get("Item")
        if not farmer or farmer.get("step") != "DONE":
            return {"ok": False, "reason": "farmer not registered"}
        when = (datetime.now(IST) + timedelta(hours=14)).replace(minute=0, second=0, microsecond=0, tzinfo=None)
        sent = alert_farmer(farmer, float(sim.get("min_temp", 2)), when, simulated=True)
        return {"ok": sent, "mode": "simulate"}

    # Scheduled run: all active, fully registered farmers
    farmers, kwargs = [], {"FilterExpression": Attr("active").eq(True) & Attr("step").eq("DONE")}
    while True:
        page = FARMERS.scan(**kwargs)
        farmers += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    forecasts, checked, alerted = {}, 0, 0
    for f in farmers:
        loc = (round(float(f["lat"]), 2), round(float(f["lon"]), 2))  # ~1 km grid, shared by neighbours
        if loc not in forecasts:
            try:
                forecasts[loc] = night_minimum(*loc)
            except Exception as e:
                print(f"Forecast failed for {loc}: {e!r}")
                forecasts[loc] = None
        checked += 1
        fc = forecasts[loc]
        if fc and fc[0] <= THRESHOLD:
            alerted += alert_farmer(f, fc[0], fc[1])

    summary = {"ok": True, "farmers_checked": checked, "locations": len(forecasts), "alerts_sent": alerted}
    print(json.dumps(summary))
    return summary
