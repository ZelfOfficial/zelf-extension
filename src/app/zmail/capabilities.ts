import * as ucans from "@ucans/ucans";
export const ROLE_ACTIONS: Record<string, string[]> = {
    owner: ["read", "members", "vault-read", "vault-write", "settings", "mail"],
    admin: ["read", "members", "vault-read", "vault-write", "mail"],
    member: ["read", "vault-read", "vault-write"],
};
export const capability = (org: string, action: string) => ({ with: { scheme: "secur", hierPart: org }, can: { namespace: "secur", segments: [action] } });
export const canonical = (value: unknown): string => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
export async function invocation(key: ucans.EdKeypair, audience: string, org: string, action: string, method: string, path: string, body: unknown, grant?: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${method.toUpperCase()} ${path}\n${canonical(body || {})}`));
    const requestHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
    return ucans.encode(await ucans.build({ issuer: key, audience, lifetimeInSeconds: 120, addNonce: true,
        capabilities: [capability(org, action)], facts: [{ requestHash }], proofs: grant ? [grant] : [] }));
}
export async function delegate(key: ucans.EdKeypair, org: string, did: string, role: string, grant?: string): Promise<string> {
    if (!["admin", "member"].includes(role)) throw new Error("Unsupported role.");
    const parentExpiry = grant ? (await ucans.validate(grant)).payload.exp : Infinity;
    return ucans.encode(await ucans.build({ issuer: key, audience: did, addNonce: true,
        expiration: Math.min(parentExpiry, Math.floor(Date.now()/1000) + 90*86400),
        capabilities: ROLE_ACTIONS[role].map(action => capability(org, action)), proofs: grant ? [grant] : [] }));
}
