"""Cash-at-Risk engine: Monte Carlo of the shop's cash over the next H days.

Stochastic: store-wide traffic shock, per-SKU NB demand capped by stock (so purchasing decisions change
sales), and every outstanding udhaar repaid on its own customer's lognormal lag with default risk.
Deterministic: supplier dues, rent/salary/electricity, household draw. Same seed => same demand draws, so
two plans compared with the same seed differ only by the plan (common random numbers)."""
import numpy as np
from scipy.special import ndtr, ndtri


def customer_params(shop):
    """Shrunk per-customer repayment model: (mu_log_lag, sd, p_default)."""
    ll = [np.log(max(l, 1)) for L in shop.lags for l in L]
    gm, sd = (np.mean(ll), np.clip(np.std(ll), .3, .8)) if len(ll) >= 8 else (np.log(12), .5)
    mu, pd = np.empty(len(shop.lags)), np.empty(len(shop.lags))
    for c, L in enumerate(shop.lags):
        n = len(L); mu[c] = (np.sum(np.log(np.maximum(L, 1))) + 3 * gm) / (n + 3)
        # assumption: chronically slow payers default more -> prior default rate scales with lateness; data (defaults) overrides it
        prior = np.clip(.02 * np.exp(2 * (mu[c] - np.log(12))), .01, .3)
        pd[c] = (shop.defaults[c] + 25 * prior) / (n + shop.defaults[c] + 25)
    return mu, float(sd), pd


def as_plan(shop, basket, disc=0.):
    """{sku: qty} -> per-supplier orders with cost, expected arrival and payment offsets."""
    out, c = [], shop.cost()
    for sup in sorted({int(shop.sup[i]) for i in basket}):
        items = {i: q for i, q in basket.items() if shop.sup[i] == sup and q > 0}
        if items: out.append(dict(sup=sup, items=items, disc=disc, cost=sum(q * c[i] * (1 - disc) for i, q in items.items()),
                                  arrive=max(1, int(np.ceil(shop.lead_est(sup)))), pay=shop.suppliers[sup][1]))
    return out


def mc(shop, fc, mu, plan=(), H=21, P=300, seed=0, withdraw=0., extra=(), delay=0, price=None, cost=None, collect_now=0., lean=1.):
    """mu (>=H+6,S) expected daily demand from today. extra: [(offset, amount)] additional outflows.
    After today's plan the shop keeps restocking with a base-stock rule (cover = lead + 2 days), so plans are compared on
    what they change, not on a shop that never buys again."""
    rng, t0, S = np.random.default_rng(seed), shop.day, shop.n
    SUP, SHELF, SUPPLIERS = shop.sup, shop.shelf, shop.suppliers
    price = shop.price() if price is None else price; cost = shop.cost() if cost is None else cost
    arr = np.zeros((H + 1, S)); out = np.zeros((H + 1,)); now = float(withdraw); saving, qplan = np.zeros(S), np.zeros(S)
    pipe_now = shop.onorder()
    for o in shop.pipe:
        if 0 <= o[0] - t0 <= H: arr[o[0] - t0, o[1]] += o[2]
    for o in plan:
        for i, q in o["items"].items():
            if o["arrive"] <= H: arr[o["arrive"], i] += q
            saving[i] += q * cost[i] * o.get("disc", 0.); qplan[i] += q
        if o["pay"] == 0: now += o["cost"]
        elif o["pay"] <= H: out[o["pay"]] += o["cost"]
    for p in shop.pay: out[min(max(p[0] - t0, 1), H)] += p[1]  # overdue dues are retried tomorrow
    for off, a in extra: out[min(max(off, 1), H)] += a
    for t in range(1, H + 1): ox, dr = shop.opex_on(t0 + t); out[t] += ox + dr
    sc = getattr(fc, "sc", .05); kk = 1 / np.maximum(1 / fc.k - sc ** 2, 1e-3)  # k already contains the common shock
    lam = mu[None, :H] * np.exp(rng.normal(-sc ** 2 / 2, sc, (P, H, 1)))
    D = rng.negative_binomial(kk, kk / (kk + lam))
    LD = np.array([max(1, int(np.ceil(shop.lead_est(int(u))))) for u in SUP]); cd = np.array([SUPPLIERS[int(u)][1] for u in SUP])
    on, pend = np.tile(shop.onhand(), (P, 1)), np.tile(arr.sum(0) + 0., (P, 1))
    rep = np.zeros((P, H + 6, S)); pay = np.zeros((P, H + 8)); sales = np.zeros((P, H, S)); first = np.zeros(S)
    for t in range(H):
        a = arr[t] + rep[:, t]; on = on + a; pend = pend - a
        s_ = np.minimum(D[:, t], on); on = on - s_; sales[:, t] = s_
        if t == 0: continue  # today's buying is the plan itself
        target = mu[t:t + 2 + LD.max(), :].cumsum(0)[(2 + LD - 1).clip(0), np.arange(S)]  # demand over lead + 2 days, per SKU
        o_ = np.maximum(lean * target - on - pend, 0)  # lean < 1: owner restocks only part of the usual cover
        for ld in np.unique(LD):
            m = LD == ld
            if t + ld < H + 6: rep[:, t + ld, m] += o_[:, m]
        pend = pend + o_
        spend = (o_ * cost)
        for c_ in np.unique(cd):
            m = cd == c_; pay[:, min(t + c_, H + 7)] += spend[:, m].sum(1)
    pay = pay[:, :H + 1].copy()
    unmet = D - sales
    rev, gp = (sales * price).sum(2), (sales * (price - cost)).sum(2)
    # --- receivables: existing (conditional on age) + new credit sales ---
    cmu, sd, pd = customer_params(shop)
    coll = np.zeros((P, H + 1))
    if shop.recv:
        c = np.array([r[2] for r in shop.recv]); amt = np.array([r[1] for r in shop.recv]); age = np.maximum(t0 - np.array([r[3] for r in shop.recv]), 1)
        F = ndtr((np.log(age) - cmu[c]) / sd)
        lag = np.exp(cmu[c] + sd * ndtri(np.clip(F + (1 - F) * rng.random((P, len(c))), 1e-6, 1 - 1e-6)))
        pdc = pd[c] / (pd[c] + (1 - pd[c]) * np.maximum(1 - F, 1e-3))  # P(default | still unpaid at this age)
        off = np.ceil(lag - age).astype(int).clip(1) + delay
        off = np.where(rng.random((P, len(c))) < pdc, H, np.minimum(off, H))
        np.add.at(coll, (np.repeat(np.arange(P), len(c)), off.ravel()), np.tile(amt, P))
    cr = shop.cum["credit"] / max(shop.cum["rev"], 1)
    # No customers on file yet (a new shop that only has walk-ins): the same priors the per-customer model shrinks towards.
    cmu_m, pd_m = (cmu.mean(), pd.mean()) if len(cmu) else (np.log(12), .02)
    lag = np.maximum(1, np.exp(cmu_m + sd * rng.normal(size=(P, H)))).round().astype(int) + delay
    off = np.where(rng.random((P, H)) < pd_m, H, np.minimum(np.arange(H) + lag, H))
    np.add.at(coll, (np.repeat(np.arange(P), H), off.ravel()), (rev * cr).ravel())
    if collect_now and H > 2: coll[:, 2] += collect_now * (rng.random(P) < .7)  # a collection drive lands ~70% of the time
    coll = coll[:, :H]; cash_in = rev * (1 - cr)
    outs = out[None, :H] + pay[:, :H]  # day-t morning outflows (day 0 is already settled)
    morning = shop.cash - now + np.cumsum(coll - outs, 1) + np.concatenate([np.zeros((P, 1)), np.cumsum(cash_in, 1)[:, :-1]], 1)
    end = morning + cash_in
    low = np.minimum(morning, end).min(1)
    inv = on  # inventory at horizon end (units)
    cover = np.where(np.array(SHELF) > 0, SHELF, 30) * mu[:H].mean(0)
    salv = np.where(np.array(SHELF) > 0, 0., .7)
    expo = (np.maximum(inv - cover, 0) * cost * (1 - salv)).sum(1)
    interest = .001 * np.maximum(-end, 0).sum(1)
    carry = .001 * H * (inv * cost).sum(1)
    sold_plan = np.clip(sales.sum((0, 1)) / P - (shop.onhand() + pipe_now), 0, None)  # units sold beyond existing stock came from today's plan
    disc_gain = float((saving * np.clip(sold_plan / np.maximum(qplan, 1), 0, 1)).sum())
    top = np.argsort(-(mu[:H].sum(0) * (price - cost)))[:5]
    so = sales[:, :7][:, :, top].sum((1, 2)) < .9 * np.maximum(D[:, :7][:, :, top].sum((1, 2)), 1)  # top-5 earners' 7-day fill rate under 90%
    return dict(low=low, end=end, p_cashout=float((low < 0).mean()), car=float(max(0, -np.quantile(low, .05))),
                safe_draw=float(max(0, np.quantile(low, .05))), gp=float(gp.sum(1).mean()), exposure=float(expo.mean()),
                interest=float(interest.mean()), profit=float((gp.sum(1) - expo - interest - carry).mean() + disc_gain),
                lost=float((unmet[:, :7] * (price - cost)).sum((1, 2)).mean()), p_stockout=float(so.mean()), p_bad=float(((low < 0) | so).mean()),
                path={q: np.quantile(end, q / 100, axis=0) for q in (10, 50, 90)}, p_short=(end < 0).mean(0), inv_value=float((inv * cost).sum(1).mean()))


def receivables(shop):
    """Outstanding udhaar by customer, flagged overdue when older than the customer's own 75th-pct repayment lag."""
    cmu, sd, pd = customer_params(shop); out = {}
    for r in shop.recv:
        d = out.setdefault(r[2], dict(customer=shop.cust[r[2]], amount=0., age=0, usual=round(float(np.exp(cmu[r[2]] + .67 * sd))), pd=round(float(pd[r[2]]), 3)))
        d["amount"] += r[1]; d["age"] = max(d["age"], shop.day - r[3])
    for d in out.values(): d["overdue"] = d["age"] > d["usual"]
    return sorted(out.values(), key=lambda d: -d["amount"])


def credit_limit(shop, c, params=None):
    """Max udhaar exposure for customer c: per-Rs expected profit of lending, then a loss budget of 3 days' gross profit."""
    cmu, sd, pd = params or customer_params(shop)
    m = 1 - shop.cum["cogs"] / max(shop.cum["rev"], 1)
    lag = np.exp(cmu[c] + sd ** 2 / 2)
    ev = m * (1 - pd[c]) - pd[c] * (1 - m) - .001 * lag * (1 - m)  # margin if repaid - cost lost if not - financing
    gp_day = m * shop.cum["rev"] / max(shop.day, 1)
    # ponytail: heuristic -- lend only what one default would cost <= one day's gross profit; calibrate on real portfolio losses
    lim = 0. if ev <= 0 else min(5000., .5 * gp_day / max(pd[c] * (1 - m), 1e-3))
    return dict(customer=shop.cust[c], p_default=round(float(pd[c]), 3), expected_profit_per_rupee=round(float(ev), 4),
                limit=round(float(lim) / 500) * 500)
