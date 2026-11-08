"""Integration tests for interactive Registry/Relay admin credential CLIs."""

import json
import os
import stat
import sys
import tempfile
from pathlib import Path

from admin_cli_pty import run_cli

ROOT = Path(__file__).resolve().parents[2]
NODE = os.environ.get("NODE_BIN", "node")

SERVICES = {
    "Registry": {
        "script": ROOT / "server/registry/scripts/bootstrap-dev-admin.js",
        "prompt": "Admin password: ",
        "confirm": "Confirm password: ",
        "args": lambda file: [str(file)],
    },
    "Relay": {
        "script": ROOT / "server/relay/scripts/bootstrap-dev-admin.js",
        "prompt": "New admin password: ",
        "confirm": "Confirm new password: ",
        "args": lambda file: ["--file", str(file)],
    },
}


def run_case(service, config, length, accepted):
    with tempfile.TemporaryDirectory(prefix="admin-cli-test-") as directory:
        credential = Path(directory) / "admin_auth.json"
        password = "x" * length

        command = [
            NODE,
            str(config["script"]),
            *config["args"](credential),
        ]

        interactions = [(config["prompt"], password)]

        if accepted:
            interactions.append((config["confirm"], password))

        code, output = run_cli(command, interactions, timeout=20)

        if accepted:
            assert code == 0, f"{service}: bootstrap failed"
            assert credential.exists(), f"{service}: credential missing"

            info = credential.lstat()
            assert stat.S_ISREG(info.st_mode), "credential is not regular file"
            assert stat.S_IMODE(info.st_mode) == 0o600, "unsafe file mode"
            assert info.st_nlink == 1, "unexpected hard links"

            payload = json.loads(credential.read_text())
            assert payload["username"] == "admin"
            assert isinstance(payload["password_hash"], str)

        else:
            assert code != 0, f"{service}: short password accepted"
            assert not credential.exists(), (
                f"{service}: credential created despite rejection"
            )
            assert "at least 8 characters" in output, (
                f"{service}: expected validation error missing"
            )

        print(
            f"[PASS] {service} bootstrap: "
            f"{length} characters "
            f"({'accepted' if accepted else 'rejected'})"
        )



def credential_snapshot(file):
    data = file.read_bytes()
    info = file.lstat()
    return data, info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode), info.st_nlink


def assert_credential_safe(file):
    info = file.lstat()
    assert stat.S_ISREG(info.st_mode)
    assert stat.S_IMODE(info.st_mode) == 0o600
    assert info.st_nlink == 1


def run_change_case(service, config, operation, scenario):
    with tempfile.TemporaryDirectory(prefix="admin-cli-change-") as directory:
        credential = Path(directory) / "admin_auth.json"
        old_password = "initial-password-123"

        bootstrap = [
            NODE,
            str(config["script"]),
            *config["args"](credential),
        ]

        code, _ = run_cli(bootstrap, [
            (config["prompt"], old_password),
            (config["confirm"], old_password),
        ], timeout=20)

        assert code == 0, f"{service}: fixture bootstrap failed"
        assert_credential_safe(credential)

        before = credential_snapshot(credential)
        old_hash = json.loads(before[0])["password_hash"]

        if operation == "reset":
            script = (
                ROOT / "server/registry/scripts/reset-admin-password.js"
                if service == "Registry"
                else ROOT / "server/relay/scripts/set-admin-password.js"
            )
            interactions = [
                ("Current admin password: ",
                 "incorrect-password" if scenario == "wrong-old" else old_password)
            ]
        else:
            script = (
                ROOT / "server/registry/scripts/recover-admin-password.js"
                if service == "Registry"
                else ROOT / "server/relay/scripts/recover-admin-password.js"
            )
            interactions = [
                ("Type RECOVER to continue: ",
                 "CANCEL" if scenario == "cancel" else "RECOVER")
            ]

        if scenario in ("7", "8", "12", "mismatch"):
            length = 8 if scenario == "mismatch" else int(scenario)
            password = "z" * length
            interactions.append(("New admin password: ", password))

            if scenario != "7":
                confirmation = (
                    "different-password"
                    if scenario == "mismatch"
                    else password
                )
                interactions.append(("Confirm new password: ", confirmation))

        command = [NODE, str(script), "--file", str(credential)]
        code, output = run_cli(command, interactions, timeout=20)

        accepted = scenario in ("8", "12")
        after = credential_snapshot(credential)

        if accepted:
            assert code == 0, f"{service} {operation}: expected success"
            assert after[0] != before[0], "credential was not updated"
            new_hash = json.loads(after[0])["password_hash"]
            assert new_hash != old_hash, "password hash unchanged"
            assert after[1:4] == before[1:4], "ownership/mode changed"
        else:
            assert code != 0, f"{service} {operation}: expected rejection"
            assert after == before, "credential changed after rejection"

            expected = {
                "7": "at least 8 characters",
                "wrong-old": "current password incorrect",
                "cancel": "recovery cancelled",
                "mismatch": "password confirmation mismatch",
            }[scenario]

            assert expected in output, (
                f"{service} {operation}: expected error missing"
            )

        assert_credential_safe(credential)
        print(f"[PASS] {service} {operation}: {scenario}")


def run_change_tests():
    total = 0

    for service, config in SERVICES.items():
        for operation in ("reset", "recovery"):
            scenarios = ["7", "8", "12", "mismatch"]

            if operation == "reset":
                scenarios.append("wrong-old")
            else:
                scenarios.append("cancel")

            for scenario in scenarios:
                run_change_case(service, config, operation, scenario)
                total += 1

    print(f"[PASS] {total}/{total} reset/recovery integration cases")



def main():
    for service, config in SERVICES.items():
        for length, accepted in [
            (7, False),
            (8, True),
            (12, True),
        ]:
            run_case(service, config, length, accepted)

    print("[PASS] 6/6 bootstrap integration cases")
    run_change_tests()
    print("[PASS] 26/26 total CLI integration cases")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"[FAIL] {error}", file=sys.stderr)
        sys.exit(1)
