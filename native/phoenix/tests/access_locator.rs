// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_hook::image::{Format, Image, Pdata, Segment};
use phoenix_sigs::{
    index::{Index, Isa},
    locate,
};
use std::{borrow::Cow, fs};

fn main() {
    let path = std::env::args()
        .nth(1)
        .expect("pass the local Phoenix executable");
    let bytes = fs::read(&path).unwrap();
    let word = |at| u16::from_le_bytes(bytes[at..at + 2].try_into().unwrap());
    let dword = |at| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
    let nt = dword(0x3c);
    assert_eq!(&bytes[nt..nt + 4], b"PE\0\0");
    assert_eq!(word(nt + 4), 0x8664, "Phoenix requires an x64 executable");
    assert_eq!(word(nt + 24), 0x20b, "Phoenix requires PE32+");
    let optional = nt + 24;
    let base = u64::from_le_bytes(bytes[optional + 24..optional + 32].try_into().unwrap()) as usize;
    let sections_at = optional + word(nt + 20) as usize;
    let mut segments = Vec::new();
    for i in 0..word(nt + 6) as usize {
        let section = sections_at + i * 40;
        let size = dword(section + 8);
        let address = base + dword(section + 12);
        let raw_size = dword(section + 16);
        let raw_at = dword(section + 20);
        let flags = dword(section + 36);
        let mut data = bytes[raw_at..raw_at + raw_size].to_vec();
        data.resize(size.max(raw_size), 0);
        segments.push(Segment {
            addr: address,
            bytes: Cow::Owned(data),
            executable: flags & 0x2000_0000 != 0,
            writable: flags & 0x8000_0000 != 0,
        });
    }
    let directory = optional + 112 + 3 * 8;
    let mut image = Image {
        path,
        format: Format::Pe,
        build_id: None,
        segments,
        eh_frame_hdr: None,
        arm_exidx: None,
        pdata: Pdata::new(
            word(nt + 4),
            base,
            base + dword(directory),
            dword(directory + 4),
        ),
        guard_dispatch: None,
        pointer_width: 8,
        function_starts: None,
        data_hits: Default::default(),
    };
    image.guard_dispatch = image.load_config_dispatch(base + dword(optional + 192));
    if std::env::args().any(|arg| arg == "--registry") {
        let registry =
            phoenix_sigs::registry::GatewayRegistry::locate(&image).expect("gateway registry");
        println!("Gateway events: {}", registry.iter().count());
        for (_, event) in registry.iter().filter(|(_, event)| {
            matches!(
                event.name.as_str(),
                "READY"
                    | "MESSAGE_CREATE"
                    | "MESSAGE_UPDATE"
                    | "MESSAGE_DELETE"
                    | "MESSAGE_DELETE_BULK"
            )
        }) {
            println!(
                "{} handler={:#x} copies={}",
                event.name,
                event.handler,
                event.slots.len()
            );
        }
        return;
    }
    println!("Building the production locator index over the offline PE...");
    let index = Index::new(&image, Isa::X86_64 { win64: true });
    if std::env::args().any(|arg| arg == "--ready-diagnostic") {
        let registry = index.registry().unwrap();
        let handler = registry
            .iter()
            .find(|(_, event)| event.name == "READY")
            .unwrap()
            .1
            .handler;
        let parse = locate::ready::ready_parse(&index, handler).unwrap();
        println!("READY_PARSE {:#x}", parse.start);
        for caller in parse.callers().iter() {
            println!("CALLER {:#x}", caller.start);
            let steps = caller.steps();
            for (i,_step) in steps.iter().enumerate().filter(|(_,step)|matches!(step.op,phoenix_sigs::index::Op::Call(target) if target==parse.start)) {
                for step in &steps[i.saturating_sub(32)..(i+4).min(steps.len())] {println!("{:#x} {:?}",step.at,step.op);}
            }
            for step in caller.head(25) {
                println!(
                    "HEAD {:#x} {:?} writes={:#x}",
                    step.at, step.op, step.writes
                );
            }
        }
        return;
    }
    if std::env::args().any(|arg| arg == "--asset-diagnostic") {
        for string in image.find_bytes_iter(b"features_ui/platform-spotify.svg") {
            for slot in image.pointers_to(string) {
                println!(
                    "ASSET_RECORD {slot:#x} len={:?}",
                    image.read_usize(slot + 8)
                );
                println!(
                    "ASSET_NEARBY {:?}",
                    index
                        .loads_of(slot.saturating_sub(0x10000)..slot + 0x10000)
                        .iter()
                        .filter_map(|(site, target)| index
                            .function(*site)
                            .map(|func| (func.start, *target)))
                        .collect::<Vec<_>>()
                );
                println!(
                    "ASSET_BYTES {:?}",
                    image.read(slot.saturating_sub(128), 128)
                );
                for stride in [24usize, 32] {
                    let valid = |slot| {
                        image
                            .read_usize(slot)
                            .zip(image.read_usize(slot + 8))
                            .is_some_and(|(ptr, len)| {
                                len > 2
                                    && len < 201
                                    && image.read(ptr, len).is_some_and(|bytes| {
                                        bytes.iter().all(|byte| {
                                            byte.is_ascii_alphanumeric() || b"/._-".contains(byte)
                                        })
                                    })
                            })
                    };
                    let mut start = slot;
                    while start >= stride && valid(start - stride) {
                        start -= stride;
                    }
                    println!(
                        "ASSET_START stride={stride} {start:#x} direct={:?}",
                        index
                            .loads_of(start..start + 24)
                            .iter()
                            .filter_map(|(site, _)| index.function(*site).map(|func| func.start))
                            .collect::<Vec<_>>()
                    );
                    for reference in image.pointers_to(start) {
                        println!(
                            "ASSET_REF {reference:#x} loaders={:?} previous={:?} next={:?}",
                            index
                                .loaders(reference..reference + 1)
                                .iter()
                                .map(|func| func.start)
                                .collect::<Vec<_>>(),
                            image.read_usize(reference - 8),
                            image.read_usize(reference + 8)
                        );
                    }
                }
            }
        }
        return;
    }
    if std::env::args().any(|arg| arg == "--sentry-layout") {
        for function in index.literal(b"sentry-transport").iter() {
            println!(
                "constructor {:#x} {:#x}",
                function.start,
                function.start + function.size()
            );
        }
        return;
    }
    if std::env::args().any(|arg| arg == "--compatibility") {
        compatibility(&index);
        return;
    }
    if std::env::args().any(|arg| arg == "--core-probe") {
        let table = locate::commands::builtin_table(&index).expect("native command table");
        let code =
            locate::commands::builtin_code(&index, &table).expect("native command conversion");
        let submit = locate::commands::submit(&index).expect("native composer submission");
        let run = locate::commands::builtin_run(&index, &code).expect("native command runner");
        let lookup = locate::commands::builtin_lookup(&index, &table, &run, submit)
            .expect("native command lookup");
        locate::commands::builtin_analytics(&index, &lookup)
            .expect("native command analytics suppression");

        println!("PASS: SupportHelper command, composer and lookup locators");
        println!(
            "PASS: NoTrack Sentry initializer at {:#x}",
            locate::no_track::sentry_shutdown(&index).expect("native Sentry shutdown")
        );
        return;
    }
    if std::env::args().any(|arg| arg == "--sentry-probe") {
        println!(
            "NoTrack shutdown byte: {:#x}",
            locate::no_track::sentry_shutdown(&index).unwrap()
        );
        for marker in [b"SENTRY_DSN".as_slice(), b"sentry-transport", b"envelope"] {
            let funcs = index.literal(marker);
            println!(
                "{}: {} functions",
                String::from_utf8_lossy(marker),
                funcs.len()
            );
            for func in funcs.iter().take(8) {
                println!("{:#x} size={:#x}", func.start, func.size());
            }
        }
        return;
    }
    if std::env::args().any(|arg| arg == "--body-probe") {
        let row = locate::message::message_row(&index).unwrap();
        let body = locate::message::message_body(&index, row.func).unwrap();
        println!("body: {body:x?}");
        return;
    }
    if std::env::args().any(|arg| arg == "--plugins") {
        println!("emoji: {:?}", locate::emoji_check(&index));
        println!("sticker gates: {:?}", locate::sticker::locked_gates(&index));
        println!("sticker send: {:?}", locate::sticker::sticker_send(&index));
        println!(
            "stream quality: {:?}",
            locate::stream::stream_quality(&index)
        );
        println!("message row: {:?}", locate::message::message_row(&index));
        println!(
            "pending delete: {:?}",
            locate::pending::pending_delete(&index)
        );
        println!(
            "server tooltip: {:?}",
            locate::server_tooltip::tooltip(&index)
        );
        let header = locate::header::message_header(&index);
        println!("message header: {header:?}");
        if let Ok(header) = header {
            println!(
                "node text: {:?}",
                locate::header::node_text(&index, &header)
            );
        }

        return;
    }
    let access = locate::access_gate(&index).expect("access screen locator must match uniquely");
    println!(
        "PASS: production access-screen locator uniquely resolved {:#x}, RVA {:#x}",
        access.start,
        access.start - base
    );
    assert_eq!(
        access.start - base,
        0x63efe27,
        "Target differs from independently reviewed disassembly"
    );
}

fn compatibility(index: &Index<'_>) {
    let mut results = serde_json::Map::new();
    macro_rules! probe {
        ($name:expr, $expression:expr) => {{
            let started = std::time::Instant::now();
            let result = $expression;
            println!("{} {} ({} ms)", if result.is_ok() { "PASS" } else { "FAIL" }, $name, started.elapsed().as_millis());
            results.insert($name.into(), serde_json::json!({"ok":result.is_ok(),"detail":serde_json::to_value(&result).expect("serializable locator"),"elapsedMs":started.elapsed().as_millis()}));
            result
        }};
    }
    let _ = probe!(
        "gateway_registry",
        index.registry().map(|registry| registry.iter().count())
    );
    let _ = probe!(
        "gateway_handlers",
        index.registry().and_then(|registry| {
            for name in [
                "READY",
                "MESSAGE_CREATE",
                "MESSAGE_UPDATE",
                "MESSAGE_DELETE",
                "MESSAGE_DELETE_BULK",
            ] {
                let handlers = registry
                    .iter()
                    .filter(|(_, event)| event.name == name && event.handler != 0)
                    .count();
                if handlers != 1 {
                    return Err(format!("{name}: expected one handler, found {handlers}"));
                }
            }
            Ok(5usize)
        })
    );
    let _ = probe!(
        "access_gate",
        locate::access_gate(index).map(|function| function.start)
    );
    let _ = probe!("sentry_shutdown", locate::no_track::sentry_shutdown(index));
    let _ = probe!(
        "sentry_constructor",
        index
            .literal(b"sentry-transport")
            .one("Sentry transport constructor")
            .map(|function| (function.start, function.size()))
    );
    let _ = probe!(
        "ready_source",
        index.registry().and_then(|registry| {
            let handler = registry
                .iter()
                .find(|(_, event)| event.name == "READY")
                .ok_or("READY handler absent")?
                .1
                .handler;
            let parse = locate::ready::ready_parse(index, handler)?;
            match locate::ready::ready_text(index, &parse)
                .and_then(|text| locate::ready::ready_source(index, text))
            {
                Ok(source) => Ok(serde_json::json!({"mode":"rewrite","source":source})),
                Err(_) => locate::ready::ready_observer(index, &parse)
                    .map(|observer| serde_json::json!({"mode":"observe","source":observer})),
            }
        })
    );
    let _ = probe!("mana_theme", locate::mana_theme::mana_theme(index));
    let _ = probe!(
        "message_paint_scope",
        locate::elements::element_layout(index)
    );
    let _ = probe!("message_painters", locate::paint::paints(index));
    let _ = probe!(
        "semantic_color_read",
        locate::mana_theme::semantic_get(index)
    );
    let gpui = probe!("gpui", locate::gpui::gpui(index));
    if let Ok(gpui) = gpui {
        if let Ok(layout) = probe!(
            "gpui_layout",
            locate::gpui_layout::gpui_layouts(index, &gpui)
        ) {
            let _ = probe!(
                "hover_style",
                locate::gpui::hover_style(index, &gpui, &layout)
            );
            let _ = probe!(
                "modal",
                locate::modal::modal(index, gpui.div_into_any, &layout.div)
            );
        }
    }
    let _ = probe!("view_notify", locate::gpui::view_notify(index));
    let _ = probe!("app_borrow", locate::gpui::app_borrow(index));
    let _ = probe!("window_validation", locate::gpui::window_validation(index));
    let _ = probe!(
        "composer_input",
        locate::gpui::composer_input::locate(index)
    );
    let _ = probe!("composer_focus", locate::gpui::composer_input::focus(index));
    let _ = probe!("svg", locate::svg::svg_builders(index));
    let _ = probe!("icon_assets", locate::svg::asset_load(index));
    let _ = probe!("select", locate::select::select(index));
    let _ = probe!("text_fields", locate::fields::text_fields(index));
    let _ = probe!("dismiss_stack", locate::dismiss_stack::dismiss_stack(index));
    let _ = probe!("animation_frame", locate::modal::animation_frame(index));
    let _ = probe!("settings_label", locate::settings::settings_label(index));
    let _ = probe!(
        "settings_visibility",
        locate::settings::settings_visibility(index)
    );
    if let Ok(section) = probe!(
        "settings_section",
        locate::settings::settings_section(index)
    ) {
        if let Ok(rows) = probe!(
            "settings_sidebar_rows",
            locate::settings::settings_sidebar_rows(index, section.page_offset)
        ) {
            let _ = probe!(
                "settings_sidebar_group",
                locate::settings::settings_sidebar_group(index, &rows)
            );
        }
        let _ = probe!(
            "settings_title",
            locate::settings::settings_title(index, section.page_offset)
        );
        if let Ok(changed) = probe!(
            "settings_page_changed",
            locate::settings::settings_page_changed(index, section.page_offset)
        ) {
            let _ = probe!(
                "settings_page_select",
                locate::settings::settings_page_select(index, section.page_offset, changed)
            );
        }
    }
    if let Ok(http) = probe!("http", locate::http::http_transport(index)) {
        let _ = probe!(
            "plugin_requests",
            locate::http::plugin_requests(index, &http)
        );
    }
    let _ = probe!("submenu", locate::menu::submenu(index));
    let _ = probe!("emoji", locate::emoji_check(index));
    let _ = probe!("sticker_gates", locate::sticker::locked_gates(index));
    let _ = probe!("sticker_send", locate::sticker::sticker_send(index));
    let _ = probe!("stream_quality", locate::stream::stream_quality(index));
    if let Ok(row) = probe!("message_row", locate::message::message_row(index)) {
        let _ = probe!(
            "message_foreground",
            locate::message::message_foreground(index, row.func)
        );
        let _ = probe!(
            "message_body",
            locate::message::message_body(index, row.func)
        );
    }
    let _ = probe!("pending_delete", locate::pending::pending_delete(index));
    let _ = probe!(
        "optimistic_delete",
        locate::settings::optimistic_delete_of(index)
    );
    if let Ok(menu) = probe!(
        "message_context_menu",
        locate::menu::message_context_menu(index)
    ) {
        match probe!(
            "target_menus",
            locate::menu::target_menus(index, menu.layout.size)
        ) {
            Ok(menus) => {
                let _ = probe!("user_context_menu", menus.user);
                let _ = probe!("channel_context_menu", menus.channel);
                let _ = probe!("guild_context_menu", menus.guild);
            }
            Err(error) => {
                let _ = probe!("user_context_menu", Err::<usize, _>(error.clone()));
                let _ = probe!("channel_context_menu", Err::<usize, _>(error.clone()));
                let _ = probe!("guild_context_menu", Err::<usize, _>(error));
            }
        }
    }
    if let Ok(header) = locate::header::message_header(index) {
        let _ = probe!("header_text", locate::header::node_text(index, &header));
    }
    let _ = probe!("server_tooltip", locate::server_tooltip::tooltip(index));

    if let Ok(table) = probe!("builtin_table", locate::commands::builtin_table(index)) {
        if let Ok(code) = probe!(
            "builtin_code",
            locate::commands::builtin_code(index, &table)
        ) {
            let _ = probe!(
                "builtin_sections",
                locate::commands::builtin_sections(index, &table, &code)
            );
            if let Ok(choices) = probe!(
                "builtin_choices",
                locate::commands::builtin_choices(index, &code)
            ) {
                let _ = probe!(
                    "builtin_options",
                    locate::commands::builtin_option_layout(index, &choices)
                );
            }
            if let (Ok(run), Ok(submit)) = (
                probe!("builtin_run", locate::commands::builtin_run(index, &code)),
                probe!("submit", locate::commands::submit(index)),
            ) {
                if let Ok(lookup) = probe!(
                    "builtin_lookup",
                    locate::commands::builtin_lookup(index, &table, &run, submit)
                ) {
                    let _ = probe!(
                        "builtin_analytics",
                        locate::commands::builtin_analytics(index, &lookup)
                    );
                }
            }
        }
    }
    let expected = [
        "message_paint_scope",
        "message_painters",
        "message_foreground",
        "header_text",
        "plugin_requests",
        "submenu",
        "target_menus",
        "icon_assets",
        "semantic_color_read",
        "ready_source",
        "user_context_menu",
        "channel_context_menu",
        "guild_context_menu",
        "gateway_registry",
        "gateway_handlers",
        "access_gate",
        "sentry_shutdown",
        "sentry_constructor",
        "mana_theme",
        "gpui",
        "gpui_layout",
        "hover_style",
        "modal",
        "view_notify",
        "app_borrow",
        "window_validation",
        "composer_input",
        "composer_focus",
        "svg",
        "select",
        "text_fields",
        "dismiss_stack",
        "animation_frame",
        "settings_label",
        "settings_visibility",
        "settings_section",
        "settings_sidebar_rows",
        "settings_sidebar_group",
        "settings_title",
        "settings_page_changed",
        "settings_page_select",
        "http",
        "emoji",
        "sticker_gates",
        "sticker_send",
        "stream_quality",
        "message_row",
        "message_body",
        "pending_delete",
        "optimistic_delete",
        "message_context_menu",
        "server_tooltip",
        "builtin_table",
        "builtin_code",
        "builtin_sections",
        "builtin_choices",
        "builtin_options",
        "builtin_run",
        "submit",
        "builtin_lookup",
        "builtin_analytics",
    ];
    let checked = results.len();
    for name in expected {
        results.entry(name).or_insert_with(|| serde_json::json!({"ok":false,"skipped":true,"detail":{"Err":"A prerequisite check failed; this capability could not be validated"},"elapsedMs":0}));
    }
    let required = [
        "gateway_registry",
        "gateway_handlers",
        "access_gate",
        "sentry_shutdown",
        "mana_theme",
        "gpui",
        "gpui_layout",
        "modal",
        "settings_section",
        "settings_sidebar_rows",
        "settings_sidebar_group",
        "settings_title",
        "settings_page_changed",
        "settings_page_select",
        "http",
    ];
    let failures = results.iter().filter(|(_, result)| result["ok"] != true).map(|(name, result)| serde_json::json!({"check":name,"critical":required.contains(&name.as_str()),"reason":result["detail"]["Err"],"feature":feature(name)})).collect::<Vec<_>>();
    let critical = required
        .iter()
        .filter(|name| {
            results
                .get(**name)
                .is_none_or(|result| result["ok"] != true)
        })
        .copied()
        .collect::<Vec<_>>();
    let report = serde_json::json!({"schemaVersion":1,"locatorSource":phoenix_sigs::SOURCE,"total":results.len(),"checked":checked,"skipped":results.len()-checked,"passed":results.values().filter(|result|result["ok"] == true).count(),"failed":results.values().filter(|result|result["ok"] != true && result["skipped"] != true).count(),"unavailable":failures.len(),"criticalFailures":critical,"supported":critical.is_empty(),"failures":failures,"runtimeLocators":runtime_seed(index, &results),"checks":results});
    if let Some(path) = std::env::args()
        .position(|arg| arg == "--report")
        .and_then(|at| std::env::args().nth(at + 1))
    {
        fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    }
    println!("COMPATIBILITY_JSON:{report}");
}

fn feature(check: &str) -> &'static str {
    match check {
        "gpui" | "gpui_layout" | "hover_style" | "svg" | "select" | "text_fields"
        | "app_borrow" | "view_notify" => "Settings controls and styling",
        "mana_theme" => "Theme colors",
        "http" | "sentry_shutdown" => "NoTrack and HTTP integration",
        "message_paint_scope" | "message_painters" | "message_foreground" | "header_text" => {
            "MessageLogger foreground styling"
        }
        "plugin_requests" => "Cloud sync and author profile requests",
        "submenu" | "target_menus" => "Native context menus",
        "pending_delete"
        | "optimistic_delete"
        | "message_row"
        | "message_body"
        | "message_context_menu" => "MessageLogger and message menus",
        "sticker_send" | "sticker_gates" | "emoji" | "stream_quality" | "composer_input"
        | "composer_focus" => "FakeNitro",
        "server_tooltip" => "ShowHiddenThings server tooltips",
        "ready_source" => "Initial account and guild data for native plugins",
        "user_context_menu" => "User context-menu extensions (unused by the bundled plugins)",
        "channel_context_menu" | "guild_context_menu" => "Channel and server context menu actions",
        name if name.starts_with("builtin") || name == "submit" => "SupportHelper commands",
        name if name.starts_with("settings_")
            || name == "modal"
            || name == "dismiss_stack"
            || name == "animation_frame" =>
        {
            "Settings navigation and dialogs"
        }
        "access_gate" => "PhoenixSwitcher startup",
        "gateway_registry" | "gateway_handlers" => "Gateway events and message plugins",
        _ => "Native runtime",
    }
}

fn runtime_seed(
    index: &Index<'_>,
    results: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    let pairs = [
        ("message_paint_scope", "elements::element_layout"),
        ("message_painters", "paint::paints"),
        ("message_foreground", "message::message_foreground"),
        ("header_text", "header::node_text"),
        ("plugin_requests", "http::plugin_requests"),
        ("submenu", "menu::submenu"),
        ("target_menus", "menu::target_menus"),
        ("access_gate", "locate::access_gate"),
        ("mana_theme", "mana_theme::mana_theme"),
        ("semantic_color_read", "mana_theme::semantic_get"),
        ("gpui", "locate::gpui::gpui"),
        ("gpui_layout", "gpui_layout::gpui_layouts"),
        ("hover_style", "gpui::hover_style"),
        ("modal", "modal::modal"),
        ("view_notify", "gpui::view_notify"),
        ("app_borrow", "gpui::app_borrow"),
        ("window_validation", "gpui::window_validation"),
        ("composer_input", "gpui::composer_input"),
        ("svg", "svg::svg_builders"),
        ("icon_assets", "svg::asset_load"),
        ("select", "select::select"),
        ("text_fields", "fields::text_fields"),
        ("animation_frame", "modal::animation_frame"),
        ("settings_visibility", "locate::settings_visibility"),
        ("settings_section", "locate::settings_section"),
        ("settings_sidebar_rows", "locate::settings_sidebar_rows"),
        ("settings_sidebar_group", "locate::settings_sidebar_group"),
        ("settings_title", "locate::settings_title"),
        ("settings_page_changed", "locate::settings_page_changed"),
        ("settings_page_select", "locate::settings_page_select"),
        ("http", "http::http_transport"),
        ("emoji", "locate::emoji_check"),
        ("sticker_gates", "sticker::locked_gates"),
        ("sticker_send", "sticker::sticker_send"),
        ("stream_quality", "stream::stream_quality"),
        ("message_row", "message::message_row"),
        ("message_body", "message::message_body"),
        ("pending_delete", "pending::pending_delete"),
        ("optimistic_delete", "settings::optimistic_delete"),
        ("message_context_menu", "menu::message_context_menu"),
        ("server_tooltip", "server_tooltip::tooltip"),
        ("builtin_table", "commands::builtin_table"),
        ("builtin_code", "commands::builtin_code"),
        ("builtin_sections", "commands::builtin_sections"),
        ("builtin_choices", "commands::builtin_choices"),
        ("builtin_options", "commands::builtin_option_layout"),
        ("builtin_run", "commands::builtin_run"),
        ("submit", "commands::submit"),
        ("builtin_lookup", "commands::builtin_lookup"),
        ("builtin_analytics", "commands::builtin_analytics"),
        ("sentry_shutdown", "no_track::sentry_shutdown"),
    ];
    let mut seeded = pairs
        .into_iter()
        .filter_map(|(check, key)| {
            let result = results.get(check)?;
            (result["ok"] == true && result["detail"].get("Ok").is_some())
                .then(|| (key.to_owned(), result["detail"].clone()))
        })
        .collect::<serde_json::Map<_, _>>();
    macro_rules! seed {
        ($key:expr, $expression:expr) => {
            if let Ok(value) = $expression {
                seeded.insert($key.into(), serde_json::json!({"Ok": value}));
            }
        };
    }
    // Resolve startup-only facilities using this already validated, unmodified
    // image. Missing optional facilities retain their normal runtime fallback.
    seed!(
        "settings::cloud_icon",
        locate::settings::mana_icon(index, "Cloud")
    );
    seed!(
        "settings::backup_icon",
        locate::settings::mana_icon(index, "ArrowsRotate")
            .or_else(|_| locate::settings::mana_icon(index, "ArrowClockwise"))
    );
    if !seeded.contains_key("settings::backup_icon") {
        if let Some(icon) = results
            .get("settings_sidebar_group")
            .and_then(|result| result["detail"]["Ok"]["icons"][4].as_u64())
        {
            seeded.insert(
                "settings::backup_icon".into(),
                serde_json::json!({"Ok":icon}),
            );
        }
    }
    seed!(
        "hosted::segmented",
        locate::hosted::segmented::segmented(index)
    );
    seed!(
        "hosted::progress",
        locate::hosted::progress::progress(index)
    );
    seed!("hosted::radio", locate::hosted::radio::radio(index));
    seed!(
        "hosted::checkbox",
        locate::hosted::checkbox::checkbox(index)
    );
    seed!("hosted::badge", locate::hosted::badge::text_badge(index));
    let mut unavailable = serde_json::Map::new();
    match locate::hosted::slider::slider(index) {
        Ok(slider) => {
            seeded.insert("hosted::slider".into(), serde_json::json!({"Ok":slider}));
        }
        Err(error) => {
            unavailable.insert("hosted::slider".into(), serde_json::json!(error));
        }
    }
    if let Some(layout) = results
        .get("gpui_layout")
        .and_then(|result| result["detail"].get("Ok"))
        .and_then(|value| {
            serde_json::from_value::<locate::gpui_layout::GpuiLayout>(value.clone()).ok()
        })
    {
        seed!(
            "image::img_builders",
            locate::image::img_builders(index, &layout.div)
        );
    }
    seed!(
        "settings::settings_layer",
        locate::settings::settings_layer(index)
    );
    seed!(
        "gateway::dispatch_observers",
        locate::gateway::dispatch_observers(index)
    );
    seed!(
        "message::message_writer",
        locate::message::message_writer(index)
    );
    seed!("menu::icon_names", locate::menu::icon_names(index.image));
    if let Ok(registry) = index.registry() {
        seeded.insert(
            "gateway::registry_entries".into(),
            serde_json::json!({"Ok":registry.entries()}),
        );
        if let Some((_, event)) = registry
            .iter()
            .find(|(_, event)| event.name == "READY_SUPPLEMENTAL")
        {
            seed!(
                "ready::supplemental_text",
                locate::ready::supplemental_text(index, event.handler)
            );
        }
    }
    if let Some(source) = results
        .get("ready_source")
        .filter(|result| result["ok"] == true)
        .and_then(|result| result["detail"].get("Ok"))
    {
        let key = match source["mode"].as_str() {
            Some("rewrite") => Some("ready::ready_source"),
            Some("observe") => Some("ready::observer"),
            _ => None,
        };
        if let Some(key) = key {
            seeded.insert(key.into(), serde_json::json!({"Ok":source["source"]}));
            if key == "ready::observer" {
                if let Ok(registry) = index.registry() {
                    if let Some((_, event)) =
                        registry.iter().find(|(_, event)| event.name == "READY")
                    {
                        if let Err(error) = locate::ready::ready_parse(index, event.handler)
                            .and_then(|parse| locate::ready::ready_text(index, &parse))
                            .and_then(|text| locate::ready::ready_source(index, text))
                        {
                            unavailable
                                .insert("ready::ready_source".into(), serde_json::json!(error));
                        }
                    }
                }
            }
        }
    }
    let image = index.image;
    let base = image
        .segments
        .iter()
        .map(|segment| segment.addr)
        .min()
        .unwrap_or(0);
    let end = image
        .segments
        .iter()
        .map(|segment| segment.addr + segment.bytes.len())
        .max()
        .unwrap_or(0);
    serde_json::json!({"key":phoenix_sigs::cache_key::key(image),"base":base,"end":end,"results":seeded,"unavailable":unavailable})
}
