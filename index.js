import fs from "fs";
import path from "path";
import sharp from "sharp";
import OpenAI from "openai";
import { generateCrackedEgg } from "./crack-generator.js";
import { findMainEgg, drawEggBoxes } from "./single-egg.js";

// Parse args: a flag followed by another flag (or nothing) is treated as true
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const name = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[name] = "true";
    else { args[name] = next; i++; }
}
console.log("Received args:", Object.keys(args).join(", "));

const prompt = args["prompt"] ??
    "Add a realistic hairline crack to the shell of this egg, with fine branching lines and a slight shadow inside the crack.";
const inputImage = args["input-image"];
if (!inputImage) throw new Error("--input-image is required");

const labels = { cracked: args["label-cracked"] ?? "Cracked", intact: args["label-intact"] ?? "Intact" };
const minZoom = parseFloat(args["min-zoom"] ?? "1"); // 1 = no crop, keeps the whole egg in view
const crackPartial = !["false", "0", "no"].includes(String(args["crack-partial"] ?? "true").toLowerCase());
const detectOnly = args["detect-only"] === "true";
const crackCount = parseInt(args["cracks-per-image"] ?? "1", 10);
const count = parseInt(args["count"] ?? "1", 10);
const intactShare = Math.min(1, Math.max(0, parseFloat(args["intact-share"] ?? "0")));
const model = args["model"] ?? "gpt-image-2.6-flare";
const minCrack = parseFloat(args["min-crack"] ?? "0.25");
const maxCrack = parseFloat(args["max-crack"] ?? "0.85");
const outSize = parseInt(args["output-size"] ?? "640", 10);
const category = args["upload-category"] ?? "split";
const jobId = args["synthetic-data-job-id"];
const skipUpload = args["skip-upload"] === "true";

const apiKey = args["openai-api-key"] ?? process.env.OPENAI_API_KEY;
if (!process.env.STUB_EDIT && !(apiKey ?? "").startsWith("sk-")) {
    throw new Error("No OpenAI key starting with sk- was received.");
}
const client = new OpenAI({ apiKey: apiKey ?? "stub" });

const eiKey = process.env.EI_PROJECT_API_KEY;
const host = process.env.EI_INGESTION_HOST ?? "edgeimpulse.com";
const ingestion = `https://ingestion.${host}`;
if (!skipUpload && !eiKey) throw new Error("EI_PROJECT_API_KEY is not set");

function toDirectUrl(url) {
    const m = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url;
}
function sniffMime(buf) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return "image/png";
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
    return null;
}
async function loadInput(ref) {
    let buf;
    if (/^https?:\/\//i.test(ref)) {
        const res = await fetch(toDirectUrl(ref));
        if (!res.ok) throw new Error(`Could not download input image: ${res.status}`);
        buf = Buffer.from(await res.arrayBuffer());
    } else {
        buf = fs.readFileSync(path.join("input", path.basename(ref)));
    }
    if (!sniffMime(buf)) throw new Error("The input image is not a JPEG, PNG or WebP file. A URL must link directly to the image file.");
    return buf;
}

// Egg boxes: [x, y, width, height] or [x, y, width, height, state]
//   state "intact" (default) = whole intact egg, may get a new crack
//   state "partial"          = intact egg cut off by the image edge (labeled intact, never cracked)
//   state "cracked"          = already cracked in the photo (labeled cracked, never edited)
// Values above 1 are pixels of the input image, otherwise fractions 0..1.
async function parseBoxes(raw, imageBuffer) {
    const list = JSON.parse(raw);
    if (!Array.isArray(list) || !list.length) throw new Error("--egg-boxes must be a non-empty JSON array");
    const { info } = await sharp(imageBuffer).rotate().toBuffer({ resolveWithObject: true });
    return list.map((b) => {
        if (!Array.isArray(b) || b.length < 4) throw new Error("Each egg box must be [x,y,w,h] or [x,y,w,h,state]");
        const state = b[4] ?? "intact";
        if (!["intact", "partial", "cracked"].includes(state)) throw new Error(`Unknown egg state "${state}"`);
        const nums = b.slice(0, 4);
        const pixels = nums.some((v) => v > 1);
        const [x, y, w, h] = pixels ? [nums[0] / info.width, nums[1] / info.height, nums[2] / info.width, nums[3] / info.height] : nums;
        return { x, y, w, h, state };
    });
}

const imageBuffer = await loadInput(inputImage);
fs.mkdirSync("output", { recursive: true });

// Egg location: typed in (--egg-boxes), or the one main egg found locally from its colour (no API call)
let eggs;
if (args["egg-boxes"]) {
    eggs = await parseBoxes(args["egg-boxes"], imageBuffer);
    console.log(`Using ${eggs.length} egg boxes from --egg-boxes`);
} else {
    const egg = await findMainEgg(imageBuffer);
    if (!egg) throw new Error("Could not find an egg in the input image. Pass --egg-boxes with its position.");
    // in a close-up the main egg often touches the photo's edge; it is still the egg to crack
    if (egg.w >= 0.4 && egg.h >= 0.4) { egg.state = "intact"; egg.main = true; }
    eggs = [egg];
    console.log("Found main egg:", JSON.stringify(egg));
}
await drawEggBoxes(imageBuffer, eggs, "output/detected-eggs.png"); // local check only, not uploaded
if (detectOnly) { console.log("Wrote output/detected-eggs.png"); process.exit(0); }
if (!eggs.some((e) => e.state === "intact" || (crackPartial && e.state === "partial"))) {
    throw new Error("No egg was found that can be cracked. Check output/detected-eggs.png or pass --egg-boxes.");
}
const input = { file: imageBuffer, eggs };

let made = 0;
// which images stay intact (no crack, no OpenAI call): round(count x share) of them, at random positions
const intactCount = Math.round(count * intactShare);
const intactAt = new Set([...Array(count).keys()].sort(() => Math.random() - 0.5).slice(0, intactCount));
console.log(`Making ${count - intactCount} cracked and ${intactCount} intact images`);
const usedSpots = []; // crack spots used so far, so each image gets a crack in a new place
for (let i = 0; i < count; i++) {
    let result;
    try {
        result = await generateCrackedEgg({
            client, model, input, prompt, labels, crackCount, minCrack, maxCrack, outSize, minZoom, crackPartial, usedSpots, noCrack: intactAt.has(i),
        });
    } catch (e) {
        console.log(`Skipped image ${i + 1}: ${e.message}`);
        continue;
    }
    const { png, boxes, meta } = result;
    usedSpots.push(...result.spots);
    made++;
    const name = `egg-${Date.now()}-${i}.png`;
    fs.writeFileSync(`output/${name}`, png);
    fs.writeFileSync(`output/${name}.boxes.json`, JSON.stringify(boxes, null, 2)); // for checking locally
    console.log(`Generated ${name}`, JSON.stringify(meta), `${boxes.filter((b) => b.label === labels.cracked).length} cracked / ${boxes.filter((b) => b.label === labels.intact).length} intact`);

    if (skipUpload) continue;

    const form = new FormData();
    form.append("data", new Blob([png], { type: "image/png" }), name);
    const headers = { "x-api-key": eiKey, "x-label": boxes.some((b) => b.label === labels.cracked) ? labels.cracked : labels.intact, "x-bounding-boxes": JSON.stringify(boxes) };
    if (jobId) headers["x-synthetic-data-job-id"] = jobId;

    const res = await fetch(`${ingestion}/api/${category}/files`, { method: "POST", headers, body: form });
    if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
    console.log(`Uploaded ${name}`);
}
if (!made) throw new Error("No images could be generated.");
console.log("Generation completed");
