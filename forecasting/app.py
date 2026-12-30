import json, os
from datetime import timedelta
import numpy as np, pandas as pd
from flask import Flask, Response, jsonify, request
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error

HERE = os.path.dirname(os.path.abspath(__file__))
MIN_DAYS = 60
app = Flask(__name__)

def db():
    from pymongo import MongoClient
    return MongoClient(os.environ["MONGODB_URI"])[os.getenv("MONGODB_DB_NAME", "gowtham_mess")]

def load_sales():
    rows = []
    if os.getenv("MONGODB_URI"):
        for o in db().orders.find({}, {"created_at": 1, "items": 1}):
            for i in o.get("items", []):
                rows.append((o.get("created_at"), i.get("item_name"), i.get("qty", 1), i.get("price")))
    df = pd.DataFrame(rows, columns=["date", "item", "qty", "price"])
    # validation: drop missing, non-positive or unreadable records
    df["date"] = (pd.to_datetime(df.date, errors="coerce", utc=True) + pd.Timedelta("5h30min")).dt.tz_localize(None).dt.normalize()
    df[["qty", "price"]] = df[["qty", "price"]].apply(pd.to_numeric, errors="coerce")
    clean = df.dropna()
    clean = clean[(clean.qty > 0) & (clean.price > 0)]
    # today is incomplete, so leave it out
    clean = clean[clean.date < (pd.Timestamp.utcnow().tz_localize(None) + pd.Timedelta("5h30min")).normalize()]
    days = clean.date.nunique()
    if days >= MIN_DAYS:
        return clean, False, {"days": int(days), "dropped": int(len(df) - len(clean))}
    rng = np.random.default_rng(1)
    dates = pd.date_range(end=pd.Timestamp.today().normalize() - timedelta(1), periods=120)
    sample = [(d, n, rng.poisson(m * (1.3 if d.dayofweek >= 5 else 1)), p) for d in dates
              for n, p, m in [("Idly", 20, 30), ("Dosa", 20, 25), ("Meals", 70, 20), ("Chicken Biryani", 120, 15), ("Tea", 10, 40)]]
    return pd.DataFrame(sample, columns=df.columns), True, {"real_days": int(days), "needed": MIN_DAYS}

def features(history, date):
    h = history[-28:]
    return [date.dayofweek, date.day, h[-1], h[-7], np.mean(h[-7:]), np.mean(h)]

def forecast(series, horizon=30):
    v, d = list(series.values), series.index
    X = [features(v[:i], d[i]) for i in range(28, len(v))]
    y = v[28:]
    new = lambda: RandomForestRegressor(n_estimators=80, min_samples_leaf=3, random_state=1)
    test = 14  # last two weeks are held out, predicted one day ahead
    pred = new().fit(X[:-test], y[:-test]).predict(X[-test:])
    actual = np.array(y[-test:])
    metrics = {"MAE": round(float(mean_absolute_error(actual, pred)), 2),
               "RMSE": round(float(mean_squared_error(actual, pred) ** 0.5), 2),
               "WAPE_%": round(float(np.abs(actual - pred).sum() / max(actual.sum(), 1) * 100), 1),
               "baseline_MAE_same_day_last_week": round(float(mean_absolute_error(actual, v[-test - 7:-7])), 2)}
    model, out, date = new().fit(X, y), [], d[-1]
    for _ in range(horizon):
        date += timedelta(1)
        v.append(float(model.predict([features(v, date)])[0])); out.append(v[-1])
    return out, metrics

def report():
    df, is_sample, quality = load_sales()
    daily = df.assign(rev=df.qty * df.price).groupby("date").rev.sum().asfreq("D", fill_value=0)
    revenue, metrics = forecast(daily)
    qty = df.pivot_table(index="date", columns="item", values="qty", aggfunc="sum").reindex(daily.index).fillna(0)
    demand = {item: forecast(qty[item])[0] for item in qty}
    popular = qty.tail(30).sum().sort_values(ascending=False)
    with open(os.path.join(HERE, "kitchen.json")) as f:
        kitchen = json.load(f)
    stock = list(db().inventory.find({}, {"_id": 0})) if os.getenv("MONGODB_URI") else []
    sample_stock = not stock
    stock = stock or kitchen["inventory"]
    use = {}
    for item, values in demand.items():
        for ing, amount in kitchen["recipes"].get(item, {}).items():
            use[ing] = use.get(ing, np.zeros(30)) + amount * np.array(values)
    inventory = []
    for s in stock:
        u = use.get(s["name"], np.zeros(30))
        week, life = float(u[:7].sum()), int(s.get("shelf_life_days", 30))
        inventory.append({**s, "need_7_days": round(week, 2), "need_30_days": round(float(u.sum()), 2),
                          "low_stock": s["stock"] < week,
                          "possible_waste": round(max(s["stock"] - float(u[:min(life, 30)].sum()), 0), 2) if life <= 30 else 0})
    return {"sample_sales": is_sample, "sample_inventory": sample_stock, "sample_recipes": kitchen["sample"], "quality": quality,
            "history": [[str(k.date()), float(v)] for k, v in daily.tail(30).items()],
            "forecast": [[str((daily.index[-1] + timedelta(i + 1)).date()), round(v)] for i, v in enumerate(revenue)],
            "totals": {"daily": round(revenue[0]), "weekly": round(sum(revenue[:7])), "monthly": round(sum(revenue))},
            "metrics": metrics, "popular": popular.head(5).to_dict(), "low_demand": popular.tail(5).to_dict(),
            "no_recipe": [i for i in demand if i not in kitchen["recipes"]], "inventory": inventory}

@app.before_request
def auth():
    a, pw = request.authorization, os.getenv("ADMIN_PASS")
    if pw and not (a and a.username == os.getenv("ADMIN_USER") and a.password == pw):
        return Response("Login required", 401, {"WWW-Authenticate": "Basic"})

@app.get("/api/report")
def api():
    return jsonify(report())

@app.get("/")
def page():
    return app.send_static_file("index.html")

if __name__ == "__main__":
    app.run(port=5000)
