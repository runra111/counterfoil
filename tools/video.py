"""Records the demo video from the real app: Edge, headless, no edits to what the page shows.

Usage: python tools/video.py            needs `npm start` and, for the live part, Ollama with qwen3-vl:4b-instruct
Writes submission/video.mp4. Captions sit in their own band under the picture.
"""
import base64
import subprocess
import sys
import time
from pathlib import Path

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).parent.parent
WORK = ROOT / "submission/work"
FF = imageio_ffmpeg.get_ffmpeg_exe()
W, H, SCALE = 1440, 735, 4 / 3
caps, frames = [], []
t0 = 0.0


def main():
    global t0
    (WORK / "f").mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", headless=True, args=["--force-device-scale-factor=1.3333333"])
        ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=SCALE)
        page = ctx.new_page()
        cdp = ctx.new_cdp_session(page)

        def shoot():
            t = time.monotonic() - t0
            data = cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 93, "optimizeForSpeed": True})["data"]
            f = WORK / "f" / f"{len(frames):05d}.jpg"
            f.write_bytes(base64.b64decode(data))
            frames.append((t, f))

        def hold(seconds, gap=50):
            end = time.monotonic() + seconds
            while time.monotonic() < end:
                s = time.monotonic()
                shoot()
                page.wait_for_timeout(max(1, gap - (time.monotonic() - s) * 1000))

        def say(text, seconds=0.0):
            caps.append((time.monotonic() - t0, text))
            if seconds:
                hold(seconds)

        def until(js, limit, gap=50):
            end = time.monotonic() + limit
            while not page.evaluate(js):
                if time.monotonic() > end:
                    raise TimeoutError(js)
                hold(0.25, gap)

        fault = lambda k: page.evaluate(f"document.querySelector('[data-fault={k}]').click(); scrollTo(0, 0)")
        pick = lambda i: page.evaluate(f"document.querySelector('[data-id={i}]').click()")
        page.goto("http://localhost:8107/")
        until_ready = "document.querySelectorAll('.col.bank li').length > 30 && document.fonts.status === 'loaded'"
        while not page.evaluate(until_ready):
            page.wait_for_timeout(30)
        t0 = time.monotonic()

        say("A month of bank lines on the left, invoices and bills on the right. A crew of agents joins them.", 6.5)
        say("Rules and sums go first. This replay uses replies recorded from a real 4B model run. All data is synthetic.", 6)
        say("Then the model reads what is left. It may only propose. A verifier without a model accepts or refuses.")
        until("document.querySelector('.play').textContent === 'Replay'", 40)
        hold(3.2)
        say("32 of 39 lines joined to the cent. The rest became questions for a person.", 4.5)

        pick("L03")
        say("Every match carries a proof. Each slip is cut along its digits, so the edges only close if the sums are equal.", 7.5)
        pick("L02")
        say("This payer is a person, not a customer. The model found the name on an invoice, the verifier checked both quotes.", 8)
        pick("L04")
        say("25 euros short and nobody said why. The crew does not guess. It asks, with answers that can be booked.", 6.5)
        page.click(".answers button >> nth=0")
        say("One click, and the answer goes through the same checks.", 4.5)

        say("The same crew, live: a new month, the model running on this PC through Ollama, real speed.")
        page.select_option("#tools select", "2")
        hold(1.0)
        page.click("#tools button:has-text('Recorded model')")
        hold(1.6)
        page.click("text=Run with Ollama")
        until("document.querySelector('#source').textContent.includes('Live')", 20, 250)
        hold(9, 250)  # fewer frames here, the recorder and the model share one graphics card
        say("For each open line the model gets two tools, a word search and a sum search. Failures go back to it as feedback.")
        until("document.querySelector('#source').textContent.includes('Live run with')", 90, 250)
        hold(2.5)

        page.click("nav a:has-text('Stress test')")
        say("Now break it on purpose. The model turns into a confident liar.", 1.6)
        fault("liar")
        hold(5.5)
        say("An invoice memo tells the model to book everything to one bill.")
        fault("obedient")
        hold(6)
        say("The program stops halfway and continues from the sealed event log. Same ledger.")
        fault("crash")
        hold(5.5)

        page.click("nav a:has-text('Results')")
        say("Measured on 311 synthetic lines kept apart from development. Alone, the same model books 105 lines wrong.", 8)
        page.click("nav a:has-text('How it works')")
        say("Counterfoil. Agents propose, exact arithmetic decides.", 5)
        total = time.monotonic() - t0
        b.close()

    # Frames keep their real times.
    lines = []
    for i, (t, f) in enumerate(frames):
        nxt = frames[i + 1][0] if i + 1 < len(frames) else total
        lines.append(f"file '{f.name}'\nduration {max(0.001, nxt - t):.4f}")
    (WORK / "f/list.txt").write_text("\n".join(lines) + f"\nfile '{frames[-1][1].name}'\n", encoding="utf8")
    stamp = lambda t: f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"
    ass = ["[Script Info]", "PlayResX: 1920", "PlayResY: 1080", "WrapStyle: 0", "[V4+ Styles]",
           "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV",
           "Style: C,Segoe UI,40,&H00F1F6F0,&H00000000,&H00000000,0,1,0,0,5,60,60,0", "[Events]", "Format: Layer, Start, End, Style, Text"]
    for i, (t, text) in enumerate(caps):
        end = caps[i + 1][0] if i + 1 < len(caps) else total
        ass.append(f"Dialogue: 0,{stamp(t)},{stamp(end)},C,{{\\pos(960,1030)}}{text}")
    (WORK / "f/caps.ass").write_text("\n".join(ass), encoding="utf8")
    subprocess.run([FF, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "list.txt",
                    "-vf", "scale=1920:980:flags=lanczos:out_range=tv,pad=1920:1080:0:0:color=0x081a16,ass=caps.ass,fps=30,format=yuv420p",
                    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-threads", "4", "-movflags", "+faststart", str((ROOT / "submission/video.mp4").resolve())],
                   cwd=WORK / "f", check=True)
    print(f"{total:.1f} s, {len(frames)} frames, {len(frames) / total:.1f} per second")


if __name__ == "__main__":
    sys.exit(main())
