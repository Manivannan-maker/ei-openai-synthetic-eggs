import fs from "fs";
import { generateImage } from "./synthetic-generator.js";

// Parse --name value pairs
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
    args[argv[i].replace(/^--/, "")] = argv[i + 1];
}

const prompt = args["prompt"];
if (!prompt) throw new Error("--prompt is required");

const label = args["label"] ?? "egg";
const count = parseInt(args["count"] ?? "1", 10);
const model = args["model"] ?? "gpt-image-2.6-flare";
const category = args["upload-category"] ?? "split";
const jobId = args["synthetic-data-job-id"];
const skipUpload = args["skip-upload"] === "true";
const apiKey = args["openai-api-key"] ?? process.env.OPENAI_API_KEY;

const eiKey = process.env.EI_PROJECT_API_KEY;
const host = process.env.EI_INGESTION_HOST ?? "edgeimpulse.com";
const ingestion = `https://ingestion.${host}`;

if (!skipUpload && !eiKey) throw new Error("EI_PROJECT_API_KEY is not set");

fs.mkdirSync("output", { recursive: true });

for (let i = 0; i < count; i++) {
    const png = await generateImage({ prompt, model, apiKey });
    const name = `${label}-${Date.now()}-${i}.png`;
    fs.writeFileSync(`output/${name}`, png);
    console.log(`Generated ${name}`);

    if (skipUpload) continue;

    const form = new FormData();
    form.append("data", new Blob([png], { type: "image/png" }), name);

    const headers = { "x-api-key": eiKey, "x-label": label };
    if (jobId) headers["x-synthetic-data-job-id"] = jobId;

    const res = await fetch(`${ingestion}/api/${category}/files`, {
        method: "POST",
        headers,
        body: form,
    });
    if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
    console.log(`Uploaded ${name}`);
}
console.log("Generation completed");