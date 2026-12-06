import sharp from "sharp";

// Find the one main egg in a photo, locally (no API call), from its colour:
// brown/orange shell against a grey carton. Returns { x, y, w, h, state } as fractions 0..1,
// or null when no egg-coloured area is found.
export async function findMainEgg(imageBuffer) {
    const W = 200;
    const { data, info } = await sharp(imageBuffer).rotate().resize(W, W, { fit: "fill" })
        .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const n = W * W;

    // warmth of a pixel: how far red is above blue, relative to red (egg shell high, grey carton low)
    const warmth = (i) => { const r = data[i * 3], b = data[i * 3 + 2]; return r > 0 ? (r - b) / r : 0; };
    // the egg sits near the centre: learn its warmth there, so pale and dark eggs both work
    const centre = [];
    for (let y = W * 0.4; y < W * 0.6; y++) for (let x = W * 0.4; x < W * 0.6; x++) centre.push(warmth((y | 0) * W + (x | 0)));
    centre.sort((a, b) => a - b);
    const cut = Math.max(0.22, centre[centre.length >> 1] * 0.8);

    let mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
        mask[i] = r > 60 && r >= g && g >= b * 0.9 && r - b > 30 && warmth(i) > cut ? 1 : 0;
    }
    // erode, so eggs that touch the main egg come apart
    const R = 4;
    for (let k = 0; k < R; k++) mask = erode(mask, W);

    // connected regions; keep the one that is big and close to the centre
    const label = new Int32Array(n).fill(-1);
    let best = null;
    for (let start = 0; start < n; start++) {
        if (!mask[start] || label[start] !== -1) continue;
        const id = start;
        const stack = [start];
        label[start] = id;
        let count = 0, x0 = W, y0 = W, x1 = 0, y1 = 0, sx = 0, sy = 0;
        while (stack.length) {
            const p = stack.pop();
            const x = p % W, y = (p / W) | 0;
            count++; sx += x; sy += y;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (const q of [p - 1, p + 1, p - W, p + W]) {
                if (q < 0 || q >= n || (q === p - 1 && x === 0) || (q === p + 1 && x === W - 1)) continue;
                if (mask[q] && label[q] === -1) { label[q] = id; stack.push(q); }
            }
        }
        const dist = Math.hypot(sx / count - W / 2, sy / count - W / 2) / (W / 2); // 0 centre .. ~1.4 corner
        const score = count * (1 - 0.6 * Math.min(1, dist));
        if (!best || score > best.score) best = { score, count, x0, y0, x1, y1 };
    }
    if (!best || best.count < n * 0.03) return null;

    // undo the erosion on the box, clamp to the image
    const x0 = Math.max(0, best.x0 - R), y0 = Math.max(0, best.y0 - R);
    const x1 = Math.min(W - 1, best.x1 + R), y1 = Math.min(W - 1, best.y1 + R);
    const box = { x: x0 / W, y: y0 / W, w: (x1 - x0 + 1) / W, h: (y1 - y0 + 1) / W };
    const touches = x0 === 0 || y0 === 0 || x1 === W - 1 || y1 === W - 1;
    return { ...box, state: touches ? "partial" : "intact" };
}

function erode(m, W) {
    const out = new Uint8Array(m.length);
    for (let y = 1; y < W - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        out[i] = m[i] & m[i - 1] & m[i + 1] & m[i - W] & m[i + W];
    }
    return out;
}

// Draw the boxes on a copy of the photo, so you can check detection (local use only, never uploaded)
export async function drawEggBoxes(imageBuffer, eggs, outPath) {
    const { data, info } = await sharp(imageBuffer).rotate().png().toBuffer({ resolveWithObject: true });
    const color = { intact: "lime", partial: "yellow", cracked: "red" };
    const sw = Math.max(3, Math.round(info.width / 250));
    const rects = eggs.map((e) =>
        `<rect x="${e.x * info.width}" y="${e.y * info.height}" width="${e.w * info.width}" height="${e.h * info.height}" ` +
        `fill="none" stroke="${color[e.state]}" stroke-width="${sw}"/>` +
        `<text x="${e.x * info.width + 6}" y="${e.y * info.height + 24}" font-size="${Math.max(14, info.width / 45)}" fill="${color[e.state]}">${e.state}</text>`).join("");
    const svg = `<svg width="${info.width}" height="${info.height}" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
    await sharp(data).composite([{ input: Buffer.from(svg) }]).png().toFile(outPath);
}
