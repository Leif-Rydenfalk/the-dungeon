use super::*;
use crate::{FLASHLIGHT, GEN};
use tokio::sync::mpsc;

// Two stacked chambers and no monsters. Exercise the normal message, tick,
// world and save paths without digging another full dungeon for each test.
fn game() -> Game {
    Game::from_level(
        7,
        json!({
            "rooms":[
                {"b":[-10,10,0,4,-10,10],"l":1,"th":"hall","name":"Great Hall"},
                {"b":[-10,10,-12,-8,-10,10],"l":2,"th":"vault"}
            ],
            "cuts":[], "slides":[], "solids":[], "doors":[], "loot":[], "spawns":[],
            "monsters":[], "bosses":[], "lifts":[], "zones":[-8,-20]
        }),
    )
}

fn join(g: &mut Game, conn: u64, name: &str) -> u32 {
    let mut player = g.fresh(conn, name, name, "#ffffff");
    let pid = player.pid;
    player.p = [0.0; 3];
    g.players.push(player);
    pid
}

fn listen(g: &mut Game, conn: u64) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel(16);
    g.conns.insert(conn, tx);
    rx
}

fn receive(rx: &mut mpsc::Receiver<String>) -> Value {
    serde_json::from_str(&rx.try_recv().unwrap()).unwrap()
}

#[test]
fn flash_syncs_to_peers_across_movement_and_keeps_old_slots() {
    let mut g = game();
    let a = join(&mut g, 1, "Ada");
    let b = join(&mut g, 2, "Bo");
    g.msg(2, &json!({"t":"flash","pid":a,"on":true}));
    assert_eq!(g.snap(2)["pl"][0][24], false);
    g.msg(1, &json!({"t":"flash","on":true}));
    g.msg(1, &json!({"t":"i","pid":a,"p":[0,0,0],"f":3,"w":2}));
    g.msg(2, &json!({"t":"i","pid":b,"p":[0,0,0],"f":FLASHLIGHT}));
    let snap = g.snap(2);
    let row = &snap["pl"][0];
    assert_eq!(row[6], FLASHLIGHT | 3);
    assert_eq!(row[7], 2);
    assert_eq!(row[23], 0);
    assert_eq!(row[24], true);
    assert_eq!(g.snap(1)["pl"][1][24], true);
    g.msg(2, &json!({"t":"i","pid":b,"p":[0,0,0],"f":0}));
    assert_eq!(g.snap(1)["pl"][1][24], false);
    join(&mut g, 1, "Cy");
    g.msg(1, &json!({"t":"flash","on":false})); // ambiguous split-screen owner
    g.msg(1, &json!({"t":"flash","pid":a,"on":"false"}));
    assert_eq!(g.snap(2)["pl"][0][24], true);
    g.msg(1, &json!({"t":"flash","pid":a,"on":false}));
    assert_eq!(g.snap(2)["pl"][0][6], 3);
    assert_eq!(g.snap(2)["pl"][0][24], false);
}

#[test]
fn typed_pings_are_rate_limited_sanitized_and_located_by_the_server() {
    let mut g = game();
    let pid = join(&mut g, 1, "Ada");
    let mut own = listen(&mut g, 1);
    let mut peer = listen(&mut g, 2);
    let ping = json!({"t":"ping","pid":pid,"by":"spoof","p":[0,-12,0],
        "floor":99,"depth":99,"kind":"danger","label":format!("\n{}\t", "灯".repeat(26))});
    g.msg(2, &ping);
    g.msg(1, &json!({"t":"ping","pid":pid,"p":[100,0,0]}));
    assert!(peer.try_recv().is_err());
    g.msg(1, &ping);
    let got = receive(&mut peer);
    assert_eq!(got["by"], "Ada");
    assert_eq!(got["floor"], 2);
    assert_eq!(got["depth"], 12);
    assert_eq!(got["kind"], "danger");
    assert_eq!(got["label"], "灯".repeat(24));
    g.t = 0.99;
    g.msg(1, &ping);
    assert!(peer.try_recv().is_err());
    for (input, expected) in [
        ("loot", "loot"),
        ("rally", "rally"),
        ("look", "look"),
        ("unknown", "look"),
    ] {
        g.t = g.t.floor() + 1.0;
        g.msg(
            1,
            &json!({"t":"ping","pid":pid,"p":[0,0,0],"k":input,"label":"\n"}),
        );
        let got = receive(&mut peer);
        assert_eq!(got["kind"], expected);
        assert_eq!(got["k"], expected);
        assert!(got.get("label").is_none());
    }
    assert!(own.try_recv().is_err());
}

#[test]
fn discovery_is_shared_unique_and_survives_gen_17_round_trip() {
    let mut g = game();
    join(&mut g, 1, "Ada");
    join(&mut g, 2, "Bo");
    let mut owner = listen(&mut g, 1);
    let mut peer = listen(&mut g, 2);
    g.dirty = false;
    g.save_dirty = false;
    g.tick(0.05);
    let event = receive(&mut owner);
    assert_eq!(receive(&mut peer), event);
    assert_eq!(
        event,
        json!({"t":"discover","room":0,"name":"Great Hall","theme":"hall",
        "depth":0,"found":1,"total":2,"pct":50,"by":"Ada"})
    );
    assert!(g.save_dirty);
    g.save_dirty = false;
    g.tick(0.05);
    assert!(!g.save_dirty);
    assert!(peer.try_recv().is_err());
    g.players[1].p[1] = -12.0;
    g.tick(0.05);
    let event = receive(&mut peer);
    assert_eq!(event["by"], "Bo");
    assert_eq!(event["name"], "Vault 2");
    assert_eq!(event["depth"], 12);
    assert_eq!(event["pct"], 100);
    let mut save: Value = serde_json::from_str(&g.save().to_string()).unwrap();
    assert_eq!(save["gen"], 17);
    let mut restored = game();
    restored.load(&save);
    assert_eq!(restored.discovered, g.discovered);
    assert_eq!(restored.world()["discovered"].as_array().unwrap().len(), 2);
    for key in ["discovered", "broken"] {
        save.as_object_mut().unwrap().remove(key);
    }
    let mut legacy = game();
    legacy.load(&save);
    assert_eq!(GEN, 17);
    assert_eq!(legacy.players.len(), 2);
    assert!(legacy.discovered.is_empty() && legacy.broken.is_empty());
}

#[test]
fn overlapping_room_indices_can_all_be_discovered() {
    let mut level = game().lvl;
    level["rooms"][1]["b"] = level["rooms"][0]["b"].clone();
    let mut g = Game::from_level(7, level);
    join(&mut g, 1, "Ada");
    let mut peer = listen(&mut g, 2);
    g.discover(0);
    g.discover(0);
    assert_eq!(receive(&mut peer)["found"], 1);
    assert_eq!(receive(&mut peer)["pct"], 100);
    assert!(peer.try_recv().is_err());
}

#[test]
fn seeded_crates_break_once_per_game_and_stay_broken_after_load() {
    let mut g = game();
    let mut restored = game();
    assert_eq!(g.world()["crates"], restored.world()["crates"]);
    assert_eq!(g.crates.len(), 2);
    let c = g.crates[0];
    let pid = join(&mut g, 1, "Ada");
    let mut peer = listen(&mut g, 2);
    let action = json!({"t":"crate","id":c.id,"pid":pid,"by":"spoof"});
    g.players[0].p = add(c.p, [1.0, 0.0, 0.0], 5.0);
    g.msg(1, &action);
    g.players[0].p = c.p;
    g.msg(2, &action);
    g.turns = true;
    g.msg(1, &action);
    g.turns = false;
    g.players[0].dead = 1.0;
    g.msg(1, &action);
    assert!(g.broken.is_empty() && g.drops.is_empty() && peer.try_recv().is_err());
    g.players[0].dead = 0.0;
    g.save_dirty = false;
    g.msg(1, &json!({"t":"crate","id":c.id}));
    g.msg(1, &action);
    assert_eq!(
        receive(&mut peer),
        json!({"t":"crateBreak","id":c.id,"p":jp(c.p),"by":"Ada"})
    );
    assert!(peer.try_recv().is_err());
    assert!(g.save_dirty && g.broken.contains(&c.id));
    assert_eq!(g.drops.len(), 2);
    assert_eq!(g.drops[0].k, 'g');
    assert_eq!(
        g.drops[1].k,
        match c.kind {
            "ammo" => 'a',
            "relic" => 'k',
            "gold" => 'g',
            _ => panic!(),
        }
    );
    assert!(!g.nightmare && g.mobs.is_empty());
    restored.load(&g.save());
    assert_eq!(restored.drops.len(), 2);
    assert_eq!(restored.broken, g.broken);
    let remaining = restored.world()["crates"].as_array().unwrap().clone();
    assert_eq!(remaining.len(), 1);
    assert_ne!(remaining[0]["id"], c.id);
}

#[test]
fn bullets_respect_ammo_doors_and_actual_hit_segment_in_both_modes() {
    for nightmare in [false, true] {
        let mut g = game();
        g.set_nightmare(nightmare);
        let pid = join(&mut g, 1, "Ada");
        g.crates = vec![
            SupplyCrate {
                id: 1,
                p: [2.0, 0.0, 0.0],
                kind: "ammo",
            },
            SupplyCrate {
                id: 2,
                p: [5.0, 0.0, 0.0],
                kind: "relic",
            },
        ];
        let fire = |ends: Value| {
            json!({"t":"fire","pid":pid,"w":0,"o":[0,0.5,0],
            "d":[1,0,0],"e":ends,"h":[]})
        };
        g.msg(1, &fire(json!([]))); // no weapon
        g.players[0].guns[0] = true;
        g.players[0].mag[0] = 0;
        g.msg(1, &fire(json!([])));
        g.players[0].mag[0] = 5;
        g.msg(1, &fire(json!([[1, 0.5, 0]])));
        g.msg(1, &fire(json!([[0, 0.5, 8]])));
        g.leaf.insert(
            (0, 0, 0),
            vec![([0.98, 1.02, 0.0, 2.0, -0.5, 0.5], "gate".into())],
        );
        g.msg(1, &fire(json!([])));
        g.msg(1, &json!({"t":"crate","id":1}));
        assert!(g.broken.is_empty());
        g.doors.insert("gate".into());
        g.msg(1, &fire(json!([[8, 0.5, 0]])));
        assert!(g.broken.contains(&1) && !g.broken.contains(&2));
        assert_eq!(g.drops[1].k, 'a');
        g.msg(1, &fire(json!([])));
        assert_eq!(g.drops[3].k, 'k');
        assert_eq!(g.players[0].mag[0], 0);
        assert!(g.world()["crates"].as_array().unwrap().is_empty());
    }
}
