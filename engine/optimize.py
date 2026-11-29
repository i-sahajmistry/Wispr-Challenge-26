"""Cash-constrained purchase optimizer.

Each extra unit of a SKU has a marginal expected value (newsvendor-style, concave in quantity):
    v = margin * P(sold within horizon)  -  P(leftover) * carrying cost  -  P(expires/dead) * write-off
Because v falls with every unit, greedy by v-per-rupee solves the budgeted problem optimally up to one unit's
value (the fractional-knapsack bound; cross-checked against an MILP in tests). Supplier MOQs and schemes break concavity, so they are handled as discrete options."""
import numpy as np
from scipy.stats import nbinom

R, TAU, GOODWILL, EXPW = .001, 14, .25, 3.5
ESSENTIAL_X = 4  # an essential's stock-out costs ~4x the goodwill of an ordinary line (milk, atta: customers go elsewhere)  # cost of capital/day, days a leftover unit is carried, repeat-customer loss on a stockout, expiry-risk weight


def increments(shop, fc, mu, h=None, disc=None, only=None):
    disc = disc or {}
    S, SUP, SHELF, pack = shop.n, shop.sup, shop.shelf, shop.pack
    pos0, price, cost = shop.onhand() + shop.onorder(), shop.price(), shop.cost()
    inc = dict(sku=[], v=[], c=[], k=[]); info = {}
    for sup in range(len(shop.suppliers)):
        ix = [i for i in range(S) if SUP[i] == sup and (only is None or sup in only)]
        if not ix: continue
        L = shop.lead_est(sup); HZ = int(np.ceil(L)) + (h or shop.review[sup])  # days between orders for this supplier
        n, p, M = fc.window(mu, 0, HZ); nl, pl, _ = fc.window(mu, 0, int(np.ceil(L)))
        for i in ix:
            he = int(min((SHELF[i] if SHELF[i] else 60) + L, 60))
            nE, pE, _ = fc.window(mu, 0, he)
            pk = max(1, int(round(pack[i])))
            xmax = int(max(0, nbinom.ppf(.995, n[i], p[i]) - pos0[i] + 1)); xmax = -(-xmax // pk) * pk  # whole packs
            c = cost[i] * (1 - disc.get(sup, 0)); m = price[i] - c
            gw = GOODWILL * (ESSENTIAL_X if shop.essential[i] else 1)
            pos = pos0[i] + np.arange(xmax)
            Sx = nbinom.sf(pos, n[i], p[i]); E = nbinom.cdf(pos, nE[i], pE[i])
            v = m * (1 + gw) * Sx - (1 - Sx) * c * R * TAU - E * c * (0 if SHELF[i] else .3)
            if SHELF[i]: v = v - EXPW * E * c  # perishables: a unit that expires is a full write-off
            v = v.reshape(-1, pk).sum(1)  # one increment = one pack; sums of decreasing unit values stay decreasing
            inc["sku"].append(np.full(len(v), i)); inc["v"].append(v); inc["c"].append(np.full(len(v), c * pk)); inc["k"].append(np.arange(len(v)))
            info[i] = dict(pos=float(pos0[i]), mean=float(M[i] / HZ), cover=float(pos0[i] / max(M[i] / HZ, 1e-6)),
                           p_out=float(nbinom.sf(shop.onhand()[i], nl[i], pl[i])))  # P(stock-out before delivery lands)
    inc = {k: np.concatenate(v) if v else np.zeros(0) for k, v in inc.items()}
    inc["sku"], inc["k"] = inc["sku"].astype(int), inc["k"].astype(int); inc["info"] = info; inc["n"] = S; inc["pack"] = [max(1, int(round(x))) for x in pack]
    return inc


def greedy(inc, budget):
    S = inc.get("n") or int(inc["sku"].max()) + 1
    take, closed, spent = np.zeros(S, int), np.zeros(S, bool), 0.
    for ix in np.argsort(-inc["v"] / np.maximum(inc["c"], 1e-9), kind="stable"):
        if inc["v"][ix] <= 0: break
        i, c = inc["sku"][ix], inc["c"][ix]
        if closed[i]: continue
        if spent + c > budget: closed[i] = True; continue
        take[i] += 1; spent += c
    return take


def moq_fix(shop, inc, take, budget):
    """Suppliers below MOQ: top up with the best remaining units if stock-out is imminent or the basket still pays; else drop."""
    take = take.copy(); ratio = inc["v"] / np.maximum(inc["c"], 1e-9)
    unit = {int(i): float(inc["c"][inc["sku"] == i][0]) for i in np.unique(inc["sku"])}
    grand = sum(take[i] * unit[i] for i in unit)  # money already committed across ALL suppliers
    SUP = shop.sup
    for sup in range(len(shop.suppliers)):
        ix = np.where(SUP == sup)[0]; tot = float(sum(take[i] * inc["c"][inc["sku"] == i][0] for i in ix if take[i]))
        need = shop.moq(sup) - tot
        if tot <= 0 or need <= 0: continue
        urgent = any(inc["info"][i]["p_out"] > .3 for i in ix if take[i] and i in inc["info"])
        extra, gain, spent, k = [], 0., 0., take.copy()
        for j in np.argsort(-ratio, kind="stable"):
            i = inc["sku"][j]
            if SUP[i] != sup: continue
            nth = sum(1 for e in extra if e == i) + take[i]
            if inc["k"][j] != nth: continue  # keep per-SKU prefix order
            extra.append(i); gain += inc["v"][j]; spent += inc["c"][j]
            if spent >= need: break
        base = sum(inc["v"][inc["sku"] == i][:take[i]].sum() for i in ix)
        if spent >= need and (urgent or base + gain > 0) and grand + spent <= budget + 1e-6:
            for e in extra: take[e] += 1
            grand += spent
        else: grand -= tot; take[ix] = 0
    return take


def plan(shop, fc, mu, budget=np.inf, inc=None, **kw):
    inc = inc or increments(shop, fc, mu, **kw)
    take = moq_fix(shop, inc, greedy(inc, budget), budget)
    gain = sum(float(inc["v"][inc["sku"] == i][:take[i]].sum()) for i in np.where(take)[0])
    spend = sum(float(inc["c"][inc["sku"] == i][0]) * take[i] for i in np.where(take)[0])
    return dict(basket={int(i): int(take[i]) * inc["pack"][i] for i in np.where(take)[0]}, spend=spend, gain=gain, inc=inc)


def scheme_value(shop, fc, mu, sup, minval, disc, budget=np.inf, h=None):
    """Accept 'buy >= minval from supplier at disc% off'? Compare best plain basket vs best basket forced to meet the scheme."""
    A = plan(shop, fc, mu, budget, h=h, only=[sup])
    inc = increments(shop, fc, mu, h=h, disc={sup: disc}, only=[sup])
    take = greedy(inc, budget); ratio = inc["v"] / np.maximum(inc["c"], 1e-9)
    spend = sum(float(inc["c"][inc["sku"] == i][0]) * take[i] for i in np.where(take)[0])
    for j in np.argsort(-ratio, kind="stable"):  # force-fill to the minimum with the least-bad units
        if spend >= minval: break
        i = inc["sku"][j]
        if inc["k"][j] == take[i]: take[i] += 1; spend += inc["c"][j]
    gainB = sum(float(inc["v"][inc["sku"] == i][:take[i]].sum()) for i in np.where(take)[0])
    return dict(accept=spend >= minval and spend <= budget and gainB > A["gain"], gain_plain=A["gain"], gain_scheme=gainB,
                spend_plain=A["spend"], spend_scheme=spend, basket={int(i): int(take[i]) * inc["pack"][i] for i in np.where(take)[0]})
