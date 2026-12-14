"""Run offline structural checks and preserve per-executable regression evidence.

Usage: python scripts/phoenix/check-compatibility.py --checker path/to/phoenix_compatibility.exe
       --output existing/report/directory path/to/Discord.exe [path/to/DiscordPTB.exe ...]
No clients are launched or modified. Reports contain code locations, not messages or credentials.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checker", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("executables", type=Path, nargs="+")
    args = parser.parse_args()
    checker = args.checker.resolve(strict=True)
    output = args.output.resolve(strict=True)
    if not output.is_dir():
        parser.error("--output must be an existing directory")
    scanner_hash = sha256(checker)
    summaries = []
    for executable in args.executables:
        executable = executable.resolve(strict=True)
        digest = sha256(executable)
        report = output / f"compatibility-{digest}-{scanner_hash}.json"
        log = report.with_suffix(".log")
        with log.open("wb") as stream:
            subprocess.run([str(checker), str(executable), "--compatibility", "--report", str(report)],
                           stdout=stream, stderr=subprocess.STDOUT, timeout=90, check=True)
        result = json.loads(report.read_text(encoding="utf-8-sig"))
        checks = result.get("checks", {})
        passed = sum(item.get("ok") is True for item in checks.values())
        skipped = sum(item.get("skipped") is True for item in checks.values())
        failed = len(checks) - passed - skipped
        if (result.get("schemaVersion") != 1 or not checks or
                result.get("checked") != len(checks) - skipped or
                result.get("passed") != passed or result.get("failed") != failed):
            raise ValueError(f"Invalid compatibility counts in {report.name}")
        summaries.append({"executable": executable.name, "clientVersion": executable.parent.name,
                          "exeSha256": digest, "checkerSha256": scanner_hash,
                          "checked": result["checked"], "passed": passed, "failed": failed,
                          "skipped": skipped, "criticalFailures": result["criticalFailures"],
                          "failures": result["failures"], "report": report.name})
        print(f"{executable.parent.name}: {passed} passed, {failed} failed, {skipped} skipped")
    (output / "compatibility-matrix.json").write_text(json.dumps(summaries, indent=2) + "\n", encoding="utf-8")
    return int(any(item["criticalFailures"] for item in summaries))


if __name__ == "__main__":
    raise SystemExit(main())
