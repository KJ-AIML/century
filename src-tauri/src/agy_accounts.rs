//! The Agy CLI account an agent runs on, for people who keep several with AGY Swap (`agswitch`).
//!
//! AGY Swap gives each account its own home folder and starts `agy` with HOME (USERPROFILE on
//! Windows) pointing there. Century starts `agy` itself, so an agent with an account gets the same
//! environment, asked from `agswitch` at every start. The account is the CLI's: the Antigravity
//! app has its own sign-in, and `agswitch` reports an account as signed in when either one is, so
//! the CLI's state is asked separately.
//!
//! Without `agswitch` the list is empty and nothing changes. An agent whose account is gone does
//! not start on another one: that would spend someone else's quota without a word.
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// It goes on a command line and into a command the owner runs: never a flag, nothing to quote.
pub fn valid(id: &str) -> bool {
    id.len() <= 80
        && id.starts_with(|c: char| c.is_ascii_alphanumeric())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

fn find() -> Option<PathBuf> {
    #[cfg(unix)]
    let path = crate::native_console::augmented_path().ok()?;
    #[cfg(not(unix))]
    let path = std::env::var_os("PATH")?;
    let name = if cfg!(windows) { "agswitch.exe" } else { "agswitch" };
    std::env::split_paths(&path).map(|dir| dir.join(name)).find(|exe| exe.is_absolute() && exe.is_file())
}

/// What `agswitch` printed, or its last line of trouble.
fn run(exe: &Path, args: &[&str], limit: Duration) -> Result<String, String> {
    let mut command = Command::new(exe);
    crate::agent_env::clean(&mut command);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(unix)]
    if let Ok(path) = crate::native_console::augmented_path() {
        command.env("PATH", path);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not start AGY Swap: {e}"))?;
    let read = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut out = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut out);
            }
            String::from_utf8_lossy(&out).into_owned()
        })
    };
    let out = read(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err = read(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > limit {
            let _ = child.kill();
            let _ = child.wait();
            return Err("AGY Swap took too long to answer.".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if status.success() {
        return Ok(out);
    }
    let last = |text: &str| text.lines().rev().map(str::trim).find(|l| !l.is_empty()).map(str::to_owned);
    Err(last(&err).or_else(|| last(&out)).unwrap_or_else(|| "AGY Swap failed.".into()))
}

/// `agswitch --json list`: `[{id, name, main, active}]`, the computer's own account first. `main`
/// is the one that uses the owner's home folder, which `agy` uses without AGY Swap.
fn accounts(text: &str) -> Result<Vec<Value>, String> {
    let value: Value = serde_json::from_str(text.trim()).map_err(|e| format!("Could not read AGY Swap's accounts ({e})."))?;
    let rows = value["Dashboard"]["accounts"].as_array().ok_or("Could not read AGY Swap's accounts.")?;
    let mut out: Vec<Value> = rows
        .iter()
        .filter(|a| a["id"].as_str().is_some_and(valid))
        .map(|a| {
            let name = a["display_name"].as_str().map(str::trim).filter(|n| !n.is_empty()).or(a["id"].as_str());
            json!({"id": a["id"], "name": name, "main": a["is_default_profile"] == true, "active": a["is_cli_active"] == true})
        })
        .collect();
    out.sort_by_key(|a| a["main"] != true);
    Ok(out)
}

/// `agent.agyAccounts`: `{installed, accounts: [{id, name, main, active, signedIn}]}`. `signedIn`
/// is null when `agswitch` could not say.
pub fn list() -> Value {
    find().map_or_else(|| json!({"installed": false, "accounts": []}), |exe| list_with(&exe))
}

fn list_with(exe: &Path) -> Value {
    let mut rows = match run(exe, &["--json", "list"], Duration::from_secs(10)).and_then(|text| accounts(&text)) {
        Ok(rows) => rows,
        Err(error) => return json!({"installed": true, "accounts": [], "error": error}),
    };
    std::thread::scope(|scope| {
        for row in &mut rows {
            scope.spawn(move || {
                let id = row["id"].as_str().unwrap_or("").to_owned();
                row["signedIn"] = json!(match run(exe, &["cli", "status", "--profile", &id], Duration::from_secs(10)) {
                    Ok(text) => signed_in(&text),
                    Err(text) => signed_in(&text),
                });
            });
        }
    });
    json!({"installed": true, "accounts": rows})
}

/// `agy login --status`: "Signed in as ..." or "Error: not signed in; ...".
fn signed_in(text: &str) -> Option<bool> {
    let text = text.to_ascii_lowercase();
    if text.contains("not signed in") {
        Some(false)
    } else if text.contains("signed in") {
        Some(true)
    } else {
        None
    }
}

/// The home folders of the accounts AGY Swap keeps for the owner of `home`, where it puts them by
/// default. The computer's own account is not among them.
pub fn homes(home: &Path) -> Vec<PathBuf> {
    let data = if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else if cfg!(windows) {
        home.join("AppData").join("Local")
    } else {
        home.join(".local").join("share")
    };
    let entries = std::fs::read_dir(data.join("AgSwitch").join("Profiles"));
    entries.into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()
}

/// The environment that puts `agy` on this account.
pub fn environment(id: &str) -> Result<Vec<(String, String)>, String> {
    let exe = find().ok_or("This agent uses an agy CLI account from AGY Swap, which is not on this computer. Choose another account in its profile.")?;
    environment_with(&exe, id)
}

fn environment_with(exe: &Path, id: &str) -> Result<Vec<(String, String)>, String> {
    if !valid(id) {
        return Err("Unknown agy CLI account.".into());
    }
    let text = run(exe, &["--json", "cli", "run", "--profile", id, "--", "--version"], Duration::from_secs(10))
        .map_err(|e| format!("AGY Swap could not open the agy CLI account {id} ({e}). Choose another account in the agent's profile."))?;
    let value: Value = serde_json::from_str(text.trim()).map_err(|e| format!("Could not read AGY Swap's answer ({e})."))?;
    let ready = &value["CliLaunchReady"];
    let env: Vec<(String, String)> = ready["spec"]["env_overrides"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
        .collect();
    // Never the main account by accident: another profile always has its own home folder.
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    if ready["profile_id"] != id || !env.iter().any(|(k, v)| k == home && Path::new(v).is_absolute()) {
        return Err(format!("AGY Swap did not give a folder for the agy CLI account {id}. Choose another account in the agent's profile."));
    }
    // AGY Swap makes these before it starts the CLI itself.
    for dir in ready["spec"]["dirs_to_ensure"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not open the folder of the agy CLI account {id}: {e}"))?;
    }
    Ok(env)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIST: &str = r#"{"Dashboard":{"active_cli_profile_id":"beck","accounts":[
        {"id":"axtl","display_name":"axtl","is_default_profile":false,"is_cli_active":false,"is_authenticated":true},
        {"id":"default","display_name":"SC","is_default_profile":true,"is_cli_active":false},
        {"id":"beck","display_name":" Beck ","is_default_profile":false,"is_cli_active":true},
        {"id":"--config","display_name":"flag","is_default_profile":false,"is_cli_active":false}]}}"#;

    #[test]
    fn the_accounts_come_from_agy_swap_with_the_computers_own_first() {
        let rows = accounts(LIST).unwrap();
        assert_eq!(rows.iter().map(|a| a["id"].as_str().unwrap()).collect::<Vec<_>>(), ["default", "axtl", "beck"]);
        assert_eq!(rows[0]["main"], true);
        assert_eq!(rows[2], json!({"id": "beck", "name": "Beck", "main": false, "active": true}));
        assert!(accounts("{}").is_err() && accounts("nope").is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_usage_of_every_account_is_found() {
        let dir = tempfile::tempdir().unwrap();
        assert!(homes(dir.path()).is_empty());
        let beck = dir.path().join("Library/Application Support/AgSwitch/Profiles/Beck");
        std::fs::create_dir_all(&beck).unwrap();
        assert_eq!(homes(dir.path()), [beck]);
    }

    #[test]
    fn the_clis_own_sign_in_counts() {
        assert_eq!(signed_in("Signed in as someone (Google OAuth)."), Some(true));
        assert_eq!(signed_in("Error: not signed in; run 'agy login' to sign in"), Some(false));
        assert_eq!(signed_in("agy: command not found"), None);
    }

    /// `cargo test --lib agy_swap_on_this_computer -- --ignored --nocapture`: with the installed
    /// AGY Swap, `agy` started in each account's environment is signed in as AGY Swap says. Reads only.
    #[test]
    #[ignore = "needs AGY Swap and agy"]
    fn agy_swap_on_this_computer() {
        let agy = crate::store::local_usage::find_native_executable("Agy").unwrap();
        let list = list();
        assert_eq!(list["installed"], true);
        for a in list["accounts"].as_array().unwrap().iter().filter(|a| a["main"] != true) {
            let env = environment(a["id"].as_str().unwrap()).unwrap();
            let out = Command::new(&agy).args(["login", "--status"]).envs(env).output().unwrap();
            let said = String::from_utf8_lossy(&out.stdout) + String::from_utf8_lossy(&out.stderr);
            assert_eq!(json!(signed_in(&said)), a["signedIn"], "{}", a["id"]);
            println!("{} signedIn {}", a["id"], a["signedIn"]);
        }
    }

    /// A stand-in for `agswitch`, answering as 0.1.5 does.
    #[cfg(unix)]
    fn fake(dir: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let exe = dir.join("agswitch");
        let home = dir.join("Beck");
        let ready = json!({"CliLaunchReady": {"profile_id": "beck", "profile_name": "Beck", "spec": {
            "exe_path": "/x/agy", "arguments": ["--version"], "env_removals": ["SSH_CONNECTION"],
            "env_overrides": {"HOME": home, "XDG_CONFIG_HOME": home.join(".config")},
            "dirs_to_ensure": [home.join(".gemini")]}}});
        let main = json!({"CliLaunchReady": {"profile_id": "default", "spec": {"env_overrides": {}, "dirs_to_ensure": []}}});
        std::fs::write(&exe, format!(
            "#!/bin/sh\ncase \"$*\" in\n'--json list') cat <<'E'\n{LIST}\nE\n;;\n\
             'cli status --profile axtl') echo 'Error: not signed in' >&2; exit 1;;\n\
             'cli status --profile '*) echo 'Signed in as x.';;\n\
             '--json cli run --profile beck -- --version') echo '{ready}';;\n\
             '--json cli run --profile default -- --version') echo '{main}';;\n\
             *) echo \"error: not found: profile\" >&2; exit 2;;\nesac\n")).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        exe
    }

    #[cfg(unix)]
    #[test]
    fn an_account_gives_the_cli_its_own_home_or_the_agent_does_not_start() {
        let dir = tempfile::tempdir().unwrap();
        let exe = fake(dir.path());
        let list = list_with(&exe);
        let signed: Vec<_> = list["accounts"].as_array().unwrap().iter().map(|a| a["signedIn"].as_bool()).collect();
        assert_eq!(signed, [Some(true), Some(false), Some(true)]);

        let env = environment_with(&exe, "beck").unwrap();
        assert!(env.contains(&("HOME".to_owned(), dir.path().join("Beck").to_string_lossy().into_owned())), "{env:?}");
        assert!(dir.path().join("Beck/.gemini").is_dir());
        let gone = environment_with(&exe, "gone").unwrap_err();
        assert!(gone.contains("not found") && gone.contains("Choose another account"), "{gone}");
        assert!(environment_with(&exe, "default").unwrap_err().contains("did not give a folder"));
        assert!(environment_with(&exe, "--help").is_err());
    }
}
