"""A live shop as the engine sees it: build `SnapshotShop` from a JSON snapshot of the books (amounts in rupees,
quantities in selling units). It exposes the same interface as sim.Shop, so forecast/cash/optimize/advisor run unchanged."""
import datetime as dt
import numpy as np
from .sim import calendar, FEST_ALL

DEF_ELASTICITY, DEF_LEAD = .5, 1


class SnapshotShop:
    def __init__(s, snap):
        s.snap, today = snap, dt.date.fromisoformat(snap["today"])
        P, sup = snap["products"], snap["suppliers"]
        s.today, s.n = today, len(P)
        s.pid, s.names = [p["id"] for p in P], [p["name"] for p in P]
        s.sup = np.array([p.get("supplier", 0) for p in P], int)
        s.shelf = [int(p.get("shelf_days") or 0) for p in P]
        s.pack = np.array([max(1, round(p.get("pack") or 1)) for p in P], int)
        s.essential = np.array([bool(p.get("essential", False)) for p in P])
        s.el = np.full(s.n, DEF_ELASTICITY)
        s._price, s._cost = np.array([p["price"] for p in P], float), np.array([p["cost"] for p in P], float)
        s._qty = np.array([max(0., p["qty"]) for p in P], float)
        s.suppliers = [(x["name"], int(x.get("credit_days", 0)), float(x.get("lead_days", DEF_LEAD)), float(x.get("moq", 0))) for x in sup]
        s.review = [int(x.get("review_days", 2)) for x in sup]
        h = snap["history"]
        s.sales, s.cens = np.array(h["sales"], float).reshape(-1, s.n), np.array(h["stockout"], bool).reshape(-1, s.n)
        # A shop younger than the history window: the days before its first sale are "not open yet", not "zero demand".
        first = int(np.argmax(s.sales.sum(1) > 0)) if (s.sales > 0).any() else 0
        s.sales, s.cens = s.sales[first:], s.cens[first:]
        s.day = T = len(s.sales)  # history = days [today-T, today-1]; index T is today
        s.dow, s.dom, s.fw = calendar(T + 90, today - dt.timedelta(T), FEST_ALL)
        s.cash = float(snap["cash"])
        C = snap["customers"]
        s.cust, s.lags, s.defaults = [c["name"] for c in C], [list(c.get("lags", [])) for c in C], [int(c.get("defaults", 0)) for c in C]
        s.limit = np.full(len(C), np.inf)
        s.recv = [[None, float(r["amount"]), int(r["customer"]), T - (today - dt.date.fromisoformat(r["issued"])).days] for r in snap["receivables"]]
        s.pay = [[T + (dt.date.fromisoformat(b["due"]) - today).days, float(b["amount"]), int(b["supplier"]), 0] for b in snap["payables"]]
        s.pipe, s.offers, s.log = [], {}, [snap.get("yesterday") or dict(rev=0, cogs=0, opex=0, cash=0, upi=0, credit=0, collected=0, paid=0)]
        for o in snap.get("offers", []): s.offers[T] = (int(o["supplier"]), float(o["min_value"]), float(o["disc"]))
        rc = snap["recent"]
        s.cum = dict(rev=float(rc["rev"]), cogs=float(rc["cogs"]), credit=float(rc["credit"]))
        s.A = dict(draw=float(snap["daily"].get("owner_draw", 0)))
        s._var = float(snap["daily"].get("variable_expense", 0))
        s.obl = snap["obligations"]

    def onhand(s): return s._qty.copy()
    def onorder(s): return np.zeros(s.n)
    def price(s, t=None): return s._price
    def cost(s, t=None): return s._cost
    def inv_value(s): return float((s._qty * s._cost).sum())
    def lead_est(s, sup): return s.suppliers[sup][2]
    def moq(s, sup): return s.suppliers[sup][3]
    def blocked(s, sup): return False

    def opex_on(s, t):
        """(fixed + variable costs, owner draw) falling on day index t."""
        d = s.today + dt.timedelta(t - s.day); out = s._var
        for o in s.obl:
            due = dt.date.fromisoformat(o["next_due"])
            if o.get("recurrence", "monthly") == "monthly":
                last = (dt.date(d.year + (d.month == 12), d.month % 12 + 1, 1) - dt.timedelta(1)).day
                out += o["amount"] * (d.day == min(due.day, last) and d >= due)
            else: out += o["amount"] * (d == due)
        return out, s.A["draw"]


def from_sim(shop):
    """Snapshot of a simulated shop at its current day (for tests and for running the API without the web app)."""
    from .sim import START
    day, date = shop.day, lambda i: (START + dt.timedelta(int(i))).isoformat()
    cost, price, oh = shop.cost(), shop.price(), shop.onhand()
    lead = [shop.lead_est(i) for i in range(len(shop.suppliers))]
    y = shop.log[-1] if shop.log else {}
    A = shop.A
    return dict(
        today=date(day), cash=shop.cash,
        products=[dict(id=str(i), name=shop.names[i], unit="piece", pack=1, price=float(price[i]), cost=float(cost[i]), qty=float(oh[i]), shelf_days=shop.shelf[i] or None,
                       supplier=int(shop.sup[i])) for i in range(shop.n)],
        suppliers=[dict(name=n, credit_days=c, lead_days=lead[k], moq=float(shop.moq(k)), review_days=shop.review[k]) for k, (n, c, _, _) in enumerate(shop.suppliers)],
        history=dict(sales=shop.sales[:day].tolist(), stockout=shop.cens[:day].astype(int).tolist()),
        customers=[dict(id=str(c), name=shop.cust[c], lags=shop.lags[c], defaults=shop.defaults[c]) for c in range(len(shop.cust))],
        receivables=[dict(customer=r[2], amount=r[1], issued=date(r[3])) for r in shop.recv],
        payables=[dict(supplier=p[2], amount=p[1], due=date(p[0])) for p in shop.pay],
        obligations=[dict(title="Rent", amount=A["rent"], next_due=date(0).replace("-01", "-01"), recurrence="monthly"),
                     dict(title="Helper", amount=A["helper"], next_due=date(0).replace("-01", "-07"), recurrence="monthly"),
                     dict(title="Electricity", amount=A["elec"], next_due=date(0).replace("-01", "-10"), recurrence="monthly")],
        daily=dict(variable_expense=250 * A["scale"], owner_draw=A["draw"]),
        recent=dict(rev=shop.cum["rev"], cogs=shop.cum["cogs"], credit=shop.cum["credit"]),
        yesterday=dict(rev=y.get("rev", 0), cogs=y.get("cogs", 0), opex=y.get("opex", 0), cash=y.get("cash", 0), upi=y.get("upi", 0), credit=y.get("credit", 0),
                       collected=y.get("collected", 0), paid=y.get("paid", 0)),
        offers=[dict(supplier=o[0], min_value=o[1], disc=o[2]) for d, o in shop.offers.items() if d == day])
