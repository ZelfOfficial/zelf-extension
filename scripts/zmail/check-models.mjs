import { pipeline, env } from '@huggingface/transformers';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
env.allowRemoteModels = false;
const destination = resolve(process.argv[2] || '../zmail-models');
const model = await pipeline('feature-extraction',`${destination}/search/`,{ dtype:'q8',device:'cpu',local_files_only:true });
try {
    const vectors = (await model(['query: factura de electricidad', 'passage: Your electricity bill is ready. Please pay the invoice.', 'passage: Dinner and a movie on Friday with friends.'], {pooling:'mean',normalize:true})).tolist();
    assert.equal(vectors.length,3); assert.equal(vectors[0].length,384); assert.ok(vectors.flat().every(Number.isFinite));
    const cosine = (a,b) => a.reduce((sum,value,i) => sum+value*b[i],0);
    assert.ok(cosine(vectors[0],vectors[1]) > cosine(vectors[0],vectors[2]), 'Spanish search must prefer the relevant English invoice');
    console.log('PASS multilingual search and local example ranking: real offline E5 inference, 384 dimensions');
} finally { await model.dispose(); }
