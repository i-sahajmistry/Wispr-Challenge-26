"""Backtest: shopkeeper heuristic vs Dukaan CFO engine on identical simulated demand.
   python backtest.py [--quick] [--seeds 1,2,3,4] [--out results]
Both policies share a 60-day warm-up under the heuristic, then run 365 days on the same demand, customers and supplier draws."""
import argparse, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from engine.sim import Shop, ARCH, SHOCKS, baseline, run, SUP, NAMES, S
from engine.advisor import Engine
from engine.forecast import Forecaster, feats

CAPITAL_COST = .18  # annual cost of capital charged on average inventory + udhaar (what the money could earn / cost to borrow)


def measure(shop, a):
    b, days = shop.snap(), shop.day - a["day"]; m = days / 30.4
    c = {k: b["cum"][k] - a["cum"][k] for k in a["cum"]}
    profit = c["rev"] - c["cogs"] - c["expired"] - c["baddebt"] - c["opex"] - c["int"] - c["fee"]
    assert abs((b["eq"] - a["eq"]) - (profit - c["draw"])) < 1e-6 * c["rev"], "ledger invariant broken"
    log = shop.log[a["day"]:]; cap = float(np.mean([l["inv"] + l["recv"] for l in log]))
    return dict(profit=profit / m, econ=(profit - CAPITAL_COST * cap * days / 365) / m, capital=cap, lost=c["lost"] / m, expired=c["expired"] / m,
                baddebt=c["baddebt"] / m, fin=(c["int"] + c["fee"]) / m, cashout=b["cashout"] - a["cashout"], crunch=b["crunch"] - a["crunch"],
                service=c["rev"] / (c["rev"] + c["lost"] / .13), end_cash=shop.cash)


def one(job):
    arch, seed, shock = job; out = {}
    for name, pol in (("baseline", baseline), ("engine", Engine())):
        s = Shop(arch, seed, shock); run(s, baseline, s.warm); a = s.snap(); run(s, pol); out[name] = measure(s, a)
    return job, out


def forecast_eval(arch="mid", seed=1, H=7):
    """Rolling-origin 7-day-ahead accuracy against TRUE demand, using only censored history (what a shop really sees)."""
    s = Shop(arch, seed); run(s, baseline, 260); X = feats(s.dow, s.dom, s.fw); f = Forecaster()
    R = {k: [] for k in ("engine", "last 7d avg", "last 28d avg")}; A, cov = [], []
    for t in range(100, 250, 7):
        f.fit(X[:t], s.sales[:t], s.cens[:t]); mu = f.mu(X[t:t + H]); A.append(s.D[t:t + H].sum(0))
        R["engine"].append(mu.sum(0)); R["last 7d avg"].append(s.sales[t - 7:t].sum(0)); R["last 28d avg"].append(s.sales[t - 28:t].sum(0) / 4)
        cov.append((A[-1] >= f.quantile(mu, 0, H, .1)) & (A[-1] <= f.quantile(mu, 0, H, .9)))
    A = np.array(A)
    return {k: dict(wape=float(np.abs(np.array(v) - A).sum() / A.sum()), bias=float((np.sum(v) - A.sum()) / A.sum())) for k, v in R.items()} | {"coverage80": float(np.mean(cov))}


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--quick", action="store_true"); ap.add_argument("--seeds", default="1,2,3,4"); ap.add_argument("--out", default="results")
    ap.add_argument("--arch"); ap.add_argument("--shocks")
    a = ap.parse_args(); seeds = [int(x) for x in a.seeds.split(",")]
    archs = a.arch.split(",") if a.arch else (["mid", "credit_heavy"] if a.quick else list(ARCH))
    shocks = [None] + (a.shocks.split(",") if a.shocks else (["supplier_shock", "default_wave"] if a.quick else SHOCKS))
    jobs = [(x, sd, sh) for x in archs for sh in shocks for sd in seeds]
    with ProcessPoolExecutor(os.cpu_count()) as ex: res = dict(ex.map(one, jobs))
    rows = {}
    for (x, sd, sh), r in res.items():
        d = rows.setdefault((x, sh or "normal"), [])
        d.append({m: r["engine"][m] - r["baseline"][m] for m in r["engine"]} | {f"b_{m}": r["baseline"][m] for m in r["baseline"]} | {f"e_{m}": r["engine"][m] for m in r["engine"]})
    def agg(ds, k): v = np.array([d[k] for d in ds]); return v.mean(), 1.96 * v.std(ddof=1) / np.sqrt(len(v)) if len(v) > 1 else 0.
    lines = ["| store | scenario | baseline profit/mo | engine profit/mo | gain/mo (95% CI) | gain after capital cost | lost sales/mo | cash-out days (base->eng) | wins |", "|---|---|---|---|---|---|---|---|---|"]
    table = []
    for (x, sh), ds in rows.items():
        g, ci = agg(ds, "profit"); ge, _ = agg(ds, "econ"); l, _ = agg(ds, "lost")
        row = dict(store=x, scenario=sh, base=agg(ds, "b_profit")[0], eng=agg(ds, "e_profit")[0], gain=g, ci=ci, gain_econ=ge, lost_delta=l,
                   cashout_base=agg(ds, "b_cashout")[0], cashout_eng=agg(ds, "e_cashout")[0], wins=int(sum(d["profit"] > 0 for d in ds)), n=len(ds), rows=ds)
        table.append(row)
        lines.append(f"| {x} | {sh} | {row['base']:,.0f} | {row['eng']:,.0f} | {g:+,.0f} ± {ci:,.0f} | {ge:+,.0f} | {l:+,.0f} | {row['cashout_base']:.0f} -> {row['cashout_eng']:.0f} | {row['wins']}/{row['n']} |")
    allg = np.array([d["profit"] for r in table for d in r["rows"]]); alle = np.array([d["econ"] for r in table for d in r["rows"]])
    fe = forecast_eval()
    summary = dict(mean_gain_per_month=float(allg.mean()), mean_gain_after_capital=float(alle.mean()), win_rate=float((allg > 0).mean()), runs=len(allg), forecast=fe)
    os.makedirs(a.out, exist_ok=True)
    json.dump(dict(summary=summary, table=[{k: v for k, v in r.items() if k != "rows"} for r in table]), open(f"{a.out}/results.json", "w"), indent=1, default=float)
    md = "\n".join(lines) + f"\n\n**Mean gain: Rs{allg.mean():,.0f}/month per shop (Rs{alle.mean():,.0f} after capital cost); engine wins {(allg > 0).mean():.0%} of {len(allg)} paired runs.**\n\nForecast (7-day, vs true demand): " + json.dumps({k: (round(v["wape"], 3) if isinstance(v, dict) else round(v, 3)) for k, v in fe.items()}) + "\n"
    open(f"{a.out}/results.md", "w").write(md); print(md)


if __name__ == "__main__": main()
