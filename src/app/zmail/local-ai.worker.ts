import { env, pipeline } from '@huggingface/transformers';
import { sha256 } from '@noble/hashes/sha256';
const scope = globalThis as any;
const CACHE = 'zelf-zmail-models-v1';
let models: any[] = [], loadedId = '', active: any = null, busy = false;
env.allowRemoteModels = false; env.allowLocalModels = true; env.useBrowserCache = false; env.useCustomCache = true;
env.backends.onnx.wasm!.numThreads = 1;
env.backends.onnx.wasm!.proxy = false;
env.backends.onnx.wasm!.wasmPaths = new URL('./assets/onnx/', scope.location.href).href;
env.customCache = {
    async match(request: string) {
        const file = models.flatMap(model => model.files.map((file: any) => ({ ...file, repository: model.repository })))
            .find(file => file.url === request || request === `/models/${file.repository}/${file.path}`);
        return file ? (await caches.open(CACHE)).match(file.url) : undefined;
    },
    async put() { throw new Error('Only verified model downloads may enter the cache.'); },
};
async function download(model: any, requestId: number): Promise<void> {
    const cache = await caches.open(CACHE);
    const estimate = await navigator.storage.estimate();
    if (estimate.quota && estimate.quota - (estimate.usage || 0) < model.bytes + Math.max(...model.files.map((f: any) => f.bytes))) throw new Error('There is not enough browser storage for this model.');
    let downloaded = 0;
    for (const file of model.files) {
        const existing = await cache.match(file.url);
        if (existing?.headers.get('X-Zelf-SHA256') === file.sha256) { downloaded += file.bytes; continue; }
        const url = new URL(file.url);
        if (url.origin !== 'https://huggingface.co' || !url.pathname.includes(`/resolve/${model.revision}/`)) throw new Error('Untrusted model source.');
        const response = await fetch(file.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(600000) });
        if (!response.ok || !response.body) throw new Error('Model download failed. Retry when connected.');
        // Hash while streaming to a separate cache. A 570 MB model must not need
        // multiple full-size JS buffers, and inference never sees unchecked data.
        const staging = await caches.open(`${CACHE}-staging`), hash = sha256.create(); let size = 0;
        try {
            const verifiedStream = response.body.pipeThrough(new TransformStream({ transform(chunk, controller) {
                size += chunk.byteLength; if (size > file.bytes) throw new Error('Model size check failed.');
                hash.update(chunk); controller.enqueue(chunk);
            } }));
            await staging.put(file.url, new Response(verifiedStream));
            const digest = [...hash.digest()].map(v => v.toString(16).padStart(2,'0')).join('');
            if (size !== file.bytes || digest !== file.sha256) throw new Error('Model integrity check failed.');
            const staged = await staging.match(file.url);
            if (!staged) throw new Error('Model staging failed.');
            await cache.put(file.url, new Response(staged.body, { headers: { 'Content-Type': 'application/octet-stream', 'X-Zelf-SHA256': file.sha256 } }));
        } finally { await staging.delete(file.url); }
        downloaded += size;
        scope.postMessage({ requestId, progress: Math.round(downloaded / model.bytes * 100) });
    }
}
async function load(id: string): Promise<any> {
    if (loadedId === id && active) return active;
    await active?.dispose(); active = null; loadedId = '';
    const model = models.find(model => model.id === id);
    if (!model) throw new Error('Unknown model.');
    const cache = await caches.open(CACHE);
    for (const file of model.files) if (!(await cache.match(file.url))) throw new Error('Download the model before using local AI.');
    if (id === 'compose' && !scope.navigator.gpu) throw new Error('Local composition needs WebGPU on this device. Search and labels work without it.');
    active = await (pipeline as any)(id === 'compose' ? 'text-generation' : 'feature-extraction', model.repository, {
        revision: model.revision, dtype: model.dtype, device: id === 'compose' ? 'webgpu' : 'wasm', local_files_only: true,
    });
    loadedId = id; return active;
}
async function embeddings(id: string, text: string[]): Promise<number[][]> {
    const model = await load(id), rows: number[][] = [];
    for (const value of text) rows.push((await model(value.slice(0, 4000), { pooling: 'mean', normalize: true, truncation: true, max_length: 512 })).tolist()[0]);
    return rows;
}
const similarity = (a: number[], b: number[]): number => a.reduce((sum, value, i) => sum + value * (b[i] || 0), 0);
scope.onmessage = async ({ data }: any) => {
    if (busy) { scope.postMessage({ requestId: data.requestId, error: 'Local AI is already running.' }); return; }
    busy = true;
    try {
        if (!models.length) models = (await (await fetch(new URL('./assets/zmail-models.json', scope.location.href))).json()).models;
        let result: any;
        if (data.action === 'download') await download(models.find(m => m.id === data.model), data.requestId);
        else if (data.action === 'remove') { await active?.dispose(); active = null; loadedId = ''; const cache = await caches.open(CACHE); for (const f of models.find(m => m.id === data.model).files) await cache.delete(f.url); }
        else if (data.action === 'search') {
            const vectors = await embeddings('search', [`query: ${data.query}`, ...data.texts.map((text: string) => `passage: ${text}`)]);
            result = vectors.slice(1).map((vector, index) => ({ index, score: similarity(vectors[0], vector) })).sort((a, b) => b.score - a.score);
        } else if (data.action === 'label') {
            if (!data.examples.length) throw new Error('Label at least one message first. Suggestions learn only from your local examples.');
            const vectors = await embeddings('search', [`passage: ${data.text}`, ...data.examples.map((e: any) => `passage: ${e.text}`)]);
            const scored = vectors.slice(1).map((vector, index) => ({ label: data.examples[index].label, score: similarity(vectors[0], vector) })).sort((a, b) => b.score - a.score);
            result = scored[0]; // E5 embeddings + local nearest-neighbour classification; the archived mmBERT MLM has no mail classification head.
        } else if (data.action === 'compose') {
            const model = await load('compose');
            result = await model([{ role: 'system', content: 'Draft a concise email using the user instructions. Do not send anything. /no_think' }, { role: 'user', content: data.prompt.slice(0,4000) }], { max_new_tokens: 256, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } });
        }
        scope.postMessage({ requestId: data.requestId, result });
    } catch (error: any) { scope.postMessage({ requestId: data.requestId, error: error.message || 'Local AI failed.' }); }
    finally { busy = false; }
};
