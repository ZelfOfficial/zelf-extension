/** Live, isolated Stalwart integration. No messages leave the .test domain. */
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import ts from 'typescript';
import * as openpgp from 'openpgp';
import PostalMime from 'postal-mime';
process.on('uncaughtException', error => { console.error(error.name, error.message); process.exitCode = 1; });
const backend = resolve(process.env.ZMAIL_TEST_BACKEND || '../zelf-backend-hybrid');
const Stalwart = createRequire(`${backend}/package.json`)('./Repositories/ZMail/modules/stalwart.client.js');
const origin = process.env.ZMAIL_TEST_STALWART_URL;
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin || ''), 'Isolated loopback Stalwart required');
const config = { url: `${origin}/jmap/`, tokenFile: process.env.ZMAIL_TEST_TOKEN_FILE, domain: { id: process.env.ZMAIL_TEST_DOMAIN_ID, name: 'zelf.test' } };
const source = await readFile(new URL('../../src/app/zmail/jmap-client.ts', import.meta.url), 'utf8');
const { JmapClient } = await import(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64')}`);
const users = [];
async function user() {
    const keys = await openpgp.generateKey({type:'ecc',curve:'curve25519',userIDs:[{name:'Local QA'}],format:'armored'});
    const record = { _id: randomUUID(), org: randomUUID(), localPart: `qa${randomUUID().replaceAll('-','').slice(0,16)}` }, password = randomUUID();
    const id = await Stalwart.provision(config,record,keys.publicKey,password);
    const authorization = `Basic ${Buffer.from(`${record.localPart}@zelf.test:${password}`).toString('base64')}`;
    const response = await fetch(config.url,{method:'POST',headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify({using:['urn:ietf:params:jmap:core','urn:stalwart:jmap'],methodCalls:[['x:ApiKey/set',{create:{qa:{description:'Temporary integration',permissions:{'@type':'Inherit'}}}},'m']]})});
    const json = await response.json();
    const token = json.methodResponses?.[0]?.[1]?.created?.qa?.secret;
    assert.ok(token,'Personal API key creation must succeed');
    // Transport bridge to the Docker loopback port. Forward real bytes unchanged;
    // the client's HTTPS/same-origin validation still sees the advertised origin.
    const client = new JmapClient('https://mail.zelf.test',token,(url,opts)=>{
        const parsed = new URL(url); assert.equal(parsed.origin,'https://mail.zelf.test');
        return fetch(`${origin}${parsed.pathname}${parsed.search}`,opts);
    });
    const result = { id, keys, client, token }; users.push(result); await client.connect(); return result;
}
try {
    const sender = await user(), recipient = await user();
    const body = `Private local delivery ${randomUUID()} á 📨`;
    const draft = {id:randomUUID(),transport:'jmap',to:recipient.client.identity.email,subject:'Local encrypted QA',body,recipientKey:'',sendAt:Date.now(),status:'draft'};
    const id = await sender.client.createOutgoing(draft,body);
    await sender.client.submit(id);
    assert.equal((await sender.client.list('drafts')).mails.some(m=>m.id===id),false,'Temporary sending draft must be deleted');
    let received;
    for (let n=0;n<30;n++) {
        received=(await recipient.client.list('inbox')).mails.find(m=>m.subject===draft.subject);
        if (received) break;
        await new Promise(resolve=>setTimeout(resolve,500));
    }
    assert.ok(received,'Local recipient must receive the message');
    const raw=await recipient.client.raw(received.blobId);
    assert.ok(/application\/pgp-encrypted/i.test(raw),'Stored email must be encrypted');
    assert.ok(!raw.includes(body),'Stored raw email must not contain plaintext');
    const mime=await PostalMime.parse(raw), payload=mime.attachments.find(p=>p.mimeType==='application/octet-stream');
    assert.ok(payload,'Encrypted MIME part must be present');
    const bytes=new Uint8Array(payload.content), armor=new TextDecoder().decode(bytes);
    const message=armor.includes('-----BEGIN PGP MESSAGE-----')?await openpgp.readMessage({armoredMessage:armor}):await openpgp.readMessage({binaryMessage:bytes});
    const plain=await openpgp.decrypt({message,decryptionKeys:await openpgp.readPrivateKey({armoredKey:recipient.keys.privateKey}),format:'utf8'});
    assert.ok((await PostalMime.parse(plain.data)).text.includes(body),'Recipient private key must decrypt the actual body');
    await recipient.client.read(received.id); await recipient.client.move(received.id,'inbox','archive');
    assert.ok((await recipient.client.list('archive')).mails.some(m=>m.id===received.id));
    const copy=await openpgp.encrypt({message:await openpgp.createMessage({text:body}),encryptionKeys:await openpgp.readKey({armoredKey:sender.keys.publicKey}),format:'armored'});
    await sender.client.saveSent(draft,copy);
    assert.ok((await sender.client.list('sent')).mails.some(m=>m.subject===draft.subject));
    await Stalwart.disable(config,recipient.id);
    const revoked=await fetch(`${origin}/.well-known/jmap`,{headers:{Authorization:`Bearer ${recipient.token}`}});
    assert.notEqual(revoked.status,200,'Revocation must invalidate existing personal API keys');
    console.log('PASS real JMAP: provisioning, personal tokens, send/receive, encrypted storage, recipient decryption, archive, sent copy and token revocation');
} finally {
    for (const u of users) { u.client.close(); await Stalwart.call(config,'x:Account/set',{destroy:[u.id]}).catch(()=>{}); }
}
