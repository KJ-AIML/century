use super::*;

#[test]
fn bound_channel_cards_follow_a_rename_and_nothing_else_changes() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "launch-crew-ws");
    let card = |title: &str| {
        store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":title}))
            .unwrap()
    };
    let general = card("#general · Launch Crew");
    let dev = card("#dev · Launch Crew");
    let custom = card("Release notes");
    for (channel, task) in [("c-general", &general), ("c-dev", &dev), ("c-custom", &custom)] {
        store
            .team(
                "space-channel-bind",
                &json!({"spaceId":"sp","channelId":channel,"localTaskId":task["id"],"roomId":"room"}),
            )
            .unwrap();
    }
    let title = |task: &Value| {
        store.apply("task.get", json!({"taskId":task["id"]})).unwrap()["title"]
            .as_str()
            .unwrap()
            .to_owned()
    };

    let res = store
        .team(
            "space-channel-titles",
            &json!({"spaceId":"sp","titles":[
                {"channelId":"c-general","title":"#general · Launch Crew"},
                {"channelId":"c-dev","title":"#backend · Launch Crew"},
                {"channelId":"c-custom","title":"#custom · Launch Crew"},
                {"channelId":"c-unbound","title":"#ghost · Launch Crew"},
            ]}),
        )
        .unwrap();
    assert_eq!(res["changed"], 1, "only the renamed channel card changes");
    assert_eq!(title(&dev), "#backend · Launch Crew");
    assert_eq!(title(&general), "#general · Launch Crew");
    assert_eq!(title(&custom), "Release notes", "a card that is not a #channel title is left alone");

    // Another Space's binding with the same channel id is not touched.
    let res = store
        .team(
            "space-channel-titles",
            &json!({"spaceId":"other","titles":[{"channelId":"c-dev","title":"#x · Other"}]}),
        )
        .unwrap();
    assert_eq!(res["changed"], 0);
    assert_eq!(title(&dev), "#backend · Launch Crew");
}
