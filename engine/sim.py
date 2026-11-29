"""Synthetic kirana economy.

Everything random is pre-drawn per (arch, seed, shock), so any two policies face *identical*
demand, customers and supplier behaviour (common random numbers). Numbers are calibrated to a
plausible Indian kirana (mid shop: ~Rs15k/day sales, ~11% gross margin, thin after rent+draw);
they are assumptions, not data.
"""
import datetime as dt
import numpy as np
from scipy.special import ndtri

START = dt.date(2025, 7, 1)
FEST = {dt.date(2025, 8, 9): .6, dt.date(2025, 8, 27): .6, dt.date(2025, 10, 2): .5, dt.date(2025, 10, 20): 1.,
        dt.date(2026, 3, 4): .7, dt.date(2026, 3, 21): .7, dt.date(2026, 8, 28): .6}  # approx. festival dates
DOW = np.array([.92, .9, .92, .95, 1.05, 1.2, 1.1])  # Mon..Sun traffic
BIG = 10 ** 9
SUPPLIERS = [("FMCG distributor", 15, 2, 3000), ("Dairy & bakery", 0, 1, 500),  # name, credit days, lead, MOQ Rs
             ("Mandi wholesale", 0, 1, 1500), ("Home-care distributor", 7, 3, 2500)]
# name, price Rs, base gross margin, units/day (scale 1), shelf days (0 = none), supplier, festival lift, NB k, elasticity
CAT = [("Milk 500ml", 28, .05, 55, 2, 1, .1, 25, .3), ("Curd 400g", 40, .12, 14, 5, 1, .1, 12, .5),
       ("Paneer 200g", 90, .12, 5, 6, 1, .3, 6, .6), ("Bread", 40, .10, 22, 3, 1, 0, 15, .4),
       ("Eggs 6pk", 48, .10, 12, 10, 1, 0, 10, .5), ("Butter 100g", 58, .08, 5, 60, 1, .2, 6, .5),
       ("Atta 5kg", 260, .06, 11, 0, 2, .2, 12, .4), ("Rice 5kg", 420, .07, 6, 0, 2, .1, 8, .5),
       ("Toor dal 1kg", 165, .08, 6, 0, 2, .1, 8, .5), ("Sugar 1kg", 46, .05, 17, 0, 2, .3, 12, .3),
       ("Mustard oil 1L", 165, .06, 9, 0, 2, .3, 10, .6), ("Sunflower oil 1L", 135, .06, 10, 0, 2, .2, 10, .6),
       ("Salt 1kg", 25, .10, 12, 0, 2, 0, 15, .2), ("Besan 500g", 60, .10, 3, 0, 2, .3, 6, .5),
       ("Poha 500g", 55, .12, 4, 0, 2, 0, 6, .6), ("Moong dal 1kg", 150, .08, 3, 0, 2, .1, 5, .5),
       ("Tea 250g", 135, .10, 6, 0, 0, .1, 8, .5), ("Coffee 50g", 175, .12, 2.5, 0, 0, 0, 5, .6),
       ("Parle-G", 10, .08, 40, 180, 0, .1, 20, .3), ("Good Day 75g", 30, .10, 14, 150, 0, .1, 10, .5),
       ("Namkeen 200g", 50, .15, 9, 90, 0, .4, 8, .6), ("Chips 52g", 20, .15, 25, 90, 0, .1, 12, .5),
       ("Noodles 70g", 14, .09, 30, 0, 0, 0, 12, .4), ("Cold drink 600ml", 40, .08, 14, 0, 0, .1, 10, .7),
       ("Water 1L", 20, .20, 20, 0, 0, 0, 10, .4), ("Ketchup 500g", 110, .12, 2, 0, 0, 0, 4, .6),
       ("Ghee 500ml", 320, .08, 3, 0, 0, .8, 5, .5), ("Cashew 100g", 110, .15, 1.5, 0, 0, 1., 3, .6),
       ("Dairy Milk", 20, .12, 18, 0, 0, .3, 10, .4), ("Surf 1kg", 130, .12, 4, 0, 3, 0, 6, .5),
       ("Wheel bar", 10, .12, 14, 0, 3, 0, 8, .4), ("Vim bar", 10, .14, 14, 0, 3, .1, 8, .4),
       ("Lux soap", 35, .12, 12, 0, 3, .1, 8, .4), ("Shampoo 180ml", 180, .14, 2, 0, 3, 0, 4, .6),
       ("Toothpaste", 95, .12, 6, 0, 3, 0, 6, .4), ("Toothbrush", 30, .15, 3, 0, 3, 0, 5, .5),
       ("Agarbatti", 30, .15, 8, 0, 3, .6, 6, .5), ("Phenyl 1L", 110, .14, 1.5, 0, 3, .1, 3, .5),
       ("Hair oil", 60, .12, 4, 0, 3, 0, 5, .4), ("Candle pk", 10, .20, 3, 0, 3, .7, 4, .5)]
S = len(CAT)
MARGIN_BOOST = 1.45  # CAT margins are conservative; boost so a mid shop nets ~Rs25k/month before household draw
ARCH = {  # store archetypes
    "small": dict(scale=.35, credit=.10, perish=1, fest=1, cash=10000, rent=6000, helper=0, elec=1800, draw=420, float=12000, risky=.06),
    "mid": dict(scale=.62, credit=.15, perish=1, fest=1, cash=25000, rent=12000, helper=8000, elec=3000, draw=600, float=30000, risky=.06),
    "perishable": dict(scale=.62, credit=.15, perish=1.8, fest=1, cash=25000, rent=12000, helper=8000, elec=3000, draw=600, float=30000, risky=.06),
    "credit_heavy": dict(scale=.62, credit=.32, perish=1, fest=1, cash=75000, rent=12000, helper=8000, elec=3000, draw=600, float=45000, risky=.12),
    "festival": dict(scale=.62, credit=.15, perish=1, fest=1.7, cash=25000, rent=12000, helper=8000, elec=3000, draw=600, float=30000, risky=.06)}
SHOCKS = ["festival_spike", "supplier_shock", "demand_collapse", "inflation", "upi_outage", "monsoon", "default_wave"]
SHARES = (.25, .2, .15, .12, .1, .08, .06, .04)  # how a day's udhaar splits across 8 customers
NAMES = [c[0] for c in CAT]
SHELF = [c[4] for c in CAT]
SUP = np.array([c[5] for c in CAT])
PRICE0 = np.array([c[1] for c in CAT], float)
COST0 = PRICE0 * (1 - np.minimum(.3, np.array([c[2] for c in CAT]) * MARGIN_BOOST))
FIRST = ["Sharma", "Verma", "Gupta", "Singh", "Khan", "Patel", "Yadav", "Joshi", "Mishra", "Iyer", "Reddy", "Das"]


FEST_ALL = FEST | {dt.date(2026, 10, 20): .5, dt.date(2026, 11, 8): 1., dt.date(2026, 12, 25): .3, dt.date(2027, 3, 10): .7,  # approx. dates, for live shops
                   dt.date(2027, 3, 22): .7, dt.date(2027, 8, 17): .6, dt.date(2027, 9, 5): .6, dt.date(2027, 11, 5): 1.}


def calendar(n, start=START, fest=FEST):
    d = [start + dt.timedelta(i) for i in range(n)]
    dow, dom, fw = np.array([x.weekday() for x in d]), np.array([x.day for x in d]), np.zeros(n)
    for f, s in fest.items():  # ramp up over the 4 days before each festival
        for j in range(-4, 1):
            i = (f - start).days + j
            if 0 <= i < n: fw[i] = max(fw[i], s * (1 + j / 6))
    return dow, dom, fw


class Shop:
    def __init__(s, arch="mid", seed=0, shock=None, warm=60, days=365):
        A = s.A = ARCH[arch]
        s.arch, s.seed, s.shock, s.warm, s.N = arch, seed, shock, warm, warm + days
        s.n, s.names, s.sup, s.shelf, s.suppliers = S, NAMES, SUP, SHELF, SUPPLIERS  # catalogue the engine reads (a real shop supplies its own)
        s.essential = np.zeros(S, bool)  # running out loses the customer, not just the sale (a live shop sets this)
        s.pack, s.review = np.ones(S, int), [2, 1, 2, 2]  # order pack size per SKU; days between orders per supplier
        N, r = s.N, [np.random.default_rng([seed, j]) for j in range(6)]
        s.dow, s.dom, s.fw = calendar(N + 90)  # +90 so forecasts can look past the end
        s.mu = np.array([c[3] for c in CAT]) * A["scale"] * np.where(SUP == 1, A["perish"], 1)
        s.k, s.el = np.array([c[7] for c in CAT], float), np.array([c[8] for c in CAT])
        s.fest = np.array([c[6] for c in CAT])
        fs = 1.8 if shock == "festival_spike" else 1
        t = np.arange(N)[:, None]
        lam = (s.mu * DOW[s.dow[:N]][:, None] * (1 + .18 * (s.dom[:N] <= 7))[:, None]
               * np.exp(s.fest * A["fest"] * fs * s.fw[:N, None] + r[0].normal(0, .08, S) * t / 365)
               * np.exp(r[0].normal(0, .07, N))[:, None])  # .07 = store-wide daily traffic noise
        s.price_mult, s.cost_mult, s.pdm, s.lag_add = np.ones(N), np.ones(N), np.ones(N), np.zeros(N, int)
        s.lead_extra = r[3].choice([0, 0, 0, 0, 1, 1, 2], size=(N, len(SUPPLIERS)))
        w = warm
        if shock == "demand_collapse": lam[w + 150:] *= .72  # competitor opens
        if shock == "inflation":
            s.cost_mult[w + 120:], s.price_mult[w + 145:] = 1.12, 1.07  # partial, lagged pass-through
            lam *= s.price_mult[:, None] ** -s.el
        if shock == "upi_outage": lam[w + 200:w + 207] *= .7
        if shock == "monsoon": s.lead_extra[w + 180:w + 210] += 3
        if shock == "default_wave": s.pdm[w + 220:] = 3
        if shock == "supplier_shock": s.lag_add[w + 100:w + 130] = 10  # collections slow down; supplier call-in below
        s.D = r[1].negative_binomial(s.k, s.k / (s.k + lam))
        nc = 120  # customers
        s.cust = [f"{FIRST[i % 12]} {i // 12 + 1}" for i in range(nc)]
        risky = r[2].random(nc) < A["risky"]
        s.c_mu = np.where(risky, np.log(30), np.log(12)) + r[2].normal(0, .3, nc)
        s.c_pd = np.where(risky, .12, .02)
        prop = r[2].lognormal(0, 1, nc)
        s.pick = r[2].choice(nc, size=(N, 8), p=prop / prop.sum())
        s.cfrac = r[2].beta(A["credit"] * 20, (1 - A["credit"]) * 20, N)
        s.z, s.udef = ndtri(np.clip(r[2].random((N, 8)), 1e-6, 1 - 1e-6)), r[2].random((N, 8))
        s.offers = {int(d): (int(r[4].choice([0, 2, 3])), 12000 * A["scale"], float(r[4].choice([.08, .10])))
                    for d in range(10, N, 25) for d in [d + int(r[4].integers(0, 10))] if d < N}
        s.belief = s.mu * r[5].lognormal(0, .25, S)  # owner's own idea of daily sales: roughly right, individually off by ~25%
        s.limit = np.full(nc, np.inf)  # per-customer udhaar exposure cap (a lever the owner/engine controls)
        s.day, s.cash = 0, float(A["cash"])
        s.lots = [[[max(1, round(m * 5)), (max(2, round(SHELF[i] * .6)) if SHELF[i] else BIG), COST0[i]]]
                  for i, m in enumerate(s.mu)]
        s.pipe, s.recv, s.pay = [], [], []  # recv [pay_day|None, amt, cust, issued]; pay [due, amt, sup, flagged]
        s.sales, s.cens = np.zeros((N, S)), np.zeros((N, S), bool)
        s.lags, s.defaults, s.lead_obs = [[] for _ in range(nc)], [0] * nc, [[] for _ in SUPPLIERS]
        s.cum = dict.fromkeys("rev cogs expired baddebt opex int fee draw lost dem credit".split(), 0.)
        s.cashout_days = s.crunches = 0
        s.dl, s.log, s.manual = {}, [], []

    # ---- state views (what a shopkeeper's ledger knows) ----
    def onhand(s): return np.array([sum(l[0] for l in L) for L in s.lots], float)
    def onorder(s):
        a = np.zeros(S)
        for o in s.pipe: a[o[1]] += o[2]
        return a
    def inv_value(s): return sum(l[0] * l[2] for L in s.lots for l in L)
    def equity(s):  # goods in transit are already paid for / owed, so they count at cost
        return s.cash + sum(r[1] for r in s.recv) + s.inv_value() + sum(o[2] * o[3] for o in s.pipe) - sum(p[1] for p in s.pay)
    def price(s, t=None): return PRICE0 * s.price_mult[min(s.day if t is None else t, s.N - 1)]
    def cost(s, t=None): return COST0 * s.cost_mult[min(s.day if t is None else t, s.N - 1)]
    def lead_est(s, sup):
        o = s.lead_obs[sup][-8:]
        return float(np.mean(o)) if o else float(SUPPLIERS[sup][2])
    def blocked(s, sup): return any(p[2] == sup and p[0] < s.day for p in s.pay)  # overdue -> supplier stops delivering
    def moq(s, sup): return max(300., SUPPLIERS[sup][3] * s.A["scale"])
    def opex_on(s, t):
        A, dom = s.A, s.dom[t]
        return (A["rent"] * (dom == 1) + A["helper"] * (dom == 7) + A["elec"] * (dom == 10) + 250 * A["scale"]), A["draw"]

    # ---- day cycle: morning() -> policy -> trade() ----
    def morning(s):
        t, dl = s.day, s.dl
        s.dl = dl = dict(rev=0., cash=0., upi=0., credit=0., collected=0., paid=0., cogs=0., opex=0., lost=0.)
        for o in [o for o in s.pipe if o[0] <= t]:
            s.pipe.remove(o)
            _, i, q, uc, sup, placed = o
            s.lots[i].append([q, t + SHELF[i] if SHELF[i] else BIG, uc]); s.lead_obs[sup].append(t - placed)
        for r in list(s.recv):
            if r[0] is not None and r[0] <= t:
                s.cash += r[1]; dl["collected"] += r[1]; s.lags[r[2]].append(t - r[3]); s.recv.remove(r)
            elif r[0] is None and t - r[3] >= 90:  # written off after 90 days
                s.cum["baddebt"] += r[1]; s.defaults[r[2]] += 1; s.recv.remove(r)
        if s.shock == "supplier_shock" and t == s.warm + 100:  # major supplier calls in everything due within 15 days
            for p in s.pay:
                if p[2] == 0 and p[0] - t <= 15: p[0] = t + 1
        for p in sorted(s.pay):
            if p[0] <= t:
                if s.cash >= p[1]: s.cash -= p[1]; dl["paid"] += p[1]; s.pay.remove(p)
                else:
                    if not p[3]: p[3] = 1; s.crunches += 1
                    if p[0] < t: fee = p[1] * .003; s.cash -= fee; s.cum["fee"] += fee  # late fee
        ox, dr = s.opex_on(t)
        if t % 7 == 6 and s.cash > s.A["float"]: dr += .6 * (s.cash - s.A["float"])  # weekly: owner sweeps surplus cash out of the till
        s.cash -= ox + dr; s.cum["opex"] += ox; s.cum["draw"] += dr; dl["opex"] = ox
        if s.cash < 0: i = -s.cash * .001; s.cash -= i; s.cum["int"] += i  # informal borrowing ~36%/yr
        for i, L in enumerate(s.lots):
            for l in list(L):
                if l[1] <= t: s.cum["expired"] += l[0] * l[2]; L.remove(l)
        s.cashout_days += s.cash < 0

    def order(s, sup, items, scheme=False):
        """items {sku: qty}. Returns True if placed (supplier must be unblocked and MOQ/scheme met)."""
        t = s.day
        if s.blocked(sup) or not items: return False
        disc, need = 0., s.moq(sup)
        if scheme:
            o = s.offers.get(t)
            if not o or o[0] != sup: return False
            need, disc = o[1], o[2]
        unit = {i: s.cost(t)[i] * (1 - disc) for i in items}
        total = sum(q * unit[i] for i, q in items.items())
        if total < need: return False
        lead = SUPPLIERS[sup][2] + int(s.lead_extra[t, sup])
        for i, q in items.items(): s.pipe.append([t + lead, i, int(q), unit[i], sup, t])
        if SUPPLIERS[sup][1]: s.pay.append([t + SUPPLIERS[sup][1], total, sup, 0])
        else: s.cash -= total; s.dl["paid"] += total
        return True

    def trade(s):
        t, d, pm, dl = s.day, s.D[s.day], s.price_mult[s.day], s.dl
        rev = cogs = 0.
        for i in range(S):
            L, a = s.lots[i], sum(l[0] for l in s.lots[i])
            q = int(min(d[i], a)); s.sales[t, i], s.cens[t, i] = q, d[i] >= a
            need = q
            while need:
                l = L[0]; u = min(need, l[0]); cogs += u * l[2]; l[0] -= u; need -= u
                if not l[0]: L.pop(0)
            rev += q * PRICE0[i] * pm
            dl["lost"] += (d[i] - q) * (PRICE0[i] * pm - s.cost(t)[i]); s.cum["dem"] += d[i] * PRICE0[i] * pm
        cr, owed, credit, ratio = rev * s.cfrac[t], {}, 0., cogs / max(rev, 1e-9)
        for r in s.recv: owed[r[2]] = owed.get(r[2], 0.) + r[1]
        for j in range(8):  # credit (udhaar) sales to eight customers a day
            c, amt = int(s.pick[t, j]), cr * SHARES[j]
            if owed.get(c, 0.) + amt > s.limit[c]:  # over the cap: 60% pay cash, 40% walk away (sale reversed, goods back on shelf)
                w = .4 * amt; rev -= w; cogs -= w * ratio; dl["lost"] += w * (1 - ratio)
                top = int(np.argmax(s.sales[t])); s.lots[top].append([w * ratio / COST0[top], BIG if not SHELF[top] else t + SHELF[top], COST0[top]])
                continue
            lag = int(max(1, round(np.exp(s.c_mu[c] + .5 * s.z[t, j])))) + int(s.lag_add[t])
            bad = s.udef[t, j] < s.c_pd[c] * s.pdm[t]
            s.recv.append([None if bad else t + lag, amt, c, t]); credit += amt
        cr = credit
        s.cash += rev - cr
        upi = min(.8, .35 + .15 * t / s.N)
        dl.update(rev=rev, cogs=cogs, credit=cr, cash=(rev - cr) * (1 - upi), upi=(rev - cr) * upi)
        for k, v in (("rev", rev), ("cogs", cogs), ("credit", cr), ("lost", dl["lost"])): s.cum[k] += v
        s.log.append(dict(dl, day=t, cash_close=s.cash, inv=s.inv_value(), recv=sum(r[1] for r in s.recv)))

    def post(s, e):
        """Apply a confirmed manual ledger entry (from the copilot). Cash/receivables only; inventory is untouched."""
        k, a = e["type"], float(e["amount"])
        if k in ("sale_cash", "sale_upi"): s.cash += a
        elif k == "credit_sale": s.recv.append([None, a, s.cust.index(e["customer"]) if e.get("customer") in s.cust else 0, s.day])
        elif k == "credit_collect":
            s.cash += a
            for r in s.recv:
                if e.get("customer") in s.cust and r[2] == s.cust.index(e["customer"]):
                    d = min(a, r[1]); r[1] -= d; a -= d
                    if a <= 0: break
            s.recv = [r for r in s.recv if r[1] > 1e-9]
        elif k in ("expense", "supplier_payment"): s.cash -= a
        s.manual.append(e)

    def snap(s): return dict(day=s.day, eq=s.equity(), cum=dict(s.cum), cashout=s.cashout_days, crunch=s.crunches,
                             inv=s.inv_value(), recv=sum(r[1] for r in s.recv))


def baseline(s):
    """The shopkeeper heuristic: reorder when low (observed 14-day avg sales), top up to ~7 days, grab every scheme,
    never look at cash. Sales are censored by stockouts, so it also under-reads demand when it runs dry."""
    t = s.day
    for c, d in enumerate(s.defaults):
        if d: s.limit[c] = 0.  # owner stops credit once someone has defaulted on him
    n = min(t, 14)
    obs = s.sales[t - n:t].sum(0) / max(n, 1) / np.maximum(1 - (s.cens[t - n:t].mean(0) if n else 0), .5)  # undo some stockout censoring
    avg, pos = (n * obs + (14 - n) * s.belief) / 14, s.onhand() + s.onorder()  # own belief only until 2 weeks of data exist
    avg = avg * np.exp(.5 * s.fest * s.A["fest"] * s.fw[t + 3])  # owner stocks up ahead of festivals (half the true effect)
    for sup in range(len(SUPPLIERS)):
        ix = [i for i in range(S) if SUP[i] == sup]
        o = s.offers.get(t)
        if o and o[0] == sup:  # scheme: buy the usual mix, sized to the minimum
            w = np.array([avg[i] * s.cost()[i] for i in ix]); w = w / max(w.sum(), 1e-9)
            items = {i: max(1, int(np.ceil(w[j] * o[1] * 1.02 / (s.cost()[i] * (1 - o[2]))))) for j, i in enumerate(ix) if w[j] > 0}
            if s.order(sup, items, scheme=True): continue
        items = {}
        for i in ix:
            cover = min(7, SHELF[i] - 1) if SHELF[i] else 7
            if pos[i] <= avg[i] * (s.lead_est(sup) + 1.5):
                q = int(np.ceil(avg[i] * cover - pos[i]))
                if q > 0: items[i] = q
        tot = sum(q * s.cost()[i] for i, q in items.items())
        if items and tot < s.moq(sup):  # top up to MOQ, lowest-cover items first, never beyond ~14 days of cover
            for i in sorted(ix, key=lambda i: (pos[i] + items.get(i, 0)) / max(avg[i], .01)):
                add = int(max(0, np.ceil(avg[i] * 14 - pos[i] - items.get(i, 0))))
                add = min(add, int(np.ceil((s.moq(sup) - tot) / s.cost()[i])))
                if add > 0: items[i] = items.get(i, 0) + add; tot += add * s.cost()[i]
                if tot >= s.moq(sup): break
        s.order(sup, items)


def run(shop, policy, until=None):
    until = until or shop.N
    while shop.day < until:
        shop.morning(); policy(shop); shop.trade(); shop.day += 1
    return shop
