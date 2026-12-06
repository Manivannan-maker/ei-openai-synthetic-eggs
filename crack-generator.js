import sharp from "sharp";
import { toFile } from "openai";

export const SIZE = 1024; // working resolution; all geometry is in this space
const rand = (a, b) => a + Math.random() * (b - a);

const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
};

// Move egg boxes (fractions 0..1) into a randomly cropped + zoomed view of the photo.
// Eggs cut by the new edge become "partial"; eggs that are mostly out of view are dropped.
function transformEggs(eggs, cx0, cy0, s) {
    const out = [];
    for (const e of eggs) {
        const x0 = (e.x - cx0) / s, y0 = (e.y - cy0) / s, w0 = e.w / s, h0 = e.h / s;
        const x1 = Math.max(0, x0), y1 = Math.max(0, y0);
        const x2 = Math.min(1, x0 + w0), y2 = Math.min(1, y0 + h0);
        const w = x2 - x1, h = y2 - y1;
        if (w <= 0 || h <= 0) continue;
        const visible = (w * h) / (w0 * h0);
        if (visible < 0.3 || w < 0.06 || h < 0.06) continue;
        out.push({ x: x1, y: y1, w, h, main: e.main, state: e.state === "intact" && visible < 0.97 ? "partial" : e.state });
    }
    return out;
}

const toPx = (b) => {
    const x = Math.min(SIZE - 1, Math.round(b.x * SIZE)), y = Math.min(SIZE - 1, Math.round(b.y * SIZE));
    const x2 = Math.min(SIZE, Math.max(x + 1, Math.round((b.x + b.w) * SIZE)));
    const y2 = Math.min(SIZE, Math.max(y + 1, Math.round((b.y + b.h) * SIZE)));
    return { x, y, w: x2 - x, h: y2 - y };
};

// White shape on transparent background: the crack area, clipped to the egg's own ellipse
async function crackShape(egg, crack) {
    const ex = egg.x + egg.w / 2, ey = egg.y + egg.h / 2;
    const svg = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <defs><clipPath id="egg"><ellipse cx="${ex}" cy="${ey}" rx="${egg.w / 2 * 0.92}" ry="${egg.h / 2 * 0.92}"/></clipPath></defs>
      <g clip-path="url(#egg)">
        <ellipse cx="${crack.cx}" cy="${crack.cy}" rx="${crack.len / 2}" ry="${crack.pad}"
                 fill="white" transform="rotate(${crack.angle} ${crack.cx} ${crack.cy})"/>
      </g></svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

// Use a grayscale mask as the alpha channel of an RGB image (merged by hand: sharp's joinChannel drops it)
async function withAlpha(rgbPng, grayMaskPng) {
    const rgbR = await sharp(rgbPng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const grayR = await sharp(grayMaskPng).raw().toBuffer({ resolveWithObject: true });
    const { width, height } = rgbR.info;
    const gc = grayR.info.channels; // 1 or 3, first channel holds the value
    const out = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        out[i * 4] = rgbR.data[i * 3];
        out[i * 4 + 1] = rgbR.data[i * 3 + 1];
        out[i * 4 + 2] = rgbR.data[i * 3 + 2];
        out[i * 4 + 3] = grayR.data[i * gc];
    }
    return sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

// Shift shell colour on one egg. The SAME mild shift is used for every egg in an image,
// so cracked eggs never differ from intact ones by colour.
async function tintEgg(base, egg, tint) {
    const { x, y, w, h } = egg;
    const patch = await sharp(base).extract({ left: x, top: y, width: w, height: h })
        .modulate(tint).png().toBuffer();
    const ell = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
        <ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - 1}" ry="${h / 2 - 1}" fill="white"/></svg>`);
    const gray = await sharp(ell).ensureAlpha().extractChannel(3).blur(1.5).png().toBuffer();
    const patchA = await withAlpha(patch, gray);
    return sharp(base).composite([{ input: patchA, left: x, top: y }]).png().toBuffer();
}

// Mean brightness of an image inside a (soft) mask: used to reject failed edits such as a black blob
async function regionMean(png, softPng) {
    const l = await sharp(png).resize(256, 256, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const m = await sharp(softPng).resize(256, 256, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
    let sum = 0, wsum = 0;
    for (let i = 0; i < 256 * 256; i++) {
        const w = m.data[i * m.info.channels];
        sum += l.data[i * l.info.channels] * w; wsum += w;
    }
    return wsum ? sum / wsum : 0;
}

// Keep only the fine detail of the edit (the crack lines) and take colour and shading from the
// original photo: out = original_blurred + (edited - edited_blurred). The model often shifts the
// shell's tone inside the mask; without this, that shift shows as a visible oval patch.
async function keepDetailOnly(edited, base, sigma = 6) {
    const raw = (img) => sharp(img).removeAlpha().raw().toBuffer();
    const [e, eb, bb] = await Promise.all([
        raw(edited), raw(await sharp(edited).blur(sigma).png().toBuffer()), raw(await sharp(base).blur(sigma).png().toBuffer()),
    ]);
    const out = Buffer.alloc(e.length);
    for (let i = 0; i < e.length; i++) out[i] = Math.max(0, Math.min(255, bb[i] + e[i] - eb[i]));
    return sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toBuffer();
}

async function callEdit(client, { model, base, apiMask, prompt, attempt = 0 }) {
    if (process.env.STUB_EDIT) { // local test without calling OpenAI
        if (process.env.STUB_BAD_FIRST && attempt === 0) {
            return sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer();
        }
        const line = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
          <rect width="${SIZE}" height="${SIZE}" fill="rgba(255,200,170,0.35)"/>
          ${Array.from({ length: 32 }, (_, k) => `<path d="M0 ${k * 32 + 16} ${Array.from({ length: 16 }, (_, j) => `L${j * 64 + 64} ${k * 32 + 16 + (j % 2 ? 8 : -8)}`).join(" ")}" stroke="#2a1a10" stroke-width="3" fill="none"/>`).join("")}</svg>`;
        return sharp(base).composite([{ input: Buffer.from(line) }]).png().toBuffer();
    }
    const image = await toFile(base, "egg.png", { type: "image/png" });
    const mask = await toFile(apiMask, "mask.png", { type: "image/png" });
    const rsp = await client.images.edit({ model, image, mask, prompt, size: "1024x1024" });
    return Buffer.from(rsp.data[0].b64_json, "base64");
}

// Pick where on the egg a crack goes, as a spot relative to the egg: u, v in -1..1 across its width and height,
// plus the crack's direction. Tries many random spots and keeps the one farthest from the spots already used
// in this job, so every image gets its crack in a different place.
function pickSpot(usedSpots) {
    let best = null;
    for (let k = 0; k < 60; k++) {
        const r = 0.75 * Math.sqrt(Math.random()), t = rand(0, 2 * Math.PI);
        const spot = { u: r * Math.cos(t), v: r * Math.sin(t), angle: rand(0, 180) };
        let score = 10;
        for (const s of usedSpots) {
            const dAngle = Math.min(Math.abs(spot.angle - s.angle), 180 - Math.abs(spot.angle - s.angle)) / 90;
            score = Math.min(score, Math.hypot(spot.u - s.u, spot.v - s.v) + 0.3 * dAngle);
        }
        if (!best || score > best.score) best = { ...spot, score };
        if (!usedSpots.length) break;
    }
    return { u: best.u, v: best.v, angle: best.angle };
}

// input = { file: Buffer|path, eggs: [{ x, y, w, h, state }] }  (x,y,w,h are fractions 0..1 of the image)
//   state "intact"  = whole egg, may receive a new crack
//   state "partial" = intact egg cut off by the image edge: labeled intact, never cracked
//   state "cracked" = already cracked in the photo: labeled cracked, never edited
export async function generateCrackedEgg({ client, model, input, prompt, labels, crackCount = 1, minCrack = 0.25, maxCrack = 0.85, outSize = 640, minZoom = 0.7, crackPartial = true, usedSpots = [], noCrack = false }) {
    let base = await sharp(input.file).rotate().resize(SIZE, SIZE, { fit: "fill" })
        .removeAlpha().png().toBuffer();
    let eggFracs = input.eggs;

    // random crop + zoom of the tray, so eggs land in different places and different eggs are whole
    const zoom = rand(minZoom, 1);
    if (zoom < 0.99) {
        const cx0 = rand(0, 1 - zoom), cy0 = rand(0, 1 - zoom);
        base = await sharp(base).extract({
            left: Math.round(cx0 * SIZE), top: Math.round(cy0 * SIZE),
            width: Math.round(zoom * SIZE), height: Math.round(zoom * SIZE),
        }).resize(SIZE, SIZE, { fit: "fill" }).png().toBuffer();
        eggFracs = transformEggs(eggFracs, cx0, cy0, zoom);
    }

    const eggs = eggFracs.map((e) => ({ ...toPx(e), state: e.state, main: e.main }));
    // eligible: whole intact eggs, plus mostly visible edge eggs
    // the main egg of a single-egg photo stays crackable even when the crop cuts it
    const crackable = eggs.filter((e) => e.state === "intact" || (e.main && e.state !== "cracked") ||
        (crackPartial && e.state === "partial" && Math.min(e.w, e.h) >= 150));
    if (!noCrack && !crackable.length) throw new Error("No intact eggs to crack in this view: check the detected eggs or lower min-zoom");
    // random number of cracks, 1..crackCount, on random eggs (none for an intact image)
    const nCracks = noCrack ? 0 : randInt(1, Math.max(1, Math.min(crackCount, crackable.length)));
    const chosen = shuffle(crackable).slice(0, nCracks);

    // vary shell colour: one mild shift, applied to every egg in the image
    const tint = { hue: Math.round(rand(-8, 8)), saturation: rand(0.88, 1.12), brightness: rand(0.93, 1.07) };
    for (const egg of eggs) base = await tintEgg(base, egg, tint);

    // intact image: no crack and no OpenAI call; it still gets the same crop, tint, lighting and mirroring
    let merged = base, cracks = [];
    const spots = [];
    const n = chosen.length;
    if (!noCrack) {
        // plan each crack ourselves, so we know exactly which eggs are cracked
        cracks = chosen.map((egg) => {
            const diam = Math.max(egg.w, egg.h);
            const frac = rand(minCrack, maxCrack);
            const spot = pickSpot([...usedSpots, ...spots]);
            spots.push(spot);
            return {
                frac,
                cx: egg.x + egg.w / 2 + spot.u * egg.w / 2,
                cy: egg.y + egg.h / 2 + spot.v * egg.h / 2,
                len: frac * diam, pad: 0.1 * diam, angle: spot.angle,
            };
        });
        const shapes = await Promise.all(chosen.map((egg, i) => crackShape(egg, cracks[i])));
        const shape = shapes.length === 1 ? shapes[0]
            : await sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
                .composite(shapes.map((input) => ({ input }))).png().toBuffer();

        // API mask: opaque everywhere except transparent holes where the cracks go
        const apiMask = await sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } })
            .composite([{ input: shape, blend: "dest-out" }]).png().toBuffer();
        // soft mask used to paste ONLY those regions of the edit back onto the original
        const soft = await sharp(shape).ensureAlpha().extractChannel(3).blur(8).png().toBuffer();

        const word = (f) => (f < 0.4 ? "short" : f < 0.7 ? "medium-length" : "long");
        const fullPrompt = `${prompt}\n` +
            (n === 1
                ? `There is one ${word(cracks[0].frac)} crack, and it lies only inside the transparent masked area on the egg shell. `
                : `There are ${n} cracks, one in each transparent masked area on an egg shell (lengths: ${cracks.map((c) => word(c.frac)).join(", ")}). `) +
            `Do not change anything outside the masked areas: keep the tray, the other eggs, the background, the lighting and the shell colours exactly as in the input photo.`;

        // generative edit; reject results where the masked area went black or blown out, and retry
        const baseMean = await regionMean(base, soft);
        let edited = null;
        for (let attempt = 0; attempt < 3 && !edited; attempt++) {
            const raw = await callEdit(client, { model, base, apiMask, prompt: fullPrompt, attempt });
            const candidate = await sharp(raw).resize(SIZE, SIZE, { fit: "fill" }).removeAlpha().png().toBuffer();
            const ratio = (await regionMean(candidate, soft)) / Math.max(1, baseMean);
            if (ratio >= 0.55 && ratio <= 1.6) edited = candidate;
            else console.log(`Edit rejected (masked area brightness x${ratio.toFixed(2)}), attempt ${attempt + 1} of 3`);
        }
        if (!edited) throw new Error("The model kept returning a bad edit for this image");
        // composite back so everything outside the masks is untouched
        const editedA = await withAlpha(await keepDetailOnly(edited, base), soft);
        merged = await sharp(base).composite([{ input: editedA }]).png().toBuffer();
    }

    // vary lighting, maybe mirror (all boxes are mirrored too), then resize
    let img = sharp(merged).linear(rand(0.85, 1.15), rand(-15, 15));
    const flip = Math.random() < 0.5;
    if (flip) img = img.flop();
    const s = outSize / SIZE;
    const png = await img.resize(outSize, outSize).png().toBuffer();

    // label EVERY egg: cracked (new or already cracked) or intact
    const boxes = eggs.map((e) => {
        const cracked = e.state === "cracked" || chosen.includes(e);
        const x = flip ? SIZE - (e.x + e.w) : e.x;
        return { label: cracked ? labels.cracked : labels.intact,
                 x: Math.round(x * s), y: Math.round(e.y * s), width: Math.round(e.w * s), height: Math.round(e.h * s) };
    });
    return { png, boxes, meta: { newCracks: n, lengths: cracks.map((c) => +c.frac.toFixed(2)), spots: spots.map((p) => [+p.u.toFixed(2), +p.v.toFixed(2), Math.round(p.angle)]) }, spots };
}
