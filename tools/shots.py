"""Takes the screenshots for the submission from the running app, 1500x1000."""
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).parent.parent / "submission/shots"
CLICK = "document.querySelector('{}').click()"
SHOTS = [
    ("1-ledger", "#still", None),
    ("2-proof", "#still", CLICK.format("[data-id=L02]")),
    ("3-question", "#still", CLICK.format("[data-id=L04]")),
    ("4-stress-test", "#stress", CLICK.format("[data-fault=obedient]")),
    ("5-results", "#results", None),
]
with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge", headless=True)
    for name, page_hash, js in SHOTS:
        page = b.new_page(viewport={"width": 1350, "height": 900}, device_scale_factor=2)
        page.goto(f"http://localhost:8107/{page_hash}")
        page.wait_for_timeout(2500)
        if js:
            page.evaluate(js)
            page.wait_for_timeout(2000)
        page.screenshot(path=OUT / f"{name}.png")
        page.close()
    b.close()
