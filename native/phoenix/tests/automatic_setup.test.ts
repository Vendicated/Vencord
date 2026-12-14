/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
    PhoenixSetupBridge,
    runPhoenixSetup,
} from "@plugins/phoenixSwitcher.discordDesktop/setupController";
import {
    ensurePhoenixSelection,
    withPhoenixSelection,
} from "@plugins/phoenixSwitcher.discordDesktop/launcherSelection";
import { patches } from "@plugins/phoenixSwitcher.discordDesktop/patches";
import { createSetupStore } from "@plugins/phoenixSwitcher.discordDesktop/setupStore";

const token = "0123456789abcdef0123456789abcdef";

function controllerFixture() {
    const calls: string[] = [];
    let installed = false;
    let active = true;
    const bridge: PhoenixSetupBridge = {
        canInstallPhoenix: async () => true,
        isPhoenixInstalled: async () => installed,
        updatePhoenix: async () => {
            calls.push("download");
            installed = true;
            return "updated";
        },
        flushStorageData: async () => {
            calls.push("flush");
        },
        selectLauncherDistribution: async (target) => {
            calls.push(`select:${target}`);
        },
    };
    const session = {
        active: async () => active,
        report: async (stage: string) => {
            calls.push(stage);
        },
        wait: async () => {
            calls.push("wait");
        },
    };
    return {
        bridge,
        session,
        calls,
        install: () => {
            installed = true;
        },
        cancel: () => {
            active = false;
        },
    };
}

test("first setup downloads, verifies and flushes before selecting the normal Phoenix launcher", async () => {
    const fixture = controllerFixture();
    await runPhoenixSetup(fixture.bridge, fixture.session);
    assert.deepEqual(fixture.calls, ["installing", "download", "flush", "select:phoenix", "ready"]);
});

test("an existing client skips the download and still selects Phoenix", async () => {
    const fixture = controllerFixture();
    fixture.install();
    await runPhoenixSetup(fixture.bridge, fixture.session);
    assert.deepEqual(fixture.calls, ["flush", "select:phoenix", "ready"]);
});

test("busy updater responses wait and retry within the same explicit setup", async () => {
    const fixture = controllerFixture();
    const download = fixture.bridge.updatePhoenix;
    let calls = 0;
    fixture.bridge.updatePhoenix = async () => (++calls === 1 ? "busy" : download());
    await runPhoenixSetup(fixture.bridge, fixture.session);
    assert.equal(calls, 2);
    assert(fixture.calls.includes("wait"));
    assert.equal(fixture.calls.at(-1), "ready");
});

test("unsupported hosts and updater refusals never select a distribution", async () => {
    const unsupported = controllerFixture();
    unsupported.bridge.canInstallPhoenix = async () => false;
    await assert.rejects(
        runPhoenixSetup(unsupported.bridge, unsupported.session),
        /cannot install/,
    );
    assert.deepEqual(unsupported.calls, []);
    for (const result of ["failed", "unavailable", undefined]) {
        const fixture = controllerFixture();
        fixture.bridge.updatePhoenix = async () => result;
        await assert.rejects(runPhoenixSetup(fixture.bridge, fixture.session), /updater returned/);
        assert(!fixture.calls.includes("flush"));
        assert(!fixture.calls.includes("select:phoenix"));
    }
});

test("a download response without a real installation cannot select Phoenix", async () => {
    const fixture = controllerFixture();
    fixture.bridge.updatePhoenix = async () => "updated";
    await assert.rejects(runPhoenixSetup(fixture.bridge, fixture.session), /did not finish/);
    assert(!fixture.calls.includes("select:phoenix"));
});

test("cancellation during a download prevents the later distribution switch", async () => {
    const fixture = controllerFixture();
    fixture.bridge.updatePhoenix = async () => {
        fixture.install();
        fixture.cancel();
        return "updated";
    };
    await assert.rejects(runPhoenixSetup(fixture.bridge, fixture.session), /cancelled/);
    assert(!fixture.calls.includes("flush"));
    assert(!fixture.calls.includes("select:phoenix"));
});

test("a storage failure keeps the launcher selection unchanged", async () => {
    const fixture = controllerFixture();
    fixture.install();
    fixture.bridge.flushStorageData = async () => {
        throw new Error("flush failed");
    };
    await assert.rejects(runPhoenixSetup(fixture.bridge, fixture.session), /flush failed/);
    assert(!fixture.calls.includes("select:phoenix"));
});

test("ordinary plugin startup with no request creates no setup files", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "vencord-setup-idle-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createSetupStore(join(directory, "absent"), directory);
    assert.equal(await store.claim(), null);
    await assert.rejects(readFile(join(directory, "absent/status.json")), { code: "ENOENT" });
});

test("a valid request can be claimed by only one renderer and reports its own nonce", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "vencord-setup-claim-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(
        join(directory, "request.json"),
        JSON.stringify({
            schemaVersion: 1,
            token,
            discordRoot: directory,
            expiresAt: Date.now() + 60000,
            ownerPid: process.pid,
        }),
    );
    const store = createSetupStore(directory, directory);
    const claims = await Promise.all([store.claim(), store.claim()]);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal(await store.isActive(token), true);
    await assert.rejects(store.report("f".repeat(32), "ready", "spoofed"), /inactive/);
    await store.report(token, "ready", "installed");
    assert.deepEqual(JSON.parse(await readFile(join(directory, "status.json"), "utf8")), {
        schemaVersion: 1,
        token,
        stage: "ready",
        message: "installed",
    });
    await rm(join(directory, `request.${token}.claimed.json`));
    assert.equal(await store.isActive(token), false);
    await assert.rejects(store.report(token, "ready", "late"), /inactive/);
});

test("expired, wrong-root and malformed requests are left unclaimed", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "vencord-setup-invalid-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const valid = {
        schemaVersion: 1,
        token,
        discordRoot: directory,
        expiresAt: Date.now() + 60000,
        ownerPid: process.pid,
    };
    for (const delta of [
        { expiresAt: Date.now() - 100 },
        { discordRoot: join(directory, "other") },
        { token: "../wrong" },
        { schemaVersion: 9 },
    ]) {
        const content = JSON.stringify({ ...valid, ...delta });
        await writeFile(join(directory, "request.json"), content);
        await assert.rejects(createSetupStore(directory, directory).claim(), /expired or belongs/);
        assert.equal(await readFile(join(directory, "request.json"), "utf8"), content);
    }
});

test("an installer process exiting invalidates its claimed setup request", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "vencord-setup-owner-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const owner = spawn(process.execPath, ["-e", "process.stdin.resume()"], {
        windowsHide: true,
        stdio: ["pipe", "ignore", "ignore"],
    });
    t.after(() => {
        if (owner.exitCode === null) owner.kill();
    });
    await once(owner, "spawn");
    await writeFile(
        join(directory, "request.json"),
        JSON.stringify({
            schemaVersion: 1,
            token,
            discordRoot: directory,
            expiresAt: Date.now() + 60000,
            ownerPid: owner.pid,
        }),
    );
    const store = createSetupStore(directory, directory);
    assert(await store.claim());
    assert.equal(await store.isActive(token), true);
    const exited = once(owner, "exit");
    owner.stdin.end();
    await exited;
    assert.equal(await store.isActive(token), false);
    await assert.rejects(store.report(token, "ready", "late switch"), /inactive/);
});

test("an existing Phoenix install can be selected even when fresh downloads are unavailable", async () => {
    const fixture = controllerFixture();
    fixture.install();
    fixture.bridge.canInstallPhoenix = async () => false;
    await runPhoenixSetup(fixture.bridge, fixture.session);
    assert.deepEqual(fixture.calls, ["flush", "select:phoenix", "ready"]);
});

test("launcher redundancy verifies without rewriting and repairs only the root distribution", async () => {
    const original =
        '# retain\r\ndistribution = "app" # root\r\n[other]\r\ndistribution = "app"\r\n';
    const selected = withPhoenixSelection(original);
    assert(selected.includes('distribution = "phoenix" # root'));
    assert(selected.endsWith('[other]\r\ndistribution = "app"\r\n'));
    assert.equal(withPhoenixSelection(selected), selected);
    assert.throws(() => withPhoenixSelection('distribution = "app"\ndistribution = "app"'));
    const directory = await mkdtemp(join(tmpdir(), "vencord-selection-"));
    const file = join(directory, "launcher_settings.toml");
    try {
        await writeFile(file, original);
        assert.equal(await ensurePhoenixSelection(file), "repaired");
        assert.equal(await ensurePhoenixSelection(file), "verified");
        assert.equal(await readFile(file, "utf8"), selected);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("manual redundancy patch leaves Switch Back and automatic app selection alone", () => {
    const patch = patches.find((patch) => patch.find === 'beginDistributionSwitch("phoenix")')!;
    const replacement = patch.replacement as { match: RegExp; replace: string };
    const regex = new RegExp(replacement.match.source.replaceAll("\\i", "[A-Za-z_$][\\w$]*"));
    assert.equal(
        'await a.Ay.beginDistributionSwitch("phoenix")'.replace(regex, replacement.replace),
        'await $self.verifySwitch(a.Ay.beginDistributionSwitch("phoenix"))',
    );
    for (const source of [
        'await a.Ay.beginDistributionSwitch("app")',
        'await a.Ay.selectLauncherDistribution("app")',
    ])
        assert.equal(source.replace(regex, replacement.replace), source);
});
