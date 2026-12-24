"""Sample a Windows process tree with PDH; no browser or user data is read."""
import argparse
import csv
import ctypes as ct
import os
import re
import sys
import time

pdh = ct.WinDLL("pdh")
DWORD, PTR = ct.c_uint32, ct.c_void_p
MORE_DATA = 0x800007D2
DOUBLE_NOCAP = 0x200 | 0x8000   # PDH_FMT_DOUBLE | PDH_FMT_NOCAP100
MIB = 1024 ** 2
FIELDS = ("unix_s", "pids", "private_ws_mib", "commit_mib", "cpu_pct",
          "gpu_dedicated_mib", "gpu_shared_mib", "gpu_busy_pct", "notes")


class Value(ct.Structure):
    _fields_ = [("status", DWORD), ("number", ct.c_double)]


class Item(ct.Structure):
    _fields_ = [("name", ct.c_wchar_p), ("value", Value)]


def checked(status):
    if status:
        raise OSError(f"PDH error 0x{status & 0xffffffff:08x}")


def read(handle):
    size, count = DWORD(), DWORD()
    if not handle:
        return {}
    for _ in range(3):
        data = ct.create_string_buffer(size.value) if size.value else None
        rc = pdh.PdhGetFormattedCounterArrayW(
            handle, DOUBLE_NOCAP, ct.byref(size), ct.byref(count), data
        ) & 0xffffffff
        if rc == MORE_DATA:
            continue
        if rc or not data:
            return {}
        items = (Item * count.value).from_buffer(data)
        return {x.name: x.value.number for x in items if x.value.status in (0, 1)}
    return {}


def configure(query):
    counters = {}
    for key, path in {
        "pid": r"Process V2(*)\Process ID",
        "ppid": r"Process V2(*)\Creating Process ID",
        "age": r"Process V2(*)\Elapsed Time",
        "ws": r"Process V2(*)\Working Set - Private",
        "commit": r"Process V2(*)\Private Bytes",
        "cpu": r"Process V2(*)\% Processor Time",
        "ded": r"GPU Process Memory(*)\Dedicated Usage",
        "shared": r"GPU Process Memory(*)\Shared Usage",
        "engine": r"GPU Engine(*)\Utilization Percentage",
    }.items():
        h = PTR()
        rc = pdh.PdhAddEnglishCounterW(query, "\\" + path, 0, ct.byref(h))
        if key not in ("ded", "shared", "engine"):
            checked(rc)
        counters[key] = h if not rc else None
    return counters


def snapshot(root, counters, timestamp, detail=False):
    ids = {int(pid): name for name, pid in read(counters["pid"]).items() if pid}
    if not ids:
        raise RuntimeError("Process V2 counters unavailable")
    if root not in ids:
        return None
    parent, age = read(counters["ppid"]), read(counters["age"])
    tree = {root}
    # Avoid descendants of a previous process that happened to use this PID.
    while True:
        children = {pid for pid, name in ids.items() if parent.get(name) in tree
                    and age.get(name, 0) <= age.get(ids[parent[name]], float("inf"))}
        if children <= tree:
            break
        tree |= children
    notes = []
    if not parent:
        raise RuntimeError("Process V2 parent counters missing")

    def total(key, scale):
        values = read(counters[key])
        if not all(ids[pid] in values for pid in tree):
            notes.append(key + "_partial_or_warming")
            return ""
        return round(sum(values[ids[pid]] for pid in tree) / scale, 3)

    def gpu(key):
        groups = {}
        for name, value in read(counters[key]).items():
            match = re.match(r"pid_(\d+)_(.+)", name, re.I)
            if match and int(match[1]) in tree:
                # Sum across PIDs sharing one physical adapter and engine.
                group = match[2].split("_engtype_")[0]
                groups[group] = groups.get(group, 0.0) + value
        if not groups:
            notes.append(key + "_unavailable")
            return ""
        return round(max(groups.values()) if key == "engine" else sum(groups.values()) / MIB, 3)

    extra = ()
    if detail:
        values = read(counters["ws"])
        extra = ("|".join(str(round(values[ids[pid]] / MIB, 3)) if ids[pid] in values else "" for pid in sorted(tree)),)
    return (f"{timestamp:.3f}", "|".join(map(str, sorted(tree))),
            total("ws", MIB), total("commit", MIB), total("cpu", os.cpu_count() or 1),
            gpu("ded"), gpu("shared"), gpu("engine"), ";".join(notes)) + extra


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--pid", required=True, type=int)
    args.add_argument("--out", required=True)
    args.add_argument("--detail", action="store_true", help="Include per-PID private working sets in PID order")
    opt = args.parse_args()
    query = PTR()
    checked(pdh.PdhOpenQueryW(None, 0, ct.byref(query)))
    try:
        counters = configure(query)
        with open(opt.out, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(FIELDS + (("ws_by_pid_mib",) if opt.detail else ()))
            start = time.monotonic()
            for n in range(240):
                time.sleep(max(0, start + n - time.monotonic()))
                checked(pdh.PdhCollectQueryData(query))
                row = snapshot(opt.pid, counters, time.time(), opt.detail)
                if row is None:
                    if n == 0:
                        sys.exit("No matching process in Process V2")
                    break
                writer.writerow(row)
                f.flush()
    finally:
        pdh.PdhCloseQuery(query)


if __name__ == "__main__":
    main()
