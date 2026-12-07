import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fromZeni, getClanPriceMultiplier, getRarity, getRarityAccess, getUnitPrice, isAvailable, parseItemList, priceSellList, toZeni } from "../../docs/scripts/shop/shop-logic.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../../docs/data/${name}`, import.meta.url), "utf8"));
const { items, categories } = load("shop-items.json");
const rules = load("shop-rules.json");
const find = (id) => items.find((item) => item.id === id);
const place = { clan: "dragon", settlement: "city", settlementType: "normal" };

test("every item has a known category and a unique id", () => {
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  items.forEach((item) => assert.ok(categories.includes(item.category), item.id));
});

test("money converts both ways", () => {
  assert.equal(toZeni({ koku: 1, bu: 2, zeni: 3 }, rules), 73);
  assert.deepEqual(fromZeni(73, rules), { koku: 1, bu: 2, zeni: 3 });
});

test("price changes with settlement, type and quality", () => {
  const sandals = find("sandals");
  assert.equal(getUnitPrice(sandals, place, rules), 50);
  assert.equal(getUnitPrice(sandals, { ...place, settlement: "village" }, rules), 60);
  assert.equal(getUnitPrice(sandals, { ...place, settlementType: "merchant" }, rules), 45);
  assert.equal(getUnitPrice(sandals, place, rules, true), 150);
});

test("availability follows clan, settlement and type", () => {
  assert.equal(isAvailable(find("tent-yurt"), place, rules), false);
  assert.equal(isAvailable(find("tent-yurt"), { ...place, clan: "unicorn" }, rules), true);
  assert.equal(isAvailable(find("finger-of-jade"), place, rules), false);
  assert.equal(isAvailable(find("finger-of-jade"), { ...place, settlementType: "merchant", commerceRoll: 15 }, rules), true);
  assert.equal(isAvailable(find("blacksmith-hammer"), place, rules), false);
  assert.equal(isAvailable(find("sandals"), { ...place, settlement: "village" }, rules, true), false);
});

test("text list parses quantities and quality", () => {
  assert.deepEqual(parseItemList("2 Kimono\nSandals x3\nMask hq\nWig, 4"), [
    { name: "Kimono", quantity: 2, highQuality: false },
    { name: "Sandals", quantity: 3, highQuality: false },
    { name: "Mask", quantity: 1, highQuality: true },
    { name: "Wig", quantity: 4, highQuality: false },
  ]);
});

test("sell list pays a share of the price", () => {
  const [sandals, unknown] = priceSellList("2 Sandals\nDragon egg", items, place, rules);
  assert.equal(sandals.totalZeni, 50);
  assert.equal(unknown.item, undefined);
});

test("every item has a known rarity", () => {
  items.forEach((item) => assert.ok(rules.rarities.includes(item.rarity), item.id));
});

test("rarity needs a commerce roll outside rich places", () => {
  const village = { ...place, settlement: "village" };
  assert.deepEqual(getRarityAccess("common", village, rules), { automatic: true, tn: null, available: true });
  assert.equal(getRarityAccess("average", place, rules).automatic, true);
  assert.equal(getRarityAccess("average", { ...village, settlementType: "merchant" }, rules).automatic, true);
  assert.deepEqual(getRarityAccess("average", { ...village, commerceRoll: 20 }, rules), { automatic: false, tn: 20, available: true });
  assert.equal(getRarityAccess("average", { ...village, commerceRoll: 19 }, rules).available, false);
  assert.equal(getRarityAccess("rare", { ...place, settlement: "capital", commerceRoll: 15 }, rules).available, true);
  assert.equal(getRarityAccess("rare", { ...place, commerceRoll: 24 }, rules).available, false);
  assert.equal(getRarityAccess("rare", { ...place, commerceRoll: 25 }, rules).available, true);
  assert.equal(getRarityAccess("rare", { ...village, commerceRoll: 29 }, rules).available, false);
  assert.equal(getRarityAccess("rare", { ...village, commerceRoll: 30 }, rules).available, true);
});

test("smith and artisan settlements lower rarity of matching items", () => {
  assert.equal(getRarity(find("grapple-hook"), place, rules), "average");
  assert.equal(getRarity(find("grapple-hook"), { ...place, settlementType: "smith" }, rules), "common");
  assert.equal(getRarity(find("netsuke"), { ...place, settlementType: "smith" }, rules), "average");
  assert.equal(getRarity(find("netsuke"), { ...place, settlementType: "artisan" }, rules), "common");
  assert.equal(getRarity(find("mirrors"), { ...place, settlementType: "smith" }, rules), "average");
});

test("clan changes rarity and price, and unaligned is never cheaper", () => {
  const mantis = { ...place, clan: "mantis" };
  assert.equal(getRarity(find("spices"), mantis, rules), "common");
  assert.equal(getClanPriceMultiplier(find("spices"), mantis, rules), 0.7);
  items.forEach((item) => {
    assert.ok(getClanPriceMultiplier(item, { ...place, clan: "unaligned" }, rules) >= 1.1 - 1e-9, item.id);
  });
});
