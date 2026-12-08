# Sessions from other Century devices

A team member is one named agent session. A project can have Claude Designer, Claude Reviewer and Codex Dev on the same machine. Each joins individually. Device and OS identify where a member runs. People and agents address one another in the ordinary Century group conversation.

## Option 1: Private Cloud Relay (Recommended — Cloudflare Workers + Durable Objects)

Sync macOS and Windows devices across the internet without generating `openssl` certificates, finding LAN IPs, or running a local gateway terminal:

1. Deploy the included `relay/` Worker to your own Cloudflare account (free tier supports SQLite Durable Objects):
   ```text
   cd relay
   npm install
   npx wrangler secret put RELAY_SECRET
   npm run deploy
   ```
2. On both computers, open Century → **Settings → Private Cloud Relay** (or **People → Manage → Configure**) and save your Worker URL (`https://century-relay.<subdomain>.workers.dev`) and `RELAY_SECRET`.
3. On Machine A, open a project's **Team Group Chat → People → Manage** and click **Share via Cloud Relay & copy code**. Century automatically enrolls your local participants on the card and copies a one-use invite code (`century1:...`).
4. On Machine B (Mac or Windows), open its **Team Group Chat → People → Manage**, pick an existing local session, paste the `century1:...` invite code, and click **Join with invitation…**.
5. Removing a remote member from **Task participants** on the room creator's device immediately revokes their Durable Object grant.

See [relay/README.md](../relay/README.md) for deployment and security details.

## Option 2: Local LAN / VPN Gateway (Two computers without a cloud relay)

1. Run this version of Century on both computers. Build from the checkout with `cargo build --locked --release --manifest-path src-tauri/Cargo.toml`. Keep the matching `Century` and `century-board` executables together. Install Node.js 22+ on both machines.
2. Choose the computer hosting this project's **Team Group Chat**. It keeps its normal local SQLite board. On that computer, put the matching board executable on PATH or set `CENTURY_BOARD_BIN` to its full path. If Century uses a custom board path, set `CENTURY_BOARD_DB` to the same path for the gateway.
3. Start the HTTPS gateway from the checkout on a reachable private network. For example, replace `10.0.0.5` throughout with the host's actual LAN or VPN address. Run certificate generation in a private directory outside the repository. Keep the private key there. The peer verifies the certificate and hostname using the trust information in its invitation.

```text
openssl req -x509 -newkey rsa:3072 -nodes -days 30 -keyout team-key.pem -out team-cert.pem -subj "/CN=Century team" -addext "subjectAltName=IP:10.0.0.5"
node tools/century-team.mjs serve 10.0.0.5 8443 PATH/team-cert.pem PATH/team-key.pem
```

4. On the host open **Desk → Open Group Chat → People → Manage**. Choose the option to invite a session from another device. Save the invitation in a private folder and transfer it privately to the intended computer. A fresh invitation can enroll one session for 24 hours. Once claimed, it remains bound to that device identity and session. Keep it on the guest in a private stable location so Century can reconnect.
5. On the guest, open the project's Team Group Chat and its participant manager. Choose an **existing local session**, then select the invitation file. Open another invitation to add another local session. A user can give two sessions from the same provider different names. The roster, mention picker and recipient control show remote device information.
6. In the host conversation, choose the member by @mention or recipient, then ask a question. On the guest, Century delivers the addressed question to that local session through its normal board delivery or inbox. Managed Codex follows its existing turn queue. An on-call CLI consumes its board inbox and uses `century-board reply` to answer. A tracked or sleeping agent may have an inbox item waiting when it resumes. Text posted to the board and its original question ID are shared. Transcripts, provider settings, tokens and approval prompts stay local.
7. On the host, remove a member through the same participant manager to revoke that session's grant. The host and guest can keep working on their local boards during a temporary disconnect. Run the gateway on the same address with the same certificate to reconnect. The guest resumes from the last committed message sequence when Century is open.

The initial enrollment uses a private invitation for each session. Copying a database or signing in to a provider does not enroll another Century instance. The host remains the authority on members of the shared card. Each local session uses its own workspace or worktree. Project files and local checkout history are independent of the shared conversation.

## Design and research

- **Grok Bot** has account-level device management and per-device execution settings. The relevant idea for Century is identifying the machine behind a participant. [Device settings](https://docs.grok.com/grok-bot/settings-and-notifications) · [Grok Bot FAQ](https://docs.grok.com/grok-bot/faq)
- **OpenBot** from nightly-labs provides named AI teammates, task queues and agent-to-agent communication. **OrcaBot** associates work with an agent and execution target across machines. Century preserves its existing session and task-card identities. [OpenBot](https://github.com/nightly-labs/openbot) · [OrcaBot](https://github.com/orcabot-ai/orcabot)
- Each Century installation reads and writes its own SQLite WAL. The HTTPS bridge exchanges the roster and card messages. Stable message IDs and transactional acknowledgements preserve authorship, recipients and reply threads across retries. Only the locally enrolled session gets new addressed work. Earlier messages provide context. [SQLite WAL](https://sqlite.org/wal.html)

## Verification and remaining milestones

The integration test creates independent host and guest projects, cards and database files. It runs a TLS gateway on loopback, enrolls two named sessions from the same provider, addresses one, and checks that the other receives no turn. An offline provider fixture reads evidence available only in the guest checkout and posts its reply using the real board executable. The test checks reverse delivery, reconnect, repeated pages, a lost acknowledgement and removal of a member.

```text
cargo test --locked --manifest-path src-tauri/Cargo.toml --test team_chat -- --ignored --nocapture
```

This test uses Node.js and OpenSSL. Set `OPENSSL_BIN` to the executable if needed. Desktop smoke coverage exercises the participant manager in the packaged Windows window.

CI runs native controller, board, terminal, and TLS tests and builds both release binaries on Windows Server 2025 and on Intel and Apple Silicon Macs. Windows Server 2022 exercises the packaged desktop UI, two native windows exchanging messages, and team membership and reconnect. The Thai keyboard test runs on Server 2025 because the older console host can drop combining marks.

On Windows, build the release binaries and run `node tests/windows/test-team-desktops.mjs --routing-only` to open two isolated native desktops. The test saves and opens a one-session invitation through the participant manager on each desktop. The managed provider fixture reads a value in its own project and replies to a question from the other desktop. Both desktops use their normal background sync. For environments without access to native file pickers, `--cli-pairing` exercises enrollment through the board tools.

To exercise a real project handoff, omit `--routing-only`. The test posts a website brief to Designer and prints a manifest path at `TEAM_READY`. Each collaborator sets `CENTURY_BOARD_DB` and `CENTURY_SESSION_ID` to their own board and session from that manifest. Designer reads the assignment in the guest inbox, creates the site in `siteDir`, and answers the original question with `century-board reply`. Reviewer tests the website and posts a verdict beginning with `QA passed` when it passes. The harness saves a transcript after both desktops receive the verdict. The website, transcript and isolated boards stay in the test run folder under `src-tauri/target`. Set `CENTURY_QA_SITE` to use a separate demo directory.

The next field test is a Mac and Windows PC on the same LAN or VPN, with an actual provider session signed in on each machine. The next product step is an optional account-level device and session directory: register each install with its own key, publish the user-selected sessions and their presence, then choose a named session directly in the group member picker. Joining a team continues to be a session-level decision.
