import { DENOMINATIONS, breakdown, decimals, pickPayment, roundCash, toAmount, toUnits } from "./cash.js";
import { COUNTRIES, CURRENCY_NAMES } from "./currencies.js";

const NOTE_COLORS = ["#e3f0ff", "#e4f6e9", "#fff1dc", "#f3e8fd", "#ffe4ea", "#e0f5f6", "#fdf6d8", "#ececf0"];
const HISTORY_SIZE = 20;
const RECENT_SIZE = 5;
const FIRST_YEAR = 2026;
const HOUR = 3600 * 1000;
const FACTS_QUERY = (code) => `SELECT ?title WHERE {
    ?currency wdt:P498 "${code}" .
    FILTER NOT EXISTS { ?currency wdt:P576|wdt:P582 ?end }
    ?article schema:about ?currency ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title .
} LIMIT 1`;

const browserNames = new Intl.DisplayNames(["en"], { type: "currency" });
const currencies = {};
const $ = (id) => document.getElementById(id);
const paying = () => $("currency").dataset.code;
const homeCode = () => $("home").dataset.code;

// The site shares its origin with the rest of chimaozonwoye.github.io, so keys carry a prefix.
const KEY = (name) => `another-calculator:${name}`;

function load(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(KEY(key))) ?? fallback;
    } catch {
        return fallback;
    }
}

function store(key, value) {
    try {
        localStorage.setItem(KEY(key), JSON.stringify(value));
    } catch {
        // Storage is full or blocked; the app still works, it just won't remember.
    }
}

const state = load("state", {});
state.inputs ??= {};
state.wallets ??= {};
const saveState = () => store("state", state);

function count(path) {
    const send = () => window.goatcounter.count({ path, title: path, event: true });
    if (window.goatcounter?.count) {
        send();
    } else {
        document.querySelector("script[data-goatcounter]")?.addEventListener("load", send, { once: true });
    }
}

async function getJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
        throw new Error(`${response.status} from ${url}`);
    }
    return response.json();
}

async function remembered(key, maxAge, produce) {
    const cached = load(key, null);
    if (cached && Date.now() - cached.time < maxAge) {
        return cached.data;
    }
    try {
        const data = await produce();
        store(key, { time: Date.now(), data });
        return data;
    } catch {
        return cached?.data ?? null;
    }
}

const getRates = (base) => remembered(`rates:${base}`, 12 * HOUR, async () => {
    const data = await getJson(`https://open.er-api.com/v6/latest/${base}`);
    if (data.result !== "success") {
        throw new Error(`Rates for ${base} are unavailable`);
    }
    return data.rates;
});

const getFacts = (code) => remembered(`facts:${code}`, 7 * 24 * HOUR, async () => {
    const query = encodeURIComponent(FACTS_QUERY(code));
    const found = await getJson(`https://query.wikidata.org/sparql?format=json&query=${query}`);
    const title = found.results.bindings[0]?.title.value;
    if (!title) {
        throw new Error(`No article for ${code}`);
    }
    const summary = await getJson(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
    );
    if (!summary.extract) {
        throw new Error(`No summary for ${title}`);
    }
    return { extract: summary.extract, url: summary.content_urls?.desktop?.page };
});

function show(id, text, kind = "") {
    $(id).textContent = text;
    $(id).className = kind;
}

function symbol(code, display = "narrowSymbol") {
    return new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay: display })
        .formatToParts(0)
        .find((part) => part.type === "currency").value;
}

function sharesDollarSign(code) {
    return code !== "USD" && symbol(code) === "$";
}

function money(value, code) {
    const places = decimals(code);
    return new Intl.NumberFormat("en", {
        style: "currency",
        currency: code,
        currencyDisplay: sharesDollarSign(code) ? "symbol" : "narrowSymbol",
        minimumFractionDigits: Number.isInteger(value) ? 0 : places,
        maximumFractionDigits: places,
    }).format(value);
}

// Accepts "7.45", "7,45" and "1,250.50"; a comma followed by one or two digits is a decimal comma.
function parseAmount(text) {
    let clean = text.trim().replace(/\s/g, "");
    clean = /^\d+,\d{1,2}$/.test(clean) ? clean.replace(",", ".") : clean.replaceAll(",", "");
    return clean === "" || isNaN(Number(clean)) ? null : Number(clean);
}

function pieces(units, code) {
    if (!DENOMINATIONS[code]) {
        return [];
    }
    return breakdown(units, code).map((piece) => ({ ...piece, value: toAmount(piece.value, code) }));
}

function makeChange(code, price, paid) {
    const exact = toUnits(paid, code) - toUnits(price, code);
    const rounded = roundCash(exact, code);
    return { change: toAmount(rounded, code), exactChange: toAmount(exact, code), pieces: pieces(rounded, code) };
}

function planPayment(code, price, wallet) {
    const counts = {};
    for (const { value, count: n } of wallet) {
        const units = toUnits(value, code);
        counts[units] = (counts[units] ?? 0) + n;
    }
    const priceUnits = toUnits(price, code);
    const chosen = pickPayment(priceUnits, counts);
    if (!chosen) {
        return null;
    }
    const notes = DENOMINATIONS[code].notes;
    const handed = Object.entries(chosen).reduce((sum, [value, n]) => sum + value * n, 0);
    const changeUnits = roundCash(handed - priceUnits, code);
    const handOver = Object.entries(chosen)
        .map(([value, n]) => ({ value: toAmount(+value, code), count: n, kind: notes.includes(+value) ? "note" : "coin" }))
        .sort((a, b) => b.value - a.value);
    return {
        handed: toAmount(handed, code),
        change: toAmount(changeUnits, code),
        handOver,
        changePieces: pieces(changeUnits, code),
    };
}

function tile(value, kind, code) {
    const span = document.createElement("span");
    span.className = kind;
    span.textContent = money(value, code);
    if (kind === "note") {
        const index = currencies[code].notes.indexOf(value);
        span.style.background = NOTE_COLORS[index % NOTE_COLORS.length];
    }
    return span;
}

function drawPieces(id, list, code) {
    $(id).replaceChildren(...list.map((piece) => {
        const wrap = document.createElement("span");
        wrap.className = "piece";
        wrap.append(tile(piece.value, piece.kind, code));
        if (piece.count > 1) {
            const badge = document.createElement("b");
            badge.textContent = `×${piece.count}`;
            wrap.append(badge);
        }
        return wrap;
    }));
}

function clearResults() {
    show("change-error", "");
    show("pay-error", "");
    $("change-result").hidden = true;
    $("pay-result").hidden = true;
    delete state.change;
    delete state.pay;
    saveState();
}

function drawWallet(code) {
    const c = currencies[code];
    const counts = state.wallets[code] || {};
    const items = [];
    for (const [kind, values] of [["note", c.notes], ["coin", c.coins]]) {
        for (const value of [...values].reverse()) {
            const label = document.createElement("label");
            const input = document.createElement("input");
            Object.assign(input, { type: "number", min: "0", max: "50", inputMode: "numeric", className: "wallet-count" });
            input.value = counts[value] ?? "0";
            input.dataset.value = value;
            label.append(tile(value, kind, code), input);
            items.push(label);
        }
    }
    $("wallet").replaceChildren(...items);
    const ready = items.length > 0;
    $("pay-fields").hidden = !ready;
    $("clear-wallet").hidden = !ready;
    $("wallet-hint").textContent = ready
        ? "Tap a note or coin to add it, or type how many you have."
        : `Notes and coins for ${c.name} are coming soon.`;
}

function saveWallet() {
    state.wallets[paying()] = Object.fromEntries(
        [...document.querySelectorAll(".wallet-count")].map((input) => [input.dataset.value, input.value]),
    );
    saveState();
}

async function drawFacts(code) {
    $("facts").hidden = true;
    const facts = await getFacts(code);
    if (!facts || paying() !== code) {
        return;
    }
    $("facts-text").textContent = facts.extract;
    $("facts-link").href = facts.url || "https://en.wikipedia.org";
    $("facts").hidden = false;
}

function setCurrency(id, code) {
    $(id).dataset.code = code;
    $(id).querySelector("span").textContent = `${currencies[code].name} (${code})`;
    store(id, code);
}

function selectCurrency(code) {
    setCurrency("currency", code);
    const prefix = sharesDollarSign(code) ? symbol(code, "symbol") : symbol(code);
    document.querySelectorAll(".prefix").forEach((span) => { span.textContent = prefix; });
    clearResults();
    drawWallet(code);
    drawFacts(code);
}

async function selectHome(code) {
    setCurrency("home", code);
    if (state.change) {
        state.change.converted = await convertedText(state.change.price, state.change.code);
        show("converted", state.change.converted, "muted");
        saveState();
    }
}

function selectTab(tab) {
    for (const name of ["change", "pay"]) {
        $(`tab-${name}`).setAttribute("aria-selected", String(name === tab));
        $(`${name}-panel`).hidden = name !== tab;
    }
    state.tab = tab;
    saveState();
}

function drawChange({ code, result, converted }) {
    show("change-message", money(result.change, code), "big");
    const notes = [];
    if (result.change !== result.exactChange) {
        notes.push(`Rounded from ${money(result.exactChange, code)} to the nearest coin in use.`);
    }
    if (result.change > 0 && result.pieces.length === 0) {
        notes.push(`Notes and coins for ${currencies[code].name} are coming soon.`);
    }
    show("change-note", notes.join(" "), "muted");
    drawPieces("change-pieces", result.pieces, code);
    show("converted", converted, "muted");
    $("change-result").hidden = false;
}

function drawPay({ code, result }) {
    show("pay-message", money(result.handed, code), "big");
    drawPieces("hand-pieces", result.handOver, code);
    if (result.change > 0) {
        show("pay-change-message", `You get ${money(result.change, code)} back.`, "muted");
        drawPieces("pay-change-pieces", result.changePieces, code);
    } else {
        show("pay-change-message", "Exact amount, no change.", "muted");
        $("pay-change-pieces").replaceChildren();
    }
    $("pay-result").hidden = false;
}

async function convertedText(price, code) {
    const target = homeCode();
    if (target === code) {
        return "";
    }
    const rate = (await getRates(code))?.[target];
    if (!rate) {
        return "The exchange rate is unavailable right now.";
    }
    return `The price is about ${money(Math.round(price * rate * 100) / 100, target)} at today's rate.`;
}

function remember(entry) {
    store("history", [entry, ...load("history", [])].slice(0, HISTORY_SIZE));
    drawHistory();
}

function drawHistory() {
    const history = load("history", []).filter((entry) => currencies[entry.code]);
    $("history").hidden = history.length === 0;
    $("history-list").replaceChildren(...history.map((entry) => {
        const li = document.createElement("li");
        const button = document.createElement("button");
        const result = document.createElement("span");
        button.type = "button";
        const change = money(entry.result, entry.code);
        if (entry.kind === "change") {
            button.textContent = `${money(entry.price, entry.code)} paid with ${money(entry.paid, entry.code)}`;
            result.textContent = entry.result ? `${change} change` : "No change";
        } else {
            button.textContent = `${money(entry.price, entry.code)}, handed ${money(entry.paid, entry.code)}`;
            result.textContent = entry.result ? `${change} back` : "Exact amount";
        }
        button.append(result);
        button.addEventListener("click", () => reuse(entry));
        li.append(button);
        return li;
    }));
}

function reuse(entry) {
    if (paying() !== entry.code) {
        selectCurrency(entry.code);
    }
    if (entry.kind === "change") {
        selectTab("change");
        $("price").value = entry.price;
        $("paid").value = entry.paid;
        $("change-form").requestSubmit();
    } else {
        selectTab("pay");
        $("pay-price").value = entry.price;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function pickerItem(code, detail) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("div");
    const tag = document.createElement("span");
    button.type = "button";
    button.dataset.code = code;
    name.textContent = currencies[code].name;
    if (detail) {
        const small = document.createElement("small");
        small.textContent = detail;
        name.append(small);
    }
    tag.textContent = code;
    button.append(name, tag);
    button.setAttribute("aria-current", String(code === $($("picker").dataset.for).dataset.code));
    li.append(button);
    return li;
}

function heading(text) {
    const h3 = document.createElement("h3");
    h3.textContent = text;
    return h3;
}

function drawPicker() {
    const query = $("search").value.trim().toLowerCase();
    const items = [];
    if (!query) {
        const recent = load("recent", []).filter((c) => currencies[c]);
        if (recent.length) {
            items.push(heading("Recent"), ...recent.map((c) => pickerItem(c)), heading("All currencies"));
        }
        items.push(...Object.keys(currencies).map((c) => pickerItem(c)));
    } else {
        const matches = new Map();
        for (const c of Object.values(currencies)) {
            if (c.code.toLowerCase().startsWith(query) || c.name.toLowerCase().includes(query)) {
                matches.set(c.code, null);
            }
        }
        for (const [, country, c] of COUNTRIES) {
            if (currencies[c] && !matches.has(c) && country.toLowerCase().includes(query)) {
                matches.set(c, `Used in ${country}`);
            }
        }
        items.push(...[...matches].map(([c, detail]) => pickerItem(c, detail)));
        if (!items.length) {
            const empty = document.createElement("p");
            empty.textContent = `No currency or country matches "${$("search").value.trim()}".`;
            items.push(empty);
        }
    }
    $("picker-list").replaceChildren(...items);
}

function openPicker(id) {
    $("picker").dataset.for = id;
    $("search").value = "";
    drawPicker();
    $("picker").showModal();
    $("picker-list").scrollTop = 0;
}

$("currency").addEventListener("click", () => openPicker("currency"));
$("home").addEventListener("click", () => openPicker("home"));
$("search").addEventListener("input", drawPicker);
$("picker-close").addEventListener("click", () => $("picker").close());
$("picker").addEventListener("click", (event) => {
    if (event.target === $("picker")) {
        $("picker").close();
    }
});
$("picker-list").addEventListener("click", (event) => {
    const chosen = event.target.closest("button")?.dataset.code;
    if (!chosen) {
        return;
    }
    $("picker").close();
    store("recent", [chosen, ...load("recent", []).filter((c) => c !== chosen)].slice(0, RECENT_SIZE));
    if ($("picker").dataset.for === "currency") {
        if (chosen !== paying()) {
            selectCurrency(chosen);
            count(`currency/${chosen}`);
        }
    } else {
        selectHome(chosen);
    }
});

$("change-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearResults();
    const code = paying();
    const price = parseAmount($("price").value);
    const paid = parseAmount($("paid").value);
    if (price === null || paid === null || price < 0 || paid < 0) {
        show("change-error", "Enter the price and the cash handed over as numbers.", "error");
        return;
    }
    if (paid < price) {
        show("change-error", "The cash handed over is less than the price.", "error");
        return;
    }
    let result;
    try {
        result = makeChange(code, price, paid);
    } catch (error) {
        show("change-error", error.message, "error");
        return;
    }
    count(`change/${code}`);
    state.change = { code, price, result, converted: "" };
    drawChange(state.change);
    remember({ kind: "change", code, price, paid, result: result.change });
    state.change.converted = await convertedText(price, code);
    show("converted", state.change.converted, "muted");
    saveState();
});

$("pay-form").addEventListener("submit", (event) => {
    event.preventDefault();
    clearResults();
    const code = paying();
    const price = parseAmount($("pay-price").value);
    if (price === null || price <= 0) {
        show("pay-error", "Enter the price as a number above zero.", "error");
        return;
    }
    const wallet = [...document.querySelectorAll(".wallet-count")]
        .map((input) => ({ value: Number(input.dataset.value), count: Math.max(0, Math.floor(Number(input.value) || 0)) }))
        .filter((item) => item.count > 0);
    if (wallet.length === 0) {
        show("pay-error", "Add the notes and coins you have first.", "error");
        return;
    }
    let result;
    try {
        result = planPayment(code, price, wallet);
    } catch (error) {
        show("pay-error", error.message, "error");
        return;
    }
    if (!result) {
        show("pay-error", "Not enough cash in your wallet.", "error");
        return;
    }
    count(`pay/${code}`);
    state.pay = { code, result };
    drawPay(state.pay);
    saveState();
    remember({ kind: "pay", code, price, paid: result.handed, result: result.change });
});

for (const id of ["price", "paid", "pay-price"]) {
    $(id).addEventListener("input", () => {
        state.inputs[id] = $(id).value;
        saveState();
    });
}

$("wallet").addEventListener("input", saveWallet);
$("wallet").addEventListener("click", (event) => {
    const input = event.target.closest(".coin, .note")?.parentElement.querySelector("input");
    if (input) {
        event.preventDefault();
        input.value = Math.min(50, (Number(input.value) || 0) + 1);
        saveWallet();
    }
});
$("clear-wallet").addEventListener("click", () => {
    document.querySelectorAll(".wallet-count").forEach((input) => { input.value = "0"; });
    saveWallet();
});
$("tab-change").addEventListener("click", () => selectTab("change"));
$("tab-pay").addEventListener("click", () => selectTab("pay"));
$("clear-history").addEventListener("click", () => {
    store("history", []);
    drawHistory();
});

const showConnection = () => { $("offline").hidden = navigator.onLine; };
window.addEventListener("online", showConnection);
window.addEventListener("offline", showConnection);
window.addEventListener("appinstalled", () => count("install"));

function localCurrency() {
    for (const tag of navigator.languages ?? []) {
        const region = new Intl.Locale(tag).maximize().region;
        const match = COUNTRIES.find(([code]) => code === region);
        if (match && currencies[match[2]]) {
            return match[2];
        }
    }
    return "USD";
}

async function start() {
    const year = new Date().getFullYear();
    $("years").textContent = year > FIRST_YEAR ? `${FIRST_YEAR}–${year}` : FIRST_YEAR;

    const live = await getRates("USD");
    const codes = new Set([...Object.keys(DENOMINATIONS), ...Object.keys(live ?? {})]);
    const list = [...codes].map((code) => {
        const money = DENOMINATIONS[code];
        return {
            code,
            name: CURRENCY_NAMES[code] ?? browserNames.of(code),
            notes: money ? money.notes.map((v) => toAmount(v, code)) : [],
            coins: money ? money.coins.map((v) => toAmount(v, code)) : [],
        };
    });
    list.sort((x, y) => x.name.localeCompare(y.name));
    for (const c of list) {
        currencies[c.code] = c;
    }

    const saved = (key, fallback) => (currencies[load(key, null)] ? load(key, null) : fallback);
    const code = saved("currency", "EUR");
    const kept = { change: state.change, pay: state.pay };
    selectCurrency(code);
    setCurrency("home", saved("home", localCurrency()));
    Object.assign(state, kept);
    for (const [id, value] of Object.entries(state.inputs)) {
        $(id).value = value;
    }
    selectTab(state.tab || "change");
    if (state.change?.code === code) {
        drawChange(state.change);
    }
    if (state.pay?.code === code) {
        drawPay(state.pay);
    }
    saveState();
    drawHistory();
    showConnection();
    if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) {
        count("app-open");
    }
}

// Some Android browsers draw installed apps under the status and navigation bars without reporting their size.
if (matchMedia("(display-mode: standalone)").matches && innerHeight >= screen.height - 1) {
    document.documentElement.classList.add("under-bars");
}

if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
}

start();
