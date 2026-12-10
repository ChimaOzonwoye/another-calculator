import { expect, test } from "@playwright/test";

const USD_RATES = { USD: 1, EUR: 0.9, GBP: 0.8, INR: 85, JPY: 150, CAD: 1.4, ISK: 140 };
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

async function choose(page, id, code, search = code) {
    await page.click(`#${id}`);
    await page.fill("#search", search);
    await page.click(`#picker-list button[data-code=${code}]`);
    await expect(page.locator(`#${id}`)).toHaveAttribute("data-code", code);
}

async function open(page, currency = "INR", network) {
    await mockNetwork(page, network);
    await page.goto("./");
    await expect(page.locator("#currency span")).not.toBeEmpty();
    if ((await page.locator("#currency").getAttribute("data-code")) !== currency) {
        await choose(page, "currency", currency);
    }
}

async function getChange(page, price, paid) {
    await page.fill("#price", String(price));
    await page.fill("#paid", String(paid));
    await page.click("#change-form button");
}

const pieces = (page, id) => page.locator(`${id} .piece`).allInnerTexts();

test("the copyright stays fixed at the bottom while the notes scroll", async ({ page }) => {
    await open(page);
    await expect(page.locator("footer > *")).toHaveCount(1);
    await expect(page.locator("footer .owner")).toHaveText(/^© 2026(–\d{4})? Chima Ozonwoye$/);
    await expect(page.locator("main .notes")).toContainText("Rates by ExchangeRate-API");
    await page.mouse.wheel(0, 2000);
    const footer = await page.locator("footer").boundingBox();
    expect(Math.round(footer.y + footer.height)).toBe(page.viewportSize().height);
});

test("states what it does and who made it", async ({ page }) => {
    await open(page);
    await expect(page.locator(".brand img")).toHaveAttribute("alt", "Another Calculator");
    await expect(page.locator(".intro")).toHaveText("Work out your change when you pay cash in another currency.");
    const owner = page.locator("footer .owner");
    await expect(owner).toHaveText(`© ${new Date().getFullYear() > 2026 ? `2026–${new Date().getFullYear()}` : 2026} Chima Ozonwoye`);
    await expect(owner).toHaveAttribute("href", "https://chimaozonwoye.github.io/portfolio/");
});

test("lists every currency the rates service knows, by name, after the recent one", async ({ page }) => {
    await open(page);
    await page.click("#currency");
    await expect(page.locator("#picker-list button")).toHaveCount(1 + 22);
    await expect(page.locator("#picker-list button[data-code=ISK]").first()).toContainText("Icelandic Króna");
});

test("search finds a currency by name, code or country", async ({ page }) => {
    await open(page);
    await page.click("#currency");
    await page.fill("#search", "india");
    await expect(page.locator("#picker-list button[data-code=INR]")).toContainText("Indian Rupee");
    await page.fill("#search", "thailand");
    await expect(page.locator("#picker-list button")).toHaveCount(1);
    await expect(page.locator("#picker-list button[data-code=THB]")).toContainText("Used in Thailand");
    await page.fill("#search", "zzz");
    await expect(page.locator("#picker-list p")).toHaveText('No currency or country matches "zzz".');
    await page.click("#picker-close");
    await expect(page.locator("#picker")).toBeHidden();
});

test("recent currencies come first", async ({ page }) => {
    await open(page, "JPY");
    await choose(page, "currency", "CAD");
    await page.click("#currency");
    await expect(page.locator("#picker-list h3").first()).toHaveText("Recent");
    expect(await page.locator("#picker-list li button").evaluateAll((b) => b.slice(0, 2).map((x) => x.dataset.code)))
        .toEqual(["CAD", "JPY"]);
});

test("home currency follows the phone's region and updates the price", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-GB", serviceWorkers: "block" });
    const page = await context.newPage();
    await open(page);
    await expect(page.locator("#home")).toHaveAttribute("data-code", "GBP");
    await getChange(page, 20, 100);
    await expect(page.locator("#converted")).toContainText("£");
    await choose(page, "home", "USD");
    await expect(page.locator("#converted")).toHaveText("The price is about $0.24 at today's rate.");
    await context.close();
});

test("a decimal comma is understood", async ({ page }) => {
    await open(page, "EUR");
    await getChange(page, "7,45", "10");
    await expect(page.locator("#change-message")).toHaveText("€2.55");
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
    for (let i = 0; i < 3; i++) {
        await page.locator(".wallet label:has(.wallet-count[data-value='5']) .coin").click();
    }
    await expect(page.locator(".wallet-count[data-value='5']")).toHaveValue("3");
    await page.fill("#pay-price", "20");
    await page.click("#pay-form button[type=submit]");
    await expect(page.locator("#pay-message")).toHaveText("₹20");
    expect(await pieces(page, "#hand-pieces")).toEqual(["₹10", "₹5\n×2"]);
    await expect(page.locator("#pay-change-message")).toHaveText("Exact amount, no change.");
    await expect(page.locator("#history-list li").first()).toContainText("Exact amount");
    await page.click("#clear-wallet");
    await expect(page.locator(".wallet-count[data-value='100']")).toHaveValue("0");
});

test("wallet without enough cash", async ({ page }) => {
    await open(page, "USD");
    await page.click("#tab-pay");
    await page.fill(".wallet-count[data-value='20']", "2");
    await page.fill("#pay-price", "50");
    await page.click("#pay-form button[type=submit]");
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

test("installed app keeps clear of the system bars", async ({ page }) => {
    await page.addInitScript(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (query) => query === "(display-mode: standalone)" ? { ...real(query), matches: true } : real(query);
    });
    await open(page);
    const header = await page.locator(".bar").boundingBox();
    const logo = await page.locator(".bar .brand").boundingBox();
    const footer = await page.locator("footer .owner").boundingBox();
    const height = page.viewportSize().height;
    expect(logo.y - header.y).toBeGreaterThanOrEqual(24);
    expect(height - (footer.y + footer.height)).toBeGreaterThanOrEqual(48);
});

test("saved data is kept under the app's own keys", async ({ page }) => {
    await open(page);
    await getChange(page, 20, 100);
    await expect(page.locator("#history-list li")).toHaveCount(1);
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((key) => key.startsWith("another-calculator:"))).toBe(true);
});

test("history stays and runs again", async ({ page }) => {
    await open(page, "JPY");
    await getChange(page, 700, 1000);
    await expect(page.locator("#history-list li")).toHaveCount(1);
    await page.reload();
    await choose(page, "currency", "INR");
    await page.locator("#history-list button").first().click();
    await expect(page.locator("#currency")).toHaveAttribute("data-code", "JPY");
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
