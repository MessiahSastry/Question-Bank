(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CampusReviewPdf = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  function mergeRanges(ranges) {
    const result = [];
    for (const range of ranges.slice().sort((a, b) => a.start - b.start || a.end - b.end)) {
      const last = result[result.length - 1];
      if (last && range.start < last.end) last.end = Math.max(last.end, range.end);
      else result.push({ start: range.start, end: range.end });
    }
    return result;
  }

  // All coordinates are integer canvas pixels. Every pixel is used exactly once;
  // a shorter page ends before a text line instead of cutting through it.
  function planPages(height, capacity, protectedRanges, forcedBreaks = [], rasterSnap = position => position) {
    if (!Number.isInteger(height) || height < 1 || !Number.isInteger(capacity) || capacity < 1)
      throw Error("The review has no printable page area.");
    const ranges = mergeRanges(protectedRanges.filter(r => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
      .map(r => ({ start: Math.max(0, Math.floor(r.start)), end: Math.min(height, Math.ceil(r.end)) }))
      .filter(r => r.end > r.start));
    const beforeLine = position => {
      const crossing = ranges.find(r => r.start < position && r.end > position);
      return crossing ? crossing.start : position;
    };
    const breaks = [...new Set(forcedBreaks.filter(Number.isFinite).map(n => beforeLine(Math.floor(n)))
      .filter(n => n > 0 && n < height))].sort((a, b) => a - b);
    const pages = [];
    let start = 0, nextBreak = 0;
    while (start < height) {
      const limit = Math.min(height, start + capacity);
      while (nextBreak < breaks.length && breaks[nextBreak] <= start) nextBreak++;
      const forced = breaks[nextBreak] <= limit ? breaks[nextBreak++] : null;
      let end = beforeLine(forced ?? limit);
      while (end < height && end > start) {
        const snapped = rasterSnap(end, start);
        if (!Number.isInteger(snapped) || snapped <= start || snapped > end)
          throw Error("A safe PDF page boundary could not be found. No PDF was downloaded.");
        const adjusted = beforeLine(snapped);
        end = adjusted;
        if (adjusted === snapped) break;
      }
      if (end <= start) throw Error("A heading or text line is too tall for an A4 page. No PDF was downloaded.");
      pages.push({ start, end });
      start = end;
    }
    return pages;
  }

  // Text in this report palette is dark; light borders and the blue answer-box
  // accent are excluded. Check the rendered pixels as well as DOM rectangles:
  // html2canvas's small-font baselines can differ from the browser's text boxes.
  function findRasterCut(bitmap, origin, position, minimum) {
    const dark = new Uint8Array(bitmap.height);
    for (let y = 0; y < bitmap.height; y++) {
      for (let x = 0; x < bitmap.width; x++) {
        const p = (y * bitmap.width + x) * 4, data = bitmap.data;
        if (data[p + 3] > 128 && data[p] < 160 && data[p + 1] < 160 && data[p + 2] < 160) {
          dark[y] = 1; break;
        }
      }
    }
    for (let cut = position; cut >= minimum; cut--) {
      let clear = true;
      for (let row = cut - 2; row < cut + 2; row++) {
        const y = row - origin;
        if (y < 0 || y >= dark.length || dark[y]) { clear = false; break; }
      }
      if (clear) return cut;
    }
    throw Error("No clear space between rendered text lines was found. No PDF was downloaded.");
  }

  function measure(root) {
    const doc = root.ownerDocument, win = doc.defaultView, origin = root.getBoundingClientRect();
    const ink = [], lines = [], keep = [], links = [];
    const headings = ".question-heading,.feedback-label,h2,h3";
    const walker = doc.createTreeWalker(root, win.NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent.trim() || node.parentElement.closest("script,style,[hidden]")) continue;
      const range = doc.createRange();
      range.selectNodeContents(node);
      const isHeading = !!node.parentElement.closest(headings);
      const style = win.getComputedStyle(node.parentElement);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        // Some fallback-script font boxes overlap the neighbouring line box.
        // Leave a measurable inter-line gap; the raster check protects the
        // actual glyphs independently of these approximate browser rectangles.
        const height = Math.min(rect.height, Math.max(1, lineHeight - 3));
        const middle = (rect.top + rect.bottom) / 2 - origin.top;
        const line = { start: middle - height / 2, end: middle + height / 2 };
        ink.push(line);
        if (!isHeading) lines.push(line);
      }
    }
    lines.sort((a, b) => a.start - b.start);
    for (const heading of root.querySelectorAll(headings)) {
      const rect = heading.getBoundingClientRect();
      if (!rect.height) continue;
      const bottom = rect.bottom - origin.top;
      const following = lines.find(line => line.start >= bottom - 1 && line.end > bottom + 1);
      // A question heading, any feedback label and the first actual answer line
      // travel together. The rest of a long answer is free to flow.
      const opening = heading.matches(".question-heading") ? heading.closest(".question-review")
        : heading.matches(".feedback-label") ? heading.parentElement : heading;
      keep.push({ start: opening.getBoundingClientRect().top - origin.top, end: following ? following.end : bottom });
    }
    for (const element of root.querySelectorAll("img,svg,canvas,tr")) {
      const rect = element.getBoundingClientRect();
      if (rect.height) keep.push({ start: rect.top - origin.top, end: rect.bottom - origin.top });
    }
    for (const link of root.querySelectorAll("a[href]")) {
      let url;
      try { url = new URL(link.href, doc.baseURI); } catch { continue; }
      if (url.protocol !== "https:" || url.username || url.password) continue;
      for (const rect of link.getClientRects()) if (rect.width && rect.height)
        links.push({ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height, url: url.href });
    }
    const forced = [...root.querySelectorAll("[data-pdf-new-page]")]
      .map(element => element.getBoundingClientRect().top - origin.top);
    const footerAnchors = [...root.querySelectorAll("[data-pdf-report-end]")]
      .map(element => ({ index: Number(element.getAttribute("data-pdf-report-end")), y: element.getBoundingClientRect().top - origin.top }));
    return { width: origin.width, ink, keep, links, forced, footerAnchors };
  }

  async function download(element, filename) {
    const win = element.ownerDocument.defaultView;
    if (!win.html2pdf || !win.jspdf?.jsPDF)
      throw Error("The PDF libraries could not load. Please check your connection and retry.");
    // Metadata belongs in the reserved bottom margin, not on a new body page.
    // This is the disposable export copy; the open review remains unchanged.
    const footers = [...element.querySelectorAll(".review-metadata")].map((footer, index) => {
      const lines = [""];
      for (const child of (footer.querySelector("small") || footer).childNodes) {
        if (child.nodeName === "BR") lines.push("");
        else lines[lines.length - 1] += child.textContent;
      }
      const marker = element.ownerDocument.createElement("div");
      marker.setAttribute("data-pdf-report-end", String(index));
      footer.replaceWith(marker);
      return lines.map(line => line.trim()).filter(Boolean);
    });
    const renderScale = 2;
    const worker = win.html2pdf().set({
      margin: [12, 10, 12, 10],
      html2canvas: {
        scale: renderScale, useCORS: true, backgroundColor: "#ffffff", scrollX: 0, scrollY: 0,
        onclone(doc) {
          doc.querySelectorAll("dialog[open]").forEach(dialog => dialog.removeAttribute("open"));
          doc.documentElement.scrollTop = 0;
          doc.body.scrollTop = 0;
        },
      },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      // The library's block padding and fixed-height image slicing are replaced
      // below. Adding its page-break padding would invalidate the measured lines.
      pagebreak: { mode: [] },
    }).from(element);
    try {
      await worker.toContainer();
      const container = await worker.get("container");
      await element.ownerDocument.fonts?.ready;
      const geometry = measure(container);
      await worker.toCanvas();
      const canvas = await worker.get("canvas");
      if (!geometry.width || !canvas.width || !canvas.height) throw Error("The review could not be rendered. Please retry the PDF download.");
      const pdf = new win.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
      const width = pdf.internal.pageSize.getWidth() - 20, height = pdf.internal.pageSize.getHeight() - 24;
      // Canvas width is rounded to an integer. Deriving the Y scale from it
      // accumulates a vertical error over long reports; use the render scale.
      const scale = renderScale, mmPerPixel = width / canvas.width;
      const capacity = Math.floor(height / mmPerPixel);
      const pixels = range => ({ start: Math.max(0, Math.floor(range.start * scale)), end: Math.ceil(range.end * scale) });
      const ink = geometry.ink.map(pixels);
      const protectedRanges = ink.concat(geometry.keep.map(pixels).filter(range => range.end - range.start <= capacity));
      const source = canvas.getContext("2d", { willReadFrequently: true });
      if (!source) throw Error("The review image could not be read. Please retry the PDF download.");
      const rasterSnap = (position, start) => {
        const minimum = Math.max(start + 1, position - 512), origin = Math.max(0, minimum - 2);
        const bottom = Math.min(canvas.height, position + 2);
        return findRasterCut(source.getImageData(0, origin, canvas.width, bottom - origin), origin, position, minimum);
      };
      const pages = planPages(canvas.height, capacity, protectedRanges, geometry.forced.map(n => n * scale), rasterSnap);
      const footerPages = geometry.footerAnchors.map(anchor => ({
        page: Math.max(0, pages.findIndex(page => Math.min(canvas.height, Math.round(anchor.y * scale)) <= page.end)),
        lines: footers[anchor.index] || [],
      }));
      const slice = element.ownerDocument.createElement("canvas");
      slice.width = canvas.width;
      for (let i = 0; i < pages.length; i++) {
        const page = pages[i];
        slice.height = page.end - page.start;
        const context = slice.getContext("2d");
        if (!context) throw Error("The review could not be rendered. Please retry the PDF download.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, slice.width, slice.height);
        context.drawImage(canvas, 0, page.start, slice.width, slice.height, 0, 0, slice.width, slice.height);
        if (i) pdf.addPage();
        pdf.addImage(slice.toDataURL("image/jpeg", 0.98), "JPEG", 10, 12, width, slice.height * mmPerPixel);
        for (const link of geometry.links) {
          const top = link.y * scale, bottom = (link.y + link.height) * scale;
          const visibleTop = Math.max(top, page.start), visibleBottom = Math.min(bottom, page.end);
          if (visibleBottom > visibleTop) pdf.link(10 + link.x * scale * mmPerPixel,
            12 + (visibleTop - page.start) * mmPerPixel, link.width * scale * mmPerPixel,
            (visibleBottom - visibleTop) * mmPerPixel, { url: link.url });
        }
        for (const footer of footerPages.filter(footer => footer.page === i)) {
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(8);
          pdf.setTextColor(83, 101, 119);
          const lines = footer.lines.flatMap(line => pdf.splitTextToSize(line, width));
          if (lines.length > 3) throw Error("The review metadata could not fit safely in the page footer.");
          pdf.text(lines, 10, pdf.internal.pageSize.getHeight() - 8, { lineHeightFactor: 1.1 });
        }
      }
      await pdf.save(filename, { returnPromise: true });
      return { pages, ink, protectedRanges, footers: footerPages, capacity, width: canvas.width, height: canvas.height };
    } finally {
      worker.prop?.overlay?.remove();
    }
  }
  return { planPages, findRasterCut, measure, download };
});
