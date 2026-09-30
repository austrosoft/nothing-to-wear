/**
 * A believable 16-piece womenswear closet, built through the app's own API with
 * no model call: photos go to /api/images (ingest only) and garments to
 * /api/items with every label filled in, so nothing is left for the labeller.
 *
 * For real-model stylist tests on a throwaway server, where copying a real
 * closet is not allowed. Needs the server's invite code.
 *
 *   node testing/standin-closet.mjs <base-url> <invite-code> <email> <password>
 */
import sharp from "sharp";

const [base, invite, email, password] = process.argv.slice(2);
if (!base || !invite || !email || !password) {
  console.error("usage: standin-closet.mjs <base-url> <invite> <email> <password>");
  process.exit(2);
}

const C = {
  black: "#1c1c1e", white: "#f6f5f2", cream: "#efe5d0", beige: "#d7c5a8",
  tan: "#c29a68", brown: "#6d4a30", navy: "#1f2a4a", "light blue": "#a2c8e6",
  blue: "#2f5fbf", grey: "#9aa0a8", olive: "#6b6e3c", burgundy: "#6e1c2e",
  pink: "#e79ab4", red: "#c1272d", charcoal: "#3c4149",
};
const col = (...names) => names.map((name) => ({ name, hex: C[name] }));

const GARMENTS = [
  { name: "White cotton button-down shirt", category: "top", colors: col("white"), material: "cotton poplin", formality: 3, warmth: 2, fit: "regular", seasons: ["spring", "summer", "fall"], wearType: "work", styleDescription: "Crisp and slightly relaxed through the body. Tucked into tailored trousers it reads office-ready; half-tucked over jeans with sleeves pushed up it goes weekend." },
  { name: "Black ribbed knit top", category: "top", colors: col("black"), material: "viscose rib", formality: 2, warmth: 2, fit: "slim", seasons: ["spring", "fall", "winter"], styleDescription: "A close, long-sleeved base layer. Works under blazers and cardigans, and alone with a midi skirt and gold jewellery for evening." },
  { name: "Striped Breton tee", category: "top", colors: col("navy", "white"), pattern: "striped", material: "cotton jersey", formality: 2, warmth: 2, fit: "regular", seasons: ["spring", "summer", "fall"], wearType: "non_work", styleDescription: "Classic navy and white stripe, boxy crew neck. Easy with jeans and loafers or tucked into a skirt." },
  { name: "Oatmeal merino crewneck sweater", category: "top", colors: col("beige"), material: "merino wool", formality: 2, warmth: 4, fit: "relaxed", seasons: ["fall", "winter"], styleDescription: "Soft, warm, slightly oversized. Layers over the white shirt with the collar out, or alone with trousers." },
  { name: "Pink silk camisole", category: "top", colors: col("pink"), material: "silk", formality: 3, warmth: 1, fit: "regular", seasons: ["summer"], wearType: "non_work", styleDescription: "Bias-cut with thin straps. Dinner with the black trousers, or under the blazer for a softer evening look." },
  { name: "Dark indigo straight jeans", category: "bottom", colors: col("navy"), material: "denim", formality: 2, warmth: 3, fit: "straight", seasons: ["spring", "fall", "winter"], wearType: "non_work", styleDescription: "Clean dark wash, high rise, full length. The weekend foundation: tees, knits, the trench." },
  { name: "Black tailored wide-leg trousers", category: "bottom", colors: col("black"), material: "wool blend", formality: 4, warmth: 3, fit: "tailored", seasons: ["spring", "fall", "winter"], wearType: "work", styleDescription: "Pressed crease, high waist, floor-skimming. Sharp with the shirt and blazer for work, or a camisole for dinner." },
  { name: "Camel pleated midi skirt", category: "bottom", colors: col("tan"), material: "crepe", formality: 3, warmth: 2, fit: "flowy", seasons: ["spring", "fall"], styleDescription: "Moves when she walks. Knit on top for autumn, tucked shirt for the office." },
  { name: "Navy wrap dress", category: "dress", colors: col("navy"), material: "jersey", formality: 3, warmth: 2, fit: "regular", seasons: ["spring", "summer", "fall"], styleDescription: "Knee-length, flattering wrap. Works for the office with the blazer, for dinner with heels." },
  { name: "Floral summer sundress", category: "dress", colors: col("light blue", "white"), pattern: "floral", material: "cotton voile", formality: 2, warmth: 1, fit: "flowy", seasons: ["summer"], wearType: "non_work", styleDescription: "Light, breezy, small blue florals. Sandals and a straw bag; the denim jacket if evenings are cool." },
  { name: "Black single-breasted blazer", category: "outerwear", colors: col("black"), material: "wool", formality: 4, warmth: 3, fit: "tailored", seasons: ["spring", "fall", "winter"], wearType: "work", styleDescription: "Sharp shoulders, one button. Lifts a tee and jeans as easily as it finishes the tailored trousers." },
  { name: "Beige trench coat", category: "outerwear", colors: col("beige"), material: "cotton gabardine", formality: 3, warmth: 3, fit: "relaxed", seasons: ["spring", "fall"], styleDescription: "Belted, mid-length. Over anything for rain, and the thing that makes jeans look put together." },
  { name: "Charcoal wool winter coat", category: "outerwear", colors: col("charcoal"), material: "wool", formality: 3, warmth: 5, fit: "regular", seasons: ["winter"], styleDescription: "Long and heavy, for real cold. Over the sweater and jeans or the trousers." },
  { name: "White leather sneakers", category: "shoes", colors: col("white"), material: "leather", formality: 2, warmth: 3, seasons: ["spring", "summer", "fall"], styleDescription: "Minimal low-tops. With jeans, the sundress or the wrap dress to dress it down." },
  { name: "Black leather loafers", category: "shoes", colors: col("black"), material: "leather", formality: 3, warmth: 3, seasons: ["spring", "fall", "winter"], wearType: "work", styleDescription: "Polished, low heel. Office staple with trousers and skirts." },
  { name: "Brown leather ankle boots", category: "shoes", colors: col("brown"), material: "suede", formality: 3, warmth: 4, seasons: ["fall", "winter"], styleDescription: "Block heel, suede. With jeans and the midi skirt through autumn." },
];

let cookie = "";
async function call(path, init = {}) {
  const res = await fetch(base + path, {
    ...init,
    redirect: "manual",
    headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return res;
}

async function photo(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const garment = await sharp({ create: { width: 600, height: 800, channels: 3, background: { r, g, b } } }).png().toBuffer();
  return sharp({ create: { width: 1000, height: 1300, channels: 3, background: { r: 222, g: 218, b: 208 } } })
    .composite([{ input: garment, top: 250, left: 200 }])
    .jpeg({ quality: 85 })
    .toBuffer();
}

const signup = new FormData();
signup.set("invite", invite);
signup.set("name", "Stand-in");
signup.set("email", email);
signup.set("password", password);
signup.set("styleFor", "women");
let res = await call("/api/signup", { method: "POST", body: signup });
if (!cookie) {
  // Already signed up on an earlier run: log in instead.
  const login = new FormData();
  login.set("email", email);
  login.set("password", password);
  res = await call("/api/login", { method: "POST", body: login });
}
if (!cookie) throw new Error(`could not sign in (HTTP ${res.status})`);

const existing = await (await call("/api/items")).json();
if (existing.data?.items?.length) {
  console.log(`closet already has ${existing.data.items.length} garments, nothing to do`);
  process.exit(0);
}

for (const g of GARMENTS) {
  const form = new FormData();
  form.set("files", new Blob([await photo(g.colors[0].hex)], { type: "image/jpeg" }), "p.jpg");
  const up = await (await call("/api/images", { method: "POST", body: form })).json();
  if (!up.ok) throw new Error(`upload failed: ${JSON.stringify(up)}`);
  const made = await (
    await call("/api/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...g, status: "owned", aiGenerated: 0, imageIds: [up.data[0].id] }),
    })
  ).json();
  if (!made.ok) throw new Error(`${g.name}: ${JSON.stringify(made)}`);
  process.stdout.write(".");
}
console.log(`\n${GARMENTS.length} garments in the stand-in closet`);
