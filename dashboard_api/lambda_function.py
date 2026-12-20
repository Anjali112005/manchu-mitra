"""
Manchu Mitra - dashboard_api Lambda
Read-only JSON for the public dashboard: counts, farmer locations (rounded to ~1 km,
no names or chat IDs), and recent alerts.

Runtime: Python 3.12
Env vars: FARMERS_TABLE (default Farmers), ALERTS_TABLE (default Alerts)
Function URL: auth NONE. Leave the Function URL's own CORS setting OFF,
because this code already sends the CORS header.
"""

import json
import os
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import boto3

ddb = boto3.resource("dynamodb")
FARMERS = ddb.Table(os.environ.get("FARMERS_TABLE", "Farmers"))
ALERTS = ddb.Table(os.environ.get("ALERTS_TABLE", "Alerts"))

HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Cache-Control": "no-store",
}


def scan_all(table):
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def f(x):
    return float(x) if isinstance(x, Decimal) else x


def lambda_handler(event, context):
    method = ((event or {}).get("requestContext", {}).get("http", {}).get("method") or "GET").upper()
    if method == "OPTIONS":
        return {"statusCode": 204, "headers": HEADERS, "body": ""}

    params = (event or {}).get("queryStringParameters") or {}
    try:
        days = int(params.get("days", 14))
    except (TypeError, ValueError):
        days = 14
    days = days if days in (7, 14, 30) else 14

    farmers = [x for x in scan_all(FARMERS) if x.get("step") == "DONE"]
    alerts = sorted(scan_all(ALERTS), key=lambda a: int(a.get("created_at", 0)), reverse=True)
    now = int(time.time())

    # Last N days (IST) for charts: alerts per day, coldest forecast per day, farmers registered so far
    ist = timezone(timedelta(hours=5, minutes=30))
    today = datetime.fromtimestamp(now, ist).date()
    day_of = lambda ts: datetime.fromtimestamp(int(ts), ist).date()
    daily = []
    for i in range(days - 1, -1, -1):
        d = today - timedelta(days=i)
        day_alerts = [a for a in alerts if day_of(a.get("created_at", 0)) == d]
        daily.append({
            "date": d.isoformat(),
            "alerts": len(day_alerts),
            "min_temp": min((f(a["min_temp"]) for a in day_alerts), default=None),
            "farmers": sum(1 for x in farmers if day_of(x.get("created_at", 0)) <= d),
        })

    body = {
        "days": days,
        "daily": daily,
        "generated_at": now,
        "stats": {
            "farmers": len(farmers),
            "active": sum(1 for x in farmers if x.get("active")),
            "alerts_total": len(alerts),
            "alerts_24h": sum(1 for a in alerts if now - int(a.get("created_at", 0)) <= 86400),
            "real_alerts": sum(1 for a in alerts if not a.get("simulated")),
            "lowest_temp": min((f(a["min_temp"]) for a in alerts), default=None),
        },
        "crops": dict(Counter(x.get("crop", "?") for x in farmers)),
        "languages": dict(Counter(x.get("language", "en") for x in farmers)),
        "farmers": [
            {
                "lat": round(f(x["lat"]), 2),
                "lon": round(f(x["lon"]), 2),
                "crop": x.get("crop"),
                "language": x.get("language", "en"),
                "active": bool(x.get("active")),
            }
            for x in farmers if "lat" in x
        ],
        "alerts": [
            {
                "created_at": int(a.get("created_at", 0)),
                "min_temp": f(a.get("min_temp")),
                "min_time": a.get("min_time"),
                "crop": a.get("crop"),
                "language": a.get("language", "en"),
                "simulated": bool(a.get("simulated")),
                "delivered": bool(a.get("delivered")),
                "lat": round(f(a["lat"]), 2) if "lat" in a else None,
                "lon": round(f(a["lon"]), 2) if "lon" in a else None,
                "message": a.get("message", ""),
            }
            for a in alerts[:200]
        ],
    }
    return {"statusCode": 200, "headers": HEADERS, "body": json.dumps(body, ensure_ascii=False)}
