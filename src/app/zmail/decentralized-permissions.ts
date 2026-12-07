/** UCAN 0.8.1 interoperability proof of concept for client-only corporate mail.
 * A root-signed checkpoint provides a bounded revocation window. Offline or stale
 * checkpoints fail closed. It cannot revoke a plaintext copy already received.
 */
import * as ucans from '@ucans/ucans';
import { capability } from './capabilities';
export interface PermissionCheckpoint { organization: string; revision: number; active: { did: string; grantHash: string }[]; }
export async function grantDigest(encoded: string): Promise<string> {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(encoded)))].map(b => b.toString(16).padStart(2,'0')).join('');
}
export async function signCheckpoint(root: ucans.EdKeypair, checkpoint: PermissionCheckpoint): Promise<string> {
    return ucans.encode(await ucans.build({ issuer:root, audience:root.did(), lifetimeInSeconds:300, addNonce:true,
        capabilities:[capability(checkpoint.organization,'checkpoint')], facts:[{ checkpoint: checkpoint as any }] }));
}
export async function verifyDecentralizedPermission(invocation: string, checkpointToken: string, rootDid: string, organization: string, audience: string, action: string, minimumRevision: number): Promise<number> {
    if (invocation.length > 64000 || checkpointToken.length > 64000) throw new Error('Permission proof is too large.');
    const snapshot = await ucans.validate(checkpointToken);
    if (snapshot.payload.iss !== rootDid || snapshot.payload.exp > Math.floor(Date.now()/1000)+300) throw new Error('Invalid permission checkpoint.');
    const verified = await ucans.verify(checkpointToken,{ audience:rootDid,requiredCapabilities:[{ rootIssuer:rootDid,capability:capability(organization,'checkpoint') }] });
    const checkpoint = snapshot.payload.fct?.find(fact => fact['checkpoint'])?.['checkpoint'] as unknown as PermissionCheckpoint;
    if (!verified.ok || checkpoint?.organization !== organization || !Number.isInteger(checkpoint.revision) || checkpoint.revision < minimumRevision || !Array.isArray(checkpoint.active)) throw new Error('Stale or invalid permission checkpoint.');
    const leaf = await ucans.validate(invocation);
    if (leaf.payload.iss !== rootDid && !checkpoint.active.some(member => member.did === leaf.payload.iss)) throw new Error('Permission was revoked.');
    const result = await ucans.verify(invocation,{ audience,requiredCapabilities:[{ rootIssuer:rootDid,capability:capability(organization,action) }], isRevoked:async proof => {
        if (proof.payload.aud === audience) return false;
        const hash = await grantDigest(ucans.encode(proof));
        return !checkpoint.active.some(member => member.did === proof.payload.aud && member.grantHash === hash);
    } });
    if (!result.ok) throw new Error('Permission was revoked or does not cover this action.');
    return checkpoint.revision;
}
