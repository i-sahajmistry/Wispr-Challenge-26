"""Demand model: per-SKU Poisson GLM (calendar + festival, recency-weighted, fitted by batched IRLS),
EM correction for stockout-censored days, TSB for intermittent SKUs, NB predictive distribution
with a per-SKU dispersion estimated from residuals."""
import numpy as np
from scipy.stats import nbinom


def feats(dow, dom, fw):
    return np.column_stack([np.ones(len(dow))] + [dow == d for d in range(1, 7)] + [dom <= 7, fw]).astype(float)


class Forecaster:
    def __init__(s, half_life=90, window=240, lvl=.08):
        s.hl, s.win, s.lvl = half_life, window, lvl

    def fit(s, X, y, cens):
        """X (T,F) calendar features, y (T,S) observed sales, cens (T,S) True where a stockout hid demand."""
        X, y, cens = X[-s.win:], y[-s.win:].astype(float), cens[-s.win:]
        T, F = X.shape; S = y.shape[1]
        # Under 3 weeks of history can't separate weekday/festival effects from noise (and stock-out days leave
        # almost nothing uncensored): fit a plain level, calendar terms stay at zero until there is data for them.
        if T < 21: X = np.column_stack([X[:, :1], np.zeros((T, F - 1))])
        w0 = (.5 ** ((T - 1 - np.arange(T)) / s.hl))[:, None]
        b, yy, ok = np.zeros((S, F)), y.copy(), ~cens
        b[:, 0] = np.log(y.mean(0) + .1)
        k = np.full(S, 8.)
        for _ in range(5):  # EM: replace censored y by E[D | D >= y] under the current NB fit
            for _ in range(6):  # IRLS
                eta = np.clip(X @ b.T, -8, 6); mu = np.exp(eta)
                W = mu * w0
                A = np.einsum('tf,ts,tg->sfg', X, W, X) + 1e-3 * np.eye(F)
                b = np.linalg.solve(A, np.einsum('tf,ts->sf', X, W * (eta + (yy - mu) / mu))[..., None])[..., 0]
            mu = np.exp(np.clip(X @ b.T, -8, 6))
            a = (w0 * ok * ((y - mu) ** 2 - mu)).sum(0) / np.maximum((w0 * ok * mu ** 2).sum(0), 1e-9)
            k = np.clip(1 / np.maximum(a, 1e-3), 1.5, 200)  # NB dispersion: Pearson moments on uncensored days
            p = k / (k + mu)
            tail = mu * nbinom.sf(y - 2, k + 1, p) / np.maximum(nbinom.sf(y - 1, k, p), 1e-12)  # size-biased NB identity
            yy = np.where(cens, np.where(y >= 1, tail, mu), y)
        s.k = k
        # intermittent SKUs (rare sales): TSB level (prob of demand x size), censored days skipped
        s.inter = y[-60:].mean(0) < .6
        s.lam = np.zeros(S)
        for j in np.where(s.inter)[0]:
            p, z = .3, 1.
            for t in range(T):
                if cens[t, j] and y[t, j] == 0: continue
                p += .05 * ((y[t, j] > 0) - p)
                if y[t, j] > 0: z += .1 * (y[t, j] - z)
            s.lam[j] = p * z
        s.b = b
        fast = ~s.inter
        s.pool = b[fast].mean(0) if fast.any() else b.mean(0)
        # common (store-wide) shock: mean pairwise residual covariance among fast SKUs
        big = np.where(fast & (mu[-60:].mean(0) > 4))[0]
        r = ((y - mu) / mu)[:, big][ok[:, big].all(1)] if len(big) > 2 else np.zeros((0, 0))
        if len(r) > 20:
            C = np.cov(r.T); s.sc = float(np.sqrt(max((C.sum() - np.trace(C)) / (len(big) * (len(big) - 1)), 0)))
        else: s.sc = .05
        s.sc = min(s.sc, .2)
        return s

    def mu(s, Xf):
        """(H,S) expected daily demand for future feature rows Xf."""
        m = np.exp(np.clip(Xf @ s.b.T, -8, 6))
        cal = np.exp(Xf @ s.pool - s.pool[0])
        return np.where(s.inter, s.lam * cal[:, None], m)

    @staticmethod
    def nb(M, V):
        """NB (n,p) from mean and variance (V > M)."""
        n = M ** 2 / np.maximum(V - M, 1e-9)
        return n, n / (n + M)

    def window(s, mu, a, b):
        """Distribution of total demand on days [a,b) of a (H,S) mean path -> scipy-ready (n,p), mean."""
        seg = mu[a:b]; M = np.maximum(seg.sum(0), 1e-6)
        n, p = s.nb(M, M + (seg ** 2).sum(0) / s.k + (s.lvl * M) ** 2)  # + level (parameter) uncertainty
        return n, p, M

    def quantile(s, mu, a, b, q):
        n, p, _ = s.window(mu, a, b)
        return nbinom.ppf(q, n, p)
