"""Decision layer: cash-safe purchase plans, morning briefing, what-if simulator, survival score, and the
`Engine` policy that the backtest pits against the shopkeeper heuristic."""
import numpy as np
from .sim import baseline
from .forecast import Forecaster, feats
from .cash import mc, as_plan, receivables, credit_limit, customer_params
from .optimize import plan, scheme_value, increments
from .i18n import tr

H_CASH, P = 21, 150
RISK = 1.0  # max acceptable P(cash-out) when gating purchases. Backtest on training seeds: 10% and 30% gates LOST money (blocked purchases -> stockouts, no fewer cash-outs), so the gate is off; the Monte Carlo still drives advice and what-ifs


def fit(shop):
    t = shop.day
    return Forecaster().fit(feats(shop.dow[:t], shop.dom[:t], shop.fw[:t]), shop.sales[:t], shop.cens[:t])


class Advisor:
    lang = "en"  # "hi" for Devanagari text; machine fields never change

    def __init__(s, shop, fc=None, P=P):
        s.shop, s.P = shop, P
        s.S, s.SUP, s.SHELF, s.NAMES = shop.n, shop.sup, shop.shelf, shop.names
        s.fc = fc or fit(shop)
        d = shop.day
        s.mu = s.fc.mu(feats(shop.dow[d:d + 70], shop.dom[d:d + 70], shop.fw[d:d + 70]))  # (70,S) expected daily demand

    def safe_budget(s):
        """Cash that can go on stock today. Never less than the amount that is safe to take out of the shop (sales and
        collections are counted by the Monte Carlo), so the briefing can't say "withdraw X" and "you can't afford stock" together.
        The pessimistic floor is cash minus every bill and cost due in the next 7 days, ignoring incoming sales."""
        sh = s.shop
        dues = sum(p[1] for p in sh.pay if p[0] - sh.day <= 7) + sum(sum(sh.opex_on(sh.day + t)) for t in range(1, 8))
        floor = max(0., sh.cash - dues)
        return max(round(floor / 500) * 500, round(s.sim([])["safe_draw"] / 500) * 500)

    def base_decision(s, offer=None):
        """What the owner would actually buy today: the best basket within the safe budget (the whole ideal basket if there is no cash)."""
        return s.decide(budget=s.safe_budget(), offer=offer) if s.shop.cash > 0 else s.decide(offer=offer)

    def sim(s, orders=(), H=H_CASH, mu=None, **kw):
        return mc(s.shop, s.fc, s.mu if mu is None else mu, orders, H=H, P=s.P, seed=1, **kw)

    def decide(s, budget=None, offer=None, only=None, **simkw):
        """Best purchase basket. Without a budget: the largest basket whose cash-out risk stays acceptable."""
        sh = s.shop
        inc = increments(sh, s.fc, s.mu, only=only)
        full = plan(sh, s.fc, s.mu, budget if budget is not None else np.inf, inc=inc)
        full["scheme"] = None
        if budget is None and full["basket"] and RISK < 1:
            thr = lambda: max(RISK, s.sim([], **simkw)["p_cashout"] + .02)  # a plan may not make cash-out risk worse than status quo
            ok = lambda pl, th: s.sim(as_plan(sh, pl["basket"]), **simkw)["p_cashout"] <= th
            if not ok(full, RISK) and not ok(full, thr()):
                th = thr()
                lo, hi, best = 0., full["spend"], plan(sh, s.fc, s.mu, 0., inc=inc)
                for _ in range(5):
                    mid = (lo + hi) / 2; c = plan(sh, s.fc, s.mu, mid, inc=inc)
                    if ok(c, th): lo, best = mid, c
                    else: hi = mid
                full = dict(best, scheme=None)
        if offer and budget is None and not sh.blocked(offer[0]):
            sup, minval, disc = offer
            sv = scheme_value(sh, s.fc, s.mu, sup, minval, disc)
            if sv["accept"]:
                rest = {i: q for i, q in full["basket"].items() if s.SUP[i] != sup}
                orders = as_plan(sh, rest) + as_plan(sh, sv["basket"], disc)
                if s.sim(orders, **simkw)["p_cashout"] <= max(RISK, s.sim([], **simkw)["p_cashout"] + .02):
                    full = dict(full, basket=rest, scheme=dict(sup=sup, basket=sv["basket"], disc=disc, gain=sv["gain_scheme"] - sv["gain_plain"]))
        return full

    def orders(s, dec):
        o = as_plan(s.shop, dec["basket"])
        if dec.get("scheme"): o += as_plan(s.shop, dec["scheme"]["basket"], dec["scheme"]["disc"])
        return o

    # ---- views ----
    def metrics(s, m):
        return dict(profit=round(m["profit"]), p_cashout=round(m["p_cashout"], 3), cash_at_risk=round(m["car"]), p10_cash=round(float(m["path"][10][-1])),
                    dead_stock=round(m["exposure"]), lost_sales=round(m["lost"]), p_stockout=round(m["p_stockout"], 3), inventory=round(m["inv_value"]))

    def items(s, basket, disc=0.):
        c, info = s.shop.cost(), increments(s.shop, s.fc, s.mu)["info"]
        return [dict(sku=i, name=s.NAMES[i], qty=q, cost=round(q * c[i] * (1 - disc)), cover_days=round(info[i]["cover"], 1), p_stockout=round(info[i]["p_out"], 2))
                for i, q in sorted(basket.items(), key=lambda x: -x[1] * c[x[0]])]

    def score(s, dec=None):
        dec = dec or s.base_decision(); m = s.sim(s.orders(dec), H=30)
        return dict(score=round(100 * (1 - m["p_bad"])), p_cashout=round(m["p_cashout"], 3), p_stockout_top5=round(m["p_stockout"], 3),
                    safe_withdrawal=round(m["safe_draw"] / 500) * 500, cash_at_risk=round(m["car"]))

    def forecast(s, dec=None, everything=False):
        sh, dec = s.shop, dec or s.base_decision()
        m = s.sim(s.orders(dec), H=30); oh = sh.onhand(); daily = s.mu[:7].mean(0)
        out = [dict(name=s.NAMES[i], on_hand=int(oh[i]), demand_7d=round(float(s.mu[:7, i].sum()), 1), days_left=round(float(oh[i] / max(daily[i], 1e-6)), 1),
                    p10_7d=float(s.fc.quantile(s.mu, 0, 7, .1)[i]), p90_7d=float(s.fc.quantile(s.mu, 0, 7, .9)[i]), buy=dec["basket"].get(i, 0))
               for i in range(s.S) if everything or oh[i] / max(daily[i], 1e-6) < 6]
        return dict(cash=dict(p10=m["path"][10].round().tolist(), p50=m["path"][50].round().tolist(), p90=m["path"][90].round().tolist(),
                              p_short=m["p_short"].round(3).tolist(), now=round(sh.cash)), stock=sorted(out, key=lambda r: r["days_left"]))

    def briefing(s):
        t = lambda k, **v: tr(s.lang, k, **v)
        sh = s.shop; dec = s.base_decision(); y = sh.log[-1] if sh.log else dict(rev=0, cogs=0, opex=0, cash=0, upi=0, credit=0, collected=0, paid=0)
        m = s.sim(s.orders(dec), H=30); sc = s.score(dec); rec = receivables(sh); over = [r for r in rec if r["overdue"]]
        gp, ox = y["rev"] - y["cogs"], y.get("opex", 0) + sh.A["draw"] * 0
        pnl = dict(sales=round(y["rev"]), cogs=round(y["cogs"]), gross_profit=round(gp), opex=round(ox), net_profit=round(gp - ox), cash_sales=round(y["cash"]),
                   upi=round(y["upi"]), udhaar_given=round(y["credit"]), udhaar_collected=round(y["collected"]), supplier_paid=round(y["paid"]), cash_close=round(sh.cash))
        acts = []
        if m["p_cashout"] > .10:
            d = int(np.argmax(m["p_short"] > .2)) if (m["p_short"] > .2).any() else None
            acts.append(dict(priority="high", kind="cash", impact=round(m["car"]), title=t("Cash crunch ahead around day {d}", d=d) if d else t("Cash crunch ahead"),
                             detail=t("{p} chance cash dips below zero in 30 days; worst-case gap ~₹{gap}. Hold non-urgent purchases and collect credit first.", p=f"{m['p_cashout']:.0%}", gap=f"{m['car']:,.0f}")))
        if over:
            amt = sum(r["amount"] for r in over)
            acts.append(dict(priority="high" if m["p_cashout"] > .10 else "medium", kind="collect", impact=round(amt), title=t("Collect overdue credit"),
                             detail=t("₹{amt} is past each customer's usual repayment time. Start with {list}.", amt=f"{amt:,.0f}",
                                      list=", ".join(t("{c} (₹{a}, {age}d vs usual {usual}d)", c=r["customer"], a=f"{r['amount']:,.0f}", age=r["age"], usual=r["usual"]) for r in over[:3]))))
        if dec["basket"] or dec.get("scheme"):
            sp = sum(o["cost"] for o in s.orders(dec))
            acts.append(dict(priority="medium", kind="buy", impact=round(dec["gain"] + (dec["scheme"]["gain"] if dec.get("scheme") else 0)),
                             title=t("Buy today: ₹{sp} basket (take the supplier scheme)" if dec.get("scheme") else "Buy today: ₹{sp} basket", sp=f"{sp:,.0f}"),
                             detail=t("Best use of cash: {items}.", items=", ".join(t("{name} x{q}", name=s.NAMES[i], q=q) for i, q in sorted(dec["basket"].items(), key=lambda x: -x[1] * sh.cost()[x[0]])[:4]))))
        oh, daily = sh.onhand(), np.maximum(s.mu[:14].mean(0), 1e-6)
        lock = [(float((oh[i] - 21 * daily[i]) * sh.cost()[i]), i) for i in range(s.S) if not s.SHELF[i] and oh[i] > 21 * daily[i]]
        lock = [x for x in lock if x[0] > 500]  # ignore trivial amounts
        if lock:
            lock.sort(reverse=True); tot = sum(x for x, _ in lock)
            acts.append(dict(priority="medium", kind="overstock", impact=round(tot), title=t("Do not restock: cash locked in slow stock"),
                             detail=t("₹{tot} sits above 3 weeks of demand. Biggest: {list}.", tot=f"{tot:,.0f}", list=", ".join(t("{name} ({d} days)", name=s.NAMES[i], d=f"{oh[i] / daily[i]:.0f}") for _, i in lock[:3]))))
        out = [i for i in range(s.S) if (oh[i] + sh.onorder()[i]) / daily[i] < 3 and dec["basket"].get(i, 0) == 0]
        if out: acts.append(dict(priority="medium", kind="stockout", impact=round(sum(float(s.mu[:7, i].sum() * (sh.price()[i] - sh.cost()[i])) for i in out)),
                                 title=t("Running low, not in today's basket"), detail=t("{names} will run out within 3 days and are not in the recommended basket.", names=", ".join(s.NAMES[i] for i in out[:5]))))
        if sc["safe_withdrawal"] > 0:
            acts.append(dict(priority="opportunity", kind="withdraw", impact=sc["safe_withdrawal"], title=t("You can safely withdraw ₹{amt}", amt=f"{sc['safe_withdrawal']:,.0f}"),
                             detail=t("Keeps the chance of running out of cash within 30 days under 5%, after today's purchases.")))
        rank = {"high": 0, "medium": 1, "opportunity": 2}
        acts.sort(key=lambda a: (rank[a["priority"]], -a["impact"]))
        return dict(day=sh.day, pnl=pnl, receivables=dict(total=round(sum(r["amount"] for r in rec)), overdue=round(sum(r["amount"] for r in over)), top=rec[:5]),
                    score=sc, actions=acts[:5], basket=s.items(dec["basket"]))

    def whatif(s, a):
        t_ = lambda k, **v: tr(s.lang, k, **v)
        sh, t = s.shop, a["type"]; base_dec = s.base_decision(); base = s.sim(s.orders(base_dec), H=30); alt, note, kw = None, [], {}
        if t == "scheme":  # "distributor offers `disc` off if I buy Rs`spend` today"
            sup, spend, disc = int(a.get("sup", 0)), float(a["spend"]), float(a["disc"])
            ix = [i for i in range(s.S) if s.SUP[i] == sup]; w = np.array([s.mu[:14, i].sum() * sh.cost()[i] for i in ix]); w /= w.sum()
            usual = {i: max(1, int(np.ceil(w[j] * spend / (sh.cost()[i] * (1 - disc))))) for j, i in enumerate(ix)}
            after = s.sim(as_plan(sh, {i: q for i, q in base_dec["basket"].items() if s.SUP[i] != sup}) + as_plan(sh, usual, disc), H=30)
            sv = scheme_value(sh, s.fc, s.mu, sup, 0, disc)  # negotiated: best smaller basket at the same discount
            alt_b = {i: q for i, q in sv["basket"].items()}
            alt = s.sim(as_plan(sh, {i: q for i, q in base_dec["basket"].items() if s.SUP[i] != sup}) + as_plan(sh, alt_b, disc), H=30)
            alt_items = s.items(alt_b, disc); alt_spend = sum(x["cost"] for x in alt_items)
            note.append(t_("₹{a} of this basket is expected to sit unsold or expire (vs ₹{b} now).", a=f"{after['exposure']:,.0f}", b=f"{base['exposure']:,.0f}"))
            note.append(t_("Cash-out risk goes {a} -> {b}; worst-case gap ₹{c}.", a=f"{base['p_cashout']:.0%}", b=f"{after['p_cashout']:.0%}", c=f"{after['car']:,.0f}"))
            alt_pack = dict(label=t_("Negotiate: buy only ₹{s} of fast movers at the same {d} off", s=f"{alt_spend:,.0f}", d=f"{disc:.0%}"), items=alt_items, metrics=s.metrics(alt))
        else:
            if t == "supplier_demand":  # surprise: supplier wants money `day` days out and collections slip
                kw = dict(extra=[(int(a.get("day", 1)), float(a["amount"]))], delay=int(a.get("delay_days", 10)))
                note.append(t_("₹{amt} due in {day} day(s); collections slip by {delay} days.", amt=f"{a['amount']:,.0f}", day=a.get("day", 1), delay=kw["delay"]))
            elif t == "withdraw": kw = dict(withdraw=float(a["amount"]))
            elif t == "clear":  # markdown to move a slow SKU: demand rises with elasticity
                i = s.NAMES.index(a["sku"]); d = float(a["discount"]); mu2 = s.mu.copy(); mu2[:, i] *= (1 - d) ** -sh.el[i]
                pr = sh.price().copy(); pr[i] *= 1 - d
                after, kw = s.sim(s.orders(base_dec), H=30, mu=mu2, price=pr), None
            if kw is not None:
                after = s.sim(s.orders(base_dec), H=30, **kw)  # carry on as planned
                over = [r for r in receivables(sh) if r["overdue"]]; push = .4 * sum(r["amount"] for r in over)
                if t == "supplier_demand":  # recovery: spend only what cash allows after the shock, push overdue udhaar
                    dues = sum(p[1] for p in sh.pay if p[0] - sh.day <= 7) + sum(x for _, x in kw["extra"])
                    rdec = s.decide(budget=max(0., sh.cash - dues - 3 * sum(sh.opex_on(sh.day + 1))), **kw)
                    alt = s.sim(s.orders(rdec), H=30, collect_now=push, lean=.6, **kw)
                    freed = sum(o["cost"] for o in s.orders(base_dec)) - sum(o["cost"] for o in s.orders(rdec))
                    cut = [s.NAMES[i] for i in base_dec["basket"] if i not in rdec["basket"]]
                    parts = ([t_("spend ₹{freed} less on stock today (defer {cut})", freed=f"{freed:,.0f}", cut=", ".join(cut[:4])) if cut else t_("spend ₹{freed} less on stock today", freed=f"{freed:,.0f}")] if freed > 0 else [])
                    parts.append(t_("restock about 40% leaner this month"))
                    if over: parts.append(t_("chase ₹{push} of the ₹{tot} overdue credit this week", push=f"{push:,.0f}", tot=f"{sum(r['amount'] for r in over):,.0f}"))
                    alt_pack = dict(label=t_("Recovery plan: {parts}", parts=", ".join(parts)),
                                    items=s.items(rdec["basket"]), metrics=s.metrics(alt), liquidity_preserved=round(max(freed, 0) + push))
                else: alt_pack = None
            else: alt_pack = None
        res = dict(before=s.metrics(base), after=s.metrics(after), notes=note, alternative=alt_pack)
        res["delta"] = {k: res["after"][k] - res["before"][k] for k in res["before"]}
        if t == "supplier_demand": res["verdict"] = "at-risk" if after["p_cashout"] > .10 else "ok"
        else: res["verdict"] = "no-go" if after["p_cashout"] > base["p_cashout"] + .05 or after["profit"] < base["profit"] else "go"
        if alt_pack and res["verdict"] in ("no-go", "at-risk"): res["recommend"] = alt_pack["label"]
        return res


class Engine:
    """The policy under test: forecast -> optimise -> check cash-at-risk -> order. Refits weekly, reviews every 2 days."""
    def __init__(s): s.fc, s.last = None, -99

    def __call__(s, shop):
        t = shop.day
        if t < 14: return baseline(shop)
        if s.fc is None or t - s.last >= 7:
            s.fc, s.last = fit(shop), t
            cp = customer_params(shop)
            for c in range(len(shop.limit)): shop.limit[c] = credit_limit(shop, c, cp)["limit"] or 0.  # weekly credit review
        adv = Advisor(shop, s.fc); o = shop.offers.get(t)
        if t % 2: o = None  # odd days: only the daily-reviewed dairy line
        dec = adv.decide(offer=o, only=None if t % 2 == 0 else [u for u in range(len(shop.suppliers)) if shop.review[u] == 1])
        sch = dec.get("scheme")
        if sch: shop.order(sch["sup"], sch["basket"], scheme=True)
        for sup in {int(shop.sup[i]) for i in dec["basket"]}:
            shop.order(sup, {i: q for i, q in dec["basket"].items() if shop.sup[i] == sup})
