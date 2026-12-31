//! The environment a provider CLI or agent shell inherits from Century.
//!
//! Century.app inherits the environment of whatever launched it. When that is another agent
//! (KJ's Mac: a Claude Code session ran `open Century.app`), its session markers leak into every
//! agent Century starts: Claude Code then believes it is an unattended child session (no
//! transcript, no auto-compact) and the other session's messaging token reaches the agent.
//! Every path that starts a provider CLI or an agent shell removes these names first, then adds
//! Century's own variables (CENTURY_*, PATH) and the agent profile's (#44), which therefore win.
//!
//! Removed always (session identity of a host agent; never user configuration):
//! - Claude Code: `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_CHILD_SESSION`,
//!   `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_EXECPATH`,
//!   `CLAUDE_CODE_SSE_PORT` (IDE link), `CLAUDE_CODE_MESSAGING_*`, `CLAUDE_PID`, `CLAUDE_EFFORT`.
//! - Codex: `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_SANDBOX`,
//!   `CODEX_SANDBOX_NETWORK_DISABLED`, `CODEX_CI`, `CODEX_INTERNAL_ORIGINATOR_OVERRIDE`,
//!   `CODEX_SHELL_SNAPSHOT_*`, `CODEX_NETWORK_PROXY_SNAPSHOT_*`.
//! - Grok: `GROK_SESSION_ID`, `GROK_SESSION_RESTORED`, `GROK_AGENT_ID`, `GROK_AGENT_SECRET`,
//!   `GROK_INSIDE_BWRAP*`.
//! - Gemini CLI: `GEMINI_CLI`, `GEMINI_CLI_IDE_*`.
//! - Agy: `ANTIGRAVITY_*` that name its conversation, server and token (not `ANTIGRAVITY_APP_DATA_DIR`).
//!
//! Removed only when Century itself runs under a Claude Code host (one of `CLAUDECODE`,
//! `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_SESSION_ID` is set): every
//! other `CLAUDE_CODE_*` and `DISABLE_BUG_COMMAND`, `DISABLE_ERROR_REPORTING`,
//! `DISABLE_TELEMETRY`; the host session set those for itself. Without a host they are the
//! owner's own settings (e.g. `CLAUDE_CODE_USE_BEDROCK`) and stay.
//!
//! Kept: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, provider API keys and base URLs (`ANTHROPIC_*`,
//! `OPENAI_*`, `CODEX_API_KEY`, ...). The owner sets those on purpose; an agent profile's key
//! replaces an inherited one because profile variables are added after the scrub.
use std::ffi::{OsStr, OsString};
use std::process::Command;

const MARKERS: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_PID",
    "CLAUDE_EFFORT",
    "CODEX_THREAD_ID",
    "CODEX_SESSION_ID",
    "CODEX_SANDBOX",
    "CODEX_SANDBOX_NETWORK_DISABLED",
    "CODEX_CI",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "GROK_SESSION_ID",
    "GROK_SESSION_RESTORED",
    "GROK_AGENT_ID",
    "GROK_AGENT_SECRET",
    "GEMINI_CLI",
    "ANTIGRAVITY_AGENT",
    "ANTIGRAVITY_TRAJECTORY_ID",
    "ANTIGRAVITY_CONVERSATION_ID",
    "ANTIGRAVITY_ROOT_CONVERSATION_ID",
    "ANTIGRAVITY_AGENTAPI_EXE",
    "ANTIGRAVITY_CSRF_TOKEN",
    "ANTIGRAVITY_LS_ADDRESS",
    "ANTIGRAVITY_LS_VERSION",
    "ANTIGRAVITY_PROJECT_ID",
    "ANTIGRAVITY_SOURCE_METADATA",
    // AGY Swap: the account of the terminal Century was started from.
    "AGSWITCH_PROFILE_HOME",
];

const MARKER_PREFIXES: &[&str] = &[
    "CLAUDE_CODE_MESSAGING_",
    "CODEX_SHELL_SNAPSHOT_",
    "CODEX_NETWORK_PROXY_SNAPSHOT_",
    "GROK_INSIDE_BWRAP",
    "GEMINI_CLI_IDE_",
];

/// Any of these in Century's own environment means a Claude Code session launched it.
const CLAUDE_HOST_SIGNS: &[&str] =
    &["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ID"];
const CLAUDE_HOST_NAMES: &[&str] =
    &["DISABLE_BUG_COMMAND", "DISABLE_ERROR_REPORTING", "DISABLE_TELEMETRY"];
const CLAUDE_HOST_PREFIXES: &[&str] = &["CLAUDE_CODE_"];

/// Windows names are case-insensitive.
fn norm(name: &OsStr) -> String {
    let text = name.to_string_lossy();
    if cfg!(windows) {
        text.to_ascii_uppercase()
    } else {
        text.into_owned()
    }
}

fn matches(name: &str, exact: &[&str], prefixes: &[&str]) -> bool {
    exact.contains(&name) || prefixes.iter().any(|p| name.starts_with(p))
}

/// Whether an environment with these variable names belongs to a Claude Code host.
pub(crate) fn claude_host<'a, I: IntoIterator<Item = &'a OsStr>>(names: I) -> bool {
    names.into_iter().any(|n| CLAUDE_HOST_SIGNS.contains(&norm(n).as_str()))
}

/// Whether `name` is removed from a child, given whether the parent runs under a Claude host.
pub(crate) fn scrubbed(name: &OsStr, host: bool) -> bool {
    let name = norm(name);
    matches(&name, MARKERS, MARKER_PREFIXES)
        || (host && matches(&name, CLAUDE_HOST_NAMES, CLAUDE_HOST_PREFIXES))
}

/// The names in `names` a child must not inherit.
pub(crate) fn removals(names: &[OsString]) -> Vec<OsString> {
    let host = claude_host(names.iter().map(OsString::as_os_str));
    names.iter().filter(|n| scrubbed(n, host)).cloned().collect()
}

/// The names in Century's own environment a child must not inherit.
pub(crate) fn inherited() -> Vec<OsString> {
    let names: Vec<OsString> = std::env::vars_os().map(|(k, _)| k).collect();
    removals(&names)
}

/// Century's environment without the inherited host-agent variables (Windows env blocks).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn clean_vars() -> Vec<(OsString, OsString)> {
    let vars: Vec<(OsString, OsString)> = std::env::vars_os().collect();
    let host = claude_host(vars.iter().map(|(k, _)| k.as_os_str()));
    vars.into_iter().filter(|(k, _)| !scrubbed(k, host)).collect()
}

/// Remove the inherited host-agent variables from `cmd`. Call before adding Century's own.
pub(crate) fn clean(cmd: &mut Command) -> &mut Command {
    for name in inherited() {
        cmd.env_remove(name);
    }
    cmd
}

/// For a launcher script that a separate terminal app runs (its environment is not Century's):
/// a POSIX `sh` loop that unsets every matching name present when the script runs. The
/// Claude-host names are included when Century itself runs under a Claude host.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn shell_unset() -> String {
    let names: Vec<OsString> = std::env::vars_os().map(|(k, _)| k).collect();
    shell_unset_for(claude_host(names.iter().map(OsString::as_os_str)))
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn shell_unset_for(host: bool) -> String {
    let mut patterns: Vec<String> = MARKERS.iter().map(|s| s.to_string()).collect();
    patterns.extend(MARKER_PREFIXES.iter().map(|p| format!("{p}*")));
    if host {
        patterns.extend(CLAUDE_HOST_NAMES.iter().map(|s| s.to_string()));
        patterns.extend(CLAUDE_HOST_PREFIXES.iter().map(|p| format!("{p}*")));
    }
    format!(
        "for _century_v in $(env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p'); do\n\
         \x20 case \"$_century_v\" in {}) unset \"$_century_v\" ;; esac\n\
         done\n\
         unset _century_v\n",
        patterns.join("|")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    fn removed(list: &[&str]) -> Vec<String> {
        let mut out: Vec<String> =
            removals(&names(list)).into_iter().map(|n| n.to_string_lossy().into_owned()).collect();
        out.sort();
        out
    }

    /// KJ's Mac: Century.app launched from a Claude Code SDK session.
    const POLLUTED: &[&str] = &[
        "CLAUDECODE",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_CODE_EXECPATH",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_PID",
        "CLAUDE_EFFORT",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
        "DISABLE_BUG_COMMAND",
        "DISABLE_ERROR_REPORTING",
        "DISABLE_TELEMETRY",
    ];
    const KEPT: &[&str] = &[
        "PATH",
        "HOME",
        "CLAUDE_CONFIG_DIR",
        "CODEX_HOME",
        "CODEX_API_KEY",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_BASE_URL",
        "OPENAI_API_KEY",
        "GEMINI_API_KEY",
        "XAI_API_KEY",
        "CENTURY_SESSION_ID",
        "CENTURY_RUN_ID",
        "CENTURY_BOARD_DB",
    ];

    #[test]
    fn a_claude_host_session_is_removed_whole_and_owner_settings_stay() {
        let mut all: Vec<&str> = POLLUTED.to_vec();
        all.extend(KEPT);
        let mut want: Vec<String> = POLLUTED.iter().map(|s| s.to_string()).collect();
        want.sort();
        assert_eq!(removed(&all), want);
    }

    #[test]
    fn without_a_claude_host_the_owners_claude_code_settings_stay() {
        let list = [
            "CLAUDE_CODE_USE_BEDROCK",
            "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
            "DISABLE_TELEMETRY",
            "CLAUDE_CONFIG_DIR",
            "CLAUDE_PID",
            "CLAUDE_CODE_SSE_PORT",
        ];
        assert_eq!(removed(&list), vec!["CLAUDE_CODE_SSE_PORT", "CLAUDE_PID"]);
        // The same settings go when a host session is present.
        let mut hosted = list.to_vec();
        hosted.push("CLAUDECODE");
        assert_eq!(removed(&hosted).len(), hosted.len() - 1, "{:?}", removed(&hosted));
    }

    #[test]
    fn codex_grok_and_gemini_session_markers_go_their_config_stays() {
        let list = [
            "CODEX_THREAD_ID",
            "CODEX_SANDBOX",
            "CODEX_SANDBOX_NETWORK_DISABLED",
            "CODEX_CI",
            "CODEX_SHELL_SNAPSHOT_STATE_X",
            "CODEX_HOME",
            "CODEX_API_KEY",
            "GROK_SESSION_ID",
            "GROK_AGENT_SECRET",
            "GROK_INSIDE_BWRAP__",
            "GROK_CONFIG",
            "GEMINI_CLI",
            "GEMINI_CLI_IDE_SERVER_PORT",
            "GEMINI_API_KEY",
            "ANTIGRAVITY_ROOT_CONVERSATION_ID",
            "ANTIGRAVITY_CSRF_TOKEN",
            "ANTIGRAVITY_APP_DATA_DIR",
        ];
        assert_eq!(
            removed(&list),
            vec![
                "ANTIGRAVITY_CSRF_TOKEN",
                "ANTIGRAVITY_ROOT_CONVERSATION_ID",
                "CODEX_CI",
                "CODEX_SANDBOX",
                "CODEX_SANDBOX_NETWORK_DISABLED",
                "CODEX_SHELL_SNAPSHOT_STATE_X",
                "CODEX_THREAD_ID",
                "GEMINI_CLI",
                "GEMINI_CLI_IDE_SERVER_PORT",
                "GROK_AGENT_SECRET",
                "GROK_INSIDE_BWRAP__",
                "GROK_SESSION_ID",
            ]
        );
    }

    #[test]
    fn clean_removes_before_century_and_profile_values_are_added() {
        let mut cmd = Command::new("true");
        cmd.env("CLAUDECODE", "1");
        // Simulate the scrub list for a polluted parent, then Century's own and a profile value.
        for n in removals(&names(POLLUTED)) {
            cmd.env_remove(n);
        }
        cmd.env("CENTURY_SESSION_ID", "s1").env("CLAUDE_CODE_USE_BEDROCK", "1");
        let envs: Vec<(String, Option<String>)> = cmd
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect();
        assert!(envs.contains(&("CLAUDECODE".into(), None)));
        assert!(envs.contains(&("CLAUDE_CODE_SESSION_ID".into(), None)));
        assert!(envs.contains(&("CENTURY_SESSION_ID".into(), Some("s1".into()))));
        assert!(envs.contains(&("CLAUDE_CODE_USE_BEDROCK".into(), Some("1".into()))));
    }

    #[cfg(unix)]
    #[test]
    fn the_launcher_script_loop_unsets_markers_in_a_real_shell() {
        let script = format!(
            "{}printf '%s|%s|%s|%s|%s' \"${{CLAUDECODE-none}}\" \"${{CLAUDE_CODE_MESSAGING_TOKEN-none}}\" \"${{DISABLE_TELEMETRY-none}}\" \"${{CLAUDE_CONFIG_DIR-none}}\" \"${{_century_v-none}}\"",
            shell_unset_for(true)
        );
        let out = Command::new("/bin/sh")
            .arg("-c")
            .arg(&script)
            .env("CLAUDECODE", "1")
            .env("CLAUDE_CODE_MESSAGING_TOKEN", "secret")
            .env("DISABLE_TELEMETRY", "1")
            .env("CLAUDE_CONFIG_DIR", "/cfg")
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "none|none|none|/cfg|none");
        // Without a host, DISABLE_TELEMETRY is the owner's and stays.
        let script = format!("{}printf '%s' \"${{DISABLE_TELEMETRY-none}}\"", shell_unset_for(false));
        let out = Command::new("/bin/sh").arg("-c").arg(&script).env("DISABLE_TELEMETRY", "1").output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "1");
    }
}
