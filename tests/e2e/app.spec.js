import { expect, test } from "@playwright/test";

const USD_RATES = { USD: 1, EUR: 0.9, INR: 85, JPY: 150, CAD: 1.4, ISK: 140 };
const FACTS = {
    title: "Indian rupee",
    extract: "The Indian rupee is the official currency of India.",
    content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Indian_rupee" } },
};

function ratesFor(url) {
    const base = url.split("/").pop();
    const rates = Object.fromEntries(Object.entries(USD_RATES).map(([code, rate]) => [code, rate / USD_RATES[base]]));
    return { result: "success", rates };
}

async function mockNetwork(page, { rates = true, facts = FACTS } = {}) {
    await page.route("https://gc.zgo.at/**", (route) => route.abort());
    await page.route("https://open.er-api.com/**", (route) =>
        rates ? route.fulfill({ json: ratesFor(route.request().url()) }) : route.abort());
    await page.route("https://query.wikidata.org/**", (route) =>
        facts ? route.fulfill({ json: { results: { bindings: [{ title: { value: facts.title } }] } } }) : route.abort());
    await page.route("https://en.wikipedia.org/**", (route) => route.fulfill({ json: facts }));
}

async function open(page, currency = "INR", network) {
    await mockNetwork(page, network);
    await page.goto("./");
    await expect(page.locator("#currency option").first()).toBeAttached();
    await page.selectOption("#currency", currency);
}

async function getChange(page, price, paid) {
    await page.fill("#price", String(price));
    await page.fill("#paid", String(paid));
    await page.click("#change-form button");
}

const pieces = (page, id) => page.locator(`${id} .piece`).allInnerTexts();

test("states what it does and who made it", async ({ page }) => {
    await open(page);
    await expect(page.locator(".brand img")).toHaveAttribute("alt", "Another Calculator");
    await expect(page.locator(".intro")).toHaveText("Work out your change when you pay cash in another currency.");
    const owner = page.locator("footer .owner");
    await expect(owner).toHaveText("© 2026 Chima Ozonwoye. All rights reserved.");
    await expect(owner).toHaveAttribute("href", "https://chimaozonwoye.github.io/portfolio/");
});

test("lists every currency the rates service knows", async ({ page }) => {
    await open(page);
    await expect(page.locator("#currency option[value=ISK]")).toBeAttached();
    await expect(page.locator("#currency option")).toHaveCount(22);
});

test("change in rupee notes, priced in the home currency", async ({ page }) => {
    await open(page);
    await getChange(page, 20, 100);
    await expect(page.locator("#change-message")).toHaveText("₹80");
    expect(await pieces(page, "#change-pieces")).toEqual(["₹50", "₹20", "₹10"]);
    await expect(page.locator("#converted")).toHaveText("The price is about $0.24 at today's rate.");
});

test("cash rounding in Canada", async ({ page }) => {
    await open(page, "CAD");
    await expect(page.locator(".prefix").first()).toHaveText("CA$");
    await getChange(page, 3.47, 5);
    await expect(page.locator("#change-message")).toHaveText("CA$1.55");
    await expect(page.locator("#change-note")).toHaveText("Rounded from CA$1.53 to the nearest coin in use.");
});

test("bad amounts are explained", async ({ page }) => {
    await open(page, "JPY");
    await getChange(page, 20.5, 100);
    await expect(page.locator("#change-error")).toHaveText("JPY amounts can have at most 0 decimal places.");
    await getChange(page, 100, 20);
    await expect(page.locator("#change-error")).toHaveText("The cash handed over is less than the price.");
    await expect(page.locator("#change-result")).toBeHidden();
});

test("a currency without notes and coins yet still gives change", async ({ page }) => {
    await open(page, "ISK");
    await getChange(page, 450, 1000);
    await expect(page.locator("#change-message")).toHaveText("kr 550");
    await expect(page.locator("#change-note")).toContainText("coming soon");
    await page.click("#tab-pay");
    await expect(page.locator("#pay-fields")).toBeHidden();
});

test("wallet picks what to hand over", async ({ page }) => {
    await open(page);
    await page.click("#tab-pay");
    await page.locator(".wallet-count[data-value='100']").fill("1");
    await page.locator(".wallet-count[data-value='10']").first().fill("1");
    await page.locator(".wallet-count[data-value='5']").fill("3");
    await page.fill("#pay-price", "20");
    await page.click("#pay-form button");
    await expect(page.locator("#pay-message")).toHaveText("₹20");
    expect(await pieces(page, "#hand-pieces")).toEqual(["₹10", "₹5\n×2"]);
    await expect(page.locator("#pay-change-message")).toHaveText("Exact amount, no change.");
});

test("wallet without enough cash", async ({ page }) => {
    await open(page, "USD");
    await page.click("#tab-pay");
    await page.fill(".wallet-count[data-value='20']", "2");
    await page.fill("#pay-price", "50");
    await page.click("#pay-form button");
    await expect(page.locator("#pay-error")).toHaveText("Not enough cash in your wallet.");
});

test("facts follow the currency and hide when unavailable", async ({ page }) => {
    await open(page);
    await expect(page.locator("#facts-text")).toHaveText(FACTS.extract);
    await expect(page.locator("#facts-link")).toHaveAttribute("href", FACTS.content_urls.desktop.page);
    const fresh = await page.context().newPage();
    await open(fresh, "JPY", { facts: null });
    await expect(fresh.locator("#facts")).toBeHidden();
});

test("history stays and runs again", async ({ page }) => {
    await open(page, "JPY");
    await getChange(page, 700, 1000);
    await expect(page.locator("#history-list li")).toHaveCount(1);
    await page.reload();
    await page.selectOption("#currency", "INR");
    await page.locator("#history-list button").first().click();
    await expect(page.locator("#currency")).toHaveValue("JPY");
    await expect(page.locator("#change-message")).toHaveText("¥300");
    await page.click("#clear-history");
    await expect(page.locator("#history")).toBeHidden();
});

test("comes back where it was left", async ({ page }) => {
    await open(page, "EUR");
    await getChange(page, 7.45, 50);
    await expect(page.locator("#change-message")).toHaveText("€42.55");
    await page.click("#tab-pay");
    await page.fill(".wallet-count[data-value='20']", "2");
    await page.fill("#pay-price", "12");
    await page.reload();
    await expect(page.locator("#tab-pay")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".wallet-count[data-value='20']")).toHaveValue("2");
    await expect(page.locator("#pay-price")).toHaveValue("12");
    await page.click("#tab-change");
    await expect(page.locator("#change-message")).toHaveText("€42.55");
});

test("works without a connection", async ({ page }) => {
    await open(page, "INR", { rates: false, facts: null });
    await getChange(page, 20, 100);
    await expect(page.locator("#change-message")).toHaveText("₹80");
    await expect(page.locator("#converted")).toHaveText("The exchange rate is unavailable right now.");
    await page.context().setOffline(true);
    await expect(page.locator("#offline")).toBeVisible();
    await page.context().setOffline(false);
    await expect(page.locator("#offline")).toBeHidden();
});
