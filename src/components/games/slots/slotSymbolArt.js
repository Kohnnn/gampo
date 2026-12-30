import { Fragment, jsx, jsxs } from "react/jsx-runtime";
const PALETTES = Object.freeze({
  "phoenix-megaways": { bg: "#321126", ink: "#210b20", primary: "#ff5f2e", secondary: "#ffbe45", hi: "#fff4ad", glow: "#ff7a2e" },
  "gummy-drops": { bg: "#31164a", ink: "#250b38", primary: "#ff5fbd", secondary: "#67e8ff", hi: "#fff7ff", glow: "#ff71dc" },
  "vault-rush": { bg: "#172b43", ink: "#07111d", primary: "#f5c84b", secondary: "#9ce6ff", hi: "#fff8c7", glow: "#f8cd53" },
  "wanted-revelation": { bg: "#40231a", ink: "#1b0d0b", primary: "#f6a141", secondary: "#d64b3f", hi: "#ffe6a5", glow: "#ff9a4d" },
  "gates-ascent": { bg: "#261b43", ink: "#110a24", primary: "#e6b84b", secondary: "#7e8dff", hi: "#fff3b1", glow: "#e6bd60" },
  "blue-samurai": { bg: "#102946", ink: "#061222", primary: "#4cc9f0", secondary: "#8a7dff", hi: "#e4fbff", glow: "#51d8ff" },
  "mummy-cascade": { bg: "#3a2118", ink: "#1c0e0b", primary: "#f57c4a", secondary: "#efc66a", hi: "#fff0b0", glow: "#f58b56" },
  "ghostblade-strike": { bg: "#142d42", ink: "#07131f", primary: "#5fd1ff", secondary: "#dca6ff", hi: "#e9ffff", glow: "#66dbff" },
  "miko-spirit": { bg: "#3e1c3a", ink: "#1a0b24", primary: "#ff8db4", secondary: "#f8d477", hi: "#fff4dd", glow: "#ff9ec4" },
  "forge-anvil": { bg: "#402313", ink: "#1b0b08", primary: "#ffae44", secondary: "#e54d2e", hi: "#ffe0a1", glow: "#ffad46" },
  default: { bg: "#1b2b3c", ink: "#0a121b", primary: "#62d9c7", secondary: "#8da8ff", hi: "#f4ffff", glow: "#72e6d5" }
});
const THEME_ALIASES = Object.freeze({
  phoenix: "phoenix-megaways",
  gummy: "gummy-drops",
  vault: "vault-rush",
  wanted: "wanted-revelation",
  olympus: "gates-ascent",
  ronin: "ghostblade-strike",
  spirit: "miko-spirit",
  mummy: "mummy-cascade",
  forge: "forge-anvil"
});

// Every production slot symbol is backed by one of the transparent WebP
// slices shipped in public/assets/games/slots. Keep this resolver tolerant of
// older callers that still pass a .png stem, while never returning a path that
// points at the retired inline-art files.
const THEME_ASSET_INDEX = Object.freeze({
  "vault-rush": ["vault", "vault-rush"],
  "river-catcher": ["catcher", "river-catcher"],
  "dust-rail": ["western", "dust-rail"],
  "storm-banner": ["mythic", "storm-banner"],
  "bassline-bonus": ["rock", "bassline-bonus"],
  "scarab-spin": ["mythic", "scarab-spin"],
  bars: ["classic", "bars"],
  "blue-samurai": ["cyber", "blue-samurai"],
  "wanted-revelation": ["wanted", "wanted-revelation"],
  "gates-ascent": ["olympus", "gates-ascent"],
  "bass-bayou": ["bayou", "bass-bayou"],
  "mummy-cascade": ["mummy", "mummy-cascade"],
  "phoenix-megaways": ["phoenix", "phoenix-megaways"],
  "mansion-megaways": ["mansion", "mansion-megaways"],
  "ghostblade-strike": ["ronin", "ghostblade-strike"],
  "iron-fist": ["iron", "iron-fist"],
  "coop-cluck": ["coop", "coop-cluck"],
  "miko-spirit": ["spirit", "miko-spirit"],
  "forge-anvil": ["forge", "forge-anvil"],
  "gummy-drops": ["gummy", "gummy-drops"],
});

const RANK_KEYS = Object.freeze({
  a: "A", k: "K", q: "Q", j: "J", "10": "10",
});

function rankAssetKey(symbol) {
  const id = String(symbol?.id || "").toLowerCase();
  const label = String(symbol?.label || "").trim().toLowerCase();
  const idKey = id.startsWith("rank-") ? id.slice(5) : id;
  return RANK_KEYS[idKey] || RANK_KEYS[label] || null;
}

/** Resolve a symbol to a verified transparent WebP asset URL. */
function resolveSlotSymbolAsset(symbol, templateId = "") {
  const raw = typeof symbol?.asset === "string" ? symbol.asset : "";
  const normalized = raw.replace(/\.png$/i, ".webp");
  if (normalized.startsWith("/assets/games/slots/") && normalized.endsWith(".webp")) return normalized;

  const canonicalTemplate = THEME_ALIASES[templateId] || templateId;
  const entry = THEME_ASSET_INDEX[canonicalTemplate];
  if (!entry) return undefined;
  const [dir, base] = entry;
  const root = `/assets/games/slots/${dir}`;
  const rank = rankAssetKey(symbol);
  if (rank) return `${root}/slot-rank-${base}-${rank}.webp`;
  const type = String(symbol?.type || "").toLowerCase();
  const label = String(symbol?.label || "").toLowerCase();
  if (type === "scatter" || label === "bonus" || label === "scat") return `${root}/${base}-bonus.webp`;
  if (type === "wild") return `${root}/${base}-hero.webp`;
  const tier = Number(symbol?.payout || 0) >= 6 ? "hero" : Number(symbol?.payout || 0) >= 2 ? "mid1" : "mid2";
  return `${root}/${base}-${tier}.webp`;
}
// Rank faces and feature badges need their own identities so a busy reel can
// be read in one glance. These are presentation-only palettes. They never
// touch the symbol definition or the resolver's weights and payouts.
const RANK_PALETTES = Object.freeze({
  A: { bg: "#351327", ink: "#210b1b", primary: "#ef476f", secondary: "#ff9fba", hi: "#fff0f5", glow: "#ff557d" },
  K: { bg: "#102b48", ink: "#071525", primary: "#2699ff", secondary: "#76e0ff", hi: "#e8fbff", glow: "#2fc5ff" },
  Q: { bg: "#291548", ink: "#12081f", primary: "#a765ff", secondary: "#f0a6ff", hi: "#fff1ff", glow: "#c27cff" },
  J: { bg: "#123a35", ink: "#071d1b", primary: "#24c98e", secondary: "#8bf2ca", hi: "#ecfff7", glow: "#36e6a8" },
  "10": { bg: "#3b2b12", ink: "#211506", primary: "#efad27", secondary: "#ffe680", hi: "#fff9d8", glow: "#ffd45b" },
});
const SYMBOL_PALETTES = Object.freeze({
  vault: { bg: "#2b2410", ink: "#160f05", primary: "#e9ac2f", secondary: "#fff0a3", hi: "#fffbe0", glow: "#ffd766" },
  diamond: { bg: "#102f39", ink: "#06151d", primary: "#28d7b2", secondary: "#8af8ed", hi: "#eaffff", glow: "#45f4d1" },
  watch: { bg: "#102844", ink: "#071321", primary: "#4f9dff", secondary: "#9de7ff", hi: "#effbff", glow: "#66c8ff" },
  cash: { bg: "#3b171e", ink: "#1b070c", primary: "#ef5267", secondary: "#ffb17a", hi: "#fff2d9", glow: "#ff667d" },
  coin: { bg: "#35240d", ink: "#170e04", primary: "#e0a227", secondary: "#ffe27b", hi: "#fff7cf", glow: "#ffd55a" },
  crown: { bg: "#35220c", ink: "#170b03", primary: "#f4b52e", secondary: "#fff0a1", hi: "#fffce4", glow: "#ffd45a" },
  gem: { bg: "#251448", ink: "#10061f", primary: "#bc67ff", secondary: "#f0b1ff", hi: "#fff2ff", glow: "#d486ff" },
  safe: { bg: "#102d3d", ink: "#06151e", primary: "#33b9d7", secondary: "#b6f4ff", hi: "#ecffff", glow: "#5ee6ff" },
  ring: { bg: "#351522", ink: "#19060d", primary: "#e64568", secondary: "#ff9fbe", hi: "#fff0f4", glow: "#ff5b7d" },
  bell: { bg: "#321521", ink: "#17070d", primary: "#e64b63", secondary: "#ffb17e", hi: "#fff2df", glow: "#ff667a" },
  chalice: { bg: "#281747", ink: "#11071e", primary: "#a266f2", secondary: "#e9a8ff", hi: "#fff0ff", glow: "#c681ff" },
  star: { bg: "#281747", ink: "#11071e", primary: "#a266f2", secondary: "#e9a8ff", hi: "#fff0ff", glow: "#c681ff" },
  pearl: { bg: "#102d45", ink: "#061420", primary: "#519eff", secondary: "#a6ebff", hi: "#f1fdff", glow: "#6ed1ff" },
});
const FEATURE_PALETTES = Object.freeze({
  wild: { bg: "#20153d", ink: "#0c081b", primary: "#ffc94f", secondary: "#49e7ff", hi: "#fffbe9", glow: "#ff4bd8" },
  scatter: { bg: "#26143e", ink: "#0d071b", primary: "#ff4fd8", secondary: "#54e8ff", hi: "#fff9ff", glow: "#ffd34f" },
});
function safeKey(value) {
  return String(value || "symbol").replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
}
function getSlotSymbolPalette(templateId, symbol) {
  const theme = PALETTES[templateId] || PALETTES[THEME_ALIASES[templateId]] || PALETTES.default;
  const rank = rankLetter(symbol);
  const symbolPalette = rank ? RANK_PALETTES[rank] : SYMBOL_PALETTES[String(symbol?.id || "").toLowerCase()];
  const type = String(symbol?.type || "").toLowerCase();
  const featurePalette = FEATURE_PALETTES[type] || (String(symbol?.label || "").toUpperCase() === "BONUS" ? FEATURE_PALETTES.scatter : null);
  return symbolPalette || featurePalette ? { ...theme, ...symbolPalette, ...featurePalette } : theme;
}
function rankLetter(symbol) {
  const id = String(symbol?.id || "").toLowerCase();
  if (id.includes("rank-")) return id.split("rank-")[1].toUpperCase();
  const label = String(symbol?.label || "").trim().toUpperCase();
  return ["A", "K", "Q", "J", "10"].includes(label) ? label : null;
}
function Tile({ palette, children, className = "" }) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("rect", { x: "8", y: "8", width: "84", height: "84", rx: "18", fill: palette.bg, stroke: palette.secondary, strokeOpacity: ".42", strokeWidth: "2", className }),
    /* @__PURE__ */ jsx("path", { d: "M18 18h64c6 0 10 4 10 10v7H8v-7c0-6 4-10 10-10Z", fill: palette.hi, opacity: ".08" }),
    children
  ] });
}
function Spark({ x, y, r = 2, color = "#fff" }) {
  return /* @__PURE__ */ jsx("path", { d: `M${x} ${y - r * 2.2}l${r * 0.62} ${r * 1.55} ${r * 1.58} ${r * 0.65} -${r * 1.58} ${r * 0.65} -${r * 0.62} ${r * 1.55} -${r * 0.62} -${r * 1.55} -${r * 1.58} -${r * 0.65} ${r * 1.58} -${r * 0.65}Z`, fill: color, opacity: ".9" });
}
function Gem({ x, y, size, palette }) {
  return /* @__PURE__ */ jsxs("g", { transform: `translate(${x} ${y})`, children: [
    /* @__PURE__ */ jsx("path", { d: `M0 ${-size * 0.45}L${size * 0.34} ${-size * 0.18}L${size * 0.25} ${size * 0.42}L0 ${size * 0.56}L-${size * 0.25} ${size * 0.42}L-${size * 0.34} ${-size * 0.18}Z`, fill: palette.primary, stroke: palette.ink, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("path", { d: `M-${size * 0.34} ${-size * 0.18}L0 ${-size * 0.08}L${size * 0.34} ${-size * 0.18}M0 ${-size * 0.08}V${size * 0.5}`, fill: "none", stroke: palette.hi, strokeOpacity: ".75", strokeWidth: "1.3" }),
    /* @__PURE__ */ jsx("path", { d: `M-${size * 0.19} ${size * 0.28}L0 ${size * 0.45}L${size * 0.19} ${size * 0.28}`, fill: palette.secondary, opacity: ".8" })
  ] });
}
function Royal({ palette, letter }) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M24 29L34 38L50 21L66 38L76 29L72 69Q50 82 28 69Z", fill: `url(#${palette.jewelId || "slot-jewel-gradient"})`, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M28 62Q50 74 72 62L70 73Q50 86 30 73Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("circle", { cx: "34", cy: "37", r: "3.5", fill: palette.hi }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "22", r: "3.5", fill: palette.hi }),
    /* @__PURE__ */ jsx("circle", { cx: "66", cy: "37", r: "3.5", fill: palette.hi }),
    /* @__PURE__ */ jsx("text", { x: "50", y: "61", textAnchor: "middle", fill: palette.hi, fontSize: letter === "10" ? "23" : "29", fontWeight: "950", fontFamily: "system-ui, sans-serif", stroke: palette.ink, strokeWidth: "1.6", paintOrder: "stroke", children: letter })
  ] });
}
function CrestBadge({ palette, label, kind = "bonus" }) {
  const isWild = kind === "wild";
  const isScatter = kind === "scatter";
  const textSize = label.length > 5 ? "11" : label.length > 4 ? "13" : "16";
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: isWild ? "M50 12L63 25L82 22L78 42L90 50L78 58L82 78L63 75L50 88L37 75L18 78L22 58L10 50L22 42L18 22L37 25Z" : "M50 11L58 28L77 20L71 39L89 50L71 61L77 80L58 72L50 89L42 72L23 80L29 61L11 50L29 39L23 20L42 28Z", fill: `url(#${palette.jewelId || "slot-jewel-gradient"})`, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: isScatter ? "28" : "27", fill: palette.bg, stroke: palette.secondary, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "22", fill: "none", stroke: palette.primary, strokeOpacity: ".8", strokeWidth: "2", strokeDasharray: isWild ? "4 3" : "2 4" }),
    /* @__PURE__ */ jsx("rect", { x: label.length > 5 ? "19" : "24", y: "42", width: label.length > 5 ? "62" : "52", height: "16", rx: "8", fill: palette.primary, fillOpacity: ".3", stroke: palette.secondary, strokeOpacity: ".78", strokeWidth: "1.3" }),
    /* @__PURE__ */ jsx("text", { x: "50", y: "55", textAnchor: "middle", fill: palette.hi, fontSize: textSize, fontWeight: "950", fontFamily: "system-ui, sans-serif", letterSpacing: "1", stroke: palette.ink, strokeWidth: "1.5", paintOrder: "stroke", children: label }),
    /* @__PURE__ */ jsx("path", { d: "M28 30Q38 20 49 24", fill: "none", stroke: palette.hi, strokeOpacity: ".9", strokeWidth: "3", strokeLinecap: "round" }),
    Spark({ x: 78, y: 27, r: 2.2, color: palette.hi }),
    Spark({ x: 23, y: 72, r: 1.7, color: palette.secondary })
  ] });
}
function PhoenixArt({ symbol, palette }) {
  const id = String(symbol?.id || "");
  if (id === "phoenix") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 80C19 70 17 42 36 28C34 43 46 44 50 28C57 42 68 36 70 21C86 44 78 72 50 80Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M50 70C38 58 42 47 50 38C59 50 63 58 50 70Z", fill: palette.secondary }),
    /* @__PURE__ */ jsx("path", { d: "M35 74L14 55L37 62M65 74L86 55L63 62", fill: "none", stroke: palette.secondary, strokeWidth: "5", strokeLinecap: "round" }),
    Spark({ x: 50, y: 18, r: 3, color: palette.hi })
  ] });
  if (id === "feather") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M18 76C35 57 40 30 69 18C77 47 61 74 18 76Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M22 72C41 59 51 39 67 22M34 64L27 47M45 54L39 37M56 44L51 29", fill: "none", stroke: palette.hi, strokeOpacity: ".8", strokeWidth: "2" })
  ] });
  if (id === "sun" || id === "egg") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 12L55 25L68 18L66 32L82 31L70 42L86 50L70 57L80 71L64 68L61 86L50 73L38 86L36 68L20 71L30 57L14 50L30 42L18 31L34 32L32 18L45 25Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "23", fill: palette.primary, stroke: palette.hi, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("path", { d: "M39 55Q50 39 61 55Q50 68 39 55Z", fill: palette.hi, opacity: ".65" })
  ] });
  return null;
}
function GummyArt({ symbol, palette }) {
  const id = String(symbol?.id || "");
  if (id === "bear") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M29 34Q22 13 36 15Q43 18 50 24Q57 18 64 15Q78 13 71 34Q81 43 76 67Q70 84 50 84Q30 84 24 67Q19 43 29 34Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "37", cy: "43", r: "4", fill: palette.hi }),
    /* @__PURE__ */ jsx("circle", { cx: "63", cy: "43", r: "4", fill: palette.hi }),
    /* @__PURE__ */ jsx("circle", { cx: "38", cy: "44", r: "1.8", fill: palette.ink }),
    /* @__PURE__ */ jsx("circle", { cx: "62", cy: "44", r: "1.8", fill: palette.ink }),
    /* @__PURE__ */ jsx("path", { d: "M44 59Q50 64 56 59", fill: "none", stroke: palette.ink, strokeWidth: "3", strokeLinecap: "round" }),
    /* @__PURE__ */ jsx("ellipse", { cx: "50", cy: "57", rx: "7", ry: "5", fill: palette.secondary, opacity: ".7" })
  ] });
  if (id === "heart") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 80L22 50Q11 37 21 25Q33 12 50 29Q67 12 79 25Q89 37 78 50Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M29 30Q37 22 44 31", fill: "none", stroke: palette.hi, strokeWidth: "4", strokeLinecap: "round", opacity: ".85" })
  ] });
  if (id === "ring") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "30", fill: palette.secondary, stroke: palette.ink, strokeWidth: "4" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "15", fill: palette.bg, stroke: palette.hi, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M27 39Q50 23 73 39M27 61Q50 77 73 61", fill: "none", stroke: palette.primary, strokeWidth: "6", opacity: ".9" })
  ] });
  if (id === "orb") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "28", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M33 40Q50 24 67 40", fill: "none", stroke: palette.hi, strokeWidth: "6", strokeLinecap: "round", opacity: ".8" }),
    /* @__PURE__ */ jsx("text", { x: "50", y: "61", textAnchor: "middle", fill: palette.hi, fontSize: "22", fontWeight: "950", fontFamily: "system-ui, sans-serif", children: "\xD7" })
  ] });
  if (id === "lollipop") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 53V87", stroke: palette.hi, strokeWidth: "5", strokeLinecap: "round" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "37", r: "24", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M33 37Q50 18 67 37Q50 56 33 37Z", fill: "none", stroke: palette.secondary, strokeWidth: "6" })
  ] });
  return null;
}
function VaultArt({ symbol, palette }) {
  const id = String(symbol?.id || "");
  if (id === "vault") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("rect", { x: "18", y: "21", width: "64", height: "58", rx: "8", fill: palette.primary, stroke: palette.ink, strokeWidth: "4" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "18", fill: palette.bg, stroke: palette.hi, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "6", fill: palette.secondary }),
    /* @__PURE__ */ jsx("path", { d: "M50 32V25M50 75V68M32 50H25M75 50H68", stroke: palette.hi, strokeWidth: "3" })
  ] });
  if (id === "diamond") return Gem({ x: 50, y: 50, size: 52, palette });
  if (id === "watch") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "51", r: "26", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M39 18H61L66 29H34Z M39 82H61L66 71H34Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("path", { d: "M50 51L50 34M50 51L62 57", stroke: palette.hi, strokeWidth: "3", strokeLinecap: "round" })
  ] });
  if (id === "cash" || id === "coin") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "27", fill: palette.secondary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "20", fill: "none", stroke: palette.hi, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("text", { x: "50", y: "61", textAnchor: "middle", fill: palette.ink, fontSize: "28", fontWeight: "950", fontFamily: "system-ui, sans-serif", children: "$" })
  ] });
  return null;
}
function WantedArt({ symbol, palette }) {
  const id = String(symbol?.id || "");
  if (id === "badge" || id === "star") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 14L58 34L80 35L63 49L68 72L50 60L32 72L37 49L20 35L42 34Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "46", r: "12", fill: palette.primary, stroke: palette.hi, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("path", { d: "M45 46H55M50 41V51", stroke: palette.hi, strokeWidth: "2" })
  ] });
  if (id === "watch") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "51", r: "25", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M50 51L50 35M50 51L61 57", stroke: palette.hi, strokeWidth: "3", strokeLinecap: "round" }),
    /* @__PURE__ */ jsx("path", { d: "M39 19H61L65 28H35Z M39 83H61L65 74H35Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "2" })
  ] });
  if (id === "rope") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M24 76C18 61 34 52 50 60C66 68 82 59 76 24", fill: "none", stroke: palette.secondary, strokeWidth: "8", strokeLinecap: "round" }),
    /* @__PURE__ */ jsx("path", { d: "M24 76C18 61 34 52 50 60C66 68 82 59 76 24", fill: "none", stroke: palette.hi, strokeOpacity: ".55", strokeWidth: "2", strokeDasharray: "4 5" })
  ] });
  if (id === "wanted") return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M28 22L72 22L78 78L22 78Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("circle", { cx: "50", cy: "51", r: "17", fill: palette.bg, stroke: palette.primary, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M41 47L47 53M59 47L53 53M43 61Q50 56 57 61", stroke: palette.hi, strokeWidth: "3", fill: "none", strokeLinecap: "round" })
  ] });
  return null;
}
function ThemeCrest({ templateId, symbol, palette }) {
  const id = String(symbol?.id || "");
  if (templateId === "gates-ascent") {
    if (id === "bolt") return /* @__PURE__ */ jsx("path", { d: "M57 14L29 53H47L40 86L71 43H53Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" });
    if (id === "crown") return Royal({ palette, letter: "" });
    if (id === "gate") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M24 78V40Q50 15 76 40V78", fill: "none", stroke: palette.primary, strokeWidth: "8" }),
      /* @__PURE__ */ jsx("path", { d: "M33 78V45Q50 29 67 45V78", fill: "none", stroke: palette.secondary, strokeWidth: "5" })
    ] });
  }
  if (templateId === "blue-samurai" || templateId === "ghostblade-strike") {
    if (id === "katana" || id === "ghost" || id === "samurai") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M23 74L68 25", stroke: palette.hi, strokeWidth: "7", strokeLinecap: "round" }),
      /* @__PURE__ */ jsx("path", { d: "M26 78L71 29", stroke: palette.primary, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M25 70L36 81M31 64L42 75", stroke: palette.secondary, strokeWidth: "4", strokeLinecap: "round" }),
      /* @__PURE__ */ jsx("path", { d: "M63 24L77 18L71 32Z", fill: palette.secondary })
    ] });
    if (id === "mask" || id === "shogun") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M25 29Q50 15 75 29L70 66Q50 83 30 66Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M34 43L44 39L50 45L56 39L66 43L60 55H40Z", fill: palette.ink }),
      /* @__PURE__ */ jsx("path", { d: "M42 62Q50 67 58 62", fill: "none", stroke: palette.hi, strokeWidth: "3" })
    ] });
  }
  if (templateId === "mummy-cascade") {
    if (id === "mask") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M27 23Q50 13 73 23L68 77Q50 87 32 77Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M34 40L46 36L50 44L54 36L66 40L61 55H39Z", fill: palette.ink }),
      /* @__PURE__ */ jsx("path", { d: "M40 65Q50 70 60 65", fill: "none", stroke: palette.secondary, strokeWidth: "4" })
    ] });
    if (id === "ankh") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("circle", { cx: "50", cy: "29", r: "13", fill: "none", stroke: palette.secondary, strokeWidth: "6" }),
      /* @__PURE__ */ jsx("path", { d: "M50 42V82M32 52H68M39 82H61", stroke: palette.primary, strokeWidth: "7", strokeLinecap: "round" })
    ] });
    if (id === "flame" || id === "sun") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M50 83C26 75 24 52 42 40C41 53 51 55 53 42C62 52 65 42 64 29C82 49 75 75 50 83Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M50 71C43 63 46 55 51 50C56 58 57 64 50 71Z", fill: palette.hi })
    ] });
  }
  if (templateId === "miko-spirit") {
    if (id === "torii") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M22 31H78M29 20H71M32 31V82M68 31V82M22 20H78", stroke: palette.primary, strokeWidth: "7", strokeLinecap: "round" }),
      /* @__PURE__ */ jsx("path", { d: "M38 50H62", stroke: palette.secondary, strokeWidth: "4" })
    ] });
    if (id === "fox" || id === "miko") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M26 27L39 35Q50 29 61 35L74 27L69 71Q50 84 31 71Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M36 47L45 43L50 49L55 43L64 47L59 60H41Z", fill: palette.ink }),
      /* @__PURE__ */ jsx("path", { d: "M42 68Q50 73 58 68", fill: "none", stroke: palette.hi, strokeWidth: "3" })
    ] });
  }
  if (templateId === "forge-anvil") {
    if (id === "anvil") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M24 62H76L69 78H31Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M34 56H66L72 63H28Z", fill: palette.secondary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M43 63V82H57V63Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" })
    ] });
    if (id === "hammer") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("path", { d: "M28 31L67 70", stroke: palette.secondary, strokeWidth: "9", strokeLinecap: "round" }),
      /* @__PURE__ */ jsx("path", { d: "M63 28L77 42L66 53L52 39Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M23 28H47V39H23Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" })
    ] });
    if (id === "molten-coin" || id === "gem") return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("circle", { cx: "50", cy: "50", r: "27", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
      /* @__PURE__ */ jsx("path", { d: "M33 42Q50 28 67 42", fill: "none", stroke: palette.hi, strokeWidth: "5", strokeLinecap: "round" }),
      /* @__PURE__ */ jsx("path", { d: "M34 61Q50 70 66 61", fill: "none", stroke: palette.secondary, strokeWidth: "4" })
    ] });
  }
  return null;
}
function GenericEmblem({ symbol, palette }) {
  const label = String(symbol?.label || symbol?.id || "?").slice(0, 5).toUpperCase();
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("path", { d: "M50 14L79 29V55Q73 75 50 86Q27 75 21 55V29Z", fill: palette.primary, stroke: palette.ink, strokeWidth: "3" }),
    /* @__PURE__ */ jsx("path", { d: "M50 22L70 33V54Q65 68 50 76Q35 68 30 54V33Z", fill: palette.bg, stroke: palette.secondary, strokeWidth: "2" }),
    /* @__PURE__ */ jsx("text", { x: "50", y: "57", textAnchor: "middle", fill: palette.hi, fontSize: label.length > 3 ? "12" : "20", fontWeight: "950", fontFamily: "system-ui, sans-serif", stroke: palette.ink, strokeWidth: "1.2", paintOrder: "stroke", children: label }),
    Spark({ x: 25, y: 28, r: 2, color: palette.hi }),
    Spark({ x: 76, y: 67, r: 1.5, color: palette.hi })
  ] });
}
function SymbolBody({ templateId, symbol, palette }) {
  const type = String(symbol?.type || "").toLowerCase();
  const label = String(symbol?.label || "").toUpperCase();
  if (type === "wild") return CrestBadge({ palette, label: "WILD", kind: "wild" });
  if (type === "scatter" || label === "BONUS" || label === "SCAT") {
    return CrestBadge({ palette, label: label === "SCAT" ? "SCATTER" : "BONUS", kind: "scatter" });
  }
  const letter = rankLetter(symbol);
  if (letter) return Royal({ palette, letter });
  const art = templateId === "phoenix-megaways" ? PhoenixArt({ symbol, palette }) : templateId === "gummy-drops" ? GummyArt({ symbol, palette }) : templateId === "vault-rush" ? VaultArt({ symbol, palette }) : templateId === "wanted-revelation" ? WantedArt({ symbol, palette }) : ThemeCrest({ templateId, symbol, palette });
  return art || GenericEmblem({ symbol, palette });
}
function SlotSymbolArt({ symbol, templateId = "default", forceFallback = false }) {
  const key = safeKey(`${templateId}-${symbol?.id || symbol?.label || "symbol"}`);
  const asset = forceFallback ? undefined : resolveSlotSymbolAsset(symbol, templateId);
  if (asset) {
    const label = symbol?.label || symbol?.id || "slot symbol";
    return /* @__PURE__ */ jsx("img", {
      className: "slot-symbol-art slot-symbol-art-image",
      src: asset,
      alt: label,
      loading: "eager",
      decoding: "async",
      draggable: "false",
    });
  }
  const palette = { ...getSlotSymbolPalette(templateId, symbol), jewelId: `slot-jewel-${key}` };
  const label = symbol?.label || symbol?.id || "slot symbol";
  return /* @__PURE__ */ jsxs("svg", { className: "slot-symbol-art", viewBox: "0 0 100 100", role: "img", "aria-label": label, focusable: "false", preserveAspectRatio: "xMidYMid meet", children: [
    /* @__PURE__ */ jsxs("defs", { children: [
      /* @__PURE__ */ jsxs("filter", { id: `slot-glow-${key}`, x: "-35%", y: "-35%", width: "170%", height: "170%", children: [
        /* @__PURE__ */ jsx("feGaussianBlur", { stdDeviation: "2.1", result: "blur" }),
        /* @__PURE__ */ jsxs("feMerge", { children: [
          /* @__PURE__ */ jsx("feMergeNode", { in: "blur" }),
          /* @__PURE__ */ jsx("feMergeNode", { in: "SourceGraphic" })
        ] })
      ] }),
      /* @__PURE__ */ jsxs("linearGradient", { id: `slot-metal-${key}`, x1: "0", y1: "0", x2: "0", y2: "1", children: [
        /* @__PURE__ */ jsx("stop", { offset: "0", stopColor: palette.hi, stopOpacity: ".85" }),
        /* @__PURE__ */ jsx("stop", { offset: ".38", stopColor: palette.primary }),
        /* @__PURE__ */ jsx("stop", { offset: "1", stopColor: palette.secondary })
      ] }),
      /* @__PURE__ */ jsxs("linearGradient", { id: palette.jewelId, x1: "0", y1: "0", x2: "1", y2: "1", children: [
        /* @__PURE__ */ jsx("stop", { offset: "0", stopColor: palette.hi, stopOpacity: ".92" }),
        /* @__PURE__ */ jsx("stop", { offset: ".22", stopColor: palette.primary }),
        /* @__PURE__ */ jsx("stop", { offset: ".58", stopColor: palette.secondary }),
        /* @__PURE__ */ jsx("stop", { offset: "1", stopColor: palette.primary, stopOpacity: ".72" })
      ] })
    ] }),
    /* @__PURE__ */ jsx("g", { filter: `url(#slot-glow-${key})`, children: Tile({ palette, children: SymbolBody({ templateId, symbol, palette }) }) }),
    /* @__PURE__ */ jsx("rect", { x: "9", y: "9", width: "82", height: "82", rx: "17", fill: `url(#${palette.jewelId})`, opacity: ".1", pointerEvents: "none" }),
    /* @__PURE__ */ jsx("path", { d: "M18 18H82Q92 18 92 28V36H8V28Q8 18 18 18Z", fill: `url(#slot-metal-${key})`, opacity: ".16", pointerEvents: "none" }),
    /* @__PURE__ */ jsx("path", { d: "M20 24H70", stroke: palette.hi, strokeOpacity: ".72", strokeWidth: "2", strokeLinecap: "round", pointerEvents: "none" })
  ] });
}
function getSlotSymbolArtKey(symbol, templateId) {
  return `${templateId || "default"}:${symbol?.id || symbol?.label || "symbol"}`;
}
export {
  SlotSymbolArt,
  getSlotSymbolArtKey,
  getSlotSymbolPalette,
  resolveSlotSymbolAsset,
  // Stable alias for presentation components and preloaders.
  resolveSlotSymbolAsset as getSlotSymbolAsset,
};
