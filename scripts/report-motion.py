"""Build the local motion-v2 Markdown report from existing measurements only."""
import csv
import json
import math
from pathlib import Path
from statistics import mean, median

BASE = Path(__file__).resolve().parents[1] / "artifacts" / "motion-v2"
ROUNDS = {"measure": "正序", "reverse": "反序"}
MODES = {"lite": "轻量", "full": "完整"}
SCENES = {"idle": "待机", "follow": "跟随", "hover": "悬停", "hidden": "隐藏", "resume": "恢复"}
PANEL = {"closed": "初始关闭", "open": "首次打开", "closedagain": "首次关回",
         "openagain": "再次打开", "final": "最终关回"}
OPEN = {"open", "openagain"}
WS, COMMIT, CPU, GPU, DED, SHARED = (
    "private_ws_mib", "commit_mib", "cpu_pct", "gpu_busy_pct",
    "gpu_dedicated_mib", "gpu_shared_mib")
METRICS = {WS: "工作集", COMMIT: "提交", CPU: "CPU", GPU: "GPU", DED: "专用", SHARED: "共享"}
DASH = "—"


def number(value):
    try:
        x = float(value)
        return x if math.isfinite(x) and x >= 0 else None
    except (TypeError, ValueError):
        return None


def fmt(value, places=2, signed=False):
    if value is None:
        return DASH
    return format(value, ("+" if signed else "") + f".{places}f")


def table(out, headers, rows):
    out.append("| " + " | ".join(headers) + " |")
    out.append("|---|" + "---:|" * (len(headers) - 1))
    for row in rows:
        out.append("| " + " | ".join(map(str, row)) + " |")
    out.append("")


def samples(file):
    with file.open(encoding="utf-8-sig", newline="") as stream:
        rows = []
        for row in csv.DictReader(stream):
            stamp = number(row.get("unix_s"))
            if stamp is not None:
                by_pid = dict(zip(row.get("pids", "").split("|"), map(number, row.get("ws_by_pid_mib", "").split("|"))))
                rows.append({"ms": round(stamp * 1000), "by_pid": by_pid, **{k: number(row.get(k)) for k in METRICS}})
    return sorted(rows, key=lambda row: row["ms"])


def read_run(folder, mode, notes):
    base = BASE / folder / mode
    label = f"{folder}/{mode}"
    if not all(base.with_suffix(ext).is_file() for ext in (".csv", ".json")):
        notes.append(f"{label} 缺少配套数据，已跳过。")
        return None
    try:
        raw = json.loads(base.with_suffix(".json").read_text(encoding="utf-8-sig"))
        data = samples(base.with_suffix(".csv"))
    except (OSError, ValueError, csv.Error):
        notes.append(f"{label} 无法读取，已跳过。")
        return None
    if (not data or raw.get("error") or raw.get("passed") is False
            or raw.get("mode", mode) != mode or not raw.get("phases")):
        notes.append(f"{label} 无有效采样、测试失败或档位不符，已跳过。")
        return None
    if raw.get("passed") is not True:
        notes.append(f"{label} 未标记验收通过，以下仅统计已有阶段。")
    phases = []
    for p in raw["phases"]:
        a, b = number(p.get("start")), number(p.get("end"))
        if a is None or b is None or b <= a:
            notes.append(f"{label} 有时间范围无效的阶段，已跳过该段。")
            continue
        rows = [r for r in data if a + 1200 <= r["ms"] <= b - 100]
        phases.append({**p, "rows": rows, "seconds": (b - a) / 1000, "round": folder})
    if not phases or not any(p["rows"] for p in phases):
        notes.append(f"{label} 没有与阶段匹配的采样，已跳过。")
        return None
    info = raw.get("info") or {}
    size = f"{info['width']}×{info['height']}" if info.get("width") and info.get("height") else DASH
    return {"data": data, "phases": phases, "size": size, "renderer": raw.get("panelRenderer", {})}


def stat(rows, key, func=None):
    vals = [row[key] for row in rows if row[key] is not None]
    func = func or (mean if key in (CPU, GPU) else median)
    return func(vals) if vals else None


def pair(rows, key):
    digits = 2 if key in (CPU, GPU) else 1
    x = stat(rows, key)
    if x is None:
        return DASH
    return f"{fmt(x, digits)} / {fmt(stat(rows, key, max), digits)}"


def fps(phases):
    total = duration = 0
    for p in phases:
        frames = number(p.get("frames"))
        if frames is None:
            hz = number(p.get("hz"))
            if hz is None:
                return None
            frames = hz * p["seconds"]
        total += frames
        duration += p["seconds"]
    return total / duration if duration else None


def percentile(p, key):
    if not p or not fps([p]):
        return DASH
    return fmt(number(p.get(key)) or None)


def resources(out, groups):
    table(out, ["阶段", "工作集", "私有提交", "专用显存", "共享显存"],
          ([name, *(pair(rows, k) for k in (WS, COMMIT, DED, SHARED))] for name, rows in groups))
    table(out, ["阶段", "采样行", "CPU %", "最忙引擎 %"],
          ([name, len(rows), pair(rows, CPU), pair(rows, GPU)] for name, rows in groups))
    incomplete = []
    for name, rows in groups:
        valid = [sum(r[k] is not None for r in rows) for k in METRICS]
        if not rows or min(valid) < len(rows):
            incomplete.append([name, *(f"{n}/{len(rows)-n}" for n in valid)])
    if incomplete:
        out.extend(["有缺项的阶段按指标列出有效数 / 缺失数。", ""])
        table(out, ["阶段", *METRICS.values()], incomplete)


def mode_section(out, mode, runs):
    out.extend([f"## {MODES[mode]}画质", ""])
    phases = [p for run in runs for p in run["phases"] if p["name"] in SCENES]
    groups, timing = [], []
    for key, name in SCENES.items():
        selected = [p for p in phases if p["name"] == key]
        if not selected:
            continue
        groups.append((name, [r for p in selected for r in p["rows"]]))
        by_round = {p["round"]: p for p in selected}
        timing.append([name, fmt(sum(p["seconds"] for p in selected)), fmt(fps(selected)),
                       *(" / ".join(percentile(by_round.get(r), field) for r in ROUNDS)
                         for field in ("low", "p99"))])
    if not groups:
        out.extend(["未找到标准场景。", ""])
        return
    resources(out, groups)
    table(out, ["阶段", "合计秒", "加权 FPS", "1% Low 正 / 反", "P99 ms 正 / 反"], timing)
    table(out, ["阶段", "最长帧 ms 正 / 反", "超过 50 ms 帧数 正 / 反"],
          ([name, " / ".join(percentile(by_round.get(r), "maxMs") for r in ROUNDS),
            " / ".join(str(by_round[r].get("over50", DASH)) if r in by_round else DASH for r in ROUNDS)]
           for key, name in SCENES.items()
           if (by_round := {p["round"]:p for p in phases if p["name"]==key}) and key != "hidden"))
    out.extend(["### 分轮明细", ""])
    table(out, ["轮次·阶段", "采样行", "工作集", "提交", "CPU %", "GPU %", "FPS"],
          ([ROUNDS[p["round"]] + "·" + SCENES[p["name"]], len(p["rows"]),
            *(fmt(stat(p["rows"], k), 1 if k in (WS, COMMIT) else 2) for k in (WS, COMMIT, CPU, GPU)),
            fmt(fps([p]))] for p in phases))


def delta(before, after):
    return fmt(after - before, signed=True) if before is not None and after is not None else DASH


def panel_section(out, run):
    out.extend(["## 完整画质下的设置面板", "",
                "按测试文件中的实际顺序列出各阶段。窗口打开时包含面板自身与定时采样的开销。", ""])
    phases = [p for p in run["phases"] if p["name"] in PANEL]
    if not phases:
        out.extend(["未找到面板开关阶段。", ""])
        return
    out.extend(["另起一次完整画质进程，只开关设置。旧版 WPF 菜单没有参与比较。", ""])
    resources(out, [(PANEL[p["name"]], p["rows"]) for p in phases])
    table(out, ["阶段", "秒", "FPS", "1% Low", "P99 ms"],
          ([PANEL[p["name"]], fmt(p["seconds"]), fmt(fps([p])), percentile(p, "low"),
            percentile(p, "p99")] for p in phases))
    if run["renderer"]:
        direct = []
        for i, p in enumerate(phases[:-1]):
            pid = str(run["renderer"].get(p["name"], ""))
            if not pid:
                continue
            vals = [r["by_pid"][pid] for r in p["rows"] if r["by_pid"].get(pid) is not None]
            remaining = sum(pid in r["by_pid"] for r in phases[i+1]["rows"])
            if vals:
                direct.append([PANEL[p["name"]], len(vals), fmt(median(vals)), fmt(max(vals)), remaining])
        out.extend(["面板渲染进程的私有工作集已算入上表。直接读这个进程有助于排除角色贴图缓存回收的影响，但不包含共享的主进程和 GPU 进程增量。", ""])
        table(out, ["阶段", "样本", "中位 MiB", "峰值 MiB", "关闭后仍检出该进程的样本数"], direct)
    changes = [(a, b) for a, b in zip(phases, phases[1:]) if (a["name"] in OPEN) != (b["name"] in OPEN)]
    if len(phases) > 2 and phases[0]["name"] not in OPEN and phases[-1]["name"] not in OPEN:
        changes.append((phases[0], phases[-1]))
    if changes:
        out.extend(["### 面板开关前后的变化", "",
                    "每行用后段减前段。内存按中位数相减，CPU 和 GPU 按均值相减，单位为百分点。"
                    "关回后仍可能有缓存与后台负载变化。", ""])
        table(out, ["前 → 后", "工作集", "提交", "CPU", "GPU", "FPS"],
              ([PANEL[a["name"]] + " → " + PANEL[b["name"]],
                *(delta(stat(a["rows"], k), stat(b["rows"], k)) for k in (WS, COMMIT, CPU, GPU)),
                delta(fps([a]), fps([b]))] for a, b in changes))


def main():
    notes, runs = [], {}
    out = ["# 龙娘桌面挂件 · 本版占用记录", "",
           "仅反映本版在本机采样时的模型、画布和负载条件。其他设备、分辨率和后台负载下可能不同。", "",
           "## 统计口径", "",
           "- 相同 Astra 模型与取景，目标 60 FPS，关闭节能。模型预热 14 秒后开始分段。跟随为大范围模拟轨迹，悬停为画布内小范围移动。关闭自动语录、声音播放和真实额度查询，不记录桌面画面或输入。",
           "- 正序先轻量后完整，反序先完整后轻量。同档同阶段合并两轮有效采样，缺轮时仅统计现有轮次。",
           "- 每秒约一次，统计挂件及其子进程。每段舍去开头 1.2 秒和末尾 0.1 秒的资源样本。"
           "短暂恢复期可能没有稳态样本，帧统计仍覆盖整个阶段。",
           "- 内存和显存单位为 MiB，双值为中位数 / 采样峰值。工作集指私有驻留内存，提交指私有提交量，两者不能相加。",
           "- CPU 和 GPU 双值为均值 / 采样峰值。CPU 按逻辑处理器数折算为整机占比。"
           "GPU 为进程树在同一适配器、同一引擎上汇总后逐次取最忙引擎。分轮单值只列中位数或均值。",
           "- 加权 FPS 按总提交帧数除以总秒数，显示器实际呈现帧率可能不同。"
           "1% Low 取最慢 1% 帧间距均值的倒数，P99 是第 99 百分位帧间距。短段尾部统计受单帧影响较大。",
           "- 横线表示缺测或不适用，零值保留。采样行按实际收到的有效时间戳计数，缺失数只统计这些行中各指标的空缺。", ""]
    for folder in ROUNDS:
        for mode in MODES:
            run = read_run(folder, mode, notes)
            if run:
                runs[folder, mode] = run
    if runs:
        out.extend(["## 每轮全程采样峰值", "", "包含启动、切换与恢复时段。画布尺寸单位为物理像素。", ""])
        table(out, ["档位·轮次", "画布", "工作集", "提交", "专用", "共享"],
              ([MODES[mode] + "·" + ROUNDS[folder], run["size"],
                *(fmt(stat(run["data"], k, max), 1) for k in (WS, COMMIT, DED, SHARED))]
               for (folder, mode), run in runs.items()))
    for mode in MODES:
        selected = [runs[r, mode] for r in ROUNDS if (r, mode) in runs]
        if selected:
            mode_section(out, mode, selected)
    panel = read_run("panel", "full", notes)
    if panel:
        panel_section(out, panel)
    live = sorted(BASE.glob("live-*.csv"))
    if live:
        out.extend(["## 现场快照", "", "各文件独立统计，跳过开头两秒。没有统一场景或帧记录，不宜跨文件或与上方测试横向比较。", ""])
    for path in live:
        out.extend([f"### {path.name}", ""])
        try:
            rows = samples(path)
        except (OSError, ValueError, csv.Error):
            rows = []
        if rows:
            rows = [r for r in rows if r["ms"] >= rows[0]["ms"] + 2000]
        if rows:
            resources(out, [("现场", rows)])
        else:
            out.extend(["无可用样本。", ""])
    if notes:
        out.extend(["## 数据完整性", "", *("- " + text for text in notes), ""])
    BASE.mkdir(parents=True, exist_ok=True)
    dest = BASE / "占用记录.md"
    dest.write_text("\n".join(out), encoding="utf-8")
    print(dest)


if __name__ == "__main__":
    main()
