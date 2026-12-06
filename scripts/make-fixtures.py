"""Generates small synthetic test images for e2e tests (run: python scripts/make-fixtures.py)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

out = Path(__file__).resolve().parent.parent / "e2e" / "fixtures"
out.mkdir(parents=True, exist_ok=True)

W, H = 480, 360
# Background: soft vertical gradient with some texture, like a studio wall.
bg = Image.new("RGB", (W, H))
px = bg.load()
for y in range(H):
    for x in range(W):
        t = y / H
        px[x, y] = (int(96 + 60 * t), int(128 + 40 * t), int(150 + 20 * t))
# Subject: a shaded ceramic vase with a shadow.
subject = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(subject)
d.ellipse((170, 300, 330, 330), fill=(30, 30, 40, 110))  # shadow
d.polygon([(205, 90), (275, 90), (300, 180), (310, 260), (290, 310), (190, 310), (170, 260), (180, 180)], fill=(196, 92, 60, 255))
d.ellipse((200, 75, 280, 105), fill=(170, 74, 48, 255))
d.ellipse((215, 82, 265, 98), fill=(70, 30, 20, 255))
highlight = Image.new("RGBA", (W, H), (0, 0, 0, 0))
ImageDraw.Draw(highlight).ellipse((200, 140, 230, 260), fill=(255, 220, 200, 90))
subject = Image.alpha_composite(subject, highlight.filter(ImageFilter.GaussianBlur(6)))
photo = Image.alpha_composite(bg.convert("RGBA"), subject).convert("RGB")
photo.save(out / "vase.jpg", quality=92)
photo.save(out / "vase.webp", quality=90)

# Transparent PNG with a soft anti-aliased edge, black under transparent pixels (as canvas exports do).
tp = Image.new("RGBA", (160, 120), (0, 0, 0, 0))
ImageDraw.Draw(tp).ellipse((30, 20, 130, 100), fill=(40, 160, 90, 255))
tp = tp.resize((320, 240), Image.LANCZOS).resize((160, 120), Image.LANCZOS)
tp.save(out / "transparent.png")

(out / "not-an-image.txt").write_text("this is not an image\n")
(out / "fake.png").write_bytes(b"not really a png")
print("fixtures written to", out)
