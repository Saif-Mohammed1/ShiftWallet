#!/usr/bin/env python3
"""
Verifies a pulled ShiftWallet database file from an Android device/emulator.

Proves cryptographic SQLCipher encryption at rest (Phase 2 Mandates #2 & #3):
1. File exists and is non-empty (>= 4096 bytes, at least one SQLite/SQLCipher page).
2. First 16 raw bytes are NOT ASCII "SQLite format 3\\x00" (rejects plaintext SQLite).
3. Opening with standard unencrypted Python `sqlite3` and querying `sqlite_master`
   MUST fail with `sqlite3.DatabaseError` ("file is not a database").

Always writes a structured verdict file before exiting so a failure never dies silently
(Engineering Lesson 39 / B-137).
"""

import hashlib
import os
import sqlite3
import sys

PLAINTEXT_MAGIC = b"SQLite format 3\x00"


def check_encrypted_db(db_path: str) -> tuple[bool, list[str]]:
    lines: list[str] = []
    ok = True

    if not os.path.isfile(db_path):
        lines.append(f"FAIL file_exists=no path={db_path}")
        return False, lines

    size = os.path.getsize(db_path)
    if size < 4096:
        lines.append(f"FAIL file_size={size} (expected >= 4096 bytes)")
        ok = False
    else:
        lines.append(f"PASS file_size={size}")

    with open(db_path, "rb") as f:
        data = f.read()

    sha256 = hashlib.sha256(data).hexdigest()
    lines.append(f"INFO sha256={sha256}")

    header = data[:16]
    if header == PLAINTEXT_MAGIC:
        lines.append("FAIL header_check=PLAINTEXT_SQLITE_MAGIC_DETECTED")
        ok = False
    elif len(header) < 16:
        lines.append(f"FAIL header_check=TOO_SHORT len={len(header)}")
        ok = False
    else:
        lines.append(f"PASS header_check=CIPHERTEXT header_hex={header.hex()}")

    # Prove standard unencrypted sqlite3 refuses to read the database
    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        cur = conn.cursor()
        cur.execute("SELECT count(*) FROM sqlite_master")
        row = cur.fetchone()
        lines.append(f"FAIL plain_sqlite3_refusal=OPENED_AS_PLAINTEXT tables={row}")
        ok = False
    except sqlite3.DatabaseError as exc:
        lines.append(f"PASS plain_sqlite3_refusal=REFUSED error={exc}")
    finally:
        if conn is not None:
            conn.close()

    return ok, lines


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: check-encrypted-db.py <db_path> [verdict_out_path]", file=sys.stderr)
        return 2

    db_path = sys.argv[1]
    verdict_path = sys.argv[2] if len(sys.argv) >= 3 else None

    ok, lines = check_encrypted_db(db_path)
    verdict = "PASS" if ok else "FAIL"
    lines.append(f"verdict={verdict}")
    output = "\n".join(lines) + "\n"
    sys.stdout.write(output)

    if verdict_path:
        os.makedirs(os.path.dirname(os.path.abspath(verdict_path)), exist_ok=True)
        with open(verdict_path, "w", encoding="utf-8") as f:
            f.write(output)

    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
