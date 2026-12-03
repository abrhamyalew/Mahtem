# Independent Python verification of golden vectors using hashlib and unicodedata.
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def compute_check_symbol(body: str) -> str:
    total = sum((2 * i + 1) * ALPHABET.index(ch) for i, ch in enumerate(body))
    return ALPHABET[total % 32]


def normalize_text(value: str) -> str:
    nfc = unicodedata.normalize("NFC", value)
    collapsed = re.sub(r"\s+", " ", nfc).strip()
    return collapsed


def main() -> int:
    vectors_path = Path(__file__).resolve().parent.parent / "packages" / "core" / "test" / "golden-vectors.json"
    data = json.loads(vectors_path.read_text(encoding="utf-8"))

    for code in data["codes"]:
        check = compute_check_symbol(code["body"])
        assert check == code["check"], f"Check mismatch for {code['body']}: {check} != {code['check']}"
        if "sha256" in code:
            digest = "0x" + hashlib.sha256(code["normalized"].encode("utf-8")).hexdigest()
            assert digest == code["sha256"], f"SHA256 mismatch for {code['normalized']}"

    base = data["baseFields"]
    for vec in data["vectors"]:
        payload = {
            "v": 1,
            "studentId": normalize_text(base["studentId"]),
            "graduateName": normalize_text(vec["graduateName"]),
            "degreeTitle": normalize_text(base["degreeTitle"]),
            "department": normalize_text(base["department"]),
            "classification": normalize_text(base["classification"]),
            "graduationDate": base["graduationDate"],
        }
        canonical_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if "canonicalJson" in vec:
            assert canonical_json == vec["canonicalJson"], f"Canonical JSON mismatch for {vec['id']}"
        preimage = f"UOGCERT:v1|{vec['salt']}|{canonical_json}".encode("utf-8")
        actual = "0x" + hashlib.sha256(preimage).hexdigest()
        assert actual == vec["dataHash"], f"Hash mismatch for {vec['id']}: {actual} != {vec['dataHash']}"
        print(f"OK {vec['id']}: {actual}")

    print("All Python golden vector cross-checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
