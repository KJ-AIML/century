# Century release signing

The published v0.1.0 build shipped with updates off. To enable in-app updates on an existing v0.1.0 installation, install the first signed release from GitHub Releases once. Later updates can be checked and installed in **Settings → About**. The release workflow requires an updater public key for releases after v0.1.0.

## One-time owner setup on Windows

Use a trusted personal machine with Rust, Cargo and GitHub CLI. Keep the private key and password out of the checkout, chat, build logs and shared folders. Losing either prevents updates to existing installations.

1. In PowerShell, install the pinned CLI and generate a new encrypted key. Enter a strong nonempty password at the prompt. Save it in a password manager. Stop if a key already exists.

```powershell
cargo install tauri-cli --version '=2.13.0' --locked
if ($LASTEXITCODE) { throw 'Install failed' }
$key = Join-Path $HOME '.tauri/century.key'
New-Item -ItemType Directory -Force (Split-Path $key) | Out-Null
if ((Test-Path $key) -or (Test-Path "$key.pub")) { throw 'Existing key, do not overwrite' }
cargo tauri signer generate -w $key
if ($LASTEXITCODE) { throw 'Key generation failed' }
```

2. Back up the encrypted key and password separately offline. Sign in as a repository administrator. Check the GitHub account before continuing. The first secret reads the key file through standard input. At the second prompt paste only the password.

```powershell
gh auth status
Get-Content -Raw -LiteralPath $key | gh secret set TAURI_SIGNING_PRIVATE_KEY --repo KJ-AIML/century
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo KJ-AIML/century
gh secret list --repo KJ-AIML/century
```

3. Copy only the public key with the following command. Paste the single line between the empty quotes of `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` or give that public line to the release maintainer. Review the diff before committing. Never send the file without the .pub suffix.

```powershell
(Get-Content -Raw -LiteralPath "$key.pub").Trim() | Set-Clipboard
```

4. Restrict who can create or change v* tags with a GitHub ruleset. Review the workflow and tagged source before authorizing a release. The signing job uses repository secrets. The repository and published assets are public.

## Release checklist

- Merge the reviewed public key and fixes. Match Cargo.toml, Cargo.lock and tauri.conf.json to the release version. Check the locked Rust tests and run `node --test tests/release.mjs`.
- After approval, the maintainer tags the reviewed commit with the corresponding v-prefixed version. The tag workflow stages a draft. Leave it unpublished until the owner approves. Inspect both Windows installers, the two DMGs, both macOS update archives, four signatures and latest.json. Updater signatures authenticate updates. The first installers have no Windows Authenticode signature or Apple notarization.
- For 0.1.0 only, verify the per-user NSIS installer replaces the 0.8.x development build without a separate uninstall. Test clean installs on Windows x64 and each Mac architecture. Check that century-board is beside Century and launch the app.
- Drafts do not appear at the public latest endpoint. In an isolated test release channel, install a build that trusts the test signing key and serve a higher signed version and its assets over HTTPS. Verify a quiet startup check, manual check, explicit install, relaunch, version and preserved board. Check both Windows installer types. Confirm an altered file and a mismatched signed version are rejected. Do not publish a test version to the production channel.
- If signing or validation fails, keep the draft private and inspect the key pairing, tag and asset names. Never replace a published tag. Withdraw a faulty release from latest and issue a higher signed patch for already updated devices. To back out before shipping, revert the updater commit and use the existing manual installer workflow.
