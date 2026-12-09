// Values are in minor units (cents, paise, ...). `rounding` is the smallest cash step.
export const DENOMINATIONS = {
    AED: { coins: [25, 50, 100], notes: [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000], rounding: 25 },
    AUD: { coins: [5, 10, 20, 50, 100, 200], notes: [500, 1000, 2000, 5000, 10000], rounding: 5 },
    BRL: { coins: [5, 10, 25, 50, 100], notes: [200, 500, 1000, 2000, 5000, 10000, 20000], rounding: 5 },
    CAD: { coins: [5, 10, 25, 100, 200], notes: [500, 1000, 2000, 5000, 10000], rounding: 5 },
    CHF: { coins: [5, 10, 20, 50, 100, 200, 500], notes: [1000, 2000, 5000, 10000, 20000, 100000], rounding: 5 },
    CNY: { coins: [10, 50, 100], notes: [500, 1000, 2000, 5000, 10000], rounding: 10 },
    EGP: { coins: [25, 50, 100], notes: [500, 1000, 2000, 5000, 10000, 20000], rounding: 25 },
    EUR: { coins: [1, 2, 5, 10, 20, 50, 100, 200], notes: [500, 1000, 2000, 5000, 10000, 20000], rounding: 1 },
    GBP: { coins: [1, 2, 5, 10, 20, 50, 100, 200], notes: [500, 1000, 2000, 5000], rounding: 1 },
    GHS: { coins: [10, 20, 50, 100], notes: [200, 500, 1000, 2000, 5000, 10000, 20000], rounding: 10 },
    INR: { coins: [100, 200, 500, 1000, 2000], notes: [1000, 2000, 5000, 10000, 20000, 50000], rounding: 100 },
    JPY: { coins: [1, 5, 10, 50, 100, 500], notes: [1000, 5000, 10000], rounding: 1 },
    KES: { coins: [100, 500, 1000, 2000], notes: [5000, 10000, 20000, 50000, 100000], rounding: 100 },
    KRW: { coins: [10, 50, 100, 500], notes: [1000, 5000, 10000, 50000], rounding: 10 },
    MXN: { coins: [10, 20, 50, 100, 200, 500, 1000, 2000], notes: [5000, 10000, 20000, 50000, 100000], rounding: 10 },
    NGN: { coins: [50, 100, 200], notes: [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000], rounding: 50 },
    PHP: { coins: [1, 5, 25, 100, 500, 1000, 2000], notes: [5000, 10000, 20000, 50000, 100000], rounding: 1 },
    SGD: { coins: [5, 10, 20, 50, 100], notes: [200, 500, 1000, 5000, 10000], rounding: 5 },
    THB: { coins: [25, 50, 100, 200, 500, 1000], notes: [2000, 5000, 10000, 50000, 100000], rounding: 25 },
    USD: { coins: [1, 5, 10, 25], notes: [100, 500, 1000, 2000, 5000, 10000], rounding: 1 },
    ZAR: { coins: [10, 20, 50, 100, 200, 500], notes: [1000, 2000, 5000, 10000, 20000], rounding: 10 },
};

// ISO 4217 minor units that differ from the usual two decimal places.
const ZERO_DECIMALS = new Set([
    "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);
const THREE_DECIMALS = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

export function decimals(code) {
    if (ZERO_DECIMALS.has(code)) {
        return 0;
    }
    return THREE_DECIMALS.has(code) ? 3 : 2;
}

export function toUnits(amount, code) {
    const scaled = amount * 10 ** decimals(code);
    const units = Math.round(scaled);
    if (Math.abs(scaled - units) > 1e-6) {
        throw new RangeError(`${code} amounts can have at most ${decimals(code)} decimal places.`);
    }
    return units;
}

export function toAmount(units, code) {
    return units / 10 ** decimals(code);
}

export function roundCash(units, code) {
    const step = DENOMINATIONS[code]?.rounding ?? 1;
    return Math.floor((units + Math.floor(step / 2)) / step) * step;
}

export function breakdown(units, code) {
    const money = DENOMINATIONS[code];
    const values = [...new Set([...money.notes, ...money.coins])].sort((a, b) => b - a);
    const pieces = [];
    for (const value of values) {
        const count = Math.floor(units / value);
        if (count) {
            pieces.push({ value, count, kind: money.notes.includes(value) ? "note" : "coin" });
            units -= count * value;
        }
    }
    return pieces;
}

// Smallest overpayment first, then fewest pieces. `states` maps each running total
// below the price to the fewest pieces that reach it.
export function pickPayment(price, wallet) {
    let states = new Map([[0, {}]]);
    let best = null;
    const size = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);
    for (const value of Object.keys(wallet).map(Number).sort((a, b) => b - a)) {
        const next = new Map();
        for (const [total, counts] of states) {
            for (let n = 0; n <= wallet[value]; n++) {
                const reached = total + n * value;
                const chosen = n ? { ...counts, [value]: n } : counts;
                if (reached >= price) {
                    const key = [reached - price, size(chosen)];
                    if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && key[1] < best.key[1])) {
                        best = { key, chosen };
                    }
                    break;
                }
                const kept = next.get(reached);
                if (!kept || size(chosen) < size(kept)) {
                    next.set(reached, chosen);
                }
            }
        }
        states = next;
    }
    return best?.chosen ?? null;
}
