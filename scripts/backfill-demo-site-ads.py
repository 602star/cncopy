"""给 demo 站(site 1)补上首页/下载页投放:复用 seed 脚本的创意定义。

seed-ads-demo.ts 曾把 site 1 的投放错建成两批混杂(site 9 拿走了首页位),
这里按 site 补齐:site 1 增加首页两个位 + 下载页两个位的投放。
幂等:同 campaign+site+slot 已存在则跳过。
"""
import sqlite3
import urllib.parse

DB = r"Z:\Documents\1cncopy\data\cncopy.db"

IMG = lambda w, h, label: (
    f"https://placehold.co/{w}x{h}/2563eb/ffffff/png?text={urllib.parse.quote(label)}"
)

# (campaign_name, slot_key, img_label, alt, target, page_rule)
NEW = [
    ("首页-Hero 下方(演示站)", "HOME_AFTER_HERO", "Home Hero Banner", "首页 Hero 下方推广", "https://example.com/home-hero", None),
    ("首页-下载区上方(演示站)", "HOME_BEFORE_DOWNLOAD", "Home Before Download", "首页下载区上方合作", "https://example.com/home-before-download", None),
    ("下载页-顶部(演示站)", "DOWNLOAD_TOP", "Download Top", "下载页顶部广告", "https://example.com/download-top-demo", None),
    ("下载页-渠道下方(演示站)", "DOWNLOAD_AFTER_CHANNELS", "Download After Channels", "下载渠道下方引流", "https://example.com/download-after-channels-demo", None),
]

con = sqlite3.connect(DB)
try:
    for name, slot, label, alt, target, page_rule in NEW:
        exists = con.execute(
            "select 1 from ad_placements p join ad_campaigns c on c.id = p.campaign_id "
            "where c.name = ? and p.slot_key = ? and p.site_id = 1",
            (name, slot),
        ).fetchone()
        if exists:
            print(f"skip {name}")
            continue
        img = IMG(728, 90, label)
        cur = con.execute(
            "insert into ad_campaigns (name, type, target_url, creative, priority, weight, enabled, created_at) "
            "values (?, 'internal', ?, ?, 0, 1, 1, strftime('%s','now'))",
            (name, target, f'{{"image_url":"{img}","alt":"{alt}"}}'),
        )
        cid = cur.lastrowid
        con.execute(
            "insert into ad_placements (campaign_id, site_id, slot_key, page_rule, device_rule, created_at) values (?, 1, ?, ?, NULL, strftime('%s','now'))",
            (cid, slot, page_rule),
        )
        print(f"added {name} -> campaign #{cid}")
    con.commit()
finally:
    con.close()
