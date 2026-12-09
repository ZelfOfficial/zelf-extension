# zMail / Enterprise QA — extension #82, #208, #209, #210

## Current scope: proof of concept (2026-12-07)

The initial implementation is the basis of a technical proof of concept. Miguel confirmed the test server was created and Andrés's public SSH key installed on 2026-12-07. SSH access as `forge` on port 22 was subsequently verified with a read-only host inspection; deployment and the test domain remain pending. The companion backend's `deploy/zmail/README.md` contains the PoC sequence, responsibilities, evidence requirements and the verified host's resource constraints plus the provider's documented SMTP restrictions.

Start with Stalwart/JMAP mail and access/revocation, then validate Nostr between two test devices. Use a test backend, test accounts and an agreed UCAN audience shared by client and server; do not connect this experiment to production mailboxes or the mobile apps' database. Models (#208) are a subsequent evaluation; password import (#209) remains a separate validation scope. Finishing the email PoC does not mark all four tickets complete.

The deliverable is a demonstration, test evidence, limitations and a proposed production plan with scope, phases, dependencies and estimates for review. Mobile stability remains the priority; Henry's assigned QA scope is Android and iOS. The implemented behavior below describes available code, not production readiness or completed remote acceptance.

The apps hub exposes **zMail** and **Enterprise** as lazy routes. Existing wallet/identity guards remain in place. zMail carries email through JMAP or client-side Nostr gift wraps; message content and private keys do not go to Zelf's backend. Enterprise administration uses the separate protected Secur API.

## Implemented behavior

- JMAP connection with account-scoped personal token, same-origin HTTPS endpoints, inbox/read/archive/trash, reply, draft/outbox, local scheduling, encrypted sent copy and EML/cached-Mbox export. Temporary SMTP sending drafts are deleted after confirmed submission. An uncertain submission is never automatically resent.
- Client-side Nostr NIP-17 encryption, signed gift wraps, stable retry event IDs and encrypted shared drafts. Relays store encrypted events; Nostr is not a bridge to conventional email addresses.
- Passphrase-encrypted local cache/private keys, encrypted backup/restore and idle lock. New public OpenPGP/Nostr keys are independent of wallet keys. Plaintext HTML is never injected into the reader. Attachments are retained in raw EML exports; there is no rich attachment composer in this iteration.
- Keyboard C, /, J/K, E, B and selection + Enter for quoted replies; original mail stays visible while replying. Templates block unresolved `{{placeholders}}`. English/Spanish natural dates resolve locally into a visible date/time for review; calendar export is ICS, not account-calendar synchronization.
- Explicit model download/removal, pinned revisions and SHA-256; Worker runs search/labels with multilingual E5 and composition with Qwen3 0.6B. One inference pipeline stays loaded at a time. E5 suggestions learn from user-labeled examples; automatic labeling is opt-in for five new messages per refresh and messages opened. No whole-mailbox training or remote inference.
- Enterprise organizations, attenuated owner/admin/member UCAN access, encrypted passwords/TOTP, sharing, CAS revisions, revocation and successor recovery. See backend `Repositories/Secur/README.md` for the exact protocol and limits.
- Import all passwords into private storage; only plan capacity can be unlocked. Overflow is preserved across upgrade/downgrade and cannot be opened by using a cached proof.

## Model archive (#208)

The local archive is `../zmail-models` relative to this checkout, about 901 MB total, and is intentionally outside Git. Keep an additional encrypted/controlled backup for retention; the local copy alone is not an organization-wide archive.

| Archive ID | Model | License | Runtime use |
| --- | --- | --- | --- |
| search | Xenova multilingual-e5-small | MIT | Search and label embeddings, CPU/WASM |
| compose | Qwen3 0.6B ONNX | Apache-2.0 | Local drafting; WebGPU required |
| labels | mmBERT-small ONNX | MIT | Preserved for evaluation only |

The pinned mmBERT ONNX exports vocabulary logits (256,000 dimensions), not the encoder/classification output needed here. It is deliberately not advertised as a working classifier. E5 has been validated with Spanish queries over English messages; a local nearest-neighbor classifier uses those same embeddings.

```
node scripts/zmail/download-models.mjs ../zmail-models
node scripts/zmail/download-models.mjs ../zmail-models --verify
node scripts/zmail/check-models.mjs ../zmail-models
```

Manifest: `src/assets/zmail-models.json`. Model cards and provenance are included in the archive. The new `src/app/zmail` source is under the included O'Saasy source-available license from https://osaasy.dev/assets/downloads/LICENSE.md, as requested in #82; this is not an OSI-approved open-source claim. Existing app code, libraries and models retain their own licenses.

## Reproducible checks

Use Node 24. Compile with **`npm run watch`** as required by AGENTS.md; wait for both Angular and extension script success. The worker and all required ONNX WASM/MJS assets must be present under `dist/dev` (production configuration includes the same assets).

```
npm run test:run -- --include='src/app/zmail/**/*.spec.ts' --include='src/app/services/vault-import.service.spec.ts' --include='src/app/services/zelf-keys-proof.service.spec.ts'
node scripts/zmail/check-browser.mjs
```

The browser check requires installed Google Chrome and the model archive, uses a temporary profile and local HTTP server, verifies archive hashes, seeds the browser cache, then executes the actual packaged Worker for WASM search, labels and WebGPU composition. It asserts no external requests during inference and removes its temporary profile. Download integrity is also checked by the archive downloader; a browser cache is not a substitute for the retained archive.

For actual Stalwart JMAP with two temporary `.test` accounts (no external email):

```
ZMAIL_TEST_STALWART_URL=http://127.0.0.1:18082 \
ZMAIL_TEST_TOKEN_FILE=/private/path/service.token \
ZMAIL_TEST_DOMAIN_ID=DOMAIN_ID \
node scripts/zmail/check-stalwart.mjs
```

The backend sibling path defaults to `../zelf-backend-hybrid`; override `ZMAIL_TEST_BACKEND` if needed. This test uses a transport bridge to the local Docker port. Real TLS certificates, CORS, the installed extension and external delivery still require staging QA.

## PoC validation / inputs to the production plan

1. Miguel and Jim provide the isolated server and SSH access. Jim coordinates domain, TLS/DNS, service credentials and backend dependencies. Andrés deploys the companion backend and Stalwart following `deploy/zmail/README.md`: dedicated service token, organization-domain mapping and isolated Mongo indexes/replica set. Confirm the extension targets that backend and uses the same test UCAN audience.
2. Verify actual extension onboarding/session renewal and existing wallet/password/2FA flows. Import >100 credentials with fresh face samples per batch, interrupt/retry, upgrade/downgrade, edit/delete and rotate master password. Automated DB tests do not replace biometric QA.
3. Use two separate users/devices: public-identity exchange, grant, decrypt, TOTP, concurrent edit rejection, revoke admin and descendants, mailbox revocation, encrypted backup/restore and recovery cancellation/completion. Previously copied secrets require rotation at their original services.
4. JMAP external send/receive, PGP at rest, optional recipient-key E2EE, raw export and headers/IP checks. Plain SMTP content is visible to the delivering servers; only recipient-key encryption provides E2EE. The server must never receive private keys.
5. Nostr between two devices on a staging relay, partial relay failure/retry and shared drafts. Confirm original/retry deduplication and offline cache restoration. The decentralized corporate checkpoint verifier is a tested investigation prototype, not a deployed corporate directory.
6. Download E5/Qwen in a normal Chrome profile; verify offline search, labels and generation after restart. Test a machine without WebGPU: mail, search and labels still work, while composition explains the requirement. The editor never sends generated text without the user's submit action.

Scheduling/offline delivery resumes while the vault is unlocked and the extension page is open; it is not a background server scheduler. The cache is intentionally limited to 200 messages / about 1.5M serialized characters, drafts to 1M characters, raw viewing/export to 10 MB per message, and enterprise vault to 1,000 entries. Mbox export covers the local cache, not the complete server mailbox. QA and deployment are still required before marking the tickets production-complete.
