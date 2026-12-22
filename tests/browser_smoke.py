"""Main flow in a real browser (Edge, headless), from a sub-path, at 390 and 1440 px.

Usage: python tests/browser_smoke.py [folder] [port]
"""
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent.parent).resolve()
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8107
URL = f"http://localhost:{PORT}/some/sub-path/"
passed = 0


def ok(cond, what):
    global passed
    if not cond:
        raise AssertionError(what)
    passed += 1
    print("  ok ", what)


def flow(page, width):
    errors, outside = [], []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: outside.append(r.url) if not r.url.startswith((URL, "blob:", "data:")) else None)
    text = lambda sel: page.inner_text(sel)
    fits = lambda: page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def wait(js, seconds=20):  # polled from outside: the page's content policy forbids eval, and it stays on during the test
        for _ in range(seconds * 10):
            if page.evaluate(js):
                return
            page.wait_for_timeout(100)
        raise AssertionError(f"timed out: {js}")

    page.goto(URL)
    wait("document.querySelectorAll('.col.bank li').length > 30")
    wait("Number(document.querySelector('.count').textContent.split('/')[0]) > 5")
    ok(True, "the recorded run plays by itself")
    ok("Replies recorded on" in text("#source") and "invented" in text("#source"), "recorded replies and synthetic data are labelled")
    page.goto(URL + "#still")
    page.reload()
    wait("document.querySelectorAll('.answers button').length > 0")
    ok(fits(), "no horizontal overflow on the ledger")
    before = text("#headline")
    rec = json.loads((ROOT / "data/recordings/test-1.qwen3-vl-4b-instruct.json").read_text("utf8"))
    ok(int(text(".count").split("/")[1]) == rec["events"], "the replay has as many events as the recorded run")

    # A proof and a refusal.
    page.click(".col.bank li.joined .slip >> nth=1")
    ok(page.locator(".side .pair.fits").count() == 1 and page.locator(".checks .no").count() == 0, "a joined line shows closed edges and only passed checks")
    page.click(".col.bank li.asked .slip >> nth=0")
    ok(page.locator(".checks .no").count() == 1, "an open line shows the check that failed")
    page.keyboard.press("Escape")

    # Answer a question; the ledger must move.
    q = page.locator(".question", has_text="Is that a fee, or do they still owe it?")
    ok(q.count() == 1, "the short payment is asked about")
    q.locator(".answers button").first.click()
    wait(f"document.querySelector('#headline').textContent !== {json.dumps(before)}")
    ok(int(text("#headline").split()[0]) == int(before.split()[0]) + 1, "the answer joins the line")

    # Scrubbing with the keyboard goes back in time.
    page.focus(".track input")
    page.keyboard.press("Home")
    ok(text(".count").startswith("1 /"), "the scrubber works from the keyboard")
    ok(page.locator(".col.bank li.joined").count() == 0, "nothing is joined at the first event")

    # Rules only.
    page.click("#tools button:has-text('Recorded model')")
    page.click("text=Run without a model")
    wait("document.querySelector('#source').textContent.includes('No model in use')")
    ok(True, "the mode without a model is labelled as such")

    # Bad input gives a clear message, own files give a ledger.
    page.click("#tools button:has-text('Your files')")
    page.fill("#f-bank", "")
    page.click("dialog button.strong")
    ok("bank statement is needed" in text("dialog"), "an empty bank file is refused with a reason")
    page.fill("#f-bank", "Date;Details;Amount\n10/11/2026;ALDER CLINIC inv 1001;100,00\n11/11/2026;<img src=x onerror=alert(1)>;55,00")
    page.fill("#f-invoices", "Invoice no;Customer;Issued;Total;For\nINV-1001;Alder Clinic;2026-11-02;100.00;Posters")
    page.fill("#f-bills", "")
    page.fill("#f-orders", "")
    page.click("dialog button.strong")
    wait("document.querySelectorAll('.col.bank li').length === 2")
    wait("document.querySelector('.play').textContent === 'Replay'")
    ok(text("#headline").startswith("1 of 2"), "own files are reconciled")
    ok(page.locator(".col img").count() == 0, "markup in a file stays text")

    # Event log.
    page.click("#tools button:has-text('Log')")
    ok("All seals hold" in text("dialog"), "the log checks its seals")
    page.click("dialog .head button")

    # Faults, live in the page.
    page.click("nav a:has-text('Stress test')")
    for kind in ("malformed", "liar", "crash", "tamper"):
        page.click(f"[data-fault={kind}]")
        wait("!!document.querySelector('.report .big')")
        big = text(".report .big")
        ok(any(w in big for w in ("Recovered", "Contained", "Refused")) and "wrong bookings" not in big, f"fault {kind}: {big}")
        page.evaluate("document.querySelector('.report .big').remove()")
    ok(fits(), "no horizontal overflow on the stress page")

    page.click("nav a:has-text('Results')")
    page.wait_for_selector(".barrow")
    ok(page.locator(".barrow").count() == 4 and fits(), "results are drawn from the measured file")
    page.click("nav a:has-text('How it works')")
    page.wait_for_selector(".nine")
    ok(fits(), "no horizontal overflow on the last page")
    ok(not errors, f"no console errors {errors[:3]}")
    ok(not outside, f"no request leaves the page's own address {outside[:3]}")


server = subprocess.Popen(["node", str(Path(__file__).parent.parent / "tools/serve.mjs"), str(PORT), str(ROOT), "/some/sub-path/"], stdout=subprocess.DEVNULL)
try:
    time.sleep(1)
    with sync_playwright() as p, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        for w, h in ((1440, 900), (390, 844)):
            print(f"{w} px")
            ctx = p.chromium.launch_persistent_context(f"{tmp}/{w}", channel="msedge", headless=True, viewport={"width": w, "height": h})
            flow(ctx.pages[0], w)
            ctx.close()
    print(f"{passed} checks passed")
finally:
    server.terminate()
