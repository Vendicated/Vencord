// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enable_emoji_bypass: bool,
    pub emoji_size: u32,
    pub transform_emojis: bool,
    pub enable_sticker_bypass: bool,
    pub sticker_size: u32,
    pub transform_stickers: bool,
    pub transform_compound_sentence: bool,
    pub enable_stream_quality_bypass: bool,
    pub use_hyper_links: bool,
    pub hyper_link_text: String,
    pub disable_embed_permission_check: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            enable_emoji_bypass: true,
            emoji_size: 48,
            transform_emojis: true,
            enable_sticker_bypass: true,
            sticker_size: 160,
            transform_stickers: true,
            transform_compound_sentence: false,
            enable_stream_quality_bypass: true,
            use_hyper_links: true,
            hyper_link_text: "{{NAME}}".into(),
            disable_embed_permission_check: false,
        }
    }
}
pub fn emoji_text(
    content: &str,
    options: &Settings,
    usable: impl Fn(&str, bool) -> bool,
) -> String {
    if !options.enable_emoji_bypass {
        return content.into();
    }
    let mut result = String::new();
    let mut at = 0;
    let mut code = 0;
    while at < content.len() {
        let rest = &content[at..];
        if rest.starts_with('\\') {
            let len = 1 + rest[1..].chars().next().map_or(0, char::len_utf8);
            result.push_str(&rest[..len]);
            at += len;
            continue;
        }
        if rest.starts_with('`') {
            let len = rest.bytes().take_while(|&b| b == b'`').count();
            if code == 0 {
                code = len;
            } else if code == len {
                code = 0;
            }
            result.push_str(&rest[..len]);
            at += len;
            continue;
        }
        if code == 0 && (rest.starts_with("<:") || rest.starts_with("<a:")) {
            if let Some(end) = rest.find('>').filter(|&n| n < 128) {
                let mut parts = rest[1..end].split(':');
                if let (Some(animation), Some(name), Some(id), None) =
                    (parts.next(), parts.next(), parts.next(), parts.next())
                {
                    if !id.is_empty()
                        && id.bytes().all(|b| b.is_ascii_digit())
                        && !usable(id, animation == "a")
                    {
                        let url = media_url(
                            "emojis",
                            id,
                            if animation == "a" { "gif" } else { "png" },
                            options.emoji_size,
                            name,
                        );
                        result.push_str(&link(&url, name, options));
                        at += end + 1;
                        continue;
                    }
                }
            }
        }
        let c = rest.chars().next().unwrap();
        result.push(c);
        at += c.len_utf8();
    }
    result
}

pub fn media_url(kind: &str, id: &str, extension: &str, size: u32, name: &str) -> String {
    let size = if [16, 32, 48, 56, 64, 96, 128, 160, 256, 512, 1024].contains(&size) {
        size
    } else {
        48
    };
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("size", &size.to_string())
        .append_pair("name", name)
        .finish();
    format!("https://cdn.discordapp.com/{kind}/{id}.{extension}?{query}")
}
pub fn link(url: &str, name: &str, options: &Settings) -> String {
    if !options.use_hyper_links {
        return url.into();
    }
    let text = options
        .hyper_link_text
        .replace("{{NAME}}", name)
        .replace(['[', ']', '\\', '\n', '\r'], "");
    format!("[{text}]({url})")
}
pub fn outgoing(
    body: &[u8],
    options: &Settings,
    usable: impl Fn(&str, bool) -> bool,
) -> Option<Vec<u8>> {
    let mut value: Value = serde_json::from_slice(body).ok()?;
    let content = value["content"].as_str()?;
    let text = emoji_text(content, options, usable);
    if text == content {
        return None;
    }
    value["content"] = text.into();
    serde_json::to_vec(&value).ok()
}

pub fn emoji_from_url(source: &str) -> Option<String> {
    let url = url::Url::parse(source).ok()?;
    if !matches!(
        url.host_str()?,
        "cdn.discordapp.com" | "media.discordapp.net"
    ) {
        return None;
    }
    let file = url.path().strip_prefix("/emojis/")?;
    let (id, extension) = file.split_once('.')?;
    if id.is_empty()
        || !id.bytes().all(|b| b.is_ascii_digit())
        || !matches!(extension, "png" | "webp" | "gif")
    {
        return None;
    }
    let name = url
        .query_pairs()
        .find(|(k, _)| k == "name")
        .map(|(_, v)| v.into_owned())
        .unwrap_or_else(|| "FakeNitroEmoji".into());
    let name = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect::<String>();
    Some(format!(
        "<{}:{}:{id}>",
        if extension == "gif" { "a" } else { "" },
        if name.is_empty() {
            "FakeNitroEmoji"
        } else {
            &name
        }
    ))
}

pub fn incoming(content: &str, options: &Settings) -> Option<String> {
    if !options.transform_emojis {
        return None;
    }
    fn convert(text: &str) -> Option<String> {
        if text.starts_with('<') || text.starts_with('`') {
            return None;
        }
        let source = if text.starts_with('[') {
            text.split_once("](")?.1.strip_suffix(')')?
        } else {
            text
        };
        emoji_from_url(source)
    }
    if let Some(emoji) = convert(content.trim()) {
        return Some(emoji);
    }
    if !options.transform_compound_sentence {
        return None;
    }
    let mut changed = false;
    let result = content
        .split_inclusive(char::is_whitespace)
        .map(|part| {
            let trimmed = part.trim_end();
            if let Some(emoji) = convert(trimmed) {
                changed = true;
                format!("{emoji}{}", &part[trimmed.len()..])
            } else {
                part.into()
            }
        })
        .collect::<String>();
    changed.then_some(result)
}
pub fn incoming_sticker(content: &str, options: &Settings) -> Option<Value> {
    if !options.transform_stickers {
        return None;
    }
    let content = content.trim();
    if content.starts_with('<') || content.starts_with('`') {
        return None;
    }
    let source = if content.starts_with('[') {
        content.split_once("](")?.1.strip_suffix(')')?
    } else {
        content
    };
    let url = url::Url::parse(source).ok()?;
    if !matches!(
        url.host_str()?,
        "cdn.discordapp.com" | "media.discordapp.net"
    ) {
        return None;
    }
    let file = url.path().strip_prefix("/stickers/")?;
    let (id, extension) = file.split_once('.')?;
    if id.is_empty()
        || !id.bytes().all(|b| b.is_ascii_digit())
        || !matches!(extension, "png" | "gif" | "webp")
    {
        return None;
    }
    let name = url
        .query_pairs()
        .find(|(key, _)| key == "name")
        .map(|(_, name)| name.into_owned())
        .unwrap_or_else(|| "FakeNitroSticker".into());
    Some(serde_json::json!({"id":id,"name":name,"format_type":if extension=="gif"{4}else{1}}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incoming_links_use_native_emoji_markup_and_respect_embed_suppression() {
        let options = Settings::default();
        assert_eq!(
            incoming(
                "[dance](https://cdn.discordapp.com/emojis/456.gif?size=48&name=dance)",
                &options
            ),
            Some("<a:dance:456>".into())
        );
        assert!(incoming("<https://cdn.discordapp.com/emojis/456.gif>", &options).is_none());
        assert!(incoming("https://untrusted.example/emojis/456.gif", &options).is_none());
        assert!(incoming("words https://cdn.discordapp.com/emojis/456.gif", &options).is_none());
        assert_eq!(
            incoming_sticker(
                "[hi](https://cdn.discordapp.com/stickers/123.png?name=hi)",
                &options
            )
            .unwrap()["id"],
            "123"
        );
    }
    #[test]
    fn outgoing_rewrite_preserves_uploads_mentions_and_client_nonce() {
        let input = serde_json::json!({"content":"<:a:123>","attachments":[{"id":"file"}],"allowed_mentions":{"parse":[]},"nonce":"same","tts":false});
        let result = outgoing(
            &serde_json::to_vec(&input).unwrap(),
            &Settings::default(),
            |_, _| false,
        )
        .unwrap();
        let result: Value = serde_json::from_slice(&result).unwrap();
        for key in ["attachments", "allowed_mentions", "nonce", "tts"] {
            assert_eq!(input[key], result[key]);
        }
    }
    #[test]
    fn only_unusable_emoji_are_replaced_and_real_message_fields_are_preserved() {
        let options = Settings::default();
        assert_eq!(
            emoji_text("Hi <:local:123> <a:dance:456>!", &options, |id, _| id
                == "123"),
            "Hi <:local:123> [dance](https://cdn.discordapp.com/emojis/456.gif?size=48&name=dance)!"
        );
    }
    #[test]
    fn code_and_escaped_markup_are_not_sent_as_fake_emoji() {
        let options = Settings::default();
        let text = r"\<:escape:123> `<:code:123>` ```<a:code:123>```";
        assert_eq!(emoji_text(text, &options, |_, _| false), text);
    }
    #[test]
    fn disabled_bypass_and_plain_links_respect_settings() {
        let mut options = Settings::default();
        options.enable_emoji_bypass = false;
        assert_eq!(emoji_text("<:a:123>", &options, |_, _| false), "<:a:123>");
        options.enable_emoji_bypass = true;
        options.use_hyper_links = false;
        options.emoji_size = 128;
        assert_eq!(
            emoji_text("<:a:123>", &options, |_, _| false),
            "https://cdn.discordapp.com/emojis/123.png?size=128&name=a"
        );
    }
}
