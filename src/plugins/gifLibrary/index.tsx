/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import * as DataStore from "@api/DataStore";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { insertTextIntoChatInputBox } from "@utils/discord";
import definePlugin, { IconComponent } from "@utils/types";
import { chooseFile, saveFile } from "@utils/web";
import { RenderModalProps } from "@vencord/discord-types";
import { find } from "@webpack";
import { Menu, Modal, openModal, React, SelectedChannelStore, UserStore } from "@webpack/common";
import { DragEvent } from "react";

import { ALL, assign, empty, filterGifs, Gif, Library, merge, newGif, normalize, PINNED, removeFolder, UNSORTED } from "./model";

const PAGE = 48;
const key = (id: string) => `GifLibrary:v1:${id}`;
const currentUser = () => UserStore.getCurrentUser()?.id;
const FolderIcon: IconComponent = ({ width = 24, height = 24, className }) => <svg width={width} height={height} className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3z"/><path d="m7 15 3-3 3 3 2-2 3 4H6"/></svg>;
// Read-only access: Discord's native favorites are never changed.
function readFavorites(): Gif[] {
    const store = find(m => typeof m?.getCurrentValue === "function" && m?.ProtoClass?.typeName?.endsWith(".FrecencyUserSettings"));
    const raw = store?.getCurrentValue()?.favoriteGifs?.gifs;
    if (!raw || typeof raw !== "object")
        throw new Error("Favorites are unavailable. Open the GIF picker and try again.");
    return Object.entries(raw as Record<string, {
        src?: unknown;
        format?: number;
    }>).flatMap(([url, v]) => {
        const g = newGif(url, v?.src, v?.format === 2);
        return g ? [g] : [];
    });
}
function Preview({ gif }: {
    gif: Gif;
}) {
    const [failed, setFailed] = React.useState(false);
    return failed ? <span className="vc-gif-library-placeholder">No preview</span> : gif.video
        ? <video draggable={false} src={gif.src} muted loop playsInline preload="none" onMouseEnter={e => { void e.currentTarget.play().catch(() => { }); }} onMouseLeave={e => e.currentTarget.pause()} onError={() => setFailed(true)}/>
        : <img draggable={false} src={gif.src} alt={gif.name} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
}
function LibraryModal({ root, user, channel, initial }: {
    root: RenderModalProps;
    user: string;
    channel?: string;
    initial?: Gif;
}) {
    const [db, setDb] = React.useState<Library | null>(null);
    const [error, setError] = React.useState("");
    const [status, setStatus] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [folder, setFolder] = React.useState(ALL);
    const [query, setQuery] = React.useState("");
    const [sort, setSort] = React.useState("new");
    const [page, setPage] = React.useState(0);
    const [selected, setSelected] = React.useState<Set<string>>(new Set());
    const [target, setTarget] = React.useState(UNSORTED);
    const [folderName, setFolderName] = React.useState("");
    const [editing, setEditing] = React.useState(false);
    const [url, setUrl] = React.useState(initial?.url ?? "");
    const [name, setName] = React.useState(initial?.name ?? "");
    const [tags, setTags] = React.useState("");
    const [editFolders, setEditFolders] = React.useState<string[]>([]);
    const [editKey, setEditKey] = React.useState<string | null>(null);
    const [form, setForm] = React.useState(!!initial);
    const [confirm, setConfirm] = React.useState<"folder" | "gifs" | null>(null);
    const lock = React.useRef(false);
    React.useEffect(() => {
        let alive = true;
        DataStore.get(key(user)).then(raw => {
            if (!alive)
                return;
            const loaded = raw == null ? empty() : normalize(raw);
            setDb(loaded);
            const existing = initial && loaded.gifs.find(g => g.url === initial.url);
            if (existing) {
                setEditKey(existing.url);
                setName(existing.name);
                setTags(existing.tags.join(", "));
                setEditFolders(existing.folders);
            }
        }).catch(e => { if (alive)
            setError(`Could not open library: ${String(e)}`); });
        return () => { alive = false; };
    }, [user, initial]);
    React.useEffect(() => { setPage(0); setSelected(new Set()); setConfirm(null); }, [folder, query, sort]);
    async function commit(next: Library, message: string): Promise<boolean> {
        if (lock.current || !db)
            return false;
        if (currentUser() !== user) {
            setError("Account changed. Reopen the library.");
            return false;
        }
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            await DataStore.update<Library>(key(user), previous => {
                if (currentUser() !== user)
                    throw new Error("Account changed. Reopen the library.");
                const stored = previous == null ? empty() : normalize(previous);
                if (JSON.stringify(stored) !== JSON.stringify(db))
                    throw new Error("Library changed. Reopen it and try again.");
                return next;
            });
            setDb(next);
            setStatus(message);
            return true;
        }
        catch (e) {
            setError(`Could not save: ${String(e)}`);
            return false;
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    }
    const visible = React.useMemo(() => db ? filterGifs(db, folder, query, sort) : [], [db, folder, query, sort]);
    const maxPage = Math.max(0, Math.ceil(visible.length / PAGE) - 1);
    const actualPage = Math.min(page, maxPage);
    const chunk = visible.slice(actualPage * PAGE, (actualPage + 1) * PAGE);
    function begin(g?: Gif) {
        setEditKey(g?.url ?? null);
        setUrl(g?.url ?? "");
        setName(g?.name ?? "");
        setTags(g?.tags.join(", ") ?? "");
        setEditFolders(g?.folders ?? (db?.folders.some(f => f.id === folder) ? [folder] : []));
        setForm(true);
    }
    async function saveGif() {
        if (!db)
            return;
        const candidate = newGif(url);
        const old = db.gifs.find(g => g.url === editKey || (!editKey && g.url === candidate?.url));
        if (old && !editKey) {
            begin(old);
            setStatus("GIF already exists. Edit its details instead.");
            return;
        }
        const base = old ?? newGif(url, initial?.url === url ? initial.src : undefined, initial?.url === url && initial.video);
        if (!base) {
            setError("Enter a valid HTTPS GIF URL.");
            return;
        }
        const g = { ...base, name: name.trim().slice(0, 150) || base.name, tags: [...new Set(tags.split(",").map(t => t.trim().slice(0, 100)).filter(Boolean))], folders: editFolders.filter(id => db.folders.some(f => f.id === id)) };
        const existing = db.gifs.find(x => x.url === g.url);
        const next = { ...db, gifs: existing ? db.gifs.map(x => x.url === g.url ? { ...g, added: x.added, pinned: x.pinned, used: x.used, lastUsed: x.lastUsed } : x) : [...db.gifs, g] };
        if (await commit(next, "GIF saved"))
            setForm(false);
    }
    async function saveFolder() {
        if (!db || !folderName.trim())
            return;
        const label = folderName.trim().slice(0, 80);
        if (db.folders.some(f => f.name.toLowerCase() === label.toLowerCase() && (!editing || f.id !== folder))) {
            setError("A folder with that name already exists.");
            return;
        }
        const id = editing ? folder : crypto.randomUUID();
        const folders = editing ? db.folders.map(f => f.id === id ? { ...f, name: label } : f) : [...db.folders, { id, name: label }];
        if (await commit({ ...db, folders }, "Folder saved")) {
            setFolder(id);
            setFolderName("");
            setEditing(false);
        }
    }
    async function paste(g: Gif) {
        if (!db || busy || lock.current)
            return;
        if (!channel || currentUser() !== user || SelectedChannelStore.getChannelId() !== channel) {
            setError("Open the library from the target chat to insert a GIF.");
            return;
        }
        if (await commit({ ...db, gifs: db.gifs.map(x => x.url === g.url ? { ...x, used: x.used + 1, lastUsed: Date.now() } : x) }, "")) {
            if (currentUser() === user && SelectedChannelStore.getChannelId() === channel) {
                root.onClose();
                insertTextIntoChatInputBox(`${g.url} `);
            }
        }
    }
    function exportFile() {
        if (!db)
            return;
        saveFile(new File([JSON.stringify(db, null, 2)], "gif-library.json", { type: "application/json" }));
    }
    async function importFile(file?: File | null) {
        if (!db || !file)
            return;
        try {
            if (file.size > 20 * 1024 * 1024)
                throw new Error("File exceeds 20 MB");
            const text = await file.text();
            if (lock.current)
                throw new Error("Library is busy. Try again.");
            const parsed = normalize(JSON.parse(text));
            const folders = [...db.folders];
            const remap = new Map<string, string>();
            for (const f of parsed.folders) {
                const same = folders.find(x => x.name.toLowerCase() === f.name.toLowerCase());
                if (same) {
                    remap.set(f.id, same.id);
                    continue;
                }
                const id = folders.some(x => x.id === f.id) ? crypto.randomUUID() : f.id;
                folders.push({ ...f, id });
                remap.set(f.id, id);
            }
            const next = merge({ ...db, folders }, parsed.gifs.map(g => ({ ...g, folders: g.folders.map(f => remap.get(f)!).filter(Boolean) })));
            await commit(next, `New GIFs imported: ${next.gifs.length - db.gifs.length}`);
        }
        catch (e) {
            setError(`Import failed: ${String(e)}`);
        }
    }
    function toggle(url: string) { setSelected(prev => { const next = new Set(prev); next.has(url) ? next.delete(url) : next.add(url); return next; }); }
    function dropOnFolder(id: string, event: DragEvent) {
        if (!db || ![UNSORTED, ...db.folders.map(f => f.id)].includes(id))
            return;
        event.preventDefault();
        const source = event.dataTransfer.getData("application/x-vc-gif-library");
        if (!db.gifs.some(g => g.url === source))
            return;
        const urls = selected.has(source) ? selected : new Set([source]);
        void commit(assign(db, urls, id, !event.ctrlKey), "Folder updated");
    }
    function importFavorites() {
        if (!db) return;
        try {
            const next = merge(db, readFavorites());
            void commit(next, `New GIFs imported: ${next.gifs.length - db.gifs.length}`);
        } catch (e) {
            setError(String(e));
        }
    }

    async function confirmDelete() {
        if (!db || !confirm) return;
        const next = confirm === "folder" ? removeFolder(db, folder) : { ...db, gifs: db.gifs.filter(g => !selected.has(g.url)) };
        if (!await commit(next, "Deleted")) return;
        if (confirm === "folder") {
            setFolder(ALL);
            setTarget(UNSORTED);
            setEditing(false);
            setFolderName("");
        }
        setSelected(new Set());
        setConfirm(null);
    }

    const folderLabel = db?.folders.find(f => f.id === folder)?.name;
    return (
        <Modal {...root} title="GIF Library" size="xl">
            <div className="vc-gif-library" aria-busy={busy}>
                {error && <div role="alert" className="vc-gif-library-error">{error}</div>}
                {status && <div className="vc-gif-library-muted" role="status">{status}</div>}
                {!db ? <div>{error ? "No data was changed." : "Loading library…"}</div> : (
                    <fieldset disabled={busy} className="vc-gif-library-fieldset">
                        <div className="vc-gif-library-toolbar">
                            <button onClick={() => begin()}>+ GIF</button>
                            <button onClick={importFavorites}>Import favorites</button>
                            <button onClick={exportFile}>Export JSON</button>
                            <button onClick={() => void chooseFile(".json,application/json").then(importFile).catch(e => setError(String(e)))}>Import JSON</button>
                        </div>
                        <div className="vc-gif-library-layout">
                            <aside className="vc-gif-library-sidebar">
                                {[{ id: ALL, name: "All GIFs" }, { id: PINNED, name: "★ Pinned" }, { id: UNSORTED, name: "Unsorted" }, ...db.folders].map(f => (
                                    <button
                                        key={f.id}
                                        title={f.name}
                                        className={folder === f.id ? "vc-gif-library-active" : ""}
                                        onDragOver={e => {
                                            if (f.id !== ALL && f.id !== PINNED && e.dataTransfer.types.includes("application/x-vc-gif-library")) {
                                                e.preventDefault();
                                            }
                                        }}
                                        onDrop={e => dropOnFolder(f.id, e)}
                                        onClick={() => {
                                            setFolder(f.id);
                                            setEditing(false);
                                            setFolderName("");
                                        }}
                                    >
                                        {f.name}
                                    </button>
                                ))}
                                <input
                                    aria-label="Folder name"
                                    value={folderName}
                                    placeholder={editing ? "New name" : "New folder"}
                                    onChange={e => setFolderName(e.target.value)}
                                    onKeyDown={e => { if (e.key === "Enter") void saveFolder(); }}
                                />
                                <button onClick={() => void saveFolder()}>{editing ? "Save name" : "+ Folder"}</button>
                                {folderLabel && (
                                    <>
                                        <button onClick={() => { setEditing(true); setFolderName(folderLabel); }}>Rename folder</button>
                                        <button onClick={() => setConfirm("folder")}>Delete folder</button>
                                    </>
                                )}
                            </aside>
                            <main className="vc-gif-library-main">
                                <div className="vc-gif-library-toolbar">
                                    <input aria-label="Search GIFs" className="vc-gif-library-search" value={query} placeholder="Search names, tags and folders…" onChange={e => setQuery(e.target.value)} />
                                    <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>
                                        <option value="new">Newest</option>
                                        <option value="name">Name</option>
                                        <option value="used">Most used</option>
                                        <option value="recent">Recently used</option>
                                    </select>
                                </div>
                                {form && (
                                    <section className="vc-gif-library-editor">
                                        <strong>{editKey ? "Edit GIF" : "Add GIF"}</strong>
                                        <input aria-label="URL" placeholder="HTTPS URL" value={url} readOnly={!!editKey} onChange={e => setUrl(e.target.value)} />
                                        <input aria-label="Name" placeholder="Name" value={name} onChange={e => setName(e.target.value)} />
                                        <input aria-label="Tags" placeholder="Comma-separated tags" value={tags} onChange={e => setTags(e.target.value)} />
                                        <div className="vc-gif-library-toolbar">
                                            {db.folders.map(f => (
                                                <label key={f.id}>
                                                    <input type="checkbox" checked={editFolders.includes(f.id)} onChange={e => {
                                                        const { checked } = e.target;
                                                        setEditFolders(prev => checked ? [...prev, f.id] : prev.filter(id => id !== f.id));
                                                    }} /> {f.name}
                                                </label>
                                            ))}
                                        </div>
                                        <div className="vc-gif-library-toolbar">
                                            <button onClick={() => void saveGif()}>Save</button>
                                            <button onClick={() => setForm(false)}>Cancel</button>
                                        </div>
                                    </section>
                                )}
                                <div className="vc-gif-library-toolbar">
                                    <span className="vc-gif-library-muted">Found: {visible.length} / {db.gifs.length}</span>
                                    <button onClick={() => setSelected(new Set(visible.map(g => g.url)))}>Select results</button>
                                    <button onClick={() => setSelected(new Set())}>Clear selection</button>
                                    {!!visible.length && <button onClick={() => void paste(visible[Math.floor(Math.random() * visible.length)])}>Random GIF</button>}
                                </div>
                                {selected.size > 0 && (
                                    <div className="vc-gif-library-toolbar">
                                        <span>Selected: {selected.size}</span>
                                        <select aria-label="Destination folder" value={target} onChange={e => setTarget(e.target.value)}>
                                            <option value={UNSORTED}>Unsorted</option>
                                            {db.folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                                        </select>
                                        <button disabled={target === UNSORTED} onClick={() => void commit(assign(db, selected, target), "Added to folder")}>Add</button>
                                        <button onClick={() => void commit(assign(db, selected, target, true), "Moved")}>Move</button>
                                        <button onClick={() => setConfirm("gifs")}>Delete</button>
                                    </div>
                                )}
                                {confirm && (
                                    <div className="vc-gif-library-editor" role="alert">
                                        <span>{confirm === "folder" ? "Delete this folder? Its GIFs will remain in the library." : "Remove selected GIFs from the local library?"}</span>
                                        <div className="vc-gif-library-toolbar">
                                            <button onClick={() => void confirmDelete()}>Confirm</button>
                                            <button onClick={() => setConfirm(null)}>Cancel</button>
                                        </div>
                                    </div>
                                )}
                                <div className="vc-gif-library-grid">
                                    {chunk.map(g => (
                                        <article
                                            key={g.url}
                                            draggable
                                            onDragStart={e => {
                                                e.dataTransfer.effectAllowed = "copyMove";
                                                e.dataTransfer.setData("application/x-vc-gif-library", g.url);
                                            }}
                                            className={selected.has(g.url) ? "vc-gif-library-card vc-gif-library-selected" : "vc-gif-library-card"}
                                        >
                                            <button className="vc-gif-library-preview" title="Insert URL into chat" onClick={() => void paste(g)}>
                                                <Preview key={g.src} gif={g} />
                                            </button>
                                            <div className="vc-gif-library-card-body">
                                                <span className="vc-gif-library-name" title={g.name}>{g.name}</span>
                                                <small title={g.tags.join(", ")}>{g.tags.join(" · ") || "No tags"}</small>
                                                <div className="vc-gif-library-card-actions">
                                                    <label title="Select GIF"><input type="checkbox" aria-label={`Select ${g.name}`} checked={selected.has(g.url)} onChange={() => toggle(g.url)} /></label>
                                                    <button aria-label={g.pinned ? "Unpin GIF" : "Pin GIF"} title="Pin" onClick={() => void commit({ ...db, gifs: db.gifs.map(x => x.url === g.url ? { ...x, pinned: !x.pinned } : x) }, "")}>{g.pinned ? "★" : "☆"}</button>
                                                    <button aria-label="Edit GIF" title="Edit" onClick={() => begin(g)}>✎</button>
                                                </div>
                                            </div>
                                        </article>
                                    ))}
                                </div>
                                {!visible.length && <div className="vc-gif-library-muted">No GIFs found. Add GIFs or import favorites.</div>}
                                {maxPage > 0 && (
                                    <div className="vc-gif-library-toolbar vc-gif-library-pages">
                                        <button aria-label="Previous page" disabled={actualPage === 0} onClick={() => setPage(actualPage - 1)}>←</button>
                                        <span>{actualPage + 1} / {maxPage + 1}</span>
                                        <button aria-label="Next page" disabled={actualPage === maxPage} onClick={() => setPage(actualPage + 1)}>→</button>
                                    </div>
                                )}
                            </main>
                        </div>
                    </fieldset>
                )}
            </div>
        </Modal>
    );
}

function openLibrary(initial?: Gif, channel = SelectedChannelStore.getChannelId()) {
    const user = currentUser();
    if (!user)
        return;
    openModal(root => <ErrorBoundary><LibraryModal root={root} user={user} channel={channel} initial={initial}/></ErrorBoundary>, { modalKey: "vc-gif-library" });
}
const LibraryButton: ChatBarButtonFactory = ({ isMainChat, channel, type }) => isMainChat && type.gifs?.allowSending ? <ChatBarButton tooltip="GIF Library" onClick={() => openLibrary(undefined, channel.id)}><FolderIcon /></ChatBarButton> : null;
function mediaFromMenu(p: {
    itemHref?: unknown;
    itemSrc?: unknown;
    itemSafeSrc?: unknown;
    mediaItem?: {
        contentType?: string;
    };
}): Gif | null {
    const href = p.itemHref ?? p.itemSrc;
    const src = p.itemSafeSrc ?? p.itemSrc ?? href;
    if (typeof href !== "string" || typeof src !== "string")
        return null;
    const isGif = p.mediaItem?.contentType === "image/gif" || /\.(gif|webm|mp4)(?:[?#]|$)|[?&]animated=true/i.test(src) || /https:\/\/(?:www\.)?(?:tenor\.com\/view\/|giphy\.com\/gifs\/)/i.test(href);
    return isGif ? newGif(href, src) : null;
}
export default definePlugin({
    name: "GifLibrary",
    description: "Organize GIFs into folders with names, tags, search and backups",
    tags: ["Media", "Chat"],
    authors: [Devs.nemasil],
    chatBarButton: { icon: FolderIcon, render: LibraryButton },
    contextMenus: {
        message(children, props) {
            const gif = mediaFromMenu(props);
            if (gif) children.push(<Menu.MenuItem id="vc-gif-library-save" key="vc-gif-library-save" label="Save to GIF Library" action={() => openLibrary(gif)} />);
        }
    }
});
