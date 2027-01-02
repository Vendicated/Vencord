/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// hodogcat
import { RenderModalProps } from "@vencord/discord-types";
import { Modal, useEffect, useState } from "@webpack/common";

import { defaults, getConfig, Panel, panelNames, settings, TextPart, textNames, VideoConfig } from "./config";
import { getPlaybackStatus, watchPlayback } from "./playback";
import { readLocalVideo, saveLocalVideo } from "./storage";

const exampleCss = `/* Glass CSS · 원하는 값으로 덮어쓰세요 */
html body {
    --aokumo-chat: rgba(8, 18, 32, .30);
    --aokumo-sidebar: rgba(10, 23, 43, .38);
    --aokumo-blur: 4px;
}

/* 영상은 cover 또는 contain으로 표시할 수 있어요 */
.aokumo-video-wallpaper video {
    object-fit: cover;
}
`;

function validUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
        return false;
    }
}

export function ThemeSettings(props: RenderModalProps) {
    const [playback, setPlayback] = useState(getPlaybackStatus);
    useEffect(() => watchPlayback(setPlayback), []);
    const [draft, setDraft] = useState<VideoConfig>(() => JSON.parse(JSON.stringify(getConfig())) as VideoConfig);
    const [file, setFile] = useState<File>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    function update<K extends keyof VideoConfig>(key: K, value: VideoConfig[K]) {
        setDraft(old => ({ ...old, [key]: value }));
    }

    function updatePanel(key: Panel, change: Partial<VideoConfig["panels"][Panel]>) {
        setDraft(old => ({
            ...old,
            panels: { ...old.panels, [key]: { ...old.panels[key], ...change } }
        }));
    }

    async function save() {
        setError("");
        if (draft.source === "url" && !validUrl(draft.url.trim())) {
            setError("http 또는 https 영상 주소를 입력해 주세요.");
            return;
        }
        setBusy(true);
        try {
            let fileVersion = draft.fileVersion;
            if (draft.source === "file") {
                if (file) {
                    await saveLocalVideo(file);
                    fileVersion = Date.now();
                } else if (!await readLocalVideo()) {
                    setError("먼저 영상 파일을 선택해 주세요.");
                    return;
                }
            }
            settings.store.config = { ...draft, url: draft.url.trim(), fileVersion };
            props.onClose();
        } catch {
            setError("설정을 저장하지 못했어요. 로컬 저장 공간을 확인해 주세요.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Modal
            {...props}
            title="Themes Video Glass 설정"
            subtitle="영상과 각 영역의 색상·불투명도를 조절합니다."
            actions={[
                { text: "취소", variant: "secondary", onClick: props.onClose },
                { text: busy ? "저장 중" : "적용", variant: "primary", onClick: save, disabled: busy }
            ]}
            notice={error ? { message: error, type: "critical" } : undefined}
        >
            <div className="aokumo-settings">
                <section>
                    <h3>배경 영상</h3>
                    <select value={draft.source} onChange={e => update("source", e.currentTarget.value as VideoConfig["source"])}>
                        <option value="default">기본 영상</option>
                        <option value="file">내 파일 선택</option>
                        <option value="url">영상 링크</option>
                    </select>
                    <small>재생 상태 · {playback === "playing" ? "재생 중" : playback === "error" ? "재생 실패 — 파일 또는 직접 영상 링크를 확인해 주세요" : "불러오는 중"}</small>
                    {draft.source === "file" && <>
                        <input type="file" accept="video/*,.mp4,.webm" onChange={e => setFile(e.currentTarget.files?.[0])} />
                        <small>선택한 파일은 이 Discord의 로컬 저장소에 보관됩니다.</small>
                    </>}
                    {draft.source === "url" && <>
                        <input type="url" placeholder="https://…/video.mp4" value={draft.url} onChange={e => update("url", e.currentTarget.value)} />
                        <small>직접 재생 가능한 MP4/WebM 주소를 사용하세요. 링크 영상은 해당 사이트에서 불러옵니다.</small>
                    </>}
                    <label className="aokumo-setting-row">
                        <span>영상 어둡기</span>
                        <input type="range" min="0" max="90" value={draft.dim} onChange={e => update("dim", +e.currentTarget.value)} />
                        <output>{draft.dim}%</output>
                    </label>
                    <label className="aokumo-setting-row">
                        <span>Glass 블러</span>
                        <input type="range" min="0" max="16" value={draft.blur} onChange={e => update("blur", +e.currentTarget.value)} />
                        <output>{draft.blur}px</output>
                    </label>
                </section>
                <section>
                    <h3>재생 성능</h3>
                    <label>
                        <input type="checkbox" checked={draft.lowPower} onChange={e => update("lowPower", e.currentTarget.checked)} />
                        {" "}저부하 모드 · 기본 영상 1080p 30fps 및 블러 끄기
                    </label>
                    <label>
                        <input type="checkbox" checked={draft.pauseUnfocused} onChange={e => update("pauseUnfocused", e.currentTarget.checked)} />
                        {" "}Discord 창이 비활성화되면 영상 일시정지
                    </label>
                    <small>숨겨진 창에서는 항상 영상을 일시정지합니다. 저부하 모드를 끄면 위 블러 값을 사용합니다.</small>
                </section>
                <section>
                    <h3>영역별 Glass</h3>
                    <small>색상과 불투명도를 조절하세요. 0%는 완전히 투명합니다.</small>
                    {(Object.keys(panelNames) as Panel[]).map(key => (
                        <label key={key} className="aokumo-setting-row">
                            <span>{panelNames[key]}</span>
                            <input type="color" value={draft.panels[key].color} onChange={e => updatePanel(key, { color: e.currentTarget.value })} />
                            <input type="range" min="0" max="100" value={draft.panels[key].opacity} onChange={e => updatePanel(key, { opacity: +e.currentTarget.value })} />
                            <output>{draft.panels[key].opacity}%</output>
                        </label>
                    ))}
                </section>
                <section>
                    <h3>글자별 색상</h3>
                    <label>
                        <input type="checkbox" checked={draft.keepRoleColors} onChange={e => update("keepRoleColors", e.currentTarget.checked)} />
                        {" "}서버 역할 색상이 있는 사용자 이름 유지
                    </label>
                    {(Object.keys(textNames) as TextPart[]).map(key => (
                        <label key={key} className="aokumo-setting-row">
                            <span>{textNames[key]}</span>
                            <input type="color" value={draft.text[key]} onChange={e => {
                                const color = e.currentTarget.value;
                                setDraft(old => ({ ...old, text: { ...old.text, [key]: color } }));
                            }} />
                            <output>{draft.text[key]}</output>
                        </label>
                    ))}
                </section>
                <section>
                    <h3>사용자 CSS</h3>
                    <small>기본 Glass 스타일 뒤에 적용됩니다. 영역 변수는 --aokumo-chat, --aokumo-sidebar, --aokumo-members, --aokumo-servers, --aokumo-input, --aokumo-settings, --aokumo-cards, --aokumo-popup입니다.</small>
                    <textarea spellCheck={false} rows={8} value={draft.customCss} placeholder={exampleCss} onChange={e => update("customCss", e.currentTarget.value)} />
                    <button type="button" onClick={() => update("customCss", exampleCss)}>Glass 예제 넣기</button>
                </section>
                <button type="button" onClick={() => { setDraft(structuredClone(defaults)); setFile(undefined); setError(""); }}>기본값으로 초기화</button>
            </div>
        </Modal>
    );
}
