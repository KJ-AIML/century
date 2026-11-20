use std::env;
use std::io::IsTerminal;

fn main() {
    let cwd = env::current_dir().unwrap();
    let session = env::var("CENTURY_SESSION_ID").unwrap();
    let report = format!(
        "{}\n{}\n{}\n{}\n",
        cwd.display(),
        std::io::stdin().is_terminal(),
        std::io::stdout().is_terminal(),
        env::var("CENTURY_BOARD_DB").unwrap()
    );
    std::fs::write(cwd.join(format!("terminal-{session}.txt")), report).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(650));
    if env::current_exe().unwrap().file_stem().unwrap() == "grok" {
        std::process::exit(7);
    }
}
