/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { MediaEngineConnection } from "@vencord/discord-types";

const logger = new Logger("WebScreenShareFixes");

function addFmtpParameters(sdp: string, codecPattern: RegExp, parameters: Record<string, string>) {
    const lines = sdp.split(/\r?\n/);
    const payloads = new Set(lines.flatMap(line => {
        const rtpmap = line.match(/^a=rtpmap:(\d+) ([^/]+)\//);
        return rtpmap && codecPattern.test(rtpmap[2]) ? rtpmap[1] : [];
    }));

    return lines.map(line => {
        const fmtp = line.match(/^a=fmtp:(\d+) (.*)$/);
        if (!fmtp || !payloads.has(fmtp[1])) return line;

        const config = fmtp[2].split(";").filter(Boolean);
        const keys = new Set(config.map(entry => entry.split("=")[0]));
        for (const [key, value] of Object.entries(parameters)) {
            if (!keys.has(key)) config.push(`${key}=${value}`);
        }
        return `a=fmtp:${fmtp[1]} ${config.join(";")}`;
    }).join("\r\n");
}

interface SdpRtp {
    payload: number;
    codec: string;
}

interface SdpFmtp {
    payload: number;
    config: string;
}

// High (profile_idc 100) is the highest 8 bit 4:2:0 profile
const MAX_H264_PROFILE_IDC = 100;

// Profile part (profile_idc and constraint flags) of the profile-level-id, without the level
function getH264Profile(config = "") {
    return config.match(/profile-level-id=([0-9a-f]{4})/i)?.[1].toLowerCase();
}

async function isPowerEfficientEncoder(contentType: string) {
    const { powerEfficient } = await navigator.mediaCapabilities.encodingInfo({
        type: "webrtc",
        video: { contentType, width: 1920, height: 1080, bitrate: 6e6, framerate: 30 }
    });

    return powerEfficient;
}

// H264 profiles that encode in hardware on this device, ordered from the highest profile_idc
let hardwareH264Profiles: string[] = [];
let hasHardwareAV1Encoder = false;

const settings = definePluginSettings({
    betterCodecs: {
        type: OptionType.BOOLEAN,
        description: "MAY CAUSE ISSUES! Enable the AV1 codec, preferred over H264 when your device can encode it in hardware. Should improve quality but may lead to issues like infinitely loading streams.",
        default: false,
        restartNeeded: true
    }
});

export default definePlugin({
    name: "WebScreenShareFixes",
    authors: [Devs.Kaitlyn, Devs.ThaUnknown],
    description: "Removes 2500kbps bitrate cap on chromium and vesktop clients, enables stereo stream audio with a higher bitrate, raises the start bitrate of streams, uses hardware H264 encoding, fixes CPU usage growing endlessly while screensharing and prevents local audio playback during thumbnail generation.",
    tags: ["Voice"],
    enabledByDefault: true,
    settings,

    async start() {
        try {
            const hardwareProfilesSet = new Set<string>();

            await Promise.all(
                (RTCRtpSender.getCapabilities?.("video")?.codecs ?? [])
                    .map(async ({ mimeType, sdpFmtpLine }) => {
                        // browsers only registers its hardware encoders for packetization mode 1
                        if (mimeType !== "video/H264" || !sdpFmtpLine?.includes("packetization-mode=1")) return;
                        const profile = getH264Profile(sdpFmtpLine);
                        if (!profile || parseInt(profile.slice(0, 2), 16) > MAX_H264_PROFILE_IDC) return;
                        if (await isPowerEfficientEncoder(`video/H264;${sdpFmtpLine}`)) hardwareProfilesSet.add(profile);
                    })
            );

            hardwareH264Profiles = [...hardwareProfilesSet].sort((a, b) => parseInt(b.slice(0, 2), 16) - parseInt(a.slice(0, 2), 16));
        } catch (e) {
            logger.error("Failed to detect hardware H264 profiles", e);
        }

        try {
            hasHardwareAV1Encoder = await isPowerEfficientEncoder("video/AV1");
        } catch (e) {
            logger.error("Failed to detect a hardware AV1 encoder", e);
        }
    },

    patches: [
        {
            find: "x-google-max-bitrate",
            replacement: [
                {
                    match: /`x-google-max-bitrate=\$\{\i\}`/,
                    replace: '"x-google-max-bitrate=80000"'
                },
                {
                    // Prefer the H264 payload that the browser can encode in hardware
                    match: /let (\i)=(\i)\.find\(\i=>\i\.codec===(\i)\);if\(null==\1\)return null;(?=let \i=(\i)\.find\(\i=>RegExp\(`\^apt=)/,
                    replace: "let $1=$self.findPreferredCodec($2,$4,$3);if(null==$1)return null;"
                },
                {
                    // Make the answer match the offered H264 profile, for streams add the stereo audio and start bitrate parameters
                    match: /(setRemoteAnswer\(\i,\i,\i,\i\)\{let (\i)=this\.pc.{0,120}?\.setRemoteDescription\()(\i)\)/,
                    replace: "$1$self.fixAnswer(this,$2,$3))"
                },
                {
                    match: /(addTransceiver\("audio",\{direction:"recvonly",sendEncodings:\[\{maxBitrate:)(.{0,60}?)\}\]/,
                    replace: "$1$self.getStreamAudioBitrate(this,$2)}]"
                },
                {
                    match: /(parameter:\i\.AUDIO_BITRATE,value:)(.{0,60}?)\}\]/,
                    replace: "$1$self.getStreamAudioBitrate(this,$2)}]"
                },
                {
                    // The video codecs Discord offers to the voice server, in order of preference
                    match: /(?<=case"video":)\[[^\]]{0,40}?\]/,
                    replace: "$self.getVideoCodecs($&)",
                    predicate: () => settings.store.betterCodecs
                }
            ]
        },
        // Stream thumbnail generator
        {
            find: "ApplicationStreamPreviewUploadManager",
            replacement: [
                // Every 5 minutes, Discord generates a thumbnail and makes a copy of the stream for it
                // However, they don't mute it, leading to a loud audio spike every 5 minutes
                // https://github.com/Vencord/Vesktop/issues/1355
                {
                    match: /(\i)\.srcObject=(\i),\1\.play\(\)(?=.{0,50}?\.getContext\("2d"\))/,
                    replace: "$1.muted=true,$&"
                },
                // Discord tries to remove the srcObject with removeAttribute, but that's not valid, it does nothing.
                // Thus, this is a leak that gets worse every time they generate a new thumbnail
                // Properly remove the srcObject by pausing the element and setting it to null
                {
                    match: /removeAttribute\("srcObject"\)(?<=(\i)\..+?)/,
                    replace: "pause(),$1.srcObject=null"
                }
            ]
        }
    ],

    // Discord sends stream audio at the voice bitrate usually 64kbps
    getStreamAudioBitrate(conn: MediaEngineConnection, bitrate: number) {
        return conn.context === "stream" ? Math.max(128000, bitrate) : bitrate;
    },

    // Without a hardware AV1 encoder, the browser would encode AV1 in software, which is too slow for streaming, so keep it behind H264.
    // Still offer it, so that watching someone else's AV1 stream doesn't make them switch to H264
    getVideoCodecs(discordCodecs: string[] | null | undefined) {
        const codecs = [...(discordCodecs ?? [])];
        const av1Position = hasHardwareAV1Encoder ? 0 : codecs.indexOf("H264") + 1;
        codecs.splice(av1Position, 0, "AV1");

        return codecs;
    },

    findPreferredCodec(rtp: SdpRtp[], fmtp: SdpFmtp[], codec: string) {
        const fallback = rtp.find(entry => entry.codec === codec);
        if (codec !== "H264") return fallback;

        for (const profile of [...hardwareH264Profiles, "42e0"]) {
            const match = rtp.find(entry => {
                const config = fmtp.find(f => f.payload === entry.payload)?.config;
                return entry.codec === "H264"
                    && getH264Profile(config) === profile
                    && config?.includes("packetization-mode=1");
            });
            if (match) return match;
        }

        return fallback;
    },

    fixAnswer(conn: MediaEngineConnection, peerConnection: RTCPeerConnection, answer: RTCSessionDescription) {
        const offerSdp = peerConnection.localDescription?.sdp ?? "";
        // Discord always answers with H264 Constrained Baseline, the browser encodes with the profile of the answer,
        // so use the profile that the browser offered for the payload
        const offerProfiles = new Map<string, string>();
        for (const match of offerSdp.matchAll(/^a=fmtp:(\d+) .*profile-level-id=([0-9a-f]{6})/gim)) {
            offerProfiles.set(match[1], match[2]);
        }

        let sdp = answer.sdp.replace(/^(a=fmtp:(\d+) .*profile-level-id=)[0-9a-f]{6}/gim, (line, prefix: string, payload: string) => {
            const offerProfile = offerProfiles.get(payload);
            return offerProfile ? prefix + offerProfile : line;
        });
        if (conn.context === "stream") {
            sdp = addFmtpParameters(sdp, /^opus$/i, { "stereo": "1", "sprop-stereo": "1" });
            // In kbps. Without this, the browser starts at 300kbps and the first seconds of a stream are blurry
            sdp = addFmtpParameters(sdp, /^(H264|VP8|AV1)$/i, { "x-google-start-bitrate": "2500" });
        }
        return new RTCSessionDescription({ type: answer.type, sdp });
    }
});
