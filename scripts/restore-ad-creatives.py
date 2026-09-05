"""恢复被清空的广告创意图(placehold.co 占位,与原 seed 同源)。

用法: python scripts/restore-ad-creatives.py
"""
import sqlite3
import urllib.parse

DB = r"Z:\Documents\1cncopy\data\cncopy.db"

# campaign_id -> (尺寸, 标签) —— 与 packages/db/scripts/seed-ads-demo.ts 对齐
CREATIVES = {
    10: ((728, 90), "Home Hero Banner"),
    11: ((728, 90), "Home Before Download"),
    12: ((728, 90), "Download Top LOW"),
    13: ((728, 90), "Download Top HIGH"),
    14: ((728, 90), "Download After Channels"),
    15: ((728, 90), "Release After Info"),
    16: ((300, 250), "Release Sidebar"),
    17: ((728, 90), "Footer Promo (all pages)"),
    18: ((728, 90), "Footer Promo (download only)"),
    19: ((240, 60), "Cloud Provider A"),
    20: ((240, 60), "Open Source Foundation B"),
    21: ((240, 60), "CDN Provider C"),
    22: ((240, 60), "Security Audit D"),
    23: ((400, 300), "v2.0 Now Available"),
    24: ((300, 250), "Release Sidebar 2"),
    25: ((300, 250), "Release Sidebar 3"),
}

con = sqlite3.connect(DB)
try:
    fixed = 0
    for cid, (size, label) in CREATIVES.items():
        w, h = size
        row = con.execute(
            "select name, creative from ad_campaigns where id = ?", (cid,)
        ).fetchone()
        if not row:
            print(f"skip #{cid}: not found")
            continue
        name, creative = row
        creative = creative or "{}"
        if '"image_url"' in creative:
            print(f"skip #{cid} {name}: already has image")
            continue
        img = f"https://placehold.co/{w}x{h}/2563eb/ffffff/png?text={urllib.parse.quote(label)}"
        con.execute(
            "update ad_campaigns set creative = ? where id = ?",
            (f'{{"image_url":"{img}","alt":"{name}"}}', cid),
        )
        fixed += 1
        print(f"fixed #{cid} {name}")
    con.commit()
    print(f"\nrestored {fixed} campaigns")
finally:
    con.close()
