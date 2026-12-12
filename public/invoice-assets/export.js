const InvoicePdf = (() => {
  const assets = new URL('.', document.currentScript.src);
  const fetchAsset = window.fetch.bind(window);
  let fonts;
  function loadFonts() {
    return Promise.all(['Regular', 'Bold'].map(async weight => {
      const response = await fetchAsset(new URL(`NotoSans-${weight}.ttf`, assets));
      if (!response.ok) throw Error('Invoice font unavailable');
      return new Uint8Array(await response.arrayBuffer());
    }));
  }

  async function save(paper, number) {
    const data = await (fonts ||= loadFonts().catch(error => { fonts = null; throw error; }));
    const doc = new jspdf.jsPDF({format:'a4', unit:'mm', putOnlyUsedFonts:true});
    data.forEach((bytes, index) => {
      const filename = `NotoSans-${index}.ttf`;
      const binary = Array.from({length:Math.ceil(bytes.length / 8192)}, (_, i) =>
        String.fromCharCode(...bytes.subarray(i * 8192, (i + 1) * 8192))).join('');
      doc.addFileToVFS(filename, btoa(binary));
      doc.addFont(filename, 'Noto', index ? 'bold' : 'normal');
    });
    const left = 14, right = 196, bottom = 283;
    const lines = (value, x, y, width, {bold = false, size = 9, align = 'left'} = {}) => {
      if (!value) return y;
      doc.setFont('Noto', bold ? 'bold' : 'normal').setFontSize(size);
      const wrapped = doc.splitTextToSize(value, width);
      for (const line of wrapped) {
        if (y > bottom) { doc.addPage(); y = 17; }
        doc.text(line, x, y, {align});
        y += size * 0.44;
      }
      return y;
    };
    const text = selector => paper.querySelector(selector)?.textContent.trim() || '';
    const logo = paper.querySelector('img.invoice-logo');
    let senderX = left;
    if (logo) {
      await logo.decode().catch(() => {});
      if (logo.naturalWidth) {
        const ratio = Math.min(28 / logo.naturalWidth, 22 / logo.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = logo.naturalWidth;
        canvas.height = logo.naturalHeight;
        canvas.getContext('2d').drawImage(logo, 0, 0);
        doc.addImage(canvas.toDataURL('image/png'), 'PNG', left, 13, logo.naturalWidth * ratio, logo.naturalHeight * ratio);
        senderX += 32;
      }
    }
    let y = lines(text('.invoice-seller-name'), senderX, 17, 108 - (senderX - left), {bold:true, size:15});
    y = lines(text('.invoice-seller-name + div'), senderX, y, 108 - (senderX - left));
    let paymentY = lines(text('.invoice-payment strong'), right, 17, 61, {bold:true, align:'right'});
    paymentY = lines(text('.invoice-payment > div'), right, paymentY, 61, {align:'right'});
    y = Math.max(y, paymentY, logo ? 38 : 27) + 5;
    doc.setDrawColor(215).line(left, y, right, y);
    y += 8;
    let buyerY = lines(text('.invoice-paper-meta > div > strong'), left, y, 105, {bold:true});
    buyerY = lines(text('.invoice-paper-meta > div > div'), left, buyerY, 105);
    let metaY = y;
    for (const pair of paper.querySelectorAll('.invoice-paper-meta dl > div')) {
      const labelEnd = lines(pair.firstElementChild.textContent, 132, metaY, 34);
      const valueEnd = lines(pair.lastElementChild.textContent, right, metaY, 30, {align:'right'});
      metaY = Math.max(labelEnd, valueEnd);
    }
    y = Math.max(buyerY, metaY) + 24;
    y = lines(text('h2'), left, y, 182, {bold:true,size:15});
    const extractRows = selector => [...paper.querySelectorAll(selector)].map(row => [...row.cells].map(cell => cell.textContent));
    const head = extractRows('thead tr');
    const columnStyles = Object.fromEntries(head[0].slice(1).map((_, index) => [index + 1, {halign:'right', cellWidth:'wrap'}]));
    doc.autoTable({
      head, body:extractRows('tbody tr'), startY:y,
      margin:{left,right:left,top:left,bottom:left}, columnStyles,
      styles:{font:'Noto',fontSize:9,cellPadding:2.3,textColor:30},
      headStyles:{fontStyle:'bold',fillColor:[241,243,245],textColor:25},
      didParseCell:({cell,column}) => { if (column.index > 0) cell.styles.halign = 'right'; }
    });
    y = doc.lastAutoTable.finalY + 9;
    const totals = [...paper.querySelectorAll('.invoice-totals > div')];
    if (y + totals.length * 6 > bottom) { doc.addPage(); y = 17; }
    for (const [index, pair] of totals.entries()) {
      const bold = index === totals.length - 1;
      const labelEnd = lines(pair.firstElementChild.textContent, 128, y, 31, {bold});
      const valueEnd = lines(pair.lastElementChild.textContent, right, y, 35, {bold,align:'right'});
      y = Math.max(labelEnd, valueEnd) + 2;
    }
    if (text('.invoice-notes strong')) {
      y += 8;
      if (y + 6 > bottom) { doc.addPage(); y = 17; }
      y = lines(text('.invoice-notes strong'), left, y, 182, {bold:true});
      lines(text('.invoice-notes > div'), left, y, 182);
    }
    const suffix = number.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-');
    doc.save(`Invoice${suffix ? '-' + suffix : ''}.pdf`);
  }
  return {save};
})();
