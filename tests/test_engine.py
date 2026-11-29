"""Fast checks that fail if the maths breaks. Run: python -m pytest tests -q"""
import numpy as np
from scipy.optimize import milp, LinearConstraint, Bounds
from engine.sim import Shop, run, baseline, S
from engine.forecast import Forecaster, feats
from engine.optimize import greedy
from engine.cash import mc, as_plan
from engine.advisor import Advisor
from engine.snapshot import from_sim
from engine.copilot import ungrounded, parse_rules


def test_ledger_conserves_money():
    s = Shop("credit_heavy", 3, "supplier_shock"); e0 = s.equity(); run(s, baseline, 200); c = s.cum
    profit = c["rev"] - c["cogs"] - c["expired"] - c["baddebt"] - c["opex"] - c["int"] - c["fee"]
    assert abs(s.equity() - e0 - (profit - c["draw"])) < 1e-6 * c["rev"]


def test_greedy_matches_milp_within_one_unit():
    rng = np.random.default_rng(0)
    for _ in range(20):
        n, sku, v, c = 8, [], [], []
        for i in range(n):  # concave: strictly decreasing marginal value per unit
            k = rng.integers(3, 12); v += list(np.sort(rng.uniform(.1, 5, k))[::-1] - 0.0); sku += [i] * k; c += [rng.uniform(5, 60)] * k
        inc = dict(sku=np.array(sku), v=np.array(v), c=np.array(c)); B = .4 * inc["c"].sum() / n * 3
        take = greedy(inc, B); g = sum(inc["v"][inc["sku"] == i][:take[i]].sum() for i in range(n) if i < len(take))
        r = milp(-inc["v"], constraints=LinearConstraint(inc["c"][None], 0, B), integrality=np.ones(len(v)), bounds=Bounds(0, 1))
        assert g >= -r.fun - inc["v"].max() - 1e-9 and g <= -r.fun + 1e-9


def test_forecast_beats_naive_and_is_calibrated():
    s = Shop("mid", 11); run(s, baseline, 230); X = feats(s.dow, s.dom, s.fw); f = Forecaster(); err, naive, cov = 0., 0., []
    A = []
    for t in range(100, 220, 7):
        f.fit(X[:t], s.sales[:t], s.cens[:t]); mu = f.mu(X[t:t + 7]); a = s.D[t:t + 7].sum(0); A.append(a.sum())
        err += np.abs(mu.sum(0) - a).sum(); naive += np.abs(s.sales[t - 7:t].sum(0) - a).sum()
        cov.append(((a >= f.quantile(mu, 0, 7, .1)) & (a <= f.quantile(mu, 0, 7, .9))).mean())
    assert err < .8 * naive and .70 <= np.mean(cov) <= .90


def test_safe_withdrawal_is_actually_safe():
    s = Shop("mid", 5); run(s, baseline, 80); a = Advisor(s); w = a.score()["safe_withdrawal"]
    assert mc(s, a.fc, a.mu, [], H=21, P=400, seed=9, withdraw=w)["p_cashout"] <= .10  # out-of-sample draws, 5% target + noise


def test_copilot_grounding_check_catches_invented_numbers():
    out = dict(spend=9000, items=[dict(cost=1500)])
    assert ungrounded("Spend ₹9,000 and keep ₹1,500 aside", out) == []
    assert ungrounded("Spend ₹9,000, profit about ₹2,750", out) == [2750.0]


UTTER = [("Aaj 1500 rupaye ki cash sale hui aur 800 rupaye UPI mein aaye", [("sale_cash", 1500), ("sale_upi", 800)]),
         ("Sharma ji ko 300 ka udhaar diya", [("credit_sale", 300)]), ("Verma ji ne 500 udhaar wapas kiya", [("credit_collect", 500)]),
         ("bijli ka bill 1200 bhara", [("expense", 1200)]), ("kiraya 12000 diya", [("expense", 12000)]),
         ("cash sale 2300, upi 1700", [("sale_cash", 2300), ("sale_upi", 1700)]),
         ("Gupta ji ko 450 udhaar diya aur Singh ji ne 200 wapas diye", [("credit_sale", 450), ("credit_collect", 200)]),
         ("distributor ko 8000 payment kiya", [("supplier_payment", 8000)]), ("aaj upi se 3200 aaye", [("sale_upi", 3200)]),
         ("chai pani ka kharcha 150", [("expense", 150)]), ("Khan ji ne 1k udhaar chukaya", [("credit_collect", 1000)]),
         ("helper ki salary 8000 di", [("expense", 8000)]), ("5000 ki sale cash mein hui", [("sale_cash", 5000)]),
         ("phonepe pe 950 mila", [("sale_upi", 950)]), ("Patel ji ko 2k udhaar de diya", [("credit_sale", 2000)]),
         ("mandi wale ko 4500 diye", [("supplier_payment", 4500)]), ("transport 600", [("expense", 600)]),
         ("Yadav ji udhaar wapas 700", [("credit_collect", 700)]), ("Joshi ji ko 150 udhaar", [("credit_sale", 150)]),
         ("gpay 1200 aur cash 3400", [("sale_upi", 1200), ("sale_cash", 3400)]),
         ("Mishra ji ne 900 ka udhaar wapas kiya, Iyer ji ko 250 udhaar diya", [("credit_collect", 900), ("credit_sale", 250)]),
         ("party ko 6000 pay kiya", [("supplier_payment", 6000)]), ("petrol 300", [("expense", 300)]), ("aaj ki bikri 12000", [("sale_cash", 12000)]),
         ("Reddy ji ko 1.5k udhaar", [("credit_sale", 1500)]), ("Das ji ne 600 paid", [("credit_collect", 600)]), ("electricity 2800", [("expense", 2800)]),
         ("upi 2100, cash 1900, udhaar Sharma ji ko 400", [("sale_upi", 2100), ("sale_cash", 1900), ("credit_sale", 400)]),
         ("Verma ji ne udhaar mein 350 liya", [("credit_sale", 350)]), ("Gupta ji ne udhaar ke 1000 wapas diye", [("credit_collect", 1000)])]


def parse_accuracy(parse):
    return np.mean([sorted((e["type"], e["amount"]) for e in parse(u)) == sorted(g) for u, g in UTTER])


def test_text_to_ledger_rules_parser():
    assert parse_accuracy(parse_rules) >= .9


def test_budget_is_never_exceeded_even_with_supplier_minimums():
    from engine.snapshot import SnapshotShop, from_sim
    s = Shop("mid", 3); run(s, baseline, 70); s.morning(); a = Advisor(SnapshotShop(from_sim(s)))
    for b in (3000, 6000, 10000, 20000):
        d = a.decide(budget=b); assert sum(o["cost"] for o in a.orders(d)) <= b + 1e-6, b


def test_new_shop_with_no_customers_or_history():
    """A shop that just opened (walk-ins only, no history) must get an answer, not a 500."""
    import api
    from engine.snapshot import from_sim
    snap = from_sim(Shop("mid", 7))
    snap["customers"], snap["receivables"], snap["payables"] = [], [], []
    snap["history"]["sales"] = [[0.0] * len(r) for r in snap["history"]["sales"]]
    for ep in (api.v1_briefing, api.v1_forecast, api.v1_plan):
        assert ep(api.Snap(snapshot=snap))


def _hi_texts():
    """Every human string the /v1 endpoints return in Hindi, with product/customer names removed."""
    import api, re
    from engine.i18n import HI
    snap = from_sim(Shop("mid", 7))
    req = lambda **k: api.Snap(snapshot=snap, lang="hi", **k)
    out = []
    def walk(x, key=""):
        if isinstance(x, dict):
            for k, v in x.items(): walk(v, k)
        elif isinstance(x, list):
            for v in x: walk(v, key)
        elif isinstance(x, str) and key in ("title", "detail", "notes", "label", "reason", "recommend"): out.append(x)
    res = [api.v1_briefing(req()), api.v1_plan(req(budget=3000))]
    for a in ({"type": "supplier_demand", "amount": 20000, "day": 1, "delay_days": 10}, {"type": "scheme", "sup": 0, "spend": 20000, "disc": .1}):
        res.append(api.v1_whatif(req(action=a)))
    for r in res: walk(r)
    names = sorted({p["name"] for p in snap["products"]} | {c["name"] for c in snap["customers"]}, key=len, reverse=True)
    clean = []
    for t in out:
        for n in names: t = t.replace(n, "")
        clean.append(t)
    return out, clean, HI


def test_hindi_engine_text_is_devanagari():
    import re
    out, clean, HI = _hi_texts()
    assert out, "no text produced"
    for raw, t in zip(out, clean):
        assert not re.search(r"[A-Za-z]", t), raw


def test_every_hindi_key_is_translated_and_keeps_placeholders():
    import re
    from engine.i18n import HI
    for en, h in HI.items():
        assert set(re.findall(r"\{\w+\}", en)) == set(re.findall(r"\{\w+\}", h)), en
        assert not re.search(r"[A-Za-z]", re.sub(r"\{\w+\}", "", h)), h


def test_english_engine_text_is_plain():
    import api
    snap = from_sim(Shop("mid", 7))
    b = api.v1_briefing(api.Snap(snapshot=snap))
    assert "udhaar" not in str(b["actions"]).lower()
