import fs from "fs";
import path from "path";
import { editImage } from "./synthetic-generator.js";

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

const prompt = args["prompt"];
if (!prompt) throw new Error("--prompt is required");
const inputImage = args["input-image"];
if (!inputImage) throw new Error("--input-image is required");

const label = args["label"] ?? "cracked-egg";
const count = parseInt(args["count"] ?? "1", 10);
const model = args["model"] ?? "gpt-image-2.6-flare";
const size = args["size"] ?? "1024x1024";
const category = args["upload-category"] ?? "split";
const jobId = args["synthetic-data-job-id"];
const skipUpload = args["skip-upload"] === "true";

const apiKey = args["openai-api-key"] ?? process.env.OPENAI_API_KEY;
if (!(apiKey ?? "").startsWith("sk-")) throw new Error("No OpenAI key starting with sk- was received.");

const eiKey = process.env.EI_PROJECT_API_KEY;
const host = process.env.EI_INGESTION_HOST ?? "edgeimpulse.com";
const ingestion = `https://ingestion.${host}`;
if (!skipUpload && !eiKey) throw new Error("EI_PROJECT_API_KEY is not set");

// Load the input image from a URL or from the input/ folder
async function loadInput(ref) {
    if (/^https?:\/\//i.test(ref)) {
        const res = await fetch(ref);
        if (!res.ok) throw new Error(`Could not download input image: ${res.status}`);
        const mimeType = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
        return { imageBuffer: Buffer.from(await res.arrayBuffer()), mimeType };
    }
    const file = path.join("input", path.basename(ref));
    const ext = path.extname(file).toLowerCase();
    const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    return { imageBuffer: fs.readFileSync(file), mimeType };
}

const { imageBuffer, mimeType } = await loadInput(inputImage);
fs.mkdirSync("output", { recursive: true });

for (let i = 0; i < count; i++) {
    const png = await editImage({ prompt, model, imageBuffer, mimeType, size, apiKey });
    const name = `${label}-${Date.now()}-${i}.png`;
    fs.writeFileSync(`output/${name}`, png);
    console.log(`Generated ${name}`);

    if (skipUpload) continue;

    const form = new FormData();
    form.append("data", new Blob([png], { type: "image/png" }), name);
    const headers = { "x-api-key": eiKey, "x-label": label };
    if (jobId) headers["x-synthetic-data-job-id"] = jobId;

    const res = await fetch(`${ingestion}/api/${category}/files`, { method: "POST", headers, body: form });
    if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
    console.log(`Uploaded ${name}`);
}
console.log("Generation completed");