use super::*;

#[test]
fn command_approval_uses_the_started_folder_until_the_request_supplies_one() {
    let mut f = Fixture::new("reader");
    f.start_turn("active");
    let started_folder = r"C:\team\พื้นที่ A";
    let explicit_folder = r"C:\team\workspace B";
    let start = |f: &mut Fixture, id: &str, command: &str| {
        f.driver
            .receive(
                json!({"method":"item/started","params":{"threadId":"reader","turnId":"active",
            "item":{"id":id,"type":"commandExecution","command":command,"cwd":started_folder}}}),
            )
            .unwrap();
    };
    let mut key = 0;
    let mut check = |f: &mut Fixture, item: &str, command: &str| {
        for (repeat_command, cwd) in [
            (false, None),
            (true, None),
            (true, Some(explicit_folder)),
            (false, Some(explicit_folder)),
        ] {
            key += 1;
            let mut params = json!({"threadId":"reader","turnId":"active","itemId":item});
            if repeat_command {
                params["command"] = json!(command);
            }
            if let Some(path) = cwd {
                params["cwd"] = json!(path);
            }
            f.driver.receive(json!({"id":key,"method":"item/commandExecution/requestApproval","params":params})).unwrap();
            let events = f.events.lock().unwrap();
            let expected_key = key.to_string();
            let detail = events
                .iter()
                .rev()
                .find_map(|event| match event {
                    RunEvent::Approval { key, detail, .. } if key == &expected_key => Some(detail),
                    _ => None,
                })
                .unwrap();
            assert_eq!(
                detail,
                &format!(
                    "{command}\nWorking folder: {}",
                    cwd.unwrap_or(started_folder)
                )
            );
        }
    };
    start(&mut f, "small", "cargo test");
    check(&mut f, "small", "cargo test");
    let large = format!("cargo test {}", "x".repeat(5000));
    start(&mut f, "large", &large);
    check(&mut f, "small", "cargo test");
    check(&mut f, "large", &large);
}

#[test]
fn full_user_and_agent_messages_keep_markdown_unicode_and_the_final_newline() {
    let mut f = Fixture::new("reader");
    let message = format!(
        " \n# คำตอบ\n\n{}\n~~~rust\nfn final_line() {{}}\n~~~\n",
        "一🦀 two  \r\n".repeat(4_000)
    );
    f.driver.send(&message).unwrap();
    f.driver
        .receive(json!({"id":"century/turn/1","result":{"turn":{"id":"active"}}}))
        .unwrap();
    let item = json!({"id":"long-message","type":"agentMessage","text":message});
    f.driver.receive(json!({"method":"item/completed","params":{"threadId":"reader","turnId":"active","item":item}})).unwrap();
    f.driver.receive(json!({"method":"turn/completed","params":{"threadId":"reader","turn":{"id":"active","items":[item]}}})).unwrap();
    let events = f.events.lock().unwrap();
    let messages: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            RunEvent::Text { role, body } => Some((role.as_str(), body.as_str())),
            _ => None,
        })
        .collect();
    assert_eq!(
        messages,
        [("user", message.as_str()), ("agent", message.as_str())]
    );
}

#[test]
fn command_and_file_approvals_retain_every_started_item_and_its_full_details() {
    let mut f = Fixture::new("reader");
    f.start_turn("active");
    let full_command = format!("run {}\n# final command", "ข้อมูล🦀 ".repeat(6000));
    let diff = format!(
        "@@ -1 +1 @@\n{}\n+final patch line\n",
        "+🦀 change\n".repeat(5000)
    );
    let changes: Vec<_> = (0..32)
        .map(|i| {
            json!({"path":format!("dir/{i}.txt"),"kind":{"type":"update"},
        "diff":if i==31 {diff.as_str()} else {"+ok\n"}})
        })
        .collect();
    let start = |f: &mut Fixture, item: Value| {
        f.driver
            .receive(json!({"method":"item/started","params":{
        "threadId":"reader","turnId":"active","item":item}}))
            .unwrap()
    };
    start(
        &mut f,
        json!({"id":"early","type":"commandExecution","command":"keep the oldest command"}),
    );
    start(
        &mut f,
        json!({"id":"cmd","type":"commandExecution","command":full_command}),
    );
    start(
        &mut f,
        json!({"id":"patch","type":"fileChange","changes":changes}),
    );
    for i in 0..75 {
        start(
            &mut f,
            json!({"id":format!("other-{i}"),"type":"commandExecution","command":"other"}),
        );
    }
    for (id, kind, item) in [
        (10, "commandExecution", "early"),
        (11, "commandExecution", "cmd"),
        (12, "fileChange", "patch"),
    ] {
        f.driver.receive(json!({"id":id,"method":format!("item/{kind}/requestApproval"),"params":{
            "threadId":"reader","turnId":"active","itemId":item,"extraReviewContext":{"source":"fixture"}}})).unwrap();
    }
    f.driver.receive(json!({"id":13,"method":"item/commandExecution/requestApproval","params":{
        "threadId":"reader","turnId":"active","itemId":"cmd","command":full_command,"reason":"explicit request"}})).unwrap();
    let events = f.events.lock().unwrap();
    let details = |id: &str| {
        events
            .iter()
            .find_map(|e| match e {
                RunEvent::Approval { key, detail, .. } if key == id => Some(detail.as_str()),
                _ => None,
            })
            .unwrap()
    };
    assert!(details("10").contains("keep the oldest command"));
    assert!(details("11").starts_with(&full_command));
    assert!(details("12").contains("dir/0.txt"));
    assert!(details("12").contains("dir/31.txt"));
    assert!(details("12").contains(&diff));
    assert!(details("12").contains("extraReviewContext"));
    assert!(details("13").starts_with(&full_command));
    assert!(details("13").contains("explicit request"));
}
