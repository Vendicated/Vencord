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
    let image = Image {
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
        pointer_width: 8,
        function_starts: None,
        data_hits: Default::default(),
    };
    println!("Building the production locator index over the offline PE...");
    let index = Index::new(&image, Isa::X86_64 { win64: true });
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
        println!(
            "Optional full client-command API: {:?}",
            locate::commands::commands(&index).map(|found| found.runner)
        );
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
        println!(
            "message serializer: {:?}",
            locate::message::message_json(&index)
        );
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
