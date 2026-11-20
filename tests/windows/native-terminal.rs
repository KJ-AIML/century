use std::env;
use std::io::IsTerminal;

fn main() {
    let cwd = env::current_dir().unwrap();
    let session = env::var("CENTURY_SESSION_ID").unwrap();
    let arguments: Vec<_> = env::args().skip(1).collect();
    let has_board_guide = arguments
        .windows(2)
        .any(|pair| pair[0] == "--append-system-prompt" && pair[1].contains("century-board"));
    let report = format!(
        "{}\n{}\n{}\n{}\n{}\n",
        cwd.display(),
        std::io::stdin().is_terminal(),
        std::io::stdout().is_terminal(),
        env::var("CENTURY_BOARD_DB").unwrap(),
        has_board_guide
    );
    std::fs::write(cwd.join(format!("terminal-{session}.txt")), report).unwrap();
    let peer_fixture = cwd.join("century-native-peer-fixture.cjs");
    if peer_fixture.is_file() {
        let status = std::process::Command::new("node")
            .arg(peer_fixture)
            .status()
            .unwrap();
        std::process::exit(status.code().unwrap_or(1));
    }
    std::thread::sleep(std::time::Duration::from_millis(650));
    if env::current_exe().unwrap().file_stem().unwrap() == "grok" {
        std::process::exit(7);
    }
}
