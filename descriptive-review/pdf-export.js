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
  function planPages(height, capacity, protectedRanges, forcedBreaks = []) {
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
    let start = 0;
    while (start < height) {
      const limit = Math.min(height, start + capacity);
      const forced = breaks.find(n => n > start && n <= limit);
      const end = beforeLine(forced ?? limit);
      if (end <= start) throw Error("A heading or text line is too tall for an A4 page. No PDF was downloaded.");
      pages.push({ start, end });
      start = end;
    }
    return pages;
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
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        const line = { start: rect.top - origin.top, end: rect.bottom - origin.top };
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
      keep.push({ start: rect.top - origin.top, end: following ? following.end : bottom });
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
    return { width: origin.width, ink, keep, links, forced };
  }

  async function download(element, filename) {
    const win = element.ownerDocument.defaultView;
    if (!win.html2pdf || !win.jspdf?.jsPDF)
      throw Error("The PDF libraries could not load. Please check your connection and retry.");
    const worker = win.html2pdf().set({
      margin: [12, 10, 12, 10],
      html2canvas: {
        scale: 2, useCORS: true, backgroundColor: "#ffffff", scrollX: 0, scrollY: 0,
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
      const scale = canvas.width / geometry.width, mmPerPixel = width / canvas.width;
      const capacity = Math.floor(height / mmPerPixel);
      const pixels = range => ({ start: Math.max(0, Math.floor(range.start * scale) - 2), end: Math.ceil(range.end * scale) + 2 });
      const ink = geometry.ink.map(pixels);
      const protectedRanges = ink.concat(geometry.keep.map(pixels).filter(range => range.end - range.start <= capacity));
      const pages = planPages(canvas.height, capacity, protectedRanges, geometry.forced.map(n => n * scale));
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
      }
      await pdf.save(filename, { returnPromise: true });
      return { pages, ink, protectedRanges, capacity, width: canvas.width, height: canvas.height };
    } finally {
      worker.prop?.overlay?.remove();
    }
  }
  return { planPages, measure, download };
});
