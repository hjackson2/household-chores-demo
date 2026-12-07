"""Captures the demo screenshots from the LOCAL demo server (http://localhost:8799) with headless Chrome via Playwright.
Run:  node app/demo/server.mjs &  then  python3 tools/capture.py   (needs `pip install playwright` and a Chrome/Chromium binary)."""
import os, sys
from playwright.sync_api import sync_playwright
B = "http://localhost:8799"; OUT = os.path.join(os.path.dirname(__file__), "..", "screenshots")
CHROME = os.environ.get("CHROME", "/usr/bin/google-chrome")
M = {"width": 412, "height": 915}
def ctx(b, vp, scheme="light"): return b.new_context(viewport=vp, device_scale_factor=2, service_workers="block", color_scheme=scheme)
TXT = os.path.join(os.path.dirname(__file__), "captured-text"); os.makedirs(TXT, exist_ok=True)
def shot(pg, name, full=False):
    pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/{name}.png", full_page=full)
    open(f"{TXT}/{name}.txt", "w").write(pg.inner_text("body") + "\n--- title: " + pg.title() + "\n")  # visible text, used by PRIVACY-CHECK.md
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME)
    # 1. Parent board: Sam's day, a chore waiting for the parent's review
    c = ctx(b, M); pg = c.new_page(); pg.goto(B + "/?as=guardian"); pg.wait_for_selector("text=Sam's chores"); shot(pg, "1_parent_board_mobile"); 
    # 2. Weekly tally (how the allowance is computed)
    pg.get_by_text("Week tally").first.click(); pg.wait_for_timeout(400); shot(pg, "2_week_tally_mobile"); c.close()
    # 3. Kid view: Sam signs in with the (fictional) PIN 1111
    c = ctx(b, M); pg = c.new_page(); pg.goto(B + "/kid/login"); pg.get_by_text("Sam").first.click(); pg.fill("#pin", "1111"); pg.keyboard.press("Enter"); pg.wait_for_selector("text=Hi Sam"); shot(pg, "3_kid_view_pin_signin_mobile"); c.close()
    # 4. Settings: allowance rules (Alex's settings for Sam)
    c = ctx(b, M); pg = c.new_page(); pg.goto(B + "/settings?as=guardian"); pg.wait_for_selector("#sec-money"); pg.locator("#sec-money").scroll_into_view_if_needed(); shot(pg, "4_settings_allowance_mobile"); c.close()
    # 5. Desktop board, dark theme, Jordan selected
    c = ctx(b, {"width": 1280, "height": 1100}, "dark"); pg = c.new_page(); pg.goto(B + "/?as=guardian"); pg.wait_for_selector("text=Sam's chores"); pg.select_option("select", label="Jordan"); pg.wait_for_selector("text=Jordan's chores"); shot(pg, "5_desktop_board_dark_jordan"); c.close()
    # 6. Help center
    c = ctx(b, M); pg = c.new_page(); pg.goto(B + "/help?as=guardian"); pg.wait_for_timeout(800); shot(pg, "6_help_center_mobile"); c.close()
    b.close()
print("done")
