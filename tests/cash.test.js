import assert from "node:assert/strict";
import { test } from "node:test";

import { DENOMINATIONS, breakdown, decimals, pickPayment, roundCash, toAmount, toUnits } from "../cash.js";

const total = (pieces) => pieces.reduce((sum, p) => sum + p.value * p.count, 0);

test("every checked currency has notes and coins", () => {
    assert.equal(Object.keys(DENOMINATIONS).length, 21);
    for (const money of Object.values(DENOMINATIONS)) {
        assert.ok(money.notes.length && money.coins.length);
    }
});

test("decimals follow ISO 4217", () => {
    assert.equal(decimals("USD"), 2);
    assert.equal(decimals("JPY"), 0);
    assert.equal(decimals("KWD"), 3);
    assert.equal(decimals("ISK"), 0);
});

test("amounts convert to minor units and back", () => {
    for (const [amount, code, units] of [[20, "INR", 2000], [17.25, "USD", 1725], [500, "JPY", 500], [1.234, "KWD", 1234]]) {
        assert.equal(toUnits(amount, code), units);
        assert.equal(toAmount(units, code), amount);
    }
});

test("too many decimal places is refused", () => {
    assert.throws(() => toUnits(20.5, "JPY"), /JPY amounts can have at most 0 decimal places/);
    assert.throws(() => toUnits(1.005, "USD"), RangeError);
});

test("cash rounding uses the smallest coin in use", () => {
    const cases = [[153, "CAD", 155], [151, "CAD", 150], [8049, "INR", 8000], [8050, "INR", 8100],
        [112, "AED", 100], [113, "AED", 125], [153, "USD", 153], [153, "ISK", 153]];
    for (const [units, code, rounded] of cases) {
        assert.equal(roundCash(units, code), rounded, `${units} ${code}`);
    }
});

test("change breaks down into real notes and coins", () => {
    assert.deepEqual(breakdown(8000, "INR"), [
        { value: 5000, count: 1, kind: "note" },
        { value: 2000, count: 1, kind: "note" },
        { value: 1000, count: 1, kind: "note" },
    ]);
    assert.deepEqual(breakdown(67, "USD").map((p) => [p.value, p.count]), [[25, 2], [10, 1], [5, 1], [1, 2]]);
    assert.deepEqual(breakdown(350, "BRL").map((p) => [p.value, p.kind]), [[200, "note"], [100, "coin"], [50, "coin"]]);
});

test("every rounded amount breaks down exactly", () => {
    for (const code of Object.keys(DENOMINATIONS)) {
        for (const units of [123456, 999, 7]) {
            const amount = roundCash(units, code);
            assert.equal(total(breakdown(amount, code)), amount, code);
        }
    }
});

test("payment prefers the exact amount", () => {
    assert.deepEqual(pickPayment(2000, { 10000: 1, 1000: 1, 500: 3 }), { 1000: 1, 500: 2 });
});

test("payment overpays as little as possible", () => {
    assert.deepEqual(pickPayment(700, { 2000: 1, 1000: 1, 500: 2 }), { 1000: 1 });
});

test("payment without enough cash", () => {
    assert.equal(pickPayment(5000, { 1000: 2 }), null);
});
