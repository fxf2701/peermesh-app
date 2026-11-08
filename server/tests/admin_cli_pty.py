"""PTY runner for interactive admin CLI integration tests."""

import errno
import os
import pty
import select
import subprocess
import termios
import time


def run_cli(command, interactions, timeout=15):
    master, slave = pty.openpty()

    # Prevent test passwords from being echoed into captured PTY output.
    attributes = termios.tcgetattr(slave)
    attributes[3] &= ~termios.ECHO
    termios.tcsetattr(slave, termios.TCSANOW, attributes)

    proc = subprocess.Popen(
        command,
        stdin=slave,
        stdout=slave,
        stderr=slave,
        close_fds=True,
        start_new_session=True,
    )

    os.close(slave)

    output = bytearray()
    cursor = 0
    deadline = time.monotonic() + timeout

    try:
        for prompt, response in interactions:
            marker = prompt.encode()

            while True:
                position = output.find(marker, cursor)

                if position >= 0:
                    cursor = position + len(marker)
                    os.write(master, response.encode() + b"\n")
                    break

                if time.monotonic() >= deadline:
                    raise TimeoutError(
                        f"Timed out waiting for prompt: {prompt}"
                    )

                if proc.poll() is not None:
                    raise RuntimeError(
                        f"CLI exited before prompt: {prompt}"
                    )

                ready, _, _ = select.select([master], [], [], 0.1)

                if ready:
                    try:
                        chunk = os.read(master, 4096)
                    except OSError as exc:
                        if exc.errno == errno.EIO:
                            raise RuntimeError(
                                f"PTY closed before prompt: {prompt}"
                            ) from exc
                        raise

                    if not chunk:
                        raise RuntimeError(
                            f"PTY closed before prompt: {prompt}"
                        )

                    output.extend(chunk)

        while proc.poll() is None:
            if time.monotonic() >= deadline:
                raise TimeoutError("CLI completion timed out")

            ready, _, _ = select.select([master], [], [], 0.1)

            if ready:
                try:
                    chunk = os.read(master, 4096)
                except OSError as exc:
                    if exc.errno == errno.EIO:
                        break
                    raise

                if not chunk:
                    break

                output.extend(chunk)

        return proc.wait(timeout=2), output.decode(
            errors="replace"
        )

    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()

        os.close(master)
