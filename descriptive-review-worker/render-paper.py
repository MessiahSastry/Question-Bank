"""Render original PDF pages locally; no OCR or extracted text is used."""
import base64
import io
import json
import sys

MAX_PDF_BYTES = 40 * 1024 * 1024
MAX_IMAGE_BYTES = 32 * 1024 * 1024
MAX_PAGES = 60
DPI = 220
MAX_SIDE = 3200


def render(data):
    import pypdfium2 as pdfium

    if not data or len(data) > MAX_PDF_BYTES:
        raise ValueError("Question paper is empty or exceeds the local PDF size limit.")
    doc = pdfium.PdfDocument(data)
    pages = []
    size = 0
    try:
        if not 1 <= len(doc) <= MAX_PAGES:
            raise ValueError("Question paper must contain between 1 and 60 pages; no pages were omitted.")
        for index in range(len(doc)):
            page = doc[index]
            bitmap = None
            try:
                width, height = page.get_size()
                if width <= 0 or height <= 0:
                    raise ValueError(f"Invalid dimensions on question-paper page {index + 1}.")
                scale = min(DPI / 72, MAX_SIDE / max(width, height))
                bitmap = page.render(scale=scale, draw_annots=True)
                with bitmap.to_pil() as im:
                    with io.BytesIO() as out:
                        im.save(out, format="PNG")
                        raw = out.getvalue()
                    size += len(raw)
                    if size > MAX_IMAGE_BYTES:
                        raise ValueError("Rendered question-paper images exceed the local size limit; no pages were omitted.")
                    pages.append({"page": index + 1, "width": im.width, "height": im.height,
                                  "png": base64.b64encode(raw).decode("ascii")})
            finally:
                if bitmap is not None:
                    bitmap.close()
                page.close()
        return {"pageCount": len(doc), "pages": pages}
    finally:
        doc.close()


if __name__ == "__main__":
    try:
        data = sys.stdin.buffer.read(MAX_PDF_BYTES + 1)
        print(json.dumps(render(data), separators=(",", ":")))
    except Exception as exc:
        print("Question-paper rendering failed: " + str(exc), file=sys.stderr)
        sys.exit(1)
