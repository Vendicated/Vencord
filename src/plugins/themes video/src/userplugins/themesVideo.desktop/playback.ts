// hodogcat
export type PlaybackStatus = "loading" | "playing" | "error";

let status: PlaybackStatus = "loading";
const listeners = new Set<(value: PlaybackStatus) => void>();

export function getPlaybackStatus() {
    return status;
}

export function setPlaybackStatus(value: PlaybackStatus) {
    status = value;
    listeners.forEach(listener => listener(value));
}

export function watchPlayback(listener: (value: PlaybackStatus) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
