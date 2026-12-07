// Explicit, reproducible model archive for #208. No mailbox data is involved.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const catalogPath = fileURLToPath(new URL('../../src/assets/zmail-models.json', import.meta.url));
const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
const destination = resolve(process.argv[2] || 'zmail-models');
const verifyOnly = process.argv.includes('--verify');
await mkdir(destination, { recursive: true });
const digest = async path => {
    const hash = createHash('sha256');
    for await (const part of createReadStream(path)) hash.update(part);
    return hash.digest('hex');
};
let downloaded = 0;
for (const model of catalog.models) {
    for (const file of model.files) {
        if (!/^[a-zA-Z0-9._/-]+$/.test(file.path) || file.path.includes('..')) throw Error('Invalid model path');
        const expectedPrefix = `https://huggingface.co/${model.repository}/resolve/${model.revision}/`;
        if (file.url !== expectedPrefix + file.path) throw Error('Unpinned model URL');
        const target = join(destination, model.id, file.path);
        const size = await stat(target).then(s => s.size).catch(() => -1);
        if (size === file.bytes && await digest(target) === file.sha256) continue;
        if (verifyOnly) throw Error(`Missing/corrupt model file: ${model.id}/${file.path}`);
        const disk = await statfs(destination);
        if (disk.bavail * disk.bsize < file.bytes + 1_500_000_000) throw Error('Insufficient free disk space (1.5 GB reserve required)');
        await mkdir(dirname(target), { recursive: true });
        const partial = target + '.partial';
        try {
            const response = await fetch(file.url, { signal: AbortSignal.timeout(600_000) });
            if (!response.ok || !response.body) throw Error(`Model download HTTP ${response.status}`);
            await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
            if ((await stat(partial)).size !== file.bytes || await digest(partial) !== file.sha256) throw Error('Model integrity check failed');
            await rename(partial, target);
            downloaded += file.bytes;
            console.log(`Verified ${model.id}/${file.path} (${file.bytes} bytes)`);
        } finally { await rm(partial, { force: true }); }
    }
    await writeFile(join(destination, model.id, 'provenance.json'), JSON.stringify({ repository: model.repository, revision: model.revision, license: model.license, licenseSource: model.licenseSource }, null, 2));
}
await writeFile(join(destination, 'manifest.json'), JSON.stringify(catalog, null, 2));
console.log(`Verified ${catalog.models.length} pinned models; downloaded ${downloaded} bytes.`);
