//! On-demand discovery from the same card shell and member keys as the Terminal tab.
use super::*;
use std::collections::HashSet;
use std::sync::LazyLock;

const MAX_PAGES: usize = 8;
struct Candidate {
    page: LocalPage,
    terminal: String,
    name: Option<String>,
    command: Option<String>,
}

fn candidates(text: &str) -> Vec<(LocalPage, Option<String>)> {
    // Keep only a fixed command label. Never send arbitrary terminal text,
    // shell arguments, environment values or URL query tokens to the panel.
    static COMMAND: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"\b(?:(?:npm|pnpm|yarn|bun) (?:run )?(?:dev|start|storybook|preview)",
            r"|wrangler dev|next dev|storybook dev|vite preview|vite)\b"
        ))
        .unwrap()
    });
    let mut command: Option<(usize, &str)> = None;
    let mut found = Vec::new();
    for (index, line) in text.lines().enumerate() {
        if let Some(hit) = COMMAND.find(line) {
            // A package script often echoes its underlying tool on the next line.
            let script = command.is_some_and(|(start, label)| {
                index - start <= 5
                    && ["npm ", "pnpm ", "yarn ", "bun "]
                        .iter()
                        .any(|s| label.starts_with(s))
            });
            if !script || !line.trim_start().starts_with('>') {
                command = Some((index, hit.as_str()));
            }
        }
        for word in line.split_whitespace() {
            let raw = word
                .trim_start_matches(['│', '┃', '|', '(', '<'])
                .trim_end_matches(['│', '┃', '|', ')', '>', ',']);
            if !raw.starts_with("http://") {
                continue;
            }
            let Ok(mut page) = LocalPage::parse(raw) else {
                continue;
            };
            // A printed address with a query may include a login token.
            if let Some(i) = page.href.find('?') {
                page.href.truncate(i);
            }
            let label = command
                .filter(|(start, _)| index - start <= 20)
                .map(|(_, s)| s.to_owned());
            found.push((page, label));
        }
    }
    found.reverse();
    found
}

fn collect(
    task: &str,
    members: &Value,
    retry: &Value,
    mut read: impl FnMut(&str) -> Option<String>,
) -> Result<Vec<Candidate>, String> {
    let retry = if retry.is_null() {
        None
    } else {
        Some(LocalPage::parse(retry.as_str().ok_or(INVALID)?)?.address)
    };
    let keys = std::iter::once((task.to_owned(), None)).chain(
        members.as_array().into_iter().flatten().filter_map(|m| {
            Some((
                format!("session:{}", m["id"].as_str()?),
                m["name"].as_str().map(str::to_owned),
            ))
        }),
    );
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for (terminal, name) in keys {
        let Some(text) = read(&terminal) else {
            continue;
        };
        for (page, command) in candidates(&text) {
            if retry.is_some_and(|addr| addr != page.address) || !seen.insert(page.address) {
                continue;
            }
            rows.push(Candidate {
                page,
                terminal: terminal.clone(),
                name: name.clone(),
                command,
            });
            if rows.len() >= MAX_PAGES || retry.is_some() {
                return Ok(rows);
            }
        }
    }
    Ok(rows)
}

pub(crate) fn list(
    task: &str,
    members: &Value,
    retry: &Value,
    read: impl FnMut(&str) -> Option<String>,
) -> Result<Value, String> {
    let rows = collect(task, members, retry, read)?;
    // One connection per distinct printed endpoint. No port ranges or timer.
    // No terminal or store lock is held while waiting for the network.
    std::thread::scope(|scope| {
        let checks: Vec<_> = rows
            .into_iter()
            .map(|r| {
                scope.spawn(move || {
                    let running =
                        TcpStream::connect_timeout(&r.page.address, Duration::from_millis(750))
                            .is_ok();
                    json!({"url":r.page.href,"port":r.page.address.port(),"running":running,
                "terminalKey":r.terminal,"name":r.name,"command":r.command})
                })
            })
            .collect();
        checks
            .into_iter()
            .map(|h| {
                h.join()
                    .map_err(|_| "Local page check stopped.".to_string())
            })
            .collect::<Result<Vec<Value>, String>>()
            .map(Value::Array)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn recognizes_local_server_output_without_exporting_arguments() {
        let text = crate::terminal::strip_ansi(
            b"$ npm run dev --key secret\r\n> vite\r\n\
            \x1b[32mLocal:\x1b[0m http://localhost:5173/\r\n\
            - Local: http://127.0.0.1:3000/path?secret=value\r\n\
            [wrangler:inf] Ready on http://[::1]:8787\r\n\
            | Local: http://localhost:6006/ |\r\n\
            http://user@localhost:8123 http://localhost:8080@host http://127.1:80\r\n\
            http://localhost.local:8080 http://192.0.2.1:3000 https://localhost:3001/",
        );
        let rows = candidates(&text);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].0.href, "http://127.0.0.1:6006/");
        assert_eq!(rows[1].0.href, "http://[::1]:8787/");
        assert_eq!(rows[2].0.href, "http://127.0.0.1:3000/path");
        assert_eq!(rows[3].1.as_deref(), Some("npm run dev"));
    }

    #[test]
    fn only_card_and_participant_terminals_are_read() {
        let members = json!([{"id":"a","name":"Codex-EH"}]);
        let rows = collect("card", &members, &Value::Null, |key| match key {
            "card" => None,
            "session:a" => Some("pnpm dev\nhttp://localhost:9000\nhttp://127.0.0.1:9000/".into()),
            _ => panic!("unrelated terminal"),
        })
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name.as_deref(), Some("Codex-EH"));
        assert_eq!(rows[0].terminal, "session:a");
        assert!(
            collect("card", &members, &json!("http://localhost:8000"), |_| Some(
                "http://localhost:9000".into()
            ))
            .unwrap()
            .is_empty()
        );
    }

    #[test]
    fn retry_checks_one_printed_address_once_and_detects_stop() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let check = || {
            list("card", &json!([]), &json!(url), |_| {
                Some(format!("{url}\n{url}"))
            })
            .unwrap()
        };
        assert_eq!(check()[0]["running"], true);
        listener.set_nonblocking(true).unwrap();
        drop(listener.accept().unwrap());
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
        drop(listener);
        // Another test may take the freed port for a moment.
        assert!((0..40).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(50));
            check()[0]["running"] == false
        }));
    }
}
